import { chain } from './chain';
import { lookupAsset, type BalanceRow } from './data';
import { fetchBtsUsdPrice } from '../../../../src/lib/bts-usd';
import { fiatValue, formatFiatFixed, pickBtsFiat, tickerMid, type TickerQuote } from '../../../../src/lib/prices';

export type Fiat = 'CNY' | 'USD' | 'EUR';

export const MANAGE_CURRENCY_KEY = 'bts-manage-currency';
export const TICKER_TTL_MS = 7000;
export const TICKER_CONCURRENCY = 4;

export function readStoredCurrency(): Fiat {
  try {
    const stored = localStorage.getItem(MANAGE_CURRENCY_KEY);
    return stored === 'CNY' || stored === 'EUR' ? stored : 'USD';
  } catch {
    return 'USD';
  }
}

export function persistCurrency(currency: Fiat) {
  try { localStorage.setItem(MANAGE_CURRENCY_KEY, currency); } catch { /* ignore quota / private mode */ }
}

export interface PricedBalance extends BalanceRow {
  units: number;
  fiat: number | null;
  share: number;
}

export function fiatQuoteSymbols(currency: Fiat): string[] {
  if (currency === 'CNY') return ['HONEST.CNY', 'CNY'];
  if (currency === 'EUR') return ['EUR'];
  return ['HONEST.USD', 'USD'];
}

function saneMid(t: TickerQuote | null): number | null {
  const mid = tickerMid(t);
  if (mid == null || !(mid > 0) || mid > 1e8 || mid < 1e-12) return null;
  return mid;
}

async function quoteAsset(symbols: string[]) {
  for (const symbol of symbols) {
    const hit = await lookupAsset(symbol).catch(() => null);
    if (hit) return hit;
  }
  return null;
}

type TickerCacheEntry = { at: number; value: TickerQuote | null };
const tickerCache = new Map<string, TickerCacheEntry>();
const tickerInflight = new Map<string, Promise<TickerQuote | null>>();

let usdUnitCache: { at: number; value: number | null } | null = null;
let usdUnitInflight: Promise<number | null> | null = null;

export function resetTickerCache() {
  tickerCache.clear();
  tickerInflight.clear();
  usdUnitCache = null;
  usdUnitInflight = null;
}

async function loadUsdUnit(): Promise<number | null> {
  const now = Date.now();
  if (usdUnitCache && now - usdUnitCache.at < TICKER_TTL_MS) return usdUnitCache.value;
  if (usdUnitInflight) return usdUnitInflight;
  const job = fetchBtsUsdPrice((method, ...params) => chain.db(method, ...params)).catch(() => null).then((value) => {
    usdUnitCache = { at: Date.now(), value };
    return value;
  }).finally(() => { usdUnitInflight = null; });
  usdUnitInflight = job;
  return job;
}

export async function cachedTicker(base: string, quote: string): Promise<TickerQuote | null> {
  const key = `${base}|${quote}`;
  const now = Date.now();
  const hit = tickerCache.get(key);
  if (hit && now - hit.at < TICKER_TTL_MS) return hit.value;
  const pending = tickerInflight.get(key);
  if (pending) return pending;
  const job = chain.db<TickerQuote>('get_ticker', base, quote).then((value) => {
    tickerCache.set(key, { at: Date.now(), value: value ?? null });
    return value ?? null;
  }).catch(() => {
    tickerCache.set(key, { at: Date.now(), value: null });
    return null;
  }).finally(() => { tickerInflight.delete(key); });
  tickerInflight.set(key, job);
  return job;
}

export async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (!items.length) return [];
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function loadBtsFiatUnit(currency: Fiat): Promise<number | null> {
  if (currency === 'USD') return loadUsdUnit();
  const quote = await quoteAsset(fiatQuoteSymbols(currency));
  if (!quote) return null;
  const ticker = await cachedTicker(quote.symbol, 'BTS');
  return pickBtsFiat([saneMid(ticker)]);
}

export async function ticketFiatFromLocked(lockedRaw: string, currency: Fiat): Promise<number | null> {
  const locked = BigInt(lockedRaw || '0');
  if (locked <= 0n) return null;
  const unit = await loadBtsFiatUnit(currency);
  if (unit == null) return null;
  return (Number(locked) / 1e5) * unit;
}

export async function loadFiatPrices(balances: BalanceRow[], currency: Fiat): Promise<{ currency: Fiat; total: number | null; rows: PricedBalance[] }> {
  const quote = await quoteAsset(fiatQuoteSymbols(currency));
  let btsFiat: number | null = null;
  if (currency === 'USD') {
    btsFiat = await loadUsdUnit();
  } else if (quote) {
    const ticker = await cachedTicker(quote.symbol, 'BTS');
    btsFiat = pickBtsFiat([saneMid(ticker)]);
  }
  const priced = await mapPool(balances, TICKER_CONCURRENCY, async (b) => {
    const units = Number(b.amount) / 10 ** b.precision;
    if (!(units > 0)) {
      return { ...b, units: Number.isFinite(units) ? units : 0, fiat: 0, share: 0 } satisfies PricedBalance;
    }
    if (quote && b.symbol === quote.symbol && Number.isFinite(units)) {
      return { ...b, units, fiat: units, share: 0 } satisfies PricedBalance;
    }
    let btsPer = b.id === '1.3.0' ? 1 : null;
    if (b.id !== '1.3.0') {
      const ticker = await cachedTicker('BTS', b.symbol);
      // get_ticker('BTS', asset).latest is BTS per 1 unit of the asset.
      btsPer = saneMid(ticker);
      if (btsPer == null && quote) {
        const direct = await cachedTicker(quote.symbol, b.symbol);
        const fiatMid = saneMid(direct);
        if (fiatMid && Number.isFinite(units)) {
          return { ...b, units, fiat: units * fiatMid, share: 0 } satisfies PricedBalance;
        }
      }
    }
    return { ...b, units, fiat: fiatValue(units, btsPer, btsFiat), share: 0 } satisfies PricedBalance;
  });
  const total = priced.reduce((s, r) => s + (r.fiat ?? 0), 0);
  const any = priced.some((r) => r.fiat != null);
  for (const row of priced) row.share = any && total > 0 && row.fiat != null ? row.fiat / total : 0;
  priced.sort((a, b) => (b.fiat ?? -1) - (a.fiat ?? -1) || b.units - a.units);
  return { currency, total: any ? total : null, rows: priced };
}

export function formatMoney(value: number | null, currency: Fiat): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const sym = currency === 'CNY' ? '¥' : currency === 'EUR' ? '€' : '$';
  if (value < 0) {
    const abs = Math.abs(value);
    if (abs > 0 && abs < 0.01) return `-<${sym}0.01`;
    const text = formatFiatFixed(abs, currency).replace(/^≈\s*/, '');
    return `-${text}`;
  }
  if (value > 0 && value < 0.01) return `<${sym}0.01`;
  return formatFiatFixed(value, currency).replace(/^≈\s*/, '');
}
