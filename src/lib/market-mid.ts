/** Limit-order price helpers: market mid price with fallbacks, formatted for the price input. */
export type MidSource = 'book' | 'last' | 'pool';
export interface MarketMid { mid: number | null; bid: number | null; ask: number | null; last: number | null; pool: number | null; source: MidSource | null }

const pos = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

/** (best bid + best ask) / 2; if a side is empty, the last trade price, then the deepest pool price. */
export function marketMid(input: { bid?: unknown; ask?: unknown; last?: unknown; pool?: unknown }): MarketMid {
  const bid = pos(input.bid), ask = pos(input.ask), last = pos(input.last), pool = pos(input.pool);
  if (bid != null && ask != null) return { mid: (bid + ask) / 2, bid, ask, last, pool, source: 'book' };
  if (last != null) return { mid: last, bid, ask, last, pool, source: 'last' };
  if (pool != null) return { mid: pool, bid, ask, last, pool, source: 'pool' };
  return { mid: null, bid, ask, last, pool, source: null };
}

/**
 * Price text for the order form: the receive asset's decimals when that keeps ≥ 4 significant digits,
 * otherwise 6 significant digits (prices may be finer than the receive asset's precision).
 */
export function formatOrderPrice(v: number | null, receivePrecision: number): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '';
  const fixed = v.toFixed(Math.max(0, Math.min(12, receivePrecision)));
  const sig = fixed.replace('.', '').replace(/^0+/, '').length;
  let s = sig >= 4 ? fixed : v.toPrecision(6);
  if (s.includes('e')) s = v.toFixed(18).slice(0, 20);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Limit price marked up from the current market mid by `pct` percent. */
export function markupLimitPrice(mid: number, pct: number): number {
  return mid * (1 + pct / 100);
}

/** Short display (6 significant digits, no exponent). */
export function displayPrice(v: number | null): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1e6) return v.toFixed(0);
  const s = v.toPrecision(6);
  const out = s.includes('e') ? v.toFixed(10) : s;
  return out.includes('.') ? out.replace(/0+$/, '').replace(/\.$/, '') : out;
}
