/** Pure market helpers (unit tested in test/trade.test.ts). */
import { biError, plainAmount } from '../../../../src/lib/amount';

/** Graphene signed 64-bit amounts must stay below 2^63. */
export const INT64_LIMIT = 1n << 63n;

export interface Candle { t: number; open: number; high: number; low: number; close: number; volume: number }
export interface Timeframe { key: '1H' | '1D' | '1W' | '1M'; bucket: number; span: number; group: number }

/** Chain buckets available on public nodes: 15, 60, 300, 3600, 86400 s. `group` merges buckets for display. */
export const TIMEFRAMES: Timeframe[] = [
  { key: '1H', bucket: 60, span: 3600, group: 1 },
  { key: '1D', bucket: 300, span: 86400, group: 3 },
  { key: '1W', bucket: 3600, span: 7 * 86400, group: 1 },
  { key: '1M', bucket: 3600, span: 30 * 86400, group: 4 },
];

/** Chain time string (UTC, no zone, seconds precision). */
export const toChainTime = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19);
export const fromChainTime = (s: string) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z');

export interface Bucket {
  key: { base: string; quote: string; seconds: number; open: string };
  high_base: string | number; high_quote: string | number; low_base: string | number; low_quote: string | number;
  open_base: string | number; open_quote: string | number; close_base: string | number; close_quote: string | number;
  base_volume: string | number; quote_volume: string | number;
}

/**
 * Convert a chain bucket to a candle priced as `token` in `quote` asset units.
 * The bucket's base is the lower asset id; high/low are taken as max/min of the four converted prices
 * so the result is correct whichever side the token is on.
 */
export function bucketToCandle(b: Bucket, tokenId: string, precision: Record<string, number>): Candle | null {
  const tokenIsQuote = b.key.quote === tokenId;
  if (!tokenIsQuote && b.key.base !== tokenId) return null;
  const pb = precision[b.key.base] ?? 0, pq = precision[b.key.quote] ?? 0;
  const px = (base: string | number, quote: string | number): number => {
    const vb = Number(base) / 10 ** pb, vq = Number(quote) / 10 ** pq;
    if (!(vb > 0) || !(vq > 0)) return NaN;
    return tokenIsQuote ? vb / vq : vq / vb;
  };
  const o = px(b.open_base, b.open_quote), c = px(b.close_base, b.close_quote);
  const h = px(b.high_base, b.high_quote), l = px(b.low_base, b.low_quote);
  const all = [o, c, h, l].filter((x) => Number.isFinite(x));
  if (!all.length) return null;
  const volume = Number(tokenIsQuote ? b.base_volume : b.quote_volume) / 10 ** (tokenIsQuote ? pb : pq);
  return {
    t: fromChainTime(b.key.open),
    open: Number.isFinite(o) ? o : all[0]!, close: Number.isFinite(c) ? c : all[all.length - 1]!,
    high: Math.max(...all), low: Math.min(...all), volume,
  };
}

/** Merge consecutive candles into groups of `n` aligned on `n * bucket` seconds. */
export function groupCandles(cs: Candle[], n: number, bucketSec: number): Candle[] {
  if (n <= 1) return cs;
  const size = n * bucketSec * 1000;
  const out: Candle[] = [];
  for (const c of cs) {
    const t = Math.floor(c.t / size) * size;
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.high = Math.max(last.high, c.high); last.low = Math.min(last.low, c.low);
      last.close = c.close; last.volume += c.volume;
    } else out.push({ ...c, t });
  }
  return out;
}

export interface BookRow { price: number; amount: number; total: number; cum: number }
/** get_order_book(quote, token) rows → numbers with cumulative token amount (for depth bars). */
export function bookSide(rows: { price: string; quote: string; base: string }[]): BookRow[] {
  let cum = 0;
  return rows.map((r) => {
    const amount = Number(r.quote);
    cum += amount;
    return { price: Number(r.price), amount, total: Number(r.base), cum };
  });
}

/** Visible levels on each side of the trade order book. */
export const BOOK_VISIBLE_LEVELS = 12;
export type BookSideName = 'asks' | 'bids';
export interface BookClickFill { price: number; amount: string }

/** Round a book size to the base asset precision so later sums stay free of float tails. */
function bookAmountRaw(amount: number, precision: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n;
  const p = Math.max(0, Math.min(12, Math.floor(precision)));
  return BigInt(Math.round(amount * 10 ** p));
}

/** Token amount text for the limit form: asset precision, no float tails, no trailing zeros. */
export function formatBookAmount(amount: number, precision: number): string {
  const raw = bookAmountRaw(amount, precision);
  return raw > 0n ? plainAmount(raw, Math.max(0, Math.min(12, Math.floor(precision)))) : '';
}

/**
 * Visible book rows. Asks are reversed so the highest price is on top and 卖1 sits next to the mid.
 * Bids stay best-first so 买1 sits next to the mid.
 */
export function displayedBookRows(rows: BookRow[], side: BookSideName, limit = BOOK_VISIBLE_LEVELS): BookRow[] {
  const vis = rows.slice(0, limit);
  return side === 'asks' ? vis.reverse() : vis;
}

/** 1-based 卖N / 买N for a displayed row (`displayIndex` 0 is the top row of that side). */
export function displayedBookLevel(side: BookSideName, displayIndex: number, visibleCount: number): number {
  if (visibleCount <= 0 || displayIndex < 0 || displayIndex >= visibleCount) return 0;
  return side === 'asks' ? visibleCount - displayIndex : displayIndex + 1;
}

/**
 * Limit-order fill for clicking 卖N / 买N.
 * `rows` must be best-first (`bookSide` / `get_order_book` order): asks low→high price, bids high→low.
 * Level 1 is 卖1/买1. Amount is the cumulative base size of levels 1 through N, formatted to `precision`.
 */
export function bookClickFill(rows: BookRow[], level: number, precision: number): BookClickFill | null {
  if (!Number.isInteger(level) || level < 1 || level > rows.length) return null;
  const row = rows[level - 1];
  if (!row || !(row.price > 0)) return null;
  const p = Math.max(0, Math.min(12, Math.floor(precision)));
  let raw = 0n;
  for (let i = 0; i < level; i++) {
    const r = rows[i];
    if (!r) return null;
    raw += bookAmountRaw(r.amount, p);
  }
  if (raw <= 0n) return null;
  return { price: row.price, amount: plainAmount(raw, p) };
}

export function spread(bid: number | undefined, ask: number | undefined): { abs: number; pct: number } | null {
  if (!bid || !ask || !(ask > 0)) return null;
  return { abs: ask - bid, pct: ((ask - bid) / ask) * 100 };
}

/** Pick the BTS/USD price from preferred markets (first positive). */
export const firstPositive = (xs: Array<number | null | undefined>): number | null => {
  for (const x of xs) if (typeof x === 'number' && Number.isFinite(x) && x > 0) return x;
  return null;
};

/** Human formatting with a sensible number of significant digits for prices. */
export function fmtPrice(v: number | null | undefined, maxSig = 6): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (a >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  const digits = Math.min(12, Math.max(2, maxSig - 1 - Math.floor(Math.log10(a))));
  return v.toFixed(digits).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

/** Fixed number of decimals for a column of prices so the digits line up: ~5 significant digits on the
 *  smallest price, at least `min`, at most `max`. */
export function priceDecimals(values: number[], sig = 5, min = 0, max = 10): number {
  const pos = values.filter((v) => Number.isFinite(v) && v > 0);
  if (!pos.length) return Math.max(min, 2);
  const ref = Math.min(...pos);
  return Math.min(max, Math.max(min, sig - 1 - Math.floor(Math.log10(ref))));
}

/** Fixed decimals for a column of amounts: by the largest value, never beyond the asset precision. */
export function amountDecimals(values: number[], precision = 8): number {
  const pos = values.filter((v) => Number.isFinite(v) && v > 0);
  const top = pos.length ? Math.max(...pos) : 0;
  const d = top >= 1e5 ? 0 : top >= 100 ? 2 : top >= 1 ? 4 : 6;
  return Math.max(0, Math.min(precision, d));
}

/** Fixed-decimals with thousands separators (for aligned, tabular columns). */
export function fmtFixed(v: number | null | undefined, decimals: number): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const unit = 10 ** -decimals;
  if (v > 0 && v < unit / 2) return '<' + unit.toFixed(decimals); // a non-zero amount never shows as 0
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Trade time: HH:mm:ss for today, MM-DD HH:mm for older trades. */
export function fmtTradeTime(ms: number, now = Date.now()): string {
  const d = new Date(ms), n = new Date(now);
  const p2 = (x: number) => String(x).padStart(2, '0');
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  if (sameDay) return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  const md = `${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  return d.getFullYear() === n.getFullYear() ? `${md} ${p2(d.getHours())}:${p2(d.getMinutes())}` : `${d.getFullYear()}-${md}`;
}

export function fmtCompact(v: number | null | undefined, prefix = ''): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const s = a >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : a >= 1 ? v.toFixed(2) : fmtPrice(v, 3);
  return prefix + s;
}

export const fmtUsd = (v: number | null | undefined): string => {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v < 0) return '-' + fmtUsd(-v);
  return v >= 1 || v === 0 ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '$' + fmtPrice(v, 4);
};
export const fmtPct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);

function assertLimitRaw(sell: bigint, receive: bigint): void {
  if (sell <= 0n || receive <= 0n) throw biError('卖出或获得数量必须大于 0', 'Sell and receive amounts must be greater than 0');
  if (sell >= INT64_LIMIT || receive >= INT64_LIMIT) throw biError('数量超出链上 64 位整数范围', 'Amount exceeds the chain 64-bit integer range');
}

/** Limit order amounts. Price = quote units per 1 token. Returns raw integer amounts for the op. */
export function limitOrderAmounts(side: 'buy' | 'sell', tokenRaw: bigint, price: string, tokenPrec: number, quotePrec: number): { sell: bigint; receive: bigint } {
  const t = price.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw biError('价格格式不正确', 'The price format is not valid');
  const [i, f = ''] = t.split('.') as [string, string?];
  const num = BigInt(i + f);
  if (num <= 0n || tokenRaw <= 0n) throw biError('数量和价格必须大于 0', 'Amount and price must be greater than 0');
  const den = 10n ** BigInt(f.length);
  // quote raw = token raw * price * 10^qp / 10^tp
  const quoteFloor = (tokenRaw * num * 10n ** BigInt(quotePrec)) / (den * 10n ** BigInt(tokenPrec));
  if (side === 'sell') {
    assertLimitRaw(tokenRaw, quoteFloor);
    return { sell: tokenRaw, receive: quoteFloor };
  }
  // buying: pay at most price × amount (round up so the order is not below the asked price)
  const n = tokenRaw * num * 10n ** BigInt(quotePrec), d = den * 10n ** BigInt(tokenPrec);
  const quoteCeil = (n + d - 1n) / d;
  assertLimitRaw(quoteCeil, tokenRaw);
  return { sell: quoteCeil, receive: tokenRaw };
}

/** Chain expiration string `days` from now (UTC). Permanent orders use the chain maximum. */
export const expirationIn = (days: number | 'forever', now = Date.now()) => (
  days === 'forever' ? '2106-02-07T06:28:15' : toChainTime(now + Math.max(1, Math.min(365, days)) * 86400_000)
);

/** Price of a limit order as quote per token, given the order's sell_price and which side is token. */
export function orderPrice(o: { sell_price: { base: { amount: string | number; asset_id: string }; quote: { amount: string | number; asset_id: string } } }, tokenId: string, precision: Record<string, number>): { side: 'buy' | 'sell'; price: number } {
  const b = o.sell_price.base, q = o.sell_price.quote;
  const vb = Number(b.amount) / 10 ** (precision[b.asset_id] ?? 0), vq = Number(q.amount) / 10 ** (precision[q.asset_id] ?? 0);
  return b.asset_id === tokenId ? { side: 'sell', price: vq / vb } : { side: 'buy', price: vb / vq };
}

/** Chart source rule: whichever of order-book history and pool-swap history has MORE candles in the range (no merging);
 *  ties go to the order book. */
export function pickDenser(book: Candle[], pool: Candle[]): { candles: Candle[]; source: 'book' | 'pool' } {
  return pool.length > book.length ? { candles: pool, source: 'pool' } : { candles: book, source: 'book' };
}
