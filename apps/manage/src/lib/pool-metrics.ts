/**
 * Native V2 pool market metrics: empty-pool detection, TVL, 24h volume,
 * estimated APR, and multi-key sorting. Volume comes from on-chain
 * liquidity-pool statistics; missing or zero volume stays blank.
 */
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
export const POOL_TVL_TOOLTIP_ZH = '优先用基准资产与池内储备比例估值；盘口价失真时按基准侧 50/50 估算';
export const POOL_TVL_TOOLTIP_EN = 'Values reserves from anchor assets and pool ratios; distorted tickers fall back to 50/50 from the trusted side';
export const PRICE_DIVERGENCE_RATIO = 3;

const ANCHOR_SYMBOLS = new Set([
  'BTS', 'CNY', 'USD', 'EUR', 'USDT', 'USDC', 'BTC', 'ETH',
  'HONEST.USD', 'HONEST.CNY', 'HONEST.EUR',
  'XBTSX.USDT', 'XBTSX.USDC', 'XBTSX.BTC', 'XBTSX.ETH',
  'GDEX.USDT', 'GDEX.USDC', 'GDEX.BTC', 'GDEX.ETH',
]);
const ANCHOR_SYMBOL_RE = /^(HONEST|XBTSX|GDEX|OPEN|BRIDGE)\.(USD|CNY|EUR|USDT|USDC|BTC|ETH)$/;

export interface ResolvedUnitPrice {
  price: number | null;
  reliable: boolean;
  anchor: boolean;
}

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

export function isAnchorAsset(asset: { id?: string; symbol?: string } | null | undefined): boolean {
  if (!asset) return false;
  if (asset.id === '1.3.0') return true;
  const symbol = String(asset.symbol ?? '').trim().toUpperCase();
  return ANCHOR_SYMBOLS.has(symbol) || ANCHOR_SYMBOL_RE.test(symbol);
}

export function pricesDiverge(a: number | null | undefined, b: number | null | undefined, ratio = PRICE_DIVERGENCE_RATIO): boolean {
  if (a == null || b == null || !(a > 0) || !(b > 0) || !Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.max(a, b) / Math.min(a, b) > ratio;
}

function conservativePrice(ticker: number | null, implied: number | null): number | null {
  if (implied != null && ticker != null && pricesDiverge(ticker, implied)) return Math.min(ticker, implied);
  if (implied != null) return implied;
  return ticker;
}

/** TVL of both reserves. Empty reserves or two unpriced sides return null. */
export function poolReserveTvl(input: {
  balanceA: string;
  balanceB: string;
  precisionA: number;
  precisionB: number;
  unitPriceA: number | null;
  unitPriceB: number | null;
  anchorA?: boolean;
  anchorB?: boolean;
  reliableA?: boolean;
  reliableB?: boolean;
}): { tvl: number | null; estimatedFromOneSide: boolean } {
  const amountA = rawAmount(input.balanceA);
  const amountB = rawAmount(input.balanceB);
  if (amountA === 0n && amountB === 0n) return { tvl: null, estimatedFromOneSide: false };
  const fiatA = fiatFromUnits(unitsOf(amountA, input.precisionA), input.unitPriceA);
  const fiatB = fiatFromUnits(unitsOf(amountB, input.precisionB), input.unitPriceB);
  const pricedA = fiatA != null && (amountA === 0n || fiatA > 0 || input.unitPriceA === 0);
  const pricedB = fiatB != null && (amountB === 0n || fiatB > 0 || input.unitPriceB === 0);
  const anchorA = !!input.anchorA;
  const anchorB = !!input.anchorB;
  const reliableA = input.reliableA ?? (input.unitPriceA != null);
  const reliableB = input.reliableB ?? (input.unitPriceB != null);

  if (amountA > 0n && amountB > 0n && fiatA != null && fiatB != null && fiatA > 0 && fiatB > 0) {
    if (pricesDiverge(fiatA, fiatB)) {
      if (anchorA && !anchorB) return { tvl: fiatA * 2, estimatedFromOneSide: true };
      if (anchorB && !anchorA) return { tvl: fiatB * 2, estimatedFromOneSide: true };
      if (anchorA && anchorB) return { tvl: Math.min(fiatA, fiatB) * 2, estimatedFromOneSide: true };
      return { tvl: Math.min(fiatA, fiatB) * 2, estimatedFromOneSide: true };
    }
    return { tvl: fiatA + fiatB, estimatedFromOneSide: false };
  }

  if (amountA > 0n && fiatA != null && fiatA > 0 && (amountB === 0n || fiatB == null || fiatB === 0)) {
    if (amountB === 0n) return { tvl: fiatA, estimatedFromOneSide: false };
    if (anchorA || reliableA) return { tvl: fiatA * 2, estimatedFromOneSide: true };
    return { tvl: null, estimatedFromOneSide: false };
  }
  if (amountB > 0n && fiatB != null && fiatB > 0 && (amountA === 0n || fiatA == null || fiatA === 0)) {
    if (amountA === 0n) return { tvl: fiatB, estimatedFromOneSide: false };
    if (anchorB || reliableB) return { tvl: fiatB * 2, estimatedFromOneSide: true };
    return { tvl: null, estimatedFromOneSide: false };
  }
  if (pricedA && pricedB) return { tvl: (fiatA ?? 0) + (fiatB ?? 0), estimatedFromOneSide: false };
  return { tvl: null, estimatedFromOneSide: false };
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
  if (fiatA != null && fiatB != null && fiatA > 0 && fiatB > 0) {
    if (pricesDiverge(fiatA, fiatB)) return { volume: Math.min(fiatA, fiatB), estimatedFromOneSide: true };
    return { volume: (fiatA + fiatB) / 2, estimatedFromOneSide: false };
  }
  if (fiatA != null && fiatA > 0) return { volume: fiatA, estimatedFromOneSide: true };
  if (fiatB != null && fiatB > 0) return { volume: fiatB, estimatedFromOneSide: true };
  return { volume: null, estimatedFromOneSide: false };
}

export function impliedAnchorPrices(
  pools: PoolChoice[],
  tickerPrices: Map<string, number | null>,
): Map<string, number> {
  const best = new Map<string, { depth: number; price: number }>();
  for (const pool of pools) {
    const aAnchor = isAnchorAsset(pool.assetA);
    const bAnchor = isAnchorAsset(pool.assetB);
    if (aAnchor === bAnchor) continue;
    const anchor = aAnchor ? pool.assetA : pool.assetB;
    const other = aAnchor ? pool.assetB : pool.assetA;
    const anchorRaw = aAnchor ? (pool.balanceA ?? '0') : (pool.balanceB ?? '0');
    const otherRaw = aAnchor ? (pool.balanceB ?? '0') : (pool.balanceA ?? '0');
    const anchorUnits = unitsOf(anchorRaw, anchor.precision);
    const otherUnits = unitsOf(otherRaw, other.precision);
    const anchorPrice = tickerPrices.get(anchor.id) ?? null;
    if (!(anchorUnits > 0) || !(otherUnits > 0) || anchorPrice == null || !(anchorPrice > 0)) continue;
    const depth = anchorUnits * anchorPrice;
    const implied = depth / otherUnits;
    if (!(implied > 0) || !Number.isFinite(implied)) continue;
    const prev = best.get(other.id);
    if (!prev || depth > prev.depth) best.set(other.id, { depth, price: implied });
  }
  return new Map([...best.entries()].map(([id, row]) => [id, row.price]));
}

export function resolvePoolUnitPrices(
  pools: PoolChoice[],
  tickerPrices: Map<string, number | null>,
): Map<string, ResolvedUnitPrice> {
  const implied = impliedAnchorPrices(pools, tickerPrices);
  const assets = new Map<string, AssetRef>();
  for (const pool of pools) {
    assets.set(pool.assetA.id, pool.assetA);
    assets.set(pool.assetB.id, pool.assetB);
  }
  const out = new Map<string, ResolvedUnitPrice>();
  for (const asset of assets.values()) {
    const anchor = isAnchorAsset(asset);
    const ticker = tickerPrices.has(asset.id) ? tickerPrices.get(asset.id)! : null;
    const poolPrice = implied.get(asset.id) ?? null;
    if (anchor) {
      out.set(asset.id, { price: ticker != null && ticker > 0 ? ticker : null, reliable: ticker != null && ticker > 0, anchor: true });
      continue;
    }
    const price = conservativePrice(ticker != null && ticker > 0 ? ticker : null, poolPrice);
    out.set(asset.id, {
      price,
      reliable: poolPrice != null && poolPrice > 0,
      anchor: false,
    });
  }
  return out;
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

function sameStats24h(a: PoolChoice['stats24h'], b: PoolChoice['stats24h']): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return a.exchangeA2bAmountA === b.exchangeA2bAmountA
    && a.exchangeA2bAmountB === b.exchangeA2bAmountB
    && a.exchangeB2aAmountA === b.exchangeB2aAmountA
    && a.exchangeB2aAmountB === b.exchangeB2aAmountB;
}

/** True when a background pool-list reload returned the same rows, so React can keep the previous array. */
export function samePoolChoices(prev: PoolChoice[], next: PoolChoice[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (
      a.id !== b.id
      || a.owner !== b.owner
      || a.ownerName !== b.ownerName
      || a.balanceA !== b.balanceA
      || a.balanceB !== b.balanceB
      || a.takerFeePercent !== b.takerFeePercent
      || a.withdrawalFeePercent !== b.withdrawalFeePercent
      || a.assetA.id !== b.assetA.id
      || a.assetB.id !== b.assetB.id
      || a.share.id !== b.share.id
      || a.assetA.symbol !== b.assetA.symbol
      || a.assetB.symbol !== b.assetB.symbol
      || a.share.symbol !== b.share.symbol
      || !sameStats24h(a.stats24h, b.stats24h)
    ) return false;
  }
  return true;
}

/**
 * Keep the last TVL / volume / APR on matching pool ids while a refresh is in flight.
 * New pools stay blank until metrics arrive. Without this, an empty price table
 * drops every metric and the TVL sort falls back to pool-id order.
 */
export function retainPoolMarketMetrics(pools: PoolChoice[], previous: PoolMarketRow[]): PoolMarketRow[] {
  if (!previous.length) return attachPoolMarketMetrics(pools, new Map());
  const prev = new Map(previous.map((row) => [row.id, row]));
  return pools.map((pool) => {
    const old = prev.get(pool.id);
    if (!old) {
      return attachPoolMarketMetrics([pool], new Map())[0]!;
    }
    return {
      ...pool,
      tvl: old.tvl,
      tvlEstimatedFromOneSide: old.tvlEstimatedFromOneSide,
      volume24h: old.volume24h,
      volumeEstimatedFromOneSide: old.volumeEstimatedFromOneSide,
      apr: old.apr,
      statsAvailable: old.statsAvailable,
    };
  });
}

export function attachPoolMarketMetrics(
  pools: PoolChoice[],
  unitPrices: Map<string, number | null>,
): PoolMarketRow[] {
  const resolved = resolvePoolUnitPrices(pools, unitPrices);
  return pools.map((pool) => {
    const priceA = resolved.get(pool.assetA.id) ?? { price: unitPrices.get(pool.assetA.id) ?? null, reliable: false, anchor: isAnchorAsset(pool.assetA) };
    const priceB = resolved.get(pool.assetB.id) ?? { price: unitPrices.get(pool.assetB.id) ?? null, reliable: false, anchor: isAnchorAsset(pool.assetB) };
    const tvl = poolReserveTvl({
      balanceA: pool.balanceA ?? '0',
      balanceB: pool.balanceB ?? '0',
      precisionA: pool.assetA.precision,
      precisionB: pool.assetB.precision,
      unitPriceA: priceA.price,
      unitPriceB: priceB.price,
      anchorA: priceA.anchor,
      anchorB: priceB.anchor,
      reliableA: priceA.reliable,
      reliableB: priceB.reliable,
    });
    const stats = pool.stats24h ?? null;
    const volume = poolVolumeFiat({
      stats,
      precisionA: pool.assetA.precision,
      precisionB: pool.assetB.precision,
      unitPriceA: priceA.price,
      unitPriceB: priceB.price,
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
