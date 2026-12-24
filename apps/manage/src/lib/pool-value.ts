/**
 * V2 LP share valuation from underlying asset A / B reserves.
 * When only one side has a fiat price, double that side (AMM 50/50).
 */
import { formatAmount } from '../../../../src/lib/amount';
import { chain } from './chain';
import type { AssetRef, PoolShareRow } from './data';
import { loadFiatPrices, type Fiat } from './valuation';

/** Convert pool shares into the underlying A/B amounts using current reserves. */
export function poolShareUnderlying(input: {
  shares: bigint;
  supply: bigint;
  balanceA: bigint;
  balanceB: bigint;
}): { amountA: bigint; amountB: bigint } {
  if (input.shares <= 0n || input.supply <= 0n) return { amountA: 0n, amountB: 0n };
  return {
    amountA: (input.balanceA * input.shares) / input.supply,
    amountB: (input.balanceB * input.shares) / input.supply,
  };
}

export interface PoolShareValuation {
  poolId: string;
  share: AssetRef;
  shares: string;
  assetA: AssetRef;
  assetB: AssetRef;
  amountA: string;
  amountB: string;
  fiatA: number | null;
  fiatB: number | null;
  fiat: number | null;
  estimatedFromOneSide: boolean;
}

export function combineLpFiat(input: {
  fiatA: number | null;
  fiatB: number | null;
  amountA: bigint;
  amountB: bigint;
}): { fiat: number | null; estimatedFromOneSide: boolean } {
  const pricedA = input.amountA > 0n ? input.fiatA : (input.amountA === 0n ? 0 : null);
  const pricedB = input.amountB > 0n ? input.fiatB : (input.amountB === 0n ? 0 : null);
  if (pricedA != null && pricedB != null) return { fiat: pricedA + pricedB, estimatedFromOneSide: false };
  if (pricedA != null && input.amountB > 0n) return { fiat: pricedA * 2, estimatedFromOneSide: true };
  if (pricedB != null && input.amountA > 0n) return { fiat: pricedB * 2, estimatedFromOneSide: true };
  if (pricedA != null) return { fiat: pricedA, estimatedFromOneSide: false };
  if (pricedB != null) return { fiat: pricedB, estimatedFromOneSide: false };
  return { fiat: null, estimatedFromOneSide: false };
}

export function formatPoolShareAmounts(row: Pick<PoolShareValuation, 'amountA' | 'amountB' | 'assetA' | 'assetB'>): string {
  return `${formatAmount(row.amountA, row.assetA.precision)} ${row.assetA.symbol} + ${formatAmount(row.amountB, row.assetB.precision)} ${row.assetB.symbol}`;
}

async function shareSupplies(shareIds: string[]): Promise<Map<string, bigint>> {
  const uniq = [...new Set(shareIds.filter((id) => /^1\.3\.\d+$/.test(id)))];
  const out = new Map<string, bigint>();
  if (!uniq.length) return out;
  const assets = await chain.db<Array<Record<string, unknown> | null>>('get_assets', uniq);
  const dynIds = (assets || []).map((a) => String(a?.dynamic_asset_data_id ?? '')).filter(Boolean);
  const dyns = dynIds.length ? await chain.db<Array<Record<string, unknown> | null>>('get_objects', dynIds) : [];
  (assets || []).forEach((asset) => {
    if (!asset?.id) return;
    const dynId = String(asset.dynamic_asset_data_id ?? '');
    const dynIndex = dynIds.indexOf(dynId);
    const dyn = dynIndex >= 0 ? dyns[dynIndex] : null;
    out.set(String(asset.id), BigInt(String(dyn?.current_supply ?? 0)));
  });
  return out;
}

export async function loadPoolShareValuations(pools: PoolShareRow[], currency: Fiat): Promise<PoolShareValuation[]> {
  if (!pools.length) return [];
  const objs = await chain.db<Array<Record<string, unknown> | null>>('get_objects', pools.map((p) => p.poolId));
  const supplies = await shareSupplies(pools.map((p) => p.share.id));
  const converted = pools.map((pool, i) => {
    const obj = objs?.[i];
    const amounts = poolShareUnderlying({
      shares: BigInt(pool.shares || '0'),
      supply: supplies.get(pool.share.id) ?? 0n,
      balanceA: BigInt(String(obj?.balance_a ?? 0)),
      balanceB: BigInt(String(obj?.balance_b ?? 0)),
    });
    return { pool, amounts };
  });
  const priceRows = converted.flatMap(({ pool, amounts }) => ([
    { ...pool.assetA, amount: amounts.amountA.toString() },
    { ...pool.assetB, amount: amounts.amountB.toString() },
  ]));
  const priced = await loadFiatPrices(priceRows.filter((r) => r.amount !== '0'), currency).catch(() => null);
  const fiatByKey = new Map<string, number | null>();
  for (const row of priced?.rows ?? []) fiatByKey.set(`${row.id}:${row.amount}`, row.fiat);
  return converted.map(({ pool, amounts }) => {
    const fiatA = amounts.amountA === 0n ? 0 : (fiatByKey.get(`${pool.assetA.id}:${amounts.amountA.toString()}`) ?? null);
    const fiatB = amounts.amountB === 0n ? 0 : (fiatByKey.get(`${pool.assetB.id}:${amounts.amountB.toString()}`) ?? null);
    const combined = combineLpFiat({ fiatA, fiatB, amountA: amounts.amountA, amountB: amounts.amountB });
    return {
      poolId: pool.poolId,
      share: pool.share,
      shares: pool.shares,
      assetA: pool.assetA,
      assetB: pool.assetB,
      amountA: amounts.amountA.toString(),
      amountB: amounts.amountB.toString(),
      fiatA,
      fiatB,
      fiat: combined.fiat,
      estimatedFromOneSide: combined.estimatedFromOneSide,
    };
  });
}

export function poolFiatTotal(rows: PoolShareValuation[]): number {
  return rows.reduce((sum, row) => sum + (row.fiat ?? 0), 0);
}
