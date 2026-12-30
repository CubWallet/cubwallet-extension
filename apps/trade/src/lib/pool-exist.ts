/**
 * Find existing pools for a pair. Duplicate creation only considers verified pools.
 */
import type { PoolObject } from '../../../../src/lib/swap';
import { poolFeeText, poolHref, sortPoolsForRoute, type PoolAssetView, type PoolView } from './pool-display';

export const POOL_EXISTS_ZH = '该流动池已存在';
export const POOL_EXISTS_EN = 'This liquidity pool already exists';
export const UNVERIFIED_SIMILAR_ZH = '已有未核实的同类池子，建议创建已核实版本';
export const UNVERIFIED_SIMILAR_EN = 'An unverified pool already exists for this pair and fee. Creating a verified pool is recommended.';

export function sameAssetPair(pool: { asset_a: string; asset_b: string }, assetA: string, assetB: string): boolean {
  if (!assetA || !assetB || assetA === assetB) return false;
  return (pool.asset_a === assetA && pool.asset_b === assetB) || (pool.asset_a === assetB && pool.asset_b === assetA);
}

export function poolsForPair<T extends { pool: PoolObject }>(rows: T[], assetA: string, assetB: string): T[] {
  return rows.filter((row) => sameAssetPair(row.pool, assetA, assetB));
}

export function poolsForPairFee<T extends { pool: PoolObject }>(rows: T[], assetA: string, assetB: string, fee: number): T[] {
  return poolsForPair(rows, assetA, assetB).filter((row) => row.pool.taker_fee_percent === fee);
}

export function poolsForPairFees<T extends { pool: PoolObject }>(
  rows: T[], assetA: string, assetB: string, fee: number, withdrawalFee: number,
): T[] {
  return poolsForPairFee(rows, assetA, assetB, fee).filter((row) => row.pool.withdrawal_fee_percent === withdrawalFee);
}

export function verifiedPoolsForPairFee(
  rows: PoolView[], assetA: string, assetB: string, fee: number, withdrawalFee = 0,
): PoolView[] {
  return poolsForPairFees(rows, assetA, assetB, fee, withdrawalFee).filter((row) => row.verify.verified);
}

export function unverifiedPoolsForPairFee(
  rows: PoolView[], assetA: string, assetB: string, fee: number, withdrawalFee = 0,
): PoolView[] {
  return poolsForPairFees(rows, assetA, assetB, fee, withdrawalFee).filter((row) => !row.verify.verified);
}

export function primaryPool(rows: PoolView[]): PoolView | null {
  return sortPoolsForRoute(rows)[0] ?? null;
}

export function poolDepositHref(view: PoolView, siblings: PoolView[] = [view]): string {
  const ordered = sortPoolsForRoute(siblings);
  const index = Math.max(1, ordered.findIndex((row) => row.pool.id === view.pool.id) + 1);
  return poolHref(
    view.assetA, view.assetB, view.pool.taker_fee_percent, index,
    view.pool.withdrawal_fee_percent > 0 ? view.pool.withdrawal_fee_percent : undefined,
  );
}

export interface OtherFeeTier {
  fee: number;
  label: string;
  verified: boolean;
  href: string;
}

function otherTierKey(fee: number, withdrawalFee: number): string {
  return `${fee}:${withdrawalFee}`;
}

export function otherFeeTiers(
  rows: PoolView[], assetA: string, assetB: string, currentFee: number, currentWithdrawal = 0,
): OtherFeeTier[] {
  const pair = poolsForPair(rows, assetA, assetB).filter((row) => (
    row.pool.taker_fee_percent !== currentFee || row.pool.withdrawal_fee_percent !== currentWithdrawal
  ));
  const keys = [...new Set(pair.map((row) => otherTierKey(row.pool.taker_fee_percent, row.pool.withdrawal_fee_percent)))]
    .sort((a, b) => {
      const [feeA, wdA] = a.split(':').map(Number);
      const [feeB, wdB] = b.split(':').map(Number);
      return (feeA! - feeB!) || (wdA! - wdB!);
    });
  return keys.map((key) => {
    const [fee, withdrawal] = key.split(':').map(Number) as [number, number];
    const same = pair.filter((row) => row.pool.taker_fee_percent === fee && row.pool.withdrawal_fee_percent === withdrawal);
    const verified = same.some((row) => row.verify.verified);
    const pick = primaryPool(verified ? same.filter((row) => row.verify.verified) : same)!;
    const feeLabel = poolFeeText(fee);
    const label = withdrawal ? `${feeLabel} · ${poolFeeText(withdrawal)}` : feeLabel;
    return {
      fee,
      label,
      verified,
      href: poolDepositHref(pick, same),
    };
  });
}

export function otherFeeHint(tier: OtherFeeTier, lang: 'zh' | 'en'): string {
  if (lang === 'en') return tier.verified ? `Verified ${tier.label} pool exists` : `Unverified ${tier.label} pool exists`;
  return tier.verified ? `已有 ${tier.label} 档（已核实）` : `已有 ${tier.label} 档（未核实）`;
}

export function duplicatePoolError(raw: unknown): boolean {
  const text = typeof raw === 'string' ? raw : raw instanceof Error ? `${raw.message} ${(raw as { en?: string }).en ?? ''}` : JSON.stringify(raw ?? '');
  return /该流动池已存在|流动池已存在|pool already exists|already exists.*pool|duplicate pool|pool.*duplicate/i.test(text);
}

export function mergePoolObjects(lists: PoolObject[][]): PoolObject[] {
  const out = new Map<string, PoolObject>();
  for (const list of lists) {
    for (const pool of list) if (pool?.id) out.set(pool.id, pool);
  }
  return [...out.values()];
}

export type { PoolAssetView };
