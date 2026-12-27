/**
 * Periodic (and unlock / account-switch) scan of proposals, debt positions,
 * incoming transfers, and limit-order fills.
 * The repeating alarm is ALERT_SCAN_PERIOD_MINUTES. Badge and proposal/debt
 * notifications are decided by lib/alerts.ts (persisted proposal ids and
 * call-order levels). Transfer and fill notifications are decided by
 * lib/activity-alerts.ts (one high-water operation id per account). Neither
 * dedupe is a time window, so a one-minute scan does not announce the same
 * event again.
 * History is read only (Elasticsearch when configured, otherwise the node history API).
 * A caught-up account stops after the first history page; ACTIVITY_MAX_PAGES is
 * only the catch-up cap after the worker has been asleep.
 */
import type { ChainClient } from '../lib/chain';
import { badgeForAlerts, capNotices, mergeAccountSlices, normalizeAlertMemory, planAlerts, type AccountAlertSlice, type AlertMemory } from '../lib/alerts';
import { badgeForPendingApprovals } from '../lib/approval-queue';
import {
  ACTIVITY_MAX_PAGES, ACTIVITY_PAGE_SIZE, activityHeadKey, applyHistoryRead, collectActivityCandidates, describeActivity,
  mergeActivityFeed, needOlderHistory, normalizeActivityMemory, oldestOpInstance, packActivityNotes, pruneActivityMemory,
  type ActivityEvent, type ActivityMemory, type ActivityNote, type HistoryRead,
} from '../lib/activity-alerts';
import { fetchHistory, fetchNodeHistory, type HistoryItem } from '../lib/history';
import type { HomeAlerts, ProposalView } from '../lib/messages';
import type { NetworkId } from '../lib/networks';
import type { Settings } from '../lib/settings';
import { callOrderAlertLevel } from '../lib/smartcoin';
import { loadCallPositionsBatch } from './defi-data';
import * as store from './store';

const MEMORY_KEY = 'alertMemory';
const ACTIVITY_MEMORY_KEY = 'activityAlertMemory';
const CACHE_KEY = 'homeAlertsCache';
/** Parallel account reads. Stays small so a one-minute pass does not open more node calls. */
const SCAN_CONCURRENCY = 3;
/** One account must not stall the whole home scan. */
const ACCOUNT_TIMEOUT_MS = 8_000;
const ACTIVITY_TIMEOUT_MS = 20_000;
export const ALERT_ALARM = 'bts-alerts';
/**
 * Repeating scan period in minutes. One minute is above the packed-extension
 * alarm floor (about 30 seconds), so Chrome and Firefox honor it.
 * `chrome.alarms.create` with this same name cancels and replaces any previous
 * alarm, including a 5-minute period from an older install.
 */
export const ALERT_SCAN_PERIOD_MINUTES = 1;
export function alertAlarmName() { return ALERT_ALARM; }

interface Deps {
  client: (n: NetworkId) => ChainClient;
  getProposals: (accountId: string) => Promise<{ items: ProposalView[] }>;
  /** Apply the saved node list before any chain call. */
  prepare: () => Promise<Settings>;
  /** Wallet network changed because the user opened an alert for the other network. */
  onNetwork?: (network: NetworkId) => void;
}

let deps: Deps | null = null;
export function configureAlerts(d: Deps) { deps = d; }

function actionApi(): { setBadgeText?: (d: { text: string }) => Promise<void> | void; setBadgeBackgroundColor?: (d: { color: string }) => Promise<void> | void } | null {
  const c = (globalThis as { chrome?: { action?: unknown; browserAction?: unknown } }).chrome;
  const b = (globalThis as { browser?: { action?: unknown; browserAction?: unknown } }).browser;
  return (c?.action ?? c?.browserAction ?? b?.action ?? b?.browserAction ?? null) as ReturnType<typeof actionApi>;
}

export async function setAlertBadge(text: string, color: string) {
  const a = actionApi();
  if (!a?.setBadgeText) return;
  try {
    await a.setBadgeText({ text });
    if (text && a.setBadgeBackgroundColor) await a.setBadgeBackgroundColor({ color });
  } catch { /* older Firefox builds expose browser.action; ignore if the call is unavailable */ }
}

let lastAlertBadge = { text: '', color: '#5c6b7a' };
let pendingApprovalCount = 0;

async function paintWalletBadge() {
  const badge = badgeForPendingApprovals(pendingApprovalCount, lastAlertBadge);
  await setAlertBadge(badge.text, badge.color);
}

/** Remember the proposal / liquidation badge and paint it unless confirmations are queued. */
export async function publishAlertBadge(text: string, color: string) {
  lastAlertBadge = { text, color };
  await paintWalletBadge();
}

/** When more than one dApp confirmation is waiting, the toolbar badge shows that count. */
export async function publishPendingApprovalCount(count: number) {
  pendingApprovalCount = Math.max(0, count);
  await paintWalletBadge();
}

async function loadMemory(): Promise<AlertMemory> {
  const r = await chrome.storage.local.get(MEMORY_KEY);
  return normalizeAlertMemory(r[MEMORY_KEY]);
}

async function saveMemory(m: AlertMemory) {
  await chrome.storage.local.set({ [MEMORY_KEY]: m });
}

async function loadActivityMemory(): Promise<ActivityMemory> {
  const r = await chrome.storage.local.get(ACTIVITY_MEMORY_KEY);
  return normalizeActivityMemory(r[ACTIVITY_MEMORY_KEY]);
}

async function saveActivityMemory(m: ActivityMemory) {
  await chrome.storage.local.set({ [ACTIVITY_MEMORY_KEY]: m });
}

const emptyAlerts = (): HomeAlerts => ({
  proposalCount: 0, proposals: [], positions: [], dangerCount: 0, nearCount: 0, proposalAlerts: true, callOrderAlerts: true, activity: [],
});

let scanning: Promise<HomeAlerts> | null = null;

/**
 * One node pass at a time. Worker start and the alarm event that woke the
 * worker both call this; the second caller joins the in-flight promise, so a
 * one-minute alarm does not read history twice for the same wake.
 */
export function runAlertScan(): Promise<HomeAlerts> {
  if (!scanning) {
    scanning = scanAlerts().finally(() => { scanning = null; });
  }
  return scanning;
}

/** Return the last home-alert snapshot when it matches this network. */
export async function peekHomeAlerts(network: string): Promise<HomeAlerts | null> {
  const cached = await readCache(network);
  return cached?.view ?? null;
}

/** Home page: reuse a cached snapshot and refresh in the background. */
export async function getHomeAlertsPreferCache(network: string): Promise<HomeAlerts> {
  const cached = await peekHomeAlerts(network);
  if (cached) {
    void runAlertScan();
    return cached;
  }
  return runAlertScan();
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}

async function readCache(network: string): Promise<{ slices: AccountAlertSlice[]; view: HomeAlerts } | null> {
  const r = await chrome.storage.local.get(CACHE_KEY);
  const c = r[CACHE_KEY] as { network?: string; slices?: AccountAlertSlice[]; view?: HomeAlerts } | undefined;
  if (!c || c.network !== network || !c.view || !Array.isArray(c.slices)) return null;
  return { slices: c.slices, view: c.view };
}

function asActivityOps(items: HistoryItem[]): { id: string; op: [number, Record<string, unknown>] }[] {
  const out: { id: string; op: [number, Record<string, unknown>] }[] = [];
  for (const it of items) {
    if (Array.isArray(it.op) && typeof it.op[0] === 'number' && it.op[1] && typeof it.op[1] === 'object') {
      out.push({ id: it.id, op: [it.op[0], it.op[1] as Record<string, unknown>] });
    }
  }
  return out;
}

async function pageHistory(
  head: number | null,
  first: { items: HistoryItem[]; next: number | null },
  more: (before: number) => Promise<{ items: HistoryItem[]; next: number | null }>,
) {
  const out = asActivityOps(first.items);
  let before = first.next;
  let oldest = oldestOpInstance(first.items.map((it) => it.id));
  for (let page = 1; page < ACTIVITY_MAX_PAGES && needOlderHistory(oldest, head, before); page++) {
    const res = await more(before!);
    out.push(...asActivityOps(res.items));
    oldest = oldestOpInstance(res.items.map((it) => it.id));
    before = res.next;
  }
  return out;
}

/**
 * `empty` is a successful read with no operations (the node confirmed it when ES was empty).
 * `failed` is a timeout or a source error, including ES returning nothing while the node errors.
 */
async function loadRecentOps(network: NetworkId, accountId: string, esUrl: string, head: number | null): Promise<{ read: HistoryRead; ops: { id: string; op: [number, Record<string, unknown>] }[] }> {
  const call = (api: 'database' | 'history', method: string, params: unknown[]) => deps!.client(network).call(api, method, params);
  const opts = { esUrl, call, esTimeoutMs: 6_000, timestamps: false as const };
  const first = await fetchHistory(opts, { accountId, limit: ACTIVITY_PAGE_SIZE });
  if (first.items.length === 0 && first.source === 'es') {
    try {
      const node = await fetchNodeHistory(call, { accountId, limit: ACTIVITY_PAGE_SIZE }, { timestamps: false });
      if (!node.items.length) return { read: 'empty', ops: [] };
      const ops = await pageHistory(head, node, (before) => fetchNodeHistory(call, { accountId, limit: ACTIVITY_PAGE_SIZE, before }, { timestamps: false }));
      return { read: ops.length ? 'data' : 'empty', ops };
    } catch {
      return { read: 'failed', ops: [] };
    }
  }
  if (!first.items.length) return { read: 'empty', ops: [] };
  const ops = await pageHistory(head, first, (before) => fetchHistory(opts, { accountId, limit: ACTIVITY_PAGE_SIZE, before }));
  return { read: ops.length ? 'data' : 'empty', ops };
}

async function lookupObjects(network: NetworkId, ids: string[]): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  const unique = [...new Set(ids)].filter((id) => /^1\.\d+\.\d+$/.test(id));
  for (let i = 0; i < unique.length; i += 80) {
    const chunk = unique.slice(i, i + 80);
    const rows = await deps!.client(network).getObjects(chunk);
    chunk.forEach((id, idx) => map.set(id, rows?.[idx] ?? null));
  }
  return map;
}

function assetRef(obj: any): { symbol: string; precision: number } | null {
  if (!obj || typeof obj.symbol !== 'string' || !Number.isInteger(obj.precision)) return null;
  return { symbol: obj.symbol, precision: obj.precision };
}

function rememberEmpty(memory: ActivityMemory, key: string, emptyOnce: boolean) {
  memory.emptyOnce = emptyOnce
    ? [...new Set([...memory.emptyOnce, key])]
    : memory.emptyOnce.filter((k) => k !== key);
}

/** Read history above the stored mark. A failed read leaves the mark unchanged. */
async function scanAccountActivity(
  network: NetworkId,
  account: { id: string; name: string },
  esUrl: string,
  prefs: Settings['preferences'],
  memory: ActivityMemory,
): Promise<{ notes: ActivityNote[]; events: ActivityEvent[] }> {
  const key = activityHeadKey(network, account.id);
  const known = Object.prototype.hasOwnProperty.call(memory.head, key);
  const prevHead = known ? memory.head[key] : undefined;
  let loaded: { read: HistoryRead; ops: { id: string; op: [number, Record<string, unknown>] }[] };
  try {
    loaded = await withTimeout(loadRecentOps(network, account.id, esUrl, prevHead ?? null), ACTIVITY_TIMEOUT_MS);
  } catch {
    loaded = { read: 'failed', ops: [] };
  }
  const maxOp = loaded.ops.reduce<number | null>((max, row) => {
    const n = Number(row.id.split('.')[2]);
    if (!Number.isSafeInteger(n)) return max;
    return max == null || n > max ? n : max;
  }, null);
  const update = applyHistoryRead(prevHead, memory.emptyOnce.includes(key), loaded.read, loaded.read === 'data' ? maxOp : null);
  rememberEmpty(memory, key, update.emptyOnce);
  if (loaded.read !== 'data' || update.baselined || update.head === undefined) {
    if (update.head !== undefined && (update.baselined || loaded.read === 'empty')) memory.head[key] = update.head;
    return { notes: [], events: [] };
  }
  const head = prevHead ?? null;
  const collected = collectActivityCandidates({
    ops: loaded.ops, head, accountId: account.id,
    transferAlerts: prefs.transferAlerts,
    orderFillAlerts: prefs.orderFillAlerts,
  });
  if (collected.transfers.length === 0 && collected.fills.length === 0) {
    if (collected.nextHead != null) memory.head[key] = collected.nextHead;
    return { notes: [], events: [] };
  }
  const assetIds = [...new Set([
    ...collected.transfers.map((t) => t.assetId),
    ...collected.fills.flatMap((f) => [f.paysAsset, f.recvAsset]),
  ])];
  const accountIds = [...new Set(collected.transfers.map((t) => t.from))];
  const orderIds = [...new Set(collected.fills.map((f) => f.orderId))];
  const objects = await withTimeout(lookupObjects(network, [...assetIds, ...accountIds, ...orderIds]), ACCOUNT_TIMEOUT_MS);
  const assets: Record<string, { symbol: string; precision: number } | null> = {};
  for (const id of assetIds) assets[id] = assetRef(objects.get(id));
  const accountNames: Record<string, string> = {};
  for (const id of accountIds) {
    const name = objects.get(id)?.name;
    if (typeof name === 'string') accountNames[id] = name;
  }
  const orderOpen: Record<string, boolean> = {};
  for (const id of orderIds) {
    const obj = objects.get(id);
    orderOpen[id] = !!(obj && obj.id);
  }
  const described = describeActivity({
    network, accountId: account.id, accountName: account.name,
    en: prefs.language === 'en',
    transferAlertMin: prefs.transferAlertMin,
    candidates: collected,
    assets, accountNames, orderOpen,
  });
  if (!described.complete || collected.nextHead == null) return { notes: [], events: [] };
  memory.head[key] = collected.nextHead;
  return { notes: described.notes, events: described.events };
}

async function scanAlerts(): Promise<HomeAlerts> {
  try {
    if (!deps) return emptyAlerts();
    const [meta, settings] = await Promise.all([store.getMeta(), deps.prepare()]);
    const prefs = settings.preferences;
    const n = meta.network;
    const accounts = meta.accounts.filter((a) => a.network === n);
    const cached = await readCache(n);
    const activityMemory = await loadActivityMemory();
    const activityNotes: ActivityNote[] = [];
    const activityEvents: ActivityEvent[] = [];
    const esUrl = settings.networks[n].es;
    const perAccount = await mapPool(accounts, SCAN_CONCURRENCY, async (a) => {
      const activityP = scanAccountActivity(n, a, esUrl, prefs, activityMemory).then((found) => {
        activityNotes.push(...found.notes);
        activityEvents.push(...found.events);
      }, () => { /* keep the previous high-water mark */ });
      let positions: HomeAlerts['positions'] = [];
      let positionsOk = false;
      try {
        const batch = await withTimeout(loadCallPositionsBatch(deps!.client(n), [a.id]), ACCOUNT_TIMEOUT_MS);
        positionsOk = true;
        positions = (batch.get(a.id) ?? []).map((p) => ({
          ...p,
          level: callOrderAlertLevel(p.crX1000 != null ? BigInt(p.crX1000) : null, p.mcr, prefs.callOrderWarnExtra),
          accountId: a.id,
          accountName: a.name,
        }));
      } catch {
        positionsOk = false;
      }
      let slice: { accountId: string; accountName: string; proposalsOk: boolean; positionsOk: boolean; proposals: HomeAlerts['proposals']; positions: HomeAlerts['positions'] };
      if (a.watchOnly) {
        slice = { accountId: a.id, accountName: a.name, proposalsOk: true, positionsOk, proposals: [], positions };
      } else {
        try {
          const r = await withTimeout(deps!.getProposals(a.id), ACCOUNT_TIMEOUT_MS);
          slice = {
            accountId: a.id, accountName: a.name, proposalsOk: true, positionsOk, positions,
            proposals: r.items.filter((p) => p.needsApproval).map((p) => ({ id: p.id, accountId: a.id, accountName: a.name })),
          };
        } catch {
          slice = { accountId: a.id, accountName: a.name, proposalsOk: false, positionsOk, proposals: [], positions };
        }
      }
      await activityP;
      return slice;
    });
    const slices = mergeAccountSlices(cached?.slices, perAccount) as AccountAlertSlice[];
    const proposals = slices.flatMap((s) => s.proposals);
    const positions = slices.flatMap((s) => s.positions) as HomeAlerts['positions'];
    const plan = planAlerts({
      proposalAlerts: prefs.proposalAlerts,
      callOrderAlerts: prefs.callOrderAlerts,
      proposals,
      positions: positions.map((p) => ({
        id: p.id, network: n, symbol: p.debtAsset.symbol, level: p.level,
        crText: p.crText, callPriceText: p.callPriceText, accountName: p.accountName,
      })),
      memory: await loadMemory(),
    });
    await saveMemory(plan.memory);
    activityMemory.feed = mergeActivityFeed(activityMemory.feed ?? [], activityEvents);
    const liveKeys = meta.accounts.map((a) => activityHeadKey(a.network, a.id));
    const pruned = pruneActivityMemory(activityMemory, liveKeys);
    activityMemory.head = pruned.head;
    activityMemory.emptyOnce = pruned.emptyOnce;
    activityMemory.feed = pruned.feed;
    await saveActivityMemory(activityMemory);
    const badge = badgeForAlerts(plan.proposalCount, plan.dangerCount, plan.nearCount);
    await publishAlertBadge(badge.text, badge.color);
    const en = prefs.language === 'en';
    await notifyPlan(plan, en);
    await notifyActivity(activityNotes);
    const uniq = new Map<string, HomeAlerts['proposals'][number]>();
    for (const p of proposals) if (!uniq.has(p.id)) uniq.set(p.id, p);
    const view: HomeAlerts = {
      proposalCount: plan.proposalCount,
      proposals: [...uniq.values()],
      positions,
      dangerCount: plan.dangerCount,
      nearCount: plan.nearCount,
      proposalAlerts: prefs.proposalAlerts,
      callOrderAlerts: prefs.callOrderAlerts,
      activity: (activityMemory.feed ?? []).filter((e) => e.network === n),
    };
    await chrome.storage.local.set({ [CACHE_KEY]: { network: n, slices, view } });
    return view;
  } catch {
    try {
      const meta = await store.getMeta();
      const cached = await readCache(meta.network);
      if (cached?.view) return cached.view;
    } catch { /* still empty */ }
    return emptyAlerts();
  }
}

async function notifyPlan(plan: ReturnType<typeof planAlerts>, en: boolean) {
  const proposalCap = capNotices(plan.proposalNotices);
  const callCap = capNotices(plan.callNotices);
  const notes: { id: string; title: string; message: string }[] = [
    ...proposalCap.shown.map((p) => ({
      id: `alert:proposal:${p.id}`,
      title: en ? 'Proposal needs approval' : '有提案待批准',
      message: en ? `${p.id} needs approval from ${p.accountName}` : `提案 ${p.id} 需要账户 ${p.accountName} 批准`,
    })),
    ...callCap.shown.map((c) => ({
      id: `alert:call:${c.key}:${c.level}`,
      title: c.level === 'danger' ? (en ? 'Debt position at risk' : '债仓接近爆仓') : (en ? 'Collateral warning' : '债仓抵押率预警'),
      message: en
        ? `${c.accountName} ${c.symbol} ratio ${c.crText}, liquidation ${c.callPriceText}`
        : `${c.accountName} 的 ${c.symbol} 抵押率 ${c.crText},爆仓价 ${c.callPriceText}`,
    })),
  ];
  const extra = proposalCap.extra + callCap.extra;
  if (extra > 0) {
    notes.push({
      id: `alert:more:${Date.now()}`,
      title: en ? 'More wallet alerts' : '还有更多提醒',
      message: en ? `${extra} more alerts. Open the wallet to review them.` : `另有 ${extra} 条提醒,请打开钱包查看。`,
    });
  }
  await pushNotes(notes);
}

async function notifyActivity(notes: ActivityNote[]) {
  await pushNotes(packActivityNotes(notes));
}

async function pushNotes(notes: { id: string; title: string; message: string }[]) {
  for (const note of notes) {
    try {
      await chrome.notifications.create(note.id, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title: note.title,
        message: note.message.slice(0, 180),
      });
    } catch { /* notifications permission or duplicate id */ }
  }
}

export interface AlertTarget {
  hash: string;
  network?: NetworkId;
  accountId?: string;
}

/** Where a wallet alert should open. Null for other notifications. */
export function alertTarget(nid: string): AlertTarget | null {
  if (!nid.startsWith('alert:')) return null;
  const p = nid.split(':');
  const kind = p[1];
  if (kind === 'proposal' || kind === 'more') return { hash: '#/defi/proposals' };
  if (kind === 'call') return { hash: '#/defi/smartcoin' };
  if (kind === 'activity-more') return { hash: '#/history' };
  if (kind === 'in' || kind === 'in-sum' || kind === 'fill' || kind === 'fill-sum') {
    const network: NetworkId | undefined = p[2] === 'mainnet' || p[2] === 'testnet' ? p[2] : undefined;
    const accountId = p[3] && /^1\.2\.\d+$/.test(p[3]) ? p[3] : undefined;
    const base = { network, accountId };
    if (kind === 'in' && p[4] && /^1\.11\.\d+$/.test(p[4])) return { ...base, hash: `#/history/${p[4]}` };
    if (kind === 'in-sum') return { ...base, hash: '#/history' };
    if (kind === 'fill-sum') return { ...base, hash: '#/defi/orders' };
    if (kind === 'fill' && p[4] && /^1\.11\.\d+$/.test(p[4])) {
      const orderId = p[5];
      if (p[6] !== 'full' && orderId && /^1\.7\.\d+$/.test(orderId)) return { ...base, hash: `#/defi/orders/${orderId}` };
      return { ...base, hash: `#/history/${p[4]}` };
    }
    return null;
  }
  return { hash: '#/defi/proposals' };
}

/** Hash the wallet should show for an alert. Null for other notifications. */
export function alertTargetHash(nid: string): string | null {
  return alertTarget(nid)?.hash ?? null;
}

async function focusAlertAccount(network: NetworkId | undefined, accountId: string | undefined) {
  if (!network || !accountId) return;
  try {
    let networkChanged = false;
    await store.mutateMeta((meta) => {
      const owns = meta.accounts.some((a) => a.id === accountId && a.network === network);
      if (!owns) return;
      networkChanged = meta.network !== network;
      if (networkChanged) meta.network = network;
      const selected = { ...(meta.selected ?? {}) };
      if (selected[network] !== accountId) { selected[network] = accountId; meta.selected = selected; }
    });
    if (networkChanged) deps?.onNetwork?.(network);
  } catch { /* still open the route */ }
}

/** Opens the wallet when the user clicks an alert. Returns false for other notifications.
 * `openTab` is `openHomeTab`, so an existing wallet tab is focused instead of spawning another one. */
export async function openAlertNotification(nid: string, openTab: (hash: string, opts?: { refresh?: boolean }) => Promise<void>): Promise<boolean> {
  const target = alertTarget(nid);
  if (!target) return false;
  await focusAlertAccount(target.network, target.accountId);
  await openTab(target.hash, { refresh: true });
  try { await chrome.notifications.clear(nid); } catch { /* */ }
  return true;
}
