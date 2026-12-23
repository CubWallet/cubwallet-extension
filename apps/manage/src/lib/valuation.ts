import { chain } from './chain';
import { lookupAsset, type BalanceRow } from './data';
import { fiatValue, formatFiatFixed, pickBtsFiat, tickerMid, type TickerQuote } from '../../../../src/lib/prices';

export type Fiat = 'CNY' | 'USD';

export const MANAGE_CURRENCY_KEY = 'bts-manage-currency';

export function readStoredCurrency(): Fiat {
  try {
    return localStorage.getItem(MANAGE_CURRENCY_KEY) === 'CNY' ? 'CNY' : 'USD';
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

export async function loadFiatPrices(balances: BalanceRow[], currency: Fiat): Promise<{ currency: Fiat; total: number | null; rows: PricedBalance[] }> {
  const quotes = currency === 'CNY' ? ['CNY', 'HONEST.CNY'] : ['HONEST.USD', 'USD'];
  const quote = await quoteAsset(quotes);
  let btsFiat: number | null = null;
  if (quote) {
    const ticker = await chain.db<TickerQuote>('get_ticker', quote.symbol, 'BTS').catch(() => null);
    btsFiat = pickBtsFiat([saneMid(ticker)]);
  }
  const priced: PricedBalance[] = [];
  for (const b of balances) {
    const units = Number(b.amount) / 10 ** b.precision;
    if (quote && (b.symbol === quote.symbol || b.symbol === currency) && Number.isFinite(units)) {
      priced.push({ ...b, units, fiat: units, share: 0 });
      continue;
    }
    let btsPer = b.id === '1.3.0' ? 1 : null;
    if (b.id !== '1.3.0') {
      const ticker = await chain.db<TickerQuote>('get_ticker', 'BTS', b.symbol).catch(() => null);
      // get_ticker('BTS', asset).latest is BTS per 1 unit of the asset.
      btsPer = saneMid(ticker);
      if (btsPer == null && quote) {
        const direct = await chain.db<TickerQuote>('get_ticker', quote.symbol, b.symbol).catch(() => null);
        const fiatMid = saneMid(direct);
        if (fiatMid && Number.isFinite(units)) {
          priced.push({ ...b, units, fiat: units * fiatMid, share: 0 });
          continue;
        }
      }
    }
    priced.push({ ...b, units, fiat: fiatValue(units, btsPer, btsFiat), share: 0 });
  }
  const total = priced.reduce((s, r) => s + (r.fiat ?? 0), 0);
  const any = priced.some((r) => r.fiat != null);
  for (const row of priced) row.share = any && total > 0 && row.fiat != null ? row.fiat / total : 0;
  priced.sort((a, b) => (b.fiat ?? -1) - (a.fiat ?? -1) || b.units - a.units);
  return { currency, total: any ? total : null, rows: priced };
}

export function formatMoney(value: number | null, currency: Fiat): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return formatFiatFixed(value, currency).replace(/^≈\s*/, '');
}
