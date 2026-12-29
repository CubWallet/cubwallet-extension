/**
 * Trade-page swap routes: every direct pool, plus BTS-bridged two-hop paths.
 *
 * Two-hop execution is one atomic transaction with two liquidity_pool_exchange ops.
 * Hop 1 sells the user's input and sets min_to_receive to a tight intermediate floor
 * (midMinRaw). Hop 2's amount_to_sell is exactly that floor, so it never asks for
 * more BTS than hop 1 is guaranteed to deliver. Any extra BTS hop 1 actually pays
 * stays in the account as dust. Hop 2 is quoted on midMinRaw, and the displayed
 * expected / minimum output come from that conservative second hop.
 *
 * Intermediate slippage is capped (see slippageSplit) so hop 2 still sees nearly
 * the quoted BTS amount; the rest of the user's slippage applies to the final min.
 */
import {
  marketRestriction, minToReceive, quoteExchange,
  type PoolObject, type Quote, type SwapAsset,
} from '../../../../src/lib/swap';

export const CORE_ASSET = '1.3.0';
/** Cap on hop-1 slippage so the intermediate BTS amount stays close to the quote. 10 bps = 0.1%. */
export const INTERMEDIATE_TOLERANCE_CAP_BPS = 10;

export interface TradeHop {
  pool: PoolObject;
  sellAsset: string;
  receiveAsset: string;
  amountToSell: bigint;
  expected: bigint;
  minReceive: bigint;
  quote: Quote;
}

export interface TradeRoute {
  kind: 'direct' | 'bts';
  hops: TradeHop[];
  fromAsset: string;
  toAsset: string;
  amountIn: bigint;
  expectedOut: bigint;
  minOut: bigint;
  priceImpactBps: number;
  hop1ToleranceBps: number;
  remainingSlippageBps: number;
  /** hop1.expected - hop1.minReceive. Zero on a direct route. */
  intermediateDust: bigint;
}

export interface TradeRouteSearch {
  route: TradeRoute | null;
  compared: number;
  error?: string;
}

const connects = (p: PoolObject, x: string, y: string) =>
  (p.asset_a === x && p.asset_b === y) || (p.asset_a === y && p.asset_b === x);

/** Direct pair pools, plus BTS hop pools when neither side is BTS. */
export function tradeSwapPoolIds(pools: PoolObject[], tokenId: string, quoteId: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => { if (!seen.has(id)) { seen.add(id); ids.push(id); } };
  for (const p of pools) {
    if (connects(p, tokenId, quoteId)) add(p.id);
    else if (tokenId !== CORE_ASSET && quoteId !== CORE_ASSET && (connects(p, tokenId, CORE_ASSET) || connects(p, quoteId, CORE_ASSET))) {
      add(p.id);
    }
  }
  return ids;
}

export function slippageSplit(slippageBps: number): { hop1Bps: number; remainingBps: number } {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 5000) throw new Error('滑点范围 0%–50%');
  const hop1Bps = Math.min(Math.floor(slippageBps / 2), INTERMEDIATE_TOLERANCE_CAP_BPS);
  return { hop1Bps, remainingBps: slippageBps - hop1Bps };
}

function pairRestriction(assets: Record<string, SwapAsset>, a: string, b: string): string | null {
  const aa = assets[a], bb = assets[b];
  if (!aa || !bb) return null;
  try { return marketRestriction(aa, bb); } catch { return null; }
}

function shortfallBps(received: bigint, spot: bigint): number {
  if (spot <= 0n || received >= spot) return 0;
  return Number(((spot - received) * 1000000n) / spot) / 100;
}

function poolsBetween(pools: PoolObject[], x: string, y: string): PoolObject[] {
  return pools.filter((p) => connects(p, x, y));
}

function quoteDirect(
  pool: PoolObject, from: string, to: string, amount: bigint, slippageBps: number, assets: Record<string, SwapAsset>,
): TradeRoute {
  const restricted = pairRestriction(assets, from, to);
  if (restricted) throw new Error(restricted);
  const q = quoteExchange(pool, from, amount, assets);
  if (q.receiveAsset !== to) throw new Error('兑换路径与买入资产不符');
  if (q.receive <= 0n) throw new Error('预计得到为 0');
  const min = minToReceive(q.receive, slippageBps);
  const hop: TradeHop = { pool, sellAsset: from, receiveAsset: to, amountToSell: amount, expected: q.receive, minReceive: min, quote: q };
  return {
    kind: 'direct', hops: [hop], fromAsset: from, toAsset: to, amountIn: amount,
    expectedOut: q.receive, minOut: min, priceImpactBps: q.priceImpactBps,
    hop1ToleranceBps: slippageBps, remainingSlippageBps: slippageBps, intermediateDust: 0n,
  };
}

/**
 * Quote sell -> BTS -> buy. Hop 2 sells hop 1's minimum BTS (midMinRaw), never the
 * optimistic hop-1 expected amount.
 */
export function quoteBtsRoute(
  hop1Pool: PoolObject, hop2Pool: PoolObject,
  from: string, to: string, amount: bigint, slippageBps: number, assets: Record<string, SwapAsset>,
): TradeRoute {
  if (from === CORE_ASSET || to === CORE_ASSET) throw new Error('兑换路径无效');
  if (hop1Pool.id === hop2Pool.id) throw new Error('兑换路径的流动池重复');
  const r1 = pairRestriction(assets, from, CORE_ASSET);
  if (r1) throw new Error(r1);
  const r2 = pairRestriction(assets, CORE_ASSET, to);
  if (r2) throw new Error(r2);
  const { hop1Bps, remainingBps } = slippageSplit(slippageBps);
  const q1 = quoteExchange(hop1Pool, from, amount, assets);
  if (q1.receiveAsset !== CORE_ASSET) throw new Error('兑换路径不连续');
  if (q1.receive <= 0n) throw new Error('预计得到为 0');
  const midMinRaw = minToReceive(q1.receive, hop1Bps);
  const q2 = quoteExchange(hop2Pool, CORE_ASSET, midMinRaw, assets);
  if (q2.receiveAsset !== to) throw new Error('兑换路径与买入资产不符');
  if (q2.receive <= 0n) throw new Error('预计得到为 0');
  const min2 = minToReceive(q2.receive, remainingBps);
  const hop1: TradeHop = {
    pool: hop1Pool, sellAsset: from, receiveAsset: CORE_ASSET,
    amountToSell: amount, expected: q1.receive, minReceive: midMinRaw, quote: q1,
  };
  const hop2: TradeHop = {
    pool: hop2Pool, sellAsset: CORE_ASSET, receiveAsset: to,
    amountToSell: midMinRaw, expected: q2.receive, minReceive: min2, quote: q2,
  };
  if (hop2.amountToSell > hop1.minReceive) throw new Error('第二跳卖出数量超过第一跳最低接收');
  let spot = amount;
  for (const h of [hop1, hop2]) {
    if (h.quote.balanceIn <= 0n) { spot = 0n; break; }
    spot = (spot * h.quote.balanceOut) / h.quote.balanceIn;
  }
  return {
    kind: 'bts', hops: [hop1, hop2], fromAsset: from, toAsset: to, amountIn: amount,
    expectedOut: q2.receive, minOut: min2, priceImpactBps: shortfallBps(q2.receive, spot),
    hop1ToleranceBps: hop1Bps, remainingSlippageBps: remainingBps,
    intermediateDust: q1.receive > midMinRaw ? q1.receive - midMinRaw : 0n,
  };
}

function better(a: TradeRoute, b: TradeRoute): boolean {
  if (a.expectedOut !== b.expectedOut) return a.expectedOut > b.expectedOut;
  if (a.hops.length !== b.hops.length) return a.hops.length < b.hops.length;
  return a.hops.map((h) => h.pool.id).join('>') < b.hops.map((h) => h.pool.id).join('>');
}

/**
 * Best direct pool or BTS two-hop combination by expected buy-asset output.
 * Restricted markets and pools that cannot quote are skipped.
 */
export function findBestTradeRoute(
  pools: PoolObject[], from: string, to: string, amount: bigint, slippageBps: number, assets: Record<string, SwapAsset>,
): TradeRouteSearch {
  if (from === to) return { route: null, compared: 0 };
  if (amount <= 0n) throw new Error('卖出数量必须大于 0');
  slippageSplit(slippageBps);
  const errors: string[] = [];
  const candidates: TradeRoute[] = [];
  for (const pool of poolsBetween(pools, from, to)) {
    try { candidates.push(quoteDirect(pool, from, to, amount, slippageBps, assets)); }
    catch (e) { errors.push((e as Error).message); }
  }
  if (from !== CORE_ASSET && to !== CORE_ASSET) {
    const hop1 = poolsBetween(pools, from, CORE_ASSET);
    const hop2 = poolsBetween(pools, CORE_ASSET, to);
    for (const a of hop1) {
      for (const b of hop2) {
        try { candidates.push(quoteBtsRoute(a, b, from, to, amount, slippageBps, assets)); }
        catch (e) { errors.push((e as Error).message); }
      }
    }
  }
  if (!candidates.length) {
    const restriction = errors.find((m) => /白名单|黑名单/.test(m));
    return { route: null, compared: 0, error: restriction || errors[0] };
  }
  let best = candidates[0]!;
  for (let i = 1; i < candidates.length; i++) if (better(candidates[i]!, best)) best = candidates[i]!;
  return { route: best, compared: candidates.length };
}

/** True when hop 2 never sells more BTS than hop 1 promises to deliver. */
export function twoHopSellWithinHop1Min(route: TradeRoute): boolean {
  if (route.hops.length !== 2) return route.hops.length === 1;
  return route.hops[1]!.amountToSell <= route.hops[0]!.minReceive;
}
