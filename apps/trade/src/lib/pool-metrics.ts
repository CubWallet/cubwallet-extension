/**
 * Pool TVL, 24h volume, 24h fees and APR from chain reserves and pool statistics.
 * USD values use the bitUSD-derived BTS price. Missing inputs stay null.
 */
import type { PoolObject } from '../../../../src/lib/swap';
import type { PoolAssetView } from './pool-display';
import { tvlBtsOf } from './pool-display';

export interface PoolMarketMetrics {
  tvlUsd: number | null;
  volumeUsd: number | null;
  feesUsd: number | null;
  apr: number | null;
}

function raw(v: unknown): bigint {
  try { return BigInt(String(v ?? 0)); } catch { return 0n; }
}

function units(v: unknown, precision: number): number {
  const n = Number(raw(v));
  return Number.isFinite(n) ? n / 10 ** precision : 0;
}

export function priceBtsLookup(
  tokens: Array<{ id: string; symbol: string; priceBts: number | null }>,
): (id: string, symbol: string) => number | null {
  return (id, symbol) => {
    if (id === '1.3.0' || symbol === 'BTS') return 1;
    const tok = tokens.find((x) => x.id === id || x.symbol === symbol);
    return tok?.priceBts ?? null;
  };
}

export function assetUsdPrice(
  asset: PoolAssetView,
  btsUsd: number | null,
  priceBts: (id: string, symbol: string) => number | null,
): number | null {
  if (btsUsd == null || !(btsUsd > 0)) return null;
  if (asset.id === '1.3.0' || asset.symbol === 'BTS') return btsUsd;
  const px = priceBts(asset.id, asset.symbol);
  return px != null && px > 0 ? px * btsUsd : null;
}

function statsOf(pool: PoolObject): Record<string, unknown> | null {
  const st = pool.statistics;
  return st && typeof st === 'object' ? st : null;
}

function sumUsd(amountA: number, priceA: number | null, amountB: number, priceB: number | null): number | null {
  if (amountA === 0 && amountB === 0) return 0;
  const a = amountA > 0 ? (priceA != null ? amountA * priceA : null) : 0;
  const b = amountB > 0 ? (priceB != null ? amountB * priceB : null) : 0;
  if (a == null || b == null) return a ?? b;
  return a + b;
}

export function poolVolumeUsd(
  pool: PoolObject,
  assetA: PoolAssetView,
  assetB: PoolAssetView,
  priceA: number | null,
  priceB: number | null,
): number | null {
  const st = statsOf(pool);
  if (!st) return null;
  if (
    st._24h_exchange_a2b_amount_a == null
    && st._24h_exchange_a2b_amount_b == null
    && st._24h_exchange_b2a_amount_a == null
    && st._24h_exchange_b2a_amount_b == null
  ) return null;
  const amountA = units(st._24h_exchange_a2b_amount_a, assetA.precision) + units(st._24h_exchange_b2a_amount_a, assetA.precision);
  const amountB = units(st._24h_exchange_a2b_amount_b, assetB.precision) + units(st._24h_exchange_b2a_amount_b, assetB.precision);
  if (!(amountA > 0) && !(amountB > 0)) return null;
  const fiatA = priceA != null ? amountA * priceA : null;
  const fiatB = priceB != null ? amountB * priceB : null;
  if (fiatA != null && fiatB != null && fiatA > 0 && fiatB > 0) return (fiatA + fiatB) / 2;
  if (fiatA != null && fiatA > 0) return fiatA;
  if (fiatB != null && fiatB > 0) return fiatB;
  return null;
}

export function poolFeesUsd(
  pool: PoolObject,
  assetA: PoolAssetView,
  assetB: PoolAssetView,
  priceA: number | null,
  priceB: number | null,
  volumeUsd: number | null,
): number | null {
  const st = statsOf(pool);
  if (st && (st._24h_exchange_fee_a != null || st._24h_exchange_fee_b != null)) {
    const feeA = units(st._24h_exchange_fee_a, assetA.precision);
    const feeB = units(st._24h_exchange_fee_b, assetB.precision);
    const usd = sumUsd(feeA, priceA, feeB, priceB);
    if (usd != null) {
      // No 24h swaps: keep fees blank, matching volume, instead of showing $0.00.
      if (usd === 0 && volumeUsd == null) return null;
      return usd;
    }
  }
  if (volumeUsd != null && volumeUsd > 0 && Number.isFinite(pool.taker_fee_percent)) {
    return volumeUsd * (pool.taker_fee_percent / 10_000);
  }
  return null;
}

export function poolApr(feesUsd: number | null, tvlUsd: number | null): number | null {
  if (feesUsd == null || !(feesUsd > 0) || tvlUsd == null || !(tvlUsd > 0)) return null;
  const apr = (feesUsd * 365) / tvlUsd;
  return Number.isFinite(apr) ? apr : null;
}

export function formatPoolApr(apr: number | null): string {
  if (apr == null || !Number.isFinite(apr)) return '—';
  const pct = apr * 100;
  if (pct > 0 && pct < 0.01) return '<0.01%';
  return `${pct.toFixed(2)}%`;
}

export function poolMarketMetrics(
  pool: PoolObject,
  assetA: PoolAssetView,
  assetB: PoolAssetView,
  btsUsd: number | null,
  priceBts: (id: string, symbol: string) => number | null,
): PoolMarketMetrics {
  const tvlBts = tvlBtsOf(pool, assetA, assetB, priceBts);
  const tvlUsd = tvlBts != null && btsUsd != null && btsUsd > 0 ? tvlBts * btsUsd : null;
  const priceA = assetUsdPrice(assetA, btsUsd, priceBts);
  const priceB = assetUsdPrice(assetB, btsUsd, priceBts);
  const volumeUsd = poolVolumeUsd(pool, assetA, assetB, priceA, priceB);
  const feesUsd = poolFeesUsd(pool, assetA, assetB, priceA, priceB, volumeUsd);
  return { tvlUsd, volumeUsd, feesUsd, apr: poolApr(feesUsd, tvlUsd) };
}

export function sumKnown(values: Array<number | null>): number | null {
  const known = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (!known.length) return null;
  return known.reduce((a, b) => a + b, 0);
}
