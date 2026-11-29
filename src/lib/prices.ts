/**
 * On-chain fiat valuation helpers. Prices come from database.get_ticker
 * (DEX / smartcoin / gateway markets). Pure parsing lives here so tests
 * don't need a node; the service worker fills tickers and caches ~60s.
 *
 * Convention (bitshares-core): get_ticker(base, quote).latest is the price
 * of `quote` denominated in `base` (base units per 1 quote). So
 * get_ticker('CNY','BTS').latest ≈ CNY per 1 BTS.
 */
export interface TickerQuote {
  latest?: string | number;
  lowest_ask?: string | number;
  highest_bid?: string | number;
  base_volume?: string | number;
  quote_volume?: string | number;
}

export const FIAT_SYMBOLS: Record<'CNY' | 'USD', string[]> = {
  CNY: ['CNY', 'HONEST.CNY'],
  USD: ['HONEST.USD', 'USD', 'XBTSX.USDT'],
};

export const PRICE_CACHE_MS = 60_000;

export function tickerMid(t: TickerQuote | null | undefined): number | null {
  if (!t) return null;
  const last = Number(t.latest);
  if (Number.isFinite(last) && last > 0) return last;
  const bid = Number(t.highest_bid);
  const ask = Number(t.lowest_ask);
  if (Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask > 0) return (bid + ask) / 2;
  if (Number.isFinite(bid) && bid > 0) return bid;
  if (Number.isFinite(ask) && ask > 0) return ask;
  return null;
}

/** BTS price in fiat, trying preferred markets in order (already quoted as fiat per 1 BTS). */
export function pickBtsFiat(mids: Array<number | null | undefined>): number | null {
  for (const p of mids) if (typeof p === 'number' && Number.isFinite(p) && p > 0) return p;
  return null;
}

/**
 * Value of `assetAmount` (display units) in fiat.
 * `btsPerAsset` is BTS per 1 unit of the asset (from get_ticker('BTS', asset)).
 * For BTS itself pass btsPerAsset = 1.
 */
export function fiatValue(assetAmount: number, btsPerAsset: number | null, btsFiat: number | null): number | null {
  if (btsPerAsset == null || btsFiat == null) return null;
  if (!(btsPerAsset > 0) || !(btsFiat > 0) || !Number.isFinite(assetAmount)) return null;
  return assetAmount * btsPerAsset * btsFiat;
}

export function formatFiatApprox(value: number, currency: 'USD' | 'CNY'): string {
  const sym = currency === 'CNY' ? '¥' : '$';
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  const n = value.toLocaleString(currency === 'CNY' ? 'zh-CN' : 'en-US', {
    minimumFractionDigits: Math.min(2, digits),
    maximumFractionDigits: digits,
  });
  return `≈ ${sym}${n}`;
}

/** Invert a ticker mid that was quoted in the opposite direction. */
export function invertPrice(p: number | null): number | null {
  if (p == null || !(p > 0) || !Number.isFinite(p)) return null;
  return 1 / p;
}

/** Always two decimal places (asset picker / asset detail). */
export function formatFiatFixed(value: number, currency: 'USD' | 'CNY'): string {
  const sym = currency === 'CNY' ? '¥' : '$';
  const n = value.toLocaleString(currency === 'CNY' ? 'zh-CN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `≈ ${sym}${n}`;
}
