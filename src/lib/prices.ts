import type { Currency } from './settings';
import { formatAmount } from './amount';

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

export type FiatCurrency = 'CNY' | 'USD' | 'EUR';

export const FIAT_CURRENCIES: readonly FiatCurrency[] = ['CNY', 'USD', 'EUR'];

export function isFiatCurrency(currency: string): currency is FiatCurrency {
  return currency === 'CNY' || currency === 'USD' || currency === 'EUR';
}

/** Markets used to price BTS in each display currency. USD valuation prefers HONEST.USD as a price source. */
export const FIAT_SYMBOLS: Record<FiatCurrency, string[]> = {
  CNY: ['CNY', 'HONEST.CNY'],
  USD: ['HONEST.USD', 'USD'],
  EUR: ['EUR'],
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

/** Invert a ticker mid that was quoted in the opposite direction. */
export function invertPrice(p: number | null): number | null {
  if (p == null || !(p > 0) || !Number.isFinite(p)) return null;
  return 1 / p;
}

/** Always two decimal places (asset picker / asset detail). */
export function formatFiatFixed(value: number, currency: FiatCurrency): string {
  const sym = currency === 'CNY' ? '¥' : currency === 'EUR' ? '€' : '$';
  // Manual formatting: SES lockdown can ignore toLocaleString fraction-digit options.
  if (!Number.isFinite(value)) return `≈ ${sym}0.00`;
  const sign = value < 0 ? '-' : '';
  const cents = Math.round(Math.abs(value) * 100);
  const int = Math.floor(cents / 100);
  const frac = String(cents % 100).padStart(2, '0');
  const intFmt = String(int).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `≈ ${sym}${sign}${intFmt}.${frac}`;
}

/** Always two decimal places (balances, pickers, swap, asset detail). */
export function formatFiatApprox(value: number, currency: FiatCurrency): string {
  return formatFiatFixed(value, currency);
}

/** Sum display-unit balances into fiat using per-asset unit prices. Returns null if nothing priced. */
export function totalFiatValue(
  balances: Array<{ asset_id: string; amount: string; precision: number }>,
  prices: Record<string, { USD?: number | null; CNY?: number | null; EUR?: number | null }>,
  currency: FiatCurrency,
): number | null {
  let sum = 0;
  let any = false;
  for (const b of balances) {
    const per = prices[b.asset_id]?.[currency];
    const amt = Number(b.amount) / 10 ** b.precision;
    if (per != null && Number.isFinite(per) && Number.isFinite(amt)) {
      sum += amt * per;
      any = true;
    }
  }
  return any ? sum : null;
}

/**
 * Account-list total in the wallet's display currency.
 * `none` and a book with no quote both return null (the UI shows an em dash).
 * BTS uses per-asset BTS prices; the core asset is 1 BTS.
 */
export function totalDisplayValue(
  balances: Array<{ asset_id: string; amount: string; precision: number }>,
  prices: Record<string, { USD?: number | null; CNY?: number | null; EUR?: number | null; bts?: number | null }>,
  currency: Currency,
): number | null {
  if (currency === 'none') return null;
  if (isFiatCurrency(currency)) return totalFiatValue(balances, prices, currency);
  let sum = 0;
  let any = false;
  for (const b of balances) {
    const amt = Number(b.amount) / 10 ** b.precision;
    if (!Number.isFinite(amt)) continue;
    const per = b.asset_id === '1.3.0' ? 1 : prices[b.asset_id]?.bts;
    if (per != null && Number.isFinite(per)) {
      sum += amt * per;
      any = true;
    }
  }
  return any ? sum : null;
}

/** Em dash when there is nothing to show; otherwise the same fiat / BTS formatting as the home screen. */
export function formatDisplayTotal(amount: number | null, currency: Currency): string {
  if (currency === 'none' || amount == null || !Number.isFinite(amount)) return '—';
  if (currency === 'BTS') return `≈ ${formatAmount(String(Math.round(amount * 1e5)), 5)} BTS`;
  return formatFiatFixed(amount, currency);
}
