/**
 * Periodic (and unlock / account-switch) scan of proposals and debt positions.
 * Badge and notifications are decided by the pure helpers in lib/alerts.ts.
 */
import type { ChainClient } from '../lib/chain';
import { badgeForAlerts, capNotices, mergeAccountSlices, normalizeAlertMemory, planAlerts, type AccountAlertSlice, type AlertMemory } from '../lib/alerts';
import type { HomeAlerts, ProposalView } from '../lib/messages';
import type { NetworkId } from '../lib/networks';
import { callOrderAlertLevel } from '../lib/smartcoin';
import { loadCallPositionsBatch } from './defi-data';
import * as store from './store';

const MEMORY_KEY = 'alertMemory';
const CACHE_KEY = 'homeAlertsCache';
const SCAN_CONCURRENCY = 3;
/** One account must not stall the whole home scan. */
const ACCOUNT_TIMEOUT_MS = 8_000;
export const ALERT_ALARM = 'bts-alerts';
export function alertAlarmName() { return ALERT_ALARM; }

interface Deps {
  client: (n: NetworkId) => ChainClient;
  getProposals: (accountId: string) => Promise<{ items: ProposalView[] }>;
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

async function loadMemory(): Promise<AlertMemory> {
  const r = await chrome.storage.local.get(MEMORY_KEY);
  return normalizeAlertMemory(r[MEMORY_KEY]);
}

async function saveMemory(m: AlertMemory) {
  await chrome.storage.local.set({ [MEMORY_KEY]: m });
}

const emptyAlerts = (): HomeAlerts => ({
  proposalCount: 0, proposals: [], positions: [], dangerCount: 0, nearCount: 0, proposalAlerts: true, callOrderAlerts: true,
});

let scanning: Promise<HomeAlerts> | null = null;

export function runAlertScan(): Promise<HomeAlerts> {
  if (!scanning) {
    scanning = scanAlerts().finally(() => { scanning = null; });
  }
  return scanning;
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

async function scanAlerts(): Promise<HomeAlerts> {
  try {
    if (!deps) return emptyAlerts();
    const [meta, settings] = await Promise.all([store.getMeta(), store.getSettings()]);
    const prefs = settings.preferences;
    const n = meta.network;
    const accounts = meta.accounts.filter((a) => a.network === n);
    const cached = await readCache(n);
    const perAccount = await mapPool(accounts, SCAN_CONCURRENCY, async (a) => {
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
      if (a.watchOnly) return { accountId: a.id, accountName: a.name, proposalsOk: true, positionsOk, proposals: [] as HomeAlerts['proposals'], positions };
      try {
        const r = await withTimeout(deps!.getProposals(a.id), ACCOUNT_TIMEOUT_MS);
        return {
          accountId: a.id, accountName: a.name, proposalsOk: true, positionsOk, positions,
          proposals: r.items.filter((p) => p.needsApproval).map((p) => ({ id: p.id, accountId: a.id, accountName: a.name })),
        };
      } catch {
        return { accountId: a.id, accountName: a.name, proposalsOk: false, positionsOk, proposals: [] as HomeAlerts['proposals'], positions };
      }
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
    const badge = badgeForAlerts(plan.proposalCount, plan.dangerCount, plan.nearCount);
    await setAlertBadge(badge.text, badge.color);
    await notifyPlan(plan, prefs.language === 'en');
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

/** Hash the wallet should show for a proposal or debt alert. Null for other notifications. */
export function alertTargetHash(nid: string): string | null {
  if (!nid.startsWith('alert:')) return null;
  return nid.includes(':call:') ? '#/defi/smartcoin' : '#/defi/proposals';
}

/** Opens the wallet when the user clicks a proposal or debt alert. Returns false for other notifications.
 * `openTab` is `openHomeTab`, so an existing wallet tab is focused instead of spawning another one. */
export async function openAlertNotification(nid: string, openTab: (hash: string) => Promise<void>): Promise<boolean> {
  const hash = alertTargetHash(nid);
  if (!hash) return false;
  await openTab(hash);
  try { await chrome.notifications.clear(nid); } catch { /* */ }
  return true;
}
