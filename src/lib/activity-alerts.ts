/**
 * Incoming-transfer and limit-order fill alerts.
 * Pure: the background stores one high-water operation id per account per network
 * and only notifies operations above it. The first successful read only records
 * that mark, so old history is not announced.
 *
 * Memos are never decrypted or copied. A transfer with a memo is flagged only.
 */
import { formatAmount } from './amount';

export const ACTIVITY_BURST = 3;
export const ACTIVITY_PAGE_SIZE = 100;
export const ACTIVITY_MAX_PAGES = 4;

const HEAD_KEY = /^(mainnet|testnet):1\.2\.\d+$/;
const OP_ID = /^1\.11\.\d+$/;
const ACCOUNT_ID = /^1\.2\.\d+$/;
const ASSET_ID = /^1\.3\.\d+$/;
const ORDER_ID = /^1\.7\.\d+$/;
const NAME_RE = /^[a-z0-9.-]{1,63}$/;
const SYMBOL_RE = /^[A-Za-z0-9.]{1,16}$/;

export interface ActivityMemory {
  /** `${network}:${accountId}` -> last seen operation instance (the N in 1.11.N). */
  head: Record<string, number>;
}

export function activityHeadKey(network: string, accountId: string): string {
  return `${network}:${accountId}`;
}

export function normalizeActivityMemory(stored: unknown): ActivityMemory {
  const head: Record<string, number> = {};
  const src = stored && typeof stored === 'object' ? (stored as { head?: unknown }).head : undefined;
  if (src && typeof src === 'object') {
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (!HEAD_KEY.test(k)) continue;
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) continue;
      head[k] = v;
    }
  }
  return { head };
}

/** Drop heads for accounts no longer in the wallet once the map grows large. Live keys stay. */
export function pruneActivityMemory(memory: ActivityMemory, liveKeys: Iterable<string>, cap = 200): ActivityMemory {
  const keys = Object.keys(memory.head);
  if (keys.length <= cap) return memory;
  const live = new Set(liveKeys);
  const head = { ...memory.head };
  for (const k of keys) {
    if (Object.keys(head).length <= cap) break;
    if (!live.has(k)) delete head[k];
  }
  return { head };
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

/** Newest-first page. Fetch another page only while every op on this page is still above the mark. */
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
  nextHead: number;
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
  const empty = (nextHead: number, baselined: boolean): ActivityCandidates => ({
    baselined, nextHead, transfers: [], fills: [], cancels: [],
  });
  if (input.head == null) return empty(maxInstance(input.ops) ?? 0, true);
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
}

export interface DescribeResult {
  complete: boolean;
  notes: ActivityNote[];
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
    if (!Object.prototype.hasOwnProperty.call(input.assets, row.assetId)) return { complete: false, notes: [] };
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
    if (!Object.prototype.hasOwnProperty.call(input.assets, row.paysAsset)) return { complete: false, notes: [] };
    if (!Object.prototype.hasOwnProperty.call(input.assets, row.recvAsset)) return { complete: false, notes: [] };
    if (!Object.prototype.hasOwnProperty.call(input.orderOpen, row.orderId)) return { complete: false, notes: [] };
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
  return { complete: true, notes: renderActivityNotes(input, transfers, fills) };
}

function renderActivityNotes(input: DescribeInput, transfers: ReadyTransfer[], fills: ReadyFill[]): ActivityNote[] {
  const who = safeName(input.accountName, input.accountId);
  const notes: ActivityNote[] = [];
  if (transfers.length >= ACTIVITY_BURST) {
    const newest = transfers[transfers.length - 1]!;
    notes.push({
      id: `alert:in-sum:${input.network}:${input.accountId}:${newest.opId}`,
      title: input.en ? 'Transfers received' : '收款到账',
      message: input.en ? `${who} received ${transfers.length} transfers` : `${who} 收到 ${transfers.length} 笔转账`,
    });
  } else {
    for (const row of transfers) {
      const memo = row.hasMemo ? (input.en ? ' Has a memo.' : '有备注') : '';
      notes.push({
        id: `alert:in:${input.network}:${input.accountId}:${row.opId}`,
        title: input.en ? 'Transfer received' : '收款到账',
        message: input.en
          ? `${who} received ${row.text} from ${row.sender}.${memo}`
          : `${who} 收到 ${row.text}，来自 ${row.sender}${memo ? `。${memo}` : ''}`,
      });
    }
  }
  if (fills.length >= ACTIVITY_BURST) {
    notes.push({
      id: `alert:fill-sum:${input.network}:${input.accountId}`,
      title: input.en ? 'Limit orders filled' : '挂单成交',
      message: input.en ? `${who}: ${fills.length} limit orders filled` : `${who} ${fills.length} 笔挂单成交`,
    });
  } else {
    for (const row of fills) {
      const status = row.full
        ? (input.en ? 'fully filled' : '全部成交')
        : (input.en ? 'partially filled' : '部分成交');
      notes.push({
        id: `alert:fill:${input.network}:${input.accountId}:${row.opId}:${row.orderId}:${row.full ? 'full' : 'part'}`,
        title: input.en ? 'Limit order filled' : '挂单成交',
        message: input.en
          ? `${who} ${row.market} paid ${row.paid}, received ${row.received}, ${status}`
          : `${who} ${row.market} 支付 ${row.paid}，收到 ${row.received}，${status}`,
      });
    }
  }
  return notes;
}
