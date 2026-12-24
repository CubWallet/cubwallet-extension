/**
 * Native V2 pool market metrics: empty-pool detection, TVL, 24h volume,
 * estimated APR, and multi-key sorting. Volume comes from on-chain
 * liquidity-pool statistics; missing or zero volume stays blank.
 */
import { combineLpFiat } from './pool-value';
import { loadFiatPrices, type Fiat } from './valuation';
import type { AssetRef, PoolChoice } from './data';

export type PoolSortKey = 'tvl' | 'volume' | 'apr' | 'fee';
export type PoolSortDir = 'asc' | 'desc';

export interface PoolStats24h {
  exchangeA2bAmountA: string;
  exchangeA2bAmountB: string;
  exchangeB2aAmountA: string;
  exchangeB2aAmountB: string;
}

export interface PoolMarketRow extends PoolChoice {
  tvl: number | null;
  tvlEstimatedFromOneSide: boolean;
  volume24h: number | null;
  volumeEstimatedFromOneSide: boolean;
  apr: number | null;
  statsAvailable: boolean;
}

export const POOL_APR_TOOLTIP_ZH = '基于过去 24h 链上池内兑换手续费年化估算';
export const POOL_APR_TOOLTIP_EN = 'Annualized from the last 24h of on-chain pool swap fees';
export const POOL_VOLUME_TOOLTIP_ZH = '过去 24h 链上池内兑换成交量，按当前估值折算';
export const POOL_VOLUME_TOOLTIP_EN = 'Last 24h on-chain pool swap volume, valued at current prices';
export const POOL_TVL_TOOLTIP_ZH = '双边储备按当前估值合计；仅一侧有价格时按 50/50 估算';
export const POOL_TVL_TOOLTIP_EN = 'Both reserves valued at current prices; one priced side is estimated 50/50';

function rawAmount(value: unknown): bigint {
  try { return BigInt(String(value ?? 0)); } catch { return 0n; }
}

export function isEmptyPool(pool: { balanceA?: string; balanceB?: string }): boolean {
  return rawAmount(pool.balanceA) === 0n && rawAmount(pool.balanceB) === 0n;
}

export function filterEmptyPools<T extends { balanceA?: string; balanceB?: string }>(pools: T[], hideEmpty: boolean): T[] {
  if (!hideEmpty) return pools;
  return pools.filter((p) => !isEmptyPool(p));
}

export function parsePoolStats24h(statistics: unknown): PoolStats24h | null {
  if (!statistics || typeof statistics !== 'object') return null;
  const st = statistics as Record<string, unknown>;
  if (
    st._24h_exchange_a2b_amount_a == null
    && st._24h_exchange_a2b_amount_b == null
    && st._24h_exchange_b2a_amount_a == null
    && st._24h_exchange_b2a_amount_b == null
  ) return null;
  return {
    exchangeA2bAmountA: String(st._24h_exchange_a2b_amount_a ?? 0),
    exchangeA2bAmountB: String(st._24h_exchange_a2b_amount_b ?? 0),
    exchangeB2aAmountA: String(st._24h_exchange_b2a_amount_a ?? 0),
    exchangeB2aAmountB: String(st._24h_exchange_b2a_amount_b ?? 0),
  };
}

export function poolMovedAmounts(stats: PoolStats24h): { amountA: bigint; amountB: bigint } {
  return {
    amountA: rawAmount(stats.exchangeA2bAmountA) + rawAmount(stats.exchangeB2aAmountA),
    amountB: rawAmount(stats.exchangeA2bAmountB) + rawAmount(stats.exchangeB2aAmountB),
  };
}

export function unitsOf(raw: string | bigint, precision: number): number {
  const n = Number(typeof raw === 'bigint' ? raw : rawAmount(raw));
  if (!Number.isFinite(n)) return 0;
  return n / 10 ** precision;
}

export function fiatFromUnits(units: number, unitPrice: number | null): number | null {
  if (!(units > 0)) return units === 0 ? 0 : null;
  if (unitPrice == null || !Number.isFinite(unitPrice) || unitPrice < 0) return null;
  return units * unitPrice;
}

/** TVL of both reserves. Empty reserves or two unpriced sides return null. */
export function poolReserveTvl(input: {
  balanceA: string;
  balanceB: string;
  precisionA: number;
  precisionB: number;
  unitPriceA: number | null;
  unitPriceB: number | null;
}): { tvl: number | null; estimatedFromOneSide: boolean } {
  const amountA = rawAmount(input.balanceA);
  const amountB = rawAmount(input.balanceB);
  if (amountA === 0n && amountB === 0n) return { tvl: null, estimatedFromOneSide: false };
  const fiatA = fiatFromUnits(unitsOf(amountA, input.precisionA), input.unitPriceA);
  const fiatB = fiatFromUnits(unitsOf(amountB, input.precisionB), input.unitPriceB);
  const combined = combineLpFiat({ fiatA, fiatB, amountA, amountB });
  return { tvl: combined.fiat, estimatedFromOneSide: combined.estimatedFromOneSide };
}

/**
 * 24h volume valued from both swap directions. Each swap moves both sides, so
 * two priced sides are averaged. Zero volume or missing stats return null.
 */
export function poolVolumeFiat(input: {
  stats: PoolStats24h | null;
  precisionA: number;
  precisionB: number;
  unitPriceA: number | null;
  unitPriceB: number | null;
}): { volume: number | null; estimatedFromOneSide: boolean } {
  if (!input.stats) return { volume: null, estimatedFromOneSide: false };
  const moved = poolMovedAmounts(input.stats);
  if (moved.amountA === 0n && moved.amountB === 0n) return { volume: null, estimatedFromOneSide: false };
  const fiatA = fiatFromUnits(unitsOf(moved.amountA, input.precisionA), input.unitPriceA);
  const fiatB = fiatFromUnits(unitsOf(moved.amountB, input.precisionB), input.unitPriceB);
  if (fiatA != null && fiatB != null) return { volume: (fiatA + fiatB) / 2, estimatedFromOneSide: false };
  if (fiatA != null) return { volume: fiatA, estimatedFromOneSide: true };
  if (fiatB != null) return { volume: fiatB, estimatedFromOneSide: true };
  return { volume: null, estimatedFromOneSide: false };
}

/** Pool taker fee is hundredths of a percent: 20 = 0.20%. */
export function poolFeeFraction(takerFeePercent: number | undefined): number | null {
  if (takerFeePercent == null || !Number.isFinite(takerFeePercent) || takerFeePercent < 0) return null;
  return takerFeePercent / 10_000;
}

/** Estimated APR = (24h volume × fee rate × 365) / TVL. Missing inputs stay null. */
export function estimatePoolApr(volume24h: number | null, tvl: number | null, takerFeePercent: number | undefined): number | null {
  const fee = poolFeeFraction(takerFeePercent);
  if (volume24h == null || !(volume24h > 0) || tvl == null || !(tvl > 0) || fee == null) return null;
  const apr = (volume24h * fee * 365) / tvl;
  return Number.isFinite(apr) ? apr : null;
}

export function formatPoolApr(apr: number | null): string {
  if (apr == null || !Number.isFinite(apr)) return '—';
  const pct = apr * 100;
  if (pct > 0 && pct < 0.01) return '<0.01%';
  return `${pct.toFixed(2)}%`;
}

function metricValue(row: PoolMarketRow, key: PoolSortKey): number | null {
  if (key === 'tvl') return row.tvl;
  if (key === 'volume') return row.volume24h;
  if (key === 'apr') return row.apr;
  const fee = row.takerFeePercent;
  return fee == null || !Number.isFinite(fee) ? null : fee;
}

export function sortPoolMarketRows(rows: PoolMarketRow[], key: PoolSortKey, dir: PoolSortDir = 'desc'): PoolMarketRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return rows.slice().sort((a, b) => {
    const av = metricValue(a, key);
    const bv = metricValue(b, key);
    if (av == null && bv == null) return a.id.localeCompare(b.id, undefined, { numeric: true });
    if (av == null) return 1;
    if (bv == null) return -1;
    if (av === bv) return a.id.localeCompare(b.id, undefined, { numeric: true });
    return av > bv ? sign : -sign;
  });
}

export function unitPriceMap(rows: Array<{ id: string; fiat: number | null; units: number }>): Map<string, number | null> {
  const out = new Map<string, number | null>();
  for (const row of rows) {
    if (row.units > 0 && row.fiat != null && Number.isFinite(row.fiat)) out.set(row.id, row.fiat / row.units);
    else if (!out.has(row.id)) out.set(row.id, row.fiat === 0 ? 0 : null);
  }
  return out;
}

export function attachPoolMarketMetrics(
  pools: PoolChoice[],
  unitPrices: Map<string, number | null>,
): PoolMarketRow[] {
  return pools.map((pool) => {
    const unitPriceA = unitPrices.has(pool.assetA.id) ? unitPrices.get(pool.assetA.id)! : null;
    const unitPriceB = unitPrices.has(pool.assetB.id) ? unitPrices.get(pool.assetB.id)! : null;
    const tvl = poolReserveTvl({
      balanceA: pool.balanceA ?? '0',
      balanceB: pool.balanceB ?? '0',
      precisionA: pool.assetA.precision,
      precisionB: pool.assetB.precision,
      unitPriceA,
      unitPriceB,
    });
    const stats = pool.stats24h ?? null;
    const volume = poolVolumeFiat({
      stats,
      precisionA: pool.assetA.precision,
      precisionB: pool.assetB.precision,
      unitPriceA,
      unitPriceB,
    });
    return {
      ...pool,
      tvl: tvl.tvl,
      tvlEstimatedFromOneSide: tvl.estimatedFromOneSide,
      volume24h: volume.volume,
      volumeEstimatedFromOneSide: volume.estimatedFromOneSide,
      apr: estimatePoolApr(volume.volume, tvl.tvl, pool.takerFeePercent),
      statsAvailable: stats != null,
    };
  });
}

function uniqueUnitRows(pools: PoolChoice[]): Array<AssetRef & { amount: string }> {
  const seen = new Map<string, AssetRef>();
  for (const pool of pools) {
    if (!seen.has(pool.assetA.id)) seen.set(pool.assetA.id, pool.assetA);
    if (!seen.has(pool.assetB.id)) seen.set(pool.assetB.id, pool.assetB);
  }
  return [...seen.values()].map((asset) => ({
    ...asset,
    amount: (10n ** BigInt(Math.max(0, asset.precision))).toString(),
  }));
}

export async function loadPoolMarketRows(pools: PoolChoice[], currency: Fiat): Promise<PoolMarketRow[]> {
  if (!pools.length) return [];
  const priced = await loadFiatPrices(uniqueUnitRows(pools), currency).catch(() => null);
  return attachPoolMarketMetrics(pools, unitPriceMap(priced?.rows ?? []));
}
