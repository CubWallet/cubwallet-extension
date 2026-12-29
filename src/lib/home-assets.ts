import type { BalanceView } from './messages';

export type AssetPrice = { bts: number | null; CNY: number | null; USD: number | null; EUR?: number | null };
export type AssetPriceMap = Record<string, AssetPrice>;

/** Dust threshold in CNY. USD uses an equivalent small-value cutoff. */
export const SMALL_ASSET_CNY = 1;
export const SMALL_ASSET_USD = 0.15;

function amountOf(b: BalanceView): number | null {
  const amt = Number(b.amount) / 10 ** b.precision;
  return Number.isFinite(amt) ? amt : null;
}

/** Fiat (or BTS) value used for sorting. Prefers CNY, then USD, then BTS. */
export function assetSortValue(b: BalanceView, prices: AssetPriceMap | null): number | null {
  const amt = amountOf(b);
  if (amt == null) return null;
  if (b.asset_id === '1.3.0' && prices?.[b.asset_id]?.CNY != null) return amt * prices[b.asset_id]!.CNY!;
  const p = prices?.[b.asset_id];
  if (p?.CNY != null) return amt * p.CNY;
  if (p?.USD != null) return amt * p.USD;
  if (b.asset_id === '1.3.0') return amt;
  if (p?.bts != null) return amt * p.bts;
  return null;
}

function smallThreshold(prices: AssetPriceMap | null, assetId: string): { unit: 'CNY' | 'USD'; max: number } | null {
  const p = prices?.[assetId];
  if (p?.CNY != null) return { unit: 'CNY', max: SMALL_ASSET_CNY };
  if (p?.USD != null) return { unit: 'USD', max: SMALL_ASSET_USD };
  return null;
}

/** Non-zero, non-BTS holdings whose fiat value is below the dust threshold. */
export function isSmallHomeAsset(b: BalanceView, prices: AssetPriceMap | null): boolean {
  if (b.asset_id === '1.3.0') return false;
  try { if (BigInt(b.amount) === 0n) return false; } catch { if (b.amount === '0') return false; }
  const amt = amountOf(b);
  if (amt == null || amt <= 0) return false;
  const th = smallThreshold(prices, b.asset_id);
  if (!th) return false;
  const per = prices?.[b.asset_id]?.[th.unit];
  if (per == null) return false;
  return amt * per < th.max;
}

/** BTS stays first; remaining rows sort by fiat value desc, then symbol. */
export function sortHomeTokenRows(rows: readonly BalanceView[], prices: AssetPriceMap | null): BalanceView[] {
  return rows.slice().sort((a, b) => {
    if (a.asset_id === '1.3.0' && b.asset_id !== '1.3.0') return -1;
    if (b.asset_id === '1.3.0' && a.asset_id !== '1.3.0') return 1;
    const va = assetSortValue(a, prices);
    const vb = assetSortValue(b, prices);
    if (va != null && vb != null && va !== vb) return vb - va;
    if (va != null && vb == null) return -1;
    if (vb != null && va == null) return 1;
    return a.symbol.localeCompare(b.symbol);
  });
}

export function splitSmallHomeAssets(
  rows: readonly BalanceView[],
  prices: AssetPriceMap | null,
): { main: BalanceView[]; small: BalanceView[] } {
  const sorted = sortHomeTokenRows(rows, prices);
  const main: BalanceView[] = [];
  const small: BalanceView[] = [];
  for (const row of sorted) (isSmallHomeAsset(row, prices) ? small : main).push(row);
  return { main, small };
}
