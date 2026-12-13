/**
 * Incoming-transfer and limit-order fill alerts.
 * Pure: the background stores one high-water operation id per account per network
 * and only notifies operations above it. The first successful read only records
 * that mark, so old history is not announced. Repeating the scan, including the
 * one-minute alarm, does not announce a transfer or fill already at or below that mark.
 *
 * Memos are never decrypted or copied. A transfer with a memo is flagged only.
 */
import { formatAmount } from './amount';

/** Collapse this many new transfers, or fills, from one scan into one summary. A count, so a one-minute scan still summarizes a burst and still sends individual notes below it. */
export const ACTIVITY_BURST = 3;
export const ACTIVITY_PAGE_SIZE = 100;
/** Pages of catch-up after the worker was asleep. A caught-up account stops after the first page. */
export const ACTIVITY_MAX_PAGES = 4;

const HEAD_KEY = /^(mainnet|testnet):1\.2\.\d+$/;
const OP_ID = /^1\.11\.\d+$/;
const ACCOUNT_ID = /^1\.2\.\d+$/;
const ASSET_ID = /^1\.3\.\d+$/;
const ORDER_ID = /^1\.7\.\d+$/;
const NAME_RE = /^[a-z0-9.-]{1,63}$/;
const SYMBOL_RE = /^[A-Za-z0-9.]{1,16}$/;

/** One transfer or fill the wallet can show after the notification is summarized. */
export interface ActivityEvent {
  kind: 'transfer' | 'fill';
  network: 'mainnet' | 'testnet';
  accountId: string;
  accountName: string;
  opId: string;
  instance: number;
  orderId?: string;
  full?: boolean;
  amountText?: string;
  senderName?: string;
  hasMemo?: boolean;
  market?: string;
  paidText?: string;
  receivedText?: string;
}

export interface ActivityMemory {
  /** `${network}:${accountId}` -> last seen operation instance (the N in 1.11.N). */
  head: Record<string, number>;
  /**
   * Accounts whose last successful history read was empty, but not yet confirmed.
   * One empty page is not enough to store a watermark. A second consecutive
   * successful empty read means the account really has no history.
   */
  emptyOnce: string[];
  /** Recent transfer and fill events shown inside the wallet. Newest first. */
  feed: ActivityEvent[];
}

export function activityHeadKey(network: string, accountId: string): string {
  return `${network}:${accountId}`;
}

export function normalizeActivityMemory(stored: unknown): ActivityMemory {
  const head: Record<string, number> = {};
  const root = stored && typeof stored === 'object' ? stored as { head?: unknown; emptyOnce?: unknown; feed?: unknown } : {};
  const src = root.head;
  if (src && typeof src === 'object') {
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (!HEAD_KEY.test(k)) continue;
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) continue;
      head[k] = v;
    }
  }
  const emptyOnce = Array.isArray(root.emptyOnce)
    ? [...new Set(root.emptyOnce.filter((k): k is string => typeof k === 'string' && HEAD_KEY.test(k)))].slice(0, 200)
    : [];
  const feed = Array.isArray(root.feed) ? root.feed.flatMap(normalizeActivityEvent).slice(0, 80) : [];
  return { head, emptyOnce, feed };
}

function normalizeActivityEvent(v: unknown): ActivityEvent[] {
  if (!v || typeof v !== 'object') return [];
  const e = v as Partial<ActivityEvent>;
  if ((e.kind !== 'transfer' && e.kind !== 'fill') || typeof e.opId !== 'string' || !OP_ID.test(e.opId)) return [];
  if (typeof e.accountId !== 'string' || !ACCOUNT_ID.test(e.accountId)) return [];
  if (typeof e.network !== 'string' || (e.network !== 'mainnet' && e.network !== 'testnet')) return [];
  if (typeof e.instance !== 'number' || !Number.isSafeInteger(e.instance) || e.instance < 0) return [];
  return [{
    kind: e.kind,
    network: e.network,
    accountId: e.accountId,
    accountName: typeof e.accountName === 'string' ? e.accountName.slice(0, 63) : e.accountId,
    opId: e.opId,
    instance: e.instance,
    orderId: typeof e.orderId === 'string' && ORDER_ID.test(e.orderId) ? e.orderId : undefined,
    full: e.full === true,
    amountText: typeof e.amountText === 'string' ? e.amountText.slice(0, 80) : undefined,
    senderName: typeof e.senderName === 'string' ? e.senderName.slice(0, 63) : undefined,
    hasMemo: e.hasMemo === true,
    market: typeof e.market === 'string' ? e.market.slice(0, 40) : undefined,
    paidText: typeof e.paidText === 'string' ? e.paidText.slice(0, 80) : undefined,
    receivedText: typeof e.receivedText === 'string' ? e.receivedText.slice(0, 80) : undefined,
  }];
}

/** Drop heads for accounts no longer in the wallet once the map grows large. Live keys stay. */
export function pruneActivityMemory(memory: ActivityMemory, liveKeys: Iterable<string>, cap = 200): ActivityMemory {
  const keys = Object.keys(memory.head);
  const emptyOnce = memory.emptyOnce ?? [];
  const feed = memory.feed ?? [];
  if (keys.length <= cap) return { head: memory.head, emptyOnce, feed };
  const live = new Set(liveKeys);
  const head = { ...memory.head };
  for (const k of keys) {
    if (Object.keys(head).length <= cap) break;
    if (!live.has(k)) delete head[k];
  }
  return { head, emptyOnce: emptyOnce.filter((k) => live.has(k) || head[k] != null), feed };
}

export type HistoryRead = 'failed' | 'empty' | 'data';

export interface HeadUpdate {
  /** Undefined means "do not store a watermark". */
  head: number | undefined;
  emptyOnce: boolean;
  /** This read only establishes the watermark. Do not notify. */
  baselined: boolean;
}

/**
 * A failed read never moves the watermark.
 * One successful empty page does not store a watermark (the source may be briefly empty).
 * A second consecutive successful empty read means the account has no history, so later
 * operations can notify. The first non-empty read of an unseen account only sets the mark.
 */
export function applyHistoryRead(prevHead: number | undefined, emptyOnce: boolean, read: HistoryRead, maxOp: number | null): HeadUpdate {
  if (read === 'failed' || (read === 'data' && maxOp == null && prevHead === undefined)) {
    return { head: prevHead, emptyOnce, baselined: false };
  }
  if (read === 'empty') {
    if (prevHead !== undefined) return { head: prevHead, emptyOnce: false, baselined: false };
    if (!emptyOnce) return { head: undefined, emptyOnce: true, baselined: false };
    return { head: 0, emptyOnce: false, baselined: true };
  }
  const max = maxOp ?? prevHead ?? 0;
  if (prevHead === undefined) return { head: max, emptyOnce: false, baselined: true };
  return { head: Math.max(prevHead, max), emptyOnce: false, baselined: false };
}

export function mergeActivityFeed(prev: ActivityEvent[], next: ActivityEvent[], cap = 40): ActivityEvent[] {
  const map = new Map<string, ActivityEvent>();
  for (const e of [...next, ...prev]) map.set(`${e.network}:${e.accountId}:${e.opId}`, e);
  return [...map.values()].sort((a, b) => b.instance - a.instance || a.opId.localeCompare(b.opId)).slice(0, cap);
}

/** One line for the in-wallet list. A memo flag is at the front so it stays visible. */
export function activityEventLine(e: ActivityEvent, en: boolean): string {
  if (e.kind === 'transfer') {
    const body = en ? `Received ${e.amountText ?? ''} from ${e.senderName ?? e.accountId}` : `收到 ${e.amountText ?? ''}，来自 ${e.senderName ?? e.accountId}`;
    return e.hasMemo ? (en ? `Has a memo · ${body}` : `有备注 · ${body}`) : body;
  }
  const status = e.full ? (en ? 'fully filled' : '全部成交') : (en ? 'partially filled' : '部分成交');
  return en
    ? `${e.market ?? ''} paid ${e.paidText ?? ''}, received ${e.receivedText ?? ''}, ${status}`
    : `${e.market ?? ''} 支付 ${e.paidText ?? ''}，收到 ${e.receivedText ?? ''}，${status}`;
}

export function opInstance(id: string): number | null {
  if (!OP_ID.test(id)) return null;
  const n = Number(id.slice(id.lastIndexOf('.') + 1));
  return Number.isSafeInteger(n) ? n : null;
}

export function oldestOpInstance(ids: readonly string[]): number | null {
  let min: number | null = null;
  for (const id of ids) {
    const n = opInstance(id);
    if (n == null) continue;
    if (min == null || n < min) min = n;
  }
  return min;
}

/**
 * Newest-first page. Fetch another page only while every op on this page is still above the mark.
 * A one-minute scan of an account that is already caught up stops here, after a single page.
 */
export function needOlderHistory(oldest: number | null, head: number | null, next: number | null): boolean {
  if (head == null) return false;
  if (oldest == null || next == null) return false;
  return oldest > head;
}

/** True when a transfer carries an encrypted memo. The message itself is not returned. */
export function hasTransferMemo(opData: unknown): boolean {
  if (!opData || typeof opData !== 'object') return false;
  const memo = (opData as { memo?: unknown }).memo;
  if (!memo || typeof memo !== 'object') return false;
  const message = (memo as { message?: unknown }).message;
  return typeof message === 'string' && message.length > 0;
}

/**
 * Whole-unit minimum for one asset. `null` means no filter.
 * Extra fractional digits beyond the asset precision round up, so a minimum
 * that is not a whole unit of that asset still excludes smaller amounts.
 */
export function minimumRaw(min: string, precision: number): bigint | null {
  if (!Number.isInteger(precision) || precision < 0 || precision > 18) return null;
  const t = min.trim();
  if (!t || !/^\d+(\.\d+)?$/.test(t)) return null;
  if (/^0+(\.0+)?$/.test(t)) return null;
  const [i, f = ''] = t.split('.') as [string, string];
  const digits = BigInt(i + f);
  if (digits === 0n) return null;
  const scale = f.length;
  if (scale <= precision) return digits * 10n ** BigInt(precision - scale);
  const div = 10n ** BigInt(scale - precision);
  return (digits + div - 1n) / div;
}

export function rawMeetsMinimum(raw: bigint, precision: number, min: string): boolean {
  const threshold = minimumRaw(min, precision);
  if (threshold == null) return true;
  return raw >= threshold;
}

export interface ChainActivityOp {
  id: string;
  op: [number, Record<string, unknown>];
}

export interface ActivityTransfer {
  opId: string;
  from: string;
  raw: bigint;
  assetId: string;
  hasMemo: boolean;
}

export interface ActivityFill {
  opId: string;
  instance: number;
  orderId: string;
  paysRaw: bigint;
  paysAsset: string;
  recvRaw: bigint;
  recvAsset: string;
}

export interface ActivityCandidates {
  baselined: boolean;
  /** Null when there is nothing to store (an empty first page). */
  nextHead: number | null;
  transfers: ActivityTransfer[];
  fills: ActivityFill[];
  cancels: { instance: number; orderId: string }[];
}

export interface CollectInput {
  ops: ChainActivityOp[];
  /** `null` when this account has not been observed on this network yet. */
  head: number | null;
  accountId: string;
  transferAlerts: boolean;
  orderFillAlerts: boolean;
}

function asRaw(v: unknown): bigint | null {
  if (typeof v === 'bigint' && v >= 0n) return v;
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === 'string' && /^\d+$/.test(v)) {
    try { return BigInt(v); } catch { return null; }
  }
  return null;
}

function assetAmount(v: unknown): { raw: bigint; assetId: string } | null {
  if (!v || typeof v !== 'object') return null;
  const a = v as { amount?: unknown; asset_id?: unknown };
  if (typeof a.asset_id !== 'string' || !ASSET_ID.test(a.asset_id)) return null;
  const raw = asRaw(a.amount);
  if (raw == null) return null;
  return { raw, assetId: a.asset_id };
}

function maxInstance(ops: ChainActivityOp[]): number | null {
  let max: number | null = null;
  for (const op of ops) {
    const n = opInstance(op.id);
    if (n == null) continue;
    if (max == null || n > max) max = n;
  }
  return max;
}

export function collectActivityCandidates(input: CollectInput): ActivityCandidates {
  const empty = (nextHead: number | null, baselined: boolean): ActivityCandidates => ({
    baselined, nextHead, transfers: [], fills: [], cancels: [],
  });
  if (input.head == null) {
    const max = maxInstance(input.ops);
    if (max == null) return empty(null, false);
    return empty(max, true);
  }
  const nextHead = Math.max(input.head, maxInstance(input.ops) ?? 0);
  const transfers: ActivityTransfer[] = [];
  const fills: ActivityFill[] = [];
  const cancels: { instance: number; orderId: string }[] = [];
  for (const row of input.ops) {
    const instance = opInstance(row.id);
    if (instance == null || instance <= input.head) continue;
    const [opType, data] = row.op;
    if (!data || typeof data !== 'object') continue;
    if (opType === 2 && input.orderFillAlerts) {
      const orderId = data.order;
      if (typeof orderId === 'string' && ORDER_ID.test(orderId)) cancels.push({ instance, orderId });
      continue;
    }
    if (opType === 0 && input.transferAlerts) {
      const from = data.from;
      const to = data.to;
      if (typeof from !== 'string' || typeof to !== 'string') continue;
      if (!ACCOUNT_ID.test(from) || to !== input.accountId || from === input.accountId) continue;
      const amount = assetAmount(data.amount);
      if (!amount || amount.raw <= 0n) continue;
      transfers.push({
        opId: row.id, from, raw: amount.raw, assetId: amount.assetId, hasMemo: hasTransferMemo(data),
      });
      continue;
    }
    if (opType === 4 && input.orderFillAlerts) {
      if (data.account_id !== input.accountId) continue;
      const orderId = data.order_id;
      if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) continue;
      const pays = assetAmount(data.pays);
      const receives = assetAmount(data.receives);
      if (!pays || !receives) continue;
      if (pays.raw <= 0n && receives.raw <= 0n) continue;
      fills.push({
        opId: row.id, instance, orderId,
        paysRaw: pays.raw, paysAsset: pays.assetId, recvRaw: receives.raw, recvAsset: receives.assetId,
      });
    }
  }
  transfers.sort((a, b) => (opInstance(a.opId) ?? 0) - (opInstance(b.opId) ?? 0));
  fills.sort((a, b) => a.instance - b.instance);
  return { baselined: false, nextHead, transfers, fills, cancels };
}

export interface ActivityAsset { symbol: string; precision: number }

export interface DescribeInput {
  network: string;
  accountId: string;
  accountName: string;
  en: boolean;
  transferAlertMin: string;
  candidates: ActivityCandidates;
  /** Missing key = not looked up (hold). `null` = looked up and absent (skip that op). */
  assets: Record<string, ActivityAsset | null>;
  accountNames: Record<string, string>;
  /** Missing key = not looked up (hold). `true` = order object still exists. */
  orderOpen: Record<string, boolean>;
}

export interface ActivityNote {
  id: string;
  title: string;
  message: string;
  instance: number;
  newestOpId: string;
  kind: 'transfer' | 'fill';
  network: string;
  accountId: string;
  accountName: string;
  count: number;
  hasMemo: boolean;
  en: boolean;
}

export const ACTIVITY_NOTE_CAP = 4;

export interface DescribeResult {
  complete: boolean;
  notes: ActivityNote[];
  events: ActivityEvent[];
}

function safeName(name: string | undefined, fallback: string): string {
  if (name && NAME_RE.test(name)) return name;
  return fallback;
}

function safeSymbol(asset: ActivityAsset | null | undefined, assetId: string): string | null {
  if (!asset) return null;
  if (!Number.isInteger(asset.precision) || asset.precision < 0 || asset.precision > 18) return null;
  if (!SYMBOL_RE.test(asset.symbol)) return assetId;
  return asset.symbol;
}

function amountText(raw: bigint, asset: ActivityAsset, symbol: string): string {
  return `${formatAmount(raw.toString(), asset.precision)} ${symbol}`;
}

interface ReadyTransfer {
  opId: string;
  text: string;
  sender: string;
  hasMemo: boolean;
}

interface ReadyFill {
  opId: string;
  orderId: string;
  market: string;
  paid: string;
  received: string;
  full: boolean;
}

export function describeActivity(input: DescribeInput): DescribeResult {
  const { candidates } = input;
  const transfers: ReadyTransfer[] = [];
  for (const row of candidates.transfers) {
    if (!Object.prototype.hasOwnProperty.call(input.assets, row.assetId)) return { complete: false, notes: [], events: [] };
    const asset = input.assets[row.assetId];
    if (asset == null) continue;
    const symbol = safeSymbol(asset, row.assetId);
    if (!symbol || !rawMeetsMinimum(row.raw, asset.precision, input.transferAlertMin)) continue;
    transfers.push({
      opId: row.opId,
      text: amountText(row.raw, asset, symbol),
      sender: safeName(input.accountNames[row.from], row.from),
      hasMemo: row.hasMemo,
    });
  }
  const fills: ReadyFill[] = [];
  for (const row of candidates.fills) {
    if (!Object.prototype.hasOwnProperty.call(input.assets, row.paysAsset)) return { complete: false, notes: [], events: [] };
    if (!Object.prototype.hasOwnProperty.call(input.assets, row.recvAsset)) return { complete: false, notes: [], events: [] };
    if (!Object.prototype.hasOwnProperty.call(input.orderOpen, row.orderId)) return { complete: false, notes: [], events: [] };
    const payAsset = input.assets[row.paysAsset];
    const recvAsset = input.assets[row.recvAsset];
    if (payAsset == null || recvAsset == null) continue;
    const paySymbol = safeSymbol(payAsset, row.paysAsset);
    const recvSymbol = safeSymbol(recvAsset, row.recvAsset);
    if (!paySymbol || !recvSymbol) continue;
    const laterFill = candidates.fills.some((f) => f.orderId === row.orderId && f.instance > row.instance);
    const laterCancel = candidates.cancels.some((c) => c.orderId === row.orderId && c.instance > row.instance);
    const full = input.orderOpen[row.orderId] === false && !laterFill && !laterCancel;
    fills.push({
      opId: row.opId,
      orderId: row.orderId,
      market: `${paySymbol}/${recvSymbol}`,
      paid: amountText(row.paysRaw, payAsset, paySymbol),
      received: amountText(row.recvRaw, recvAsset, recvSymbol),
      full,
    });
  }
  const rendered = renderActivityNotes(input, transfers, fills);
  return { complete: true, notes: rendered.notes, events: rendered.events };
}

function memoTitle(base: string, hasMemo: boolean, en: boolean): string {
  if (!hasMemo) return base;
  return en ? `${base} · Has a memo` : `${base} · 有备注`;
}

function renderActivityNotes(input: DescribeInput, transfers: ReadyTransfer[], fills: ReadyFill[]): { notes: ActivityNote[]; events: ActivityEvent[] } {
  const who = safeName(input.accountName, input.accountId);
  const network: 'mainnet' | 'testnet' = input.network === 'testnet' ? 'testnet' : 'mainnet';
  const events: ActivityEvent[] = [
    ...transfers.map((row) => ({
      kind: 'transfer' as const,
      network,
      accountId: input.accountId,
      accountName: who,
      opId: row.opId,
      instance: opInstance(row.opId) ?? 0,
      amountText: row.text,
      senderName: row.sender,
      hasMemo: row.hasMemo,
    })),
    ...fills.map((row) => ({
      kind: 'fill' as const,
      network,
      accountId: input.accountId,
      accountName: who,
      opId: row.opId,
      instance: opInstance(row.opId) ?? 0,
      orderId: row.orderId,
      full: row.full,
      market: row.market,
      paidText: row.paid,
      receivedText: row.received,
    })),
  ];
  const notes: ActivityNote[] = [];
  const base = { network: input.network, accountId: input.accountId, accountName: who, en: input.en };
  if (transfers.length >= ACTIVITY_BURST) {
    const newest = transfers[transfers.length - 1]!;
    const hasMemo = transfers.length > 0 && transfers.every((row) => row.hasMemo);
    notes.push({
      ...base,
      id: `alert:in-sum:${input.network}:${input.accountId}:${newest.opId}`,
      title: memoTitle(input.en ? 'Transfers received' : '收款到账', hasMemo, input.en),
      message: input.en ? `${who} received ${transfers.length} transfers` : `${who} 收到 ${transfers.length} 笔转账`,
      instance: opInstance(newest.opId) ?? 0,
      newestOpId: newest.opId,
      kind: 'transfer',
      count: transfers.length,
      hasMemo,
    });
  } else {
    for (const row of transfers) {
      notes.push({
        ...base,
        id: `alert:in:${input.network}:${input.accountId}:${row.opId}`,
        title: memoTitle(input.en ? 'Transfer received' : '收款到账', row.hasMemo, input.en),
        message: input.en ? `${who} received ${row.text} from ${row.sender}` : `${who} 收到 ${row.text}，来自 ${row.sender}`,
        instance: opInstance(row.opId) ?? 0,
        newestOpId: row.opId,
        kind: 'transfer',
        count: 1,
        hasMemo: row.hasMemo,
      });
    }
  }
  if (fills.length >= ACTIVITY_BURST) {
    const newest = fills[fills.length - 1]!;
    notes.push({
      ...base,
      id: `alert:fill-sum:${input.network}:${input.accountId}:${newest.opId}`,
      title: input.en ? 'Limit orders filled' : '挂单成交',
      message: input.en ? `${who}: ${fills.length} limit orders filled` : `${who} ${fills.length} 笔挂单成交`,
      instance: opInstance(newest.opId) ?? 0,
      newestOpId: newest.opId,
      kind: 'fill',
      count: fills.length,
      hasMemo: false,
    });
  } else {
    for (const row of fills) {
      const status = row.full ? (input.en ? 'fully filled' : '全部成交') : (input.en ? 'partially filled' : '部分成交');
      notes.push({
        ...base,
        id: `alert:fill:${input.network}:${input.accountId}:${row.opId}:${row.orderId}:${row.full ? 'full' : 'part'}`,
        title: input.en ? 'Limit order filled' : '挂单成交',
        message: input.en
          ? `${who} ${row.market} paid ${row.paid}, received ${row.received}, ${status}`
          : `${who} ${row.market} 支付 ${row.paid}，收到 ${row.received}，${status}`,
        instance: opInstance(row.opId) ?? 0,
        newestOpId: row.opId,
        kind: 'fill',
        count: 1,
        hasMemo: false,
      });
    }
  }
  return { notes, events };
}

function summaryCopy(kind: 'transfer' | 'fill', count: number, accounts: number, who: string, en: boolean, hasMemo: boolean): { title: string; message: string } {
  if (kind === 'transfer') {
    const title = memoTitle(en ? 'Transfers received' : '收款到账', hasMemo, en);
    const message = accounts > 1
      ? (en ? `${count} transfers received across ${accounts} accounts` : `${accounts} 个账户收到 ${count} 笔转账`)
      : (en ? `${who} received ${count} transfers` : `${who} 收到 ${count} 笔转账`);
    return { title, message };
  }
  const title = en ? 'Limit orders filled' : '挂单成交';
  const message = accounts > 1
    ? (en ? `${count} limit orders filled across ${accounts} accounts` : `${accounts} 个账户 ${count} 笔挂单成交`)
    : (en ? `${who}: ${count} limit orders filled` : `${who} ${count} 笔挂单成交`);
  return { title, message };
}

function summarizeNotes(notes: ActivityNote[], crossAccount: boolean): ActivityNote {
  const newest = notes.reduce((a, b) => (a.instance >= b.instance ? a : b));
  const count = notes.reduce((sum, n) => sum + n.count, 0);
  const accounts = new Set(notes.map((n) => n.accountId));
  const hasMemo = notes.length > 0 && notes.every((n) => n.hasMemo);
  const copy = summaryCopy(newest.kind, count, crossAccount ? accounts.size : 1, newest.accountName, newest.en, hasMemo);
  const scope = crossAccount ? 'batch' : newest.accountId;
  const id = newest.kind === 'transfer'
    ? `alert:in-sum:${newest.network}:${scope}:${newest.newestOpId}`
    : `alert:fill-sum:${newest.network}:${scope}:${newest.newestOpId}`;
  return { ...newest, id, title: copy.title, message: copy.message, count, hasMemo, instance: newest.instance };
}

/**
 * Keep at most `max` notifications. Collapse by account and then by type, in time order.
 * Every transfer and fill stays inside some notification's count; neither type is dropped.
 */
export function packActivityNotes(notes: ActivityNote[], max = ACTIVITY_NOTE_CAP): ActivityNote[] {
  const sorted = [...notes].sort((a, b) => a.instance - b.instance || a.accountId.localeCompare(b.accountId) || a.kind.localeCompare(b.kind));
  if (sorted.length <= max) return sorted;
  const groups = new Map<string, ActivityNote[]>();
  for (const note of sorted) {
    const key = `${note.kind}:${note.accountId}`;
    const list = groups.get(key);
    if (list) list.push(note);
    else groups.set(key, [note]);
  }
  const grouped = [...groups.values()].map((list) => (list.length === 1 ? list[0]! : summarizeNotes(list, false)));
  if (grouped.length <= max) return grouped.sort((a, b) => a.instance - b.instance);
  const byKind = {
    transfer: grouped.filter((n) => n.kind === 'transfer').sort((a, b) => b.instance - a.instance),
    fill: grouped.filter((n) => n.kind === 'fill').sort((a, b) => b.instance - a.instance),
  };
  const kinds = (['transfer', 'fill'] as const).filter((k) => byKind[k].length > 0);
  const slots: Record<'transfer' | 'fill', number> = { transfer: 0, fill: 0 };
  if (kinds.length === 1) slots[kinds[0]!] = max;
  else {
    slots.transfer = 1;
    slots.fill = 1;
    let left = max - 2;
    const order = byKind.transfer.length >= byKind.fill.length ? (['transfer', 'fill'] as const) : (['fill', 'transfer'] as const);
    while (left > 0) {
      let gave = false;
      for (const kind of order) {
        if (left <= 0) break;
        if (slots[kind] < byKind[kind].length) { slots[kind] += 1; left -= 1; gave = true; }
      }
      if (!gave) break;
    }
  }
  const out: ActivityNote[] = [];
  for (const kind of kinds) {
    const rows = byKind[kind];
    const slot = slots[kind];
    if (rows.length <= slot) out.push(...rows);
    else if (slot <= 1) out.push(summarizeNotes(rows, new Set(rows.map((n) => n.accountId)).size > 1));
    else {
      out.push(...rows.slice(0, slot - 1));
      const rest = rows.slice(slot - 1);
      out.push(summarizeNotes(rest, new Set(rest.map((n) => n.accountId)).size > 1));
    }
  }
  return out.sort((a, b) => a.instance - b.instance || a.accountId.localeCompare(b.accountId));
}
