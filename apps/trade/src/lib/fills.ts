/**
 * The connected account's own fills in one market: order-book fill_order history, plus that
 * account's liquidity-pool swaps whose paid/received assets are exactly this pair.
 * Parsing is pure. Loading takes an injected page fetcher so tests never open a socket.
 */
import type { HistoryItem, HistoryPage } from '../../../../src/lib/history';
import { OP, type Lookup } from './activity';
import { fromChainTime } from './market';

/** Operation types scanned for the token-page "my fills" list. Portfolio 成交 stays fill_order only. */
export const MARKET_FILL_OPS = [OP.fill_order, OP.liquidity_pool_exchange] as const;

export interface FillAmt { raw: bigint; id: string; v: number }
export interface MarketFill {
  id: string;
  time: number | null;
  kind: 'fill' | 'swap';
  side: 'buy' | 'sell';
  /** Quote units per 1 token. Order fills prefer the chain fill price when it is this pair. */
  price?: number;
  amount: FillAmt;
  total: FillAmt;
  /** On-chain fill fee for an order fill. Pool swaps leave this empty and use poolFee / networkFee. */
  fee?: FillAmt;
  /** Fee kept by the pool (third entry of the exchange result), when the chain included one. */
  poolFee?: FillAmt;
  /** Network fee charged on a pool swap. */
  networkFee?: FillAmt;
  role?: 'maker' | 'taker';
  orderId?: string;
  trx_id?: string;
  block_num: number;
}

const ASSET = /^1\.3\.\d+$/;

function asRaw(v: unknown): bigint | undefined {
  const s = typeof v === 'number' ? (Number.isSafeInteger(v) ? String(v) : '') : typeof v === 'string' ? v.trim() : '';
  if (!/^\d+$/.test(s)) return undefined;
  return BigInt(s);
}

function parseAmt(x: unknown, look: Lookup): FillAmt | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const a = x as { amount?: unknown; asset_id?: unknown };
  if (typeof a.asset_id !== 'string' || !ASSET.test(a.asset_id)) return undefined;
  const p = look(a.asset_id)?.precision;
  if (p == null) return undefined;
  const raw = asRaw(a.amount);
  if (raw == null) return undefined;
  return { raw, id: a.asset_id, v: Number(raw) / 10 ** p };
}

function isPair(a: string, b: string, tokenId: string, quoteId: string): boolean {
  return (a === tokenId && b === quoteId) || (a === quoteId && b === tokenId);
}

/** Price of 1 token in quote units, from a chain price object whose base/quote may be either way around. */
export function quotePerToken(price: unknown, tokenId: string, quoteId: string, look: Lookup): number | undefined {
  if (!price || typeof price !== 'object') return undefined;
  const p = price as { base?: unknown; quote?: unknown };
  const base = parseAmt(p.base, look);
  const quote = parseAmt(p.quote, look);
  if (!base || !quote || !(base.v > 0) || !(quote.v > 0)) return undefined;
  if (base.id === tokenId && quote.id === quoteId) return quote.v / base.v;
  if (base.id === quoteId && quote.id === tokenId) return base.v / quote.v;
  return undefined;
}

function resultBody(r: unknown): { paid?: unknown[]; received?: unknown[]; fees?: unknown[] } | undefined {
  return Array.isArray(r) ? r[1] as { paid?: unknown[]; received?: unknown[]; fees?: unknown[] } : undefined;
}

/**
 * Pool fee on a liquidity_pool_exchange result.
 * The chain lists fees as [maker market fee, taker market fee, pool fee].
 */
export function poolFeeOf(result: unknown, look: Lookup): FillAmt | undefined {
  const fees = resultBody(result)?.fees;
  if (!Array.isArray(fees) || fees.length < 3) return undefined;
  const fee = parseAmt(fees[2], look);
  return fee && fee.raw > 0n ? fee : undefined;
}

function roleOf(v: unknown): 'maker' | 'taker' | undefined {
  if (v === true || v === 1) return 'maker';
  if (v === false || v === 0) return 'taker';
  return undefined;
}

/**
 * One history op → one row in this market, or null when it is a different pair, a different
 * operation, or an asset precision is not loaded yet.
 */
export function parseMarketFill(it: HistoryItem, tokenId: string, quoteId: string, look: Lookup): MarketFill | null {
  const [type, d] = it.op ?? [];
  if (!d || typeof d !== 'object') return null;
  const head = {
    id: it.id,
    time: it.time ? fromChainTime(it.time) : null,
    trx_id: it.trx_id,
    block_num: it.block_num,
  };
  const feeAmt = parseAmt(d.fee, look);
  const fee = feeAmt && feeAmt.raw > 0n ? feeAmt : undefined;
  if (type === OP.fill_order) {
    const pays = parseAmt(d.pays, look);
    const receives = parseAmt(d.receives, look);
    if (!pays || !receives || !isPair(pays.id, receives.id, tokenId, quoteId)) return null;
    const selling = pays.id === tokenId;
    const amount = selling ? pays : receives;
    const total = selling ? receives : pays;
    const fromFill = quotePerToken(d.fill_price, tokenId, quoteId, look);
    const fromLegs = amount.v > 0 ? total.v / amount.v : undefined;
    return {
      ...head,
      kind: 'fill',
      side: selling ? 'sell' : 'buy',
      price: fromFill ?? fromLegs,
      amount,
      total,
      fee,
      role: roleOf(d.is_maker),
      orderId: typeof d.order_id === 'string' ? d.order_id : undefined,
    };
  }
  if (type === OP.liquidity_pool_exchange) {
    const res = resultBody(it.result);
    const paid = parseAmt(res?.paid?.[0] ?? d.amount_to_sell, look);
    const got = parseAmt(res?.received?.[0] ?? d.min_to_receive, look);
    if (!paid || !got || !isPair(paid.id, got.id, tokenId, quoteId)) return null;
    const selling = paid.id === tokenId;
    const amount = selling ? paid : got;
    const total = selling ? got : paid;
    return {
      ...head,
      kind: 'swap',
      side: selling ? 'sell' : 'buy',
      price: amount.v > 0 ? total.v / amount.v : undefined,
      amount,
      total,
      poolFee: poolFeeOf(it.result, look),
      networkFee: fee,
    };
  }
  return null;
}

const inst = (id: string): number | null => {
  const n = Number(String(id).split('.')[2]);
  return Number.isSafeInteger(n) ? n : null;
};

/**
 * Pages read the first time the panel opens, before it asks the user to continue.
 * A market with no fills should not scan the long budget on its own.
 */
export const FILL_FIRST_PAGES = 20;
/**
 * Pages read after the user asks to load more.
 * History is a cursor (`before` = the previous page's oldest id), so pages stay serial.
 * The search does not pause for another click inside this budget; the caller can set `shouldStop`.
 */
export const FILL_SCAN_PAGES = 80;

export interface FillLoad {
  rows: MarketFill[];
  /** History cursor for the next search; null means nothing older. */
  next: number | null;
  /** True when this search stopped at the page cap while older history still exists. */
  capped: boolean;
  /** True when `shouldStop` ended the search before the cap or the end of history. */
  stopped: boolean;
  pages: number;
}

/**
 * Keep walking older history until `want` rows in this market are collected, the page cap is hit,
 * or history ends. One call does not stop on a short empty stretch.
 */
export async function loadMarketFills(args: {
  tokenId: string;
  quoteId: string;
  look: Lookup;
  before: number | null;
  want?: number;
  maxPages?: number;
  prepare?: (items: HistoryItem[]) => Promise<void>;
  onProgress?: (info: { pages: number; found: number }) => void;
  /** Checked after each page. Stops the search without treating it as the page cap. */
  shouldStop?: () => boolean;
  fetchPage: (before: number | null, limit: number) => Promise<HistoryPage>;
}): Promise<FillLoad> {
  const want = args.want ?? 25;
  const maxPages = args.maxPages ?? FILL_SCAN_PAGES;
  const rows: MarketFill[] = [];
  let cursor = args.before;
  let next: number | null = null;
  let pages = 0;
  let capped = false;
  let stopped = false;
  for (let page = 0; page < maxPages && rows.length < want; page++) {
    const hist = await args.fetchPage(cursor, 100);
    pages += 1;
    if (args.prepare) await args.prepare(hist.items);
    let filled = false;
    for (let i = 0; i < hist.items.length && rows.length < want; i++) {
      const it = hist.items[i]!;
      const row = parseMarketFill(it, args.tokenId, args.quoteId, args.look);
      if (!row) continue;
      rows.push(row);
      if (rows.length >= want) {
        const idn = inst(it.id);
        const moreInPage = i < hist.items.length - 1;
        next = moreInPage || hist.next != null ? idn : null;
        filled = true;
      }
    }
    args.onProgress?.({ pages, found: rows.length });
    if (filled) break;
    cursor = hist.next;
    next = hist.next;
    if (hist.next == null) break;
    if (args.shouldStop?.()) { stopped = true; break; }
    if (page + 1 >= maxPages) capped = true;
  }
  return { rows, next, capped: stopped ? false : capped, stopped, pages };
}

function fillTimeParts(ms: number, timeZone: string): Intl.DateTimeFormatPart[] {
  const base: Intl.DateTimeFormatOptions = {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  };
  try {
    return new Intl.DateTimeFormat('en-GB', { ...base, timeZoneName: 'shortOffset' }).formatToParts(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...base, timeZoneName: 'short' }).formatToParts(new Date(ms));
  }
}

/**
 * Local date and time plus a numeric zone offset, so the row does not depend on the UI language.
 * `full` keeps the year and seconds. `compact` drops seconds, and drops the year only when `ms`
 * falls in the same calendar year as `now` in that timezone.
 */
export function fmtFillTime(ms: number, timeZone: string, mode: 'full' | 'compact' = 'full', now = Date.now()): string {
  if (!Number.isFinite(ms)) return '—';
  const parts = fillTimeParts(ms, timeZone);
  const g = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
  const tz = g('timeZoneName').replace(/\s+/g, '');
  const sameYear = g('year') !== '' && g('year') === (fillTimeParts(now, timeZone).find((p) => p.type === 'year')?.value ?? '');
  const clock = mode === 'compact'
    ? `${sameYear ? '' : g('year') + '-'}${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`
    : `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}:${g('second')}`;
  return tz ? `${clock} ${tz}` : clock;
}
