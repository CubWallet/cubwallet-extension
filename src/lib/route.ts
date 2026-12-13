/**
 * Direct and 2-hop liquidity-pool routes for the wallet swap page.
 *
 * A route is one or two `liquidity_pool_exchange` (op 63) operations in a single
 * transaction. BitShares applies the operations in order inside one undo session,
 * so if either hop's min_to_receive fails the whole transaction fails.
 *
 * Slippage is TOTAL. The number the user sets bounds the final output versus the
 * expected output shown in the UI.
 *
 * For two hops the budget is split:
 *   hop1 tolerance = min(floor(slippageBps / 2), 10)   // 10 bps = 0.1%
 *   remaining      = slippageBps - hop1 tolerance
 * Hop 1's min_to_receive uses only that tight tolerance, so the intermediate
 * amount stays close to the quote. Hop 2's amount_to_sell is hop 1's minimum
 * (conservative: the second hop is never quoted on more than hop 1 is guaranteed
 * to deliver). The final min_to_receive is
 *   floor(hop2.expected * (10000 - remaining) / 10000).
 * Remaining is at most the user's slippage, so the worst case versus the
 * displayed expected output is within that slippage. The same floor as
 * `minToReceive` applies. A direct route spends the whole slippage on its single
 * minimum, exactly as before.
 *
 * Dust: hop 1 may pay more than its minimum. That difference stays in the
 * account as the intermediate asset. Hop 2 sells only the minimum.
 */
import type { Operation } from './ops';
import {
  big, marketRestriction, minToReceive, quoteExchange,
  type PoolObject, type Quote, type SwapAsset,
} from './swap';

export const CORE_ASSET = '1.3.0';
/** graphene asset_issuer_permission_flags::white_list */
export const WHITE_LIST_FLAG = 0x02;
/** Cap on the first hop's slippage slice. 10 bps = 0.1%. */
export const INTERMEDIATE_TOLERANCE_CAP_BPS = 10;
const EXCHANGE_OP = 63;
/** Safety valve so a pathological pair cannot quote tens of thousands of paths. */
const MAX_QUOTES_PER_CLASS = 800;

export interface RouteHop {
  pool: PoolObject;
  sellAsset: string;
  receiveAsset: string;
  amountToSell: bigint;
  expected: bigint;
  minReceive: bigint;
  quote: Quote;
}

export interface SwapRoute {
  /** Pool ids in hop order, joined by '>'. */
  id: string;
  hops: RouteHop[];
  fromAsset: string;
  toAsset: string;
  intermediate?: string;
  /** 2-hop whose intermediate is neither BTS nor on the bundled whitelist. */
  unverified: boolean;
  amountIn: bigint;
  /** Hop 2 (or the only hop) quoted at the conservative input. This is what the UI shows. */
  expectedOut: bigint;
  minOut: bigint;
  /**
   * 1 hop: the pool's curve price impact (fees excluded), same as Quote.priceImpactBps.
   * 2 hops: shortfall of the displayed receive versus the product of the two pools' spot prices.
   */
  priceImpactBps: number;
  hop1ToleranceBps: number;
  remainingSlippageBps: number;
  /** hop1.expected - hop1.min. Zero on a direct route. */
  intermediateDust: bigint;
}

export interface RouteSearch {
  routes: SwapRoute[];
  /** Set when at least one path existed but none could be quoted. */
  error?: string;
}

export interface HopLeg {
  poolId: string;
  sellAsset: string;
  receiveAsset: string;
  amountToSell: bigint;
  minReceive: bigint;
}

export interface ExchangeCheck {
  path: string;
  pool: PoolObject | null;
  expectedReceive?: string;
  minToReceive: string;
  enough?: boolean;
  priceImpactBps?: number;
  error?: string;
}

export function slippageSplit(slippageBps: number): { hop1Bps: number; remainingBps: number } {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 5000) throw new Error('滑点范围 0%–50%');
  const hop1Bps = Math.min(Math.floor(slippageBps / 2), INTERMEDIATE_TOLERANCE_CAP_BPS);
  return { hop1Bps, remainingBps: slippageBps - hop1Bps };
}

/** BTS is always safe. `safeIds` is the bundled whitelist for the current network. */
export function isSafeIntermediate(assetId: string, safeIds: ReadonlySet<string>): boolean {
  return assetId === CORE_ASSET || safeIds.has(assetId);
}

/**
 * v1 skips an intermediate entirely when holders can be restricted:
 * the white_list flag is on, or whitelist_authorities is non-empty.
 * Checking whether this account is on the list would need an extra chain read.
 */
export function accountWhitelistRestricted(asset: SwapAsset | undefined): boolean {
  if (!asset) return false;
  const auths = asset.options.whitelist_authorities ?? [];
  if (auths.length > 0) return true;
  return (asset.options.flags & WHITE_LIST_FLAG) !== 0;
}

export function routeId(poolIds: string[]): string {
  return poolIds.join('>');
}

/** Network fee reserved for `hops` exchange operations, and the most the user can sell. */
export function reserveNetworkFee(
  sellBalance: bigint,
  sellAsset: string,
  coreBalance: bigint,
  feePerOp: bigint,
  hops: number,
): { maxSell: bigint; feeTotal: bigint; feeCovered: boolean } {
  const n = Number.isInteger(hops) && hops > 0 ? hops : 1;
  const fee = feePerOp < 0n ? 0n : feePerOp;
  const feeTotal = fee * BigInt(n);
  const sell = sellBalance < 0n ? 0n : sellBalance;
  const core = coreBalance < 0n ? 0n : coreBalance;
  if (sellAsset === CORE_ASSET) {
    return { maxSell: sell > feeTotal ? sell - feeTotal : 0n, feeTotal, feeCovered: sell >= feeTotal };
  }
  return { maxSell: sell, feeTotal, feeCovered: core >= feeTotal };
}

function shortfallBps(received: bigint, spot: bigint): number {
  if (spot <= 0n || received >= spot) return 0;
  return Number(((spot - received) * 1000000n) / spot) / 100;
}

function otherAsset(pool: PoolObject, asset: string): string | null {
  if (pool.asset_a === asset) return pool.asset_b;
  if (pool.asset_b === asset) return pool.asset_a;
  return null;
}

function outBalance(pool: PoolObject, asset: string): bigint {
  if (pool.asset_a === asset) return big(pool.balance_a);
  if (pool.asset_b === asset) return big(pool.balance_b);
  return 0n;
}

interface Adj { pool: PoolObject; to: string }

function indexPools(pools: PoolObject[]): Map<string, Adj[]> {
  const map = new Map<string, Adj[]>();
  const add = (from: string, edge: Adj) => {
    const list = map.get(from);
    if (list) list.push(edge);
    else map.set(from, [edge]);
  };
  for (const pool of pools) {
    if (big(pool.balance_a) <= 0n || big(pool.balance_b) <= 0n) continue;
    add(pool.asset_a, { pool, to: pool.asset_b });
    add(pool.asset_b, { pool, to: pool.asset_a });
  }
  return map;
}

function compareRoute(a: SwapRoute, b: SwapRoute): number {
  if (a.expectedOut !== b.expectedOut) return a.expectedOut > b.expectedOut ? -1 : 1;
  if (a.hops.length !== b.hops.length) return a.hops.length - b.hops.length;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface PathSpec { pools: PoolObject[]; mid?: string; score: bigint }

function topPaths(paths: PathSpec[], limit: number): PathSpec[] {
  if (paths.length <= limit) return paths;
  return [...paths].sort((a, b) => (a.score === b.score ? 0 : a.score > b.score ? -1 : 1)).slice(0, limit);
}

/**
 * Quote one concrete path (the pools in hop order). Throws when the path cannot trade.
 * `unverified` is recorded for a 2-hop whose intermediate is not a safe asset.
 */
export function quoteRoute(
  pools: PoolObject[],
  from: string,
  to: string,
  amount: bigint,
  slippageBps: number,
  assets: Record<string, SwapAsset>,
  safeIds: ReadonlySet<string>,
): SwapRoute {
  if (pools.length < 1 || pools.length > 2) throw new Error('兑换路径无效');
  if (from === to) throw new Error('兑换路径无效');
  if (new Set(pools.map((p) => p.id)).size !== pools.length) throw new Error('兑换路径的流动池重复');
  const { hop1Bps, remainingBps } = slippageSplit(slippageBps);
  const first = pools[0]!;
  const midOrTo = otherAsset(first, from);
  if (!midOrTo) throw new Error('该流动池不包含卖出资产');
  const inAsset = assets[from], midAsset = assets[midOrTo];
  if (!inAsset || !midAsset) throw new Error('缺少资产参数');
  const restricted1 = marketRestriction(inAsset, midAsset);
  if (restricted1) throw new Error(restricted1);

  if (pools.length === 1) {
    if (midOrTo !== to) throw new Error('兑换路径与买入资产不符');
    const q = quoteExchange(first, from, amount, assets);
    if (q.receive <= 0n) throw new Error('预计得到为 0');
    const min = minToReceive(q.receive, slippageBps);
    const hop: RouteHop = { pool: first, sellAsset: from, receiveAsset: to, amountToSell: amount, expected: q.receive, minReceive: min, quote: q };
    return {
      id: first.id, hops: [hop], fromAsset: from, toAsset: to, unverified: false, amountIn: amount,
      expectedOut: q.receive, minOut: min, priceImpactBps: q.priceImpactBps,
      hop1ToleranceBps: slippageBps, remainingSlippageBps: slippageBps, intermediateDust: 0n,
    };
  }

  if (midOrTo === from || midOrTo === to) throw new Error('中间资产无效');
  if (accountWhitelistRestricted(midAsset)) throw new Error('中间资产有账户白名单限制');
  const second = pools[1]!;
  const secondOut = otherAsset(second, midOrTo);
  if (secondOut !== to) throw new Error('兑换路径与买入资产不符');
  const outAsset = assets[to];
  if (!outAsset) throw new Error('缺少资产参数');
  const restricted2 = marketRestriction(midAsset, outAsset);
  if (restricted2) throw new Error(restricted2);

  const q1 = quoteExchange(first, from, amount, assets);
  if (q1.receiveAsset !== midOrTo) throw new Error('兑换路径不连续');
  if (q1.receive <= 0n) throw new Error('预计得到为 0');
  const min1 = minToReceive(q1.receive, hop1Bps);
  const q2 = quoteExchange(second, midOrTo, min1, assets);
  if (q2.receiveAsset !== to) throw new Error('兑换路径与买入资产不符');
  if (q2.receive <= 0n) throw new Error('预计得到为 0');
  const min2 = minToReceive(q2.receive, remainingBps);
  const hop1: RouteHop = { pool: first, sellAsset: from, receiveAsset: midOrTo, amountToSell: amount, expected: q1.receive, minReceive: min1, quote: q1 };
  const hop2: RouteHop = { pool: second, sellAsset: midOrTo, receiveAsset: to, amountToSell: min1, expected: q2.receive, minReceive: min2, quote: q2 };
  let spot = amount;
  for (const h of [hop1, hop2]) {
    if (h.quote.balanceIn <= 0n) { spot = 0n; break; }
    spot = (spot * h.quote.balanceOut) / h.quote.balanceIn;
  }
  return {
    id: routeId([first.id, second.id]),
    hops: [hop1, hop2],
    fromAsset: from,
    toAsset: to,
    intermediate: midOrTo,
    unverified: !isSafeIntermediate(midOrTo, safeIds),
    amountIn: amount,
    expectedOut: q2.receive,
    minOut: min2,
    priceImpactBps: shortfallBps(q2.receive, spot),
    hop1ToleranceBps: hop1Bps,
    remainingSlippageBps: remainingBps,
    intermediateDust: q1.receive > min1 ? q1.receive - min1 : 0n,
  };
}

/**
 * Direct pools and 2-hop paths from `from` to `to`, best final output first.
 * Safe intermediates (BTS and the bundled whitelist) are always compared with
 * direct pools. Routes through any other intermediate are returned only when
 * no direct pool and no safe 2-hop quotes successfully. Account-whitelist
 * intermediates are omitted entirely.
 */
export function findRoutes(
  pools: PoolObject[],
  from: string,
  to: string,
  amount: bigint,
  slippageBps: number,
  assets: Record<string, SwapAsset>,
  safeIds: ReadonlySet<string>,
): RouteSearch {
  if (from === to) return { routes: [] };
  if (amount <= 0n) throw new Error('卖出数量必须大于 0');
  slippageSplit(slippageBps);
  const graph = indexPools(pools);
  const direct: PathSpec[] = [];
  const safe: PathSpec[] = [];
  const unsafe: PathSpec[] = [];
  for (const edge of graph.get(from) ?? []) {
    if (edge.to === to) {
      direct.push({ pools: [edge.pool], score: outBalance(edge.pool, to) });
      continue;
    }
    if (edge.to === from) continue;
    const midAsset = assets[edge.to];
    if (accountWhitelistRestricted(midAsset)) continue;
    const safeMid = isSafeIntermediate(edge.to, safeIds);
    for (const hop2 of graph.get(edge.to) ?? []) {
      if (hop2.to !== to || hop2.pool.id === edge.pool.id) continue;
      const scoreA = outBalance(edge.pool, edge.to);
      const scoreB = outBalance(hop2.pool, to);
      const score = scoreA < scoreB ? scoreA : scoreB;
      const spec: PathSpec = { pools: [edge.pool, hop2.pool], mid: edge.to, score };
      (safeMid ? safe : unsafe).push(spec);
    }
  }
  const tryQuote = (specs: PathSpec[], into: SwapRoute[], errors: string[]) => {
    for (const spec of topPaths(specs, MAX_QUOTES_PER_CLASS)) {
      try {
        into.push(quoteRoute(spec.pools, from, to, amount, slippageBps, assets, safeIds));
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
  };
  const errors: string[] = [];
  const safeRoutes: SwapRoute[] = [];
  tryQuote(direct, safeRoutes, errors);
  tryQuote(safe, safeRoutes, errors);
  if (safeRoutes.length) {
    safeRoutes.sort(compareRoute);
    return { routes: safeRoutes };
  }
  const fallback: SwapRoute[] = [];
  tryQuote(unsafe, fallback, errors);
  fallback.sort(compareRoute);
  const restriction = errors.find((m) => /白名单|黑名单/.test(m));
  return { routes: fallback, ...(fallback.length === 0 && (restriction || errors[0]) ? { error: restriction || errors[0] } : {}) };
}

/** Assets reachable from `from` in one or two hops. Restricted intermediates are not used. */
export function reachableAssets(pools: PoolObject[], from: string, assets: Record<string, SwapAsset>): string[] {
  const graph = indexPools(pools);
  const out = new Set<string>();
  const allowed = (a: string, b: string): boolean => {
    const aa = assets[a], bb = assets[b];
    if (!aa || !bb) return true;
    return marketRestriction(aa, bb) == null;
  };
  for (const edge of graph.get(from) ?? []) {
    if (edge.to === from) continue;
    if (!allowed(from, edge.to)) continue;
    out.add(edge.to);
    if (accountWhitelistRestricted(assets[edge.to])) continue;
    for (const hop2 of graph.get(edge.to) ?? []) {
      if (hop2.to === from || hop2.to === edge.to || hop2.pool.id === edge.pool.id) continue;
      if (!allowed(edge.to, hop2.to)) continue;
      out.add(hop2.to);
    }
  }
  out.delete(from);
  return [...out];
}

/**
 * Empty-amount hint: human units of `to` per 1 human unit of `from`, using the
 * deepest safe path (direct or 2-hop). Unverified paths are used only when no
 * safe path has a price. Fees are not included; a typed amount replaces this.
 */
export function indicativeRate(
  pools: PoolObject[],
  from: string,
  to: string,
  assets: Record<string, SwapAsset>,
  safeIds: ReadonlySet<string>,
): number | null {
  if (from === to) return null;
  const marginal = (pool: PoolObject, sell: string, buy: string): number | null => {
    const bin = outBalance(pool, sell);
    const bout = outBalance(pool, buy);
    if (bin <= 0n || bout <= 0n) return null;
    const ps = assets[sell]?.precision ?? 0;
    const pb = assets[buy]?.precision ?? 0;
    const rate = (Number(bout) / 10 ** pb) / (Number(bin) / 10 ** ps);
    return Number.isFinite(rate) && rate > 0 ? rate : null;
  };
  const graph = indexPools(pools);
  let bestSafe: number | null = null;
  let bestUnsafe: number | null = null;
  const consider = (rate: number | null, safePath: boolean) => {
    if (rate == null) return;
    if (safePath) bestSafe = bestSafe == null || rate > bestSafe ? rate : bestSafe;
    else bestUnsafe = bestUnsafe == null || rate > bestUnsafe ? rate : bestUnsafe;
  };
  const deepest = new Map<string, { pool: PoolObject; depth: bigint }>();
  const keep = (key: string, pool: PoolObject, depth: bigint) => {
    const cur = deepest.get(key);
    if (!cur || depth > cur.depth) deepest.set(key, { pool, depth });
  };
  let direct: { pool: PoolObject; depth: bigint } | null = null;
  for (const edge of graph.get(from) ?? []) {
    if (edge.to === to) {
      const depth = outBalance(edge.pool, from);
      if (!direct || depth > direct.depth) direct = { pool: edge.pool, depth };
      continue;
    }
    if (edge.to === from || accountWhitelistRestricted(assets[edge.to])) continue;
    keep(`1:${edge.to}`, edge.pool, outBalance(edge.pool, edge.to));
  }
  if (direct) consider(marginal(direct.pool, from, to), true);
  for (const [key, hop1] of deepest) {
    const mid = key.slice(2);
    let best2: { pool: PoolObject; depth: bigint } | null = null;
    for (const hop2 of graph.get(mid) ?? []) {
      if (hop2.to !== to || hop2.pool.id === hop1.pool.id) continue;
      const depth = outBalance(hop2.pool, to);
      if (!best2 || depth > best2.depth) best2 = { pool: hop2.pool, depth };
    }
    if (!best2) continue;
    const r1 = marginal(hop1.pool, from, mid);
    const r2 = marginal(best2.pool, mid, to);
    consider(r1 != null && r2 != null ? r1 * r2 : null, isSafeIntermediate(mid, safeIds));
  }
  return bestSafe ?? bestUnsafe;
}

/**
 * Problems that must reject a route the user asked to execute.
 * Returns a Chinese error, or null when the hops are a valid chain.
 */
export function routeChainError(legs: HopLeg[], from: string, to: string, userMin: bigint): string | null {
  if (legs.length < 1 || legs.length > 2) return '兑换路径无效';
  if (from === to) return '兑换路径无效';
  if (legs[0]!.sellAsset !== from) return '兑换路径与卖出资产不符';
  if (legs[legs.length - 1]!.receiveAsset !== to) return '兑换路径与买入资产不符';
  if (new Set(legs.map((l) => l.poolId)).size !== legs.length) return '兑换路径的流动池重复';
  for (const leg of legs) {
    if (leg.amountToSell <= 0n || leg.minReceive <= 0n) return '数量必须大于 0';
  }
  if (legs.length === 2) {
    const a = legs[0]!, b = legs[1]!;
    if (a.receiveAsset !== b.sellAsset) return '兑换路径不连续';
    if (a.receiveAsset === from || a.receiveAsset === to) return '中间资产无效';
    if (b.amountToSell > a.minReceive) return '第二跳卖出数量超过第一跳最低接收';
  }
  if (userMin <= 0n) return '数量必须大于 0';
  if (legs[legs.length - 1]!.minReceive < userMin) return '最低接收低于已确认的数量';
  return null;
}

/** Pool balances after a quoted exchange. The taker fee stays in the pool. */
export function applyExchange(pool: PoolObject, q: Quote): PoolObject {
  let a = big(pool.balance_a), b = big(pool.balance_b);
  if (q.sellAsset === pool.asset_a) { a += q.poolReceives; b -= q.poolPays; }
  else { b += q.poolReceives; a -= q.poolPays; }
  return { ...pool, balance_a: a.toString(), balance_b: b.toString(), virtual_value: (a * b).toString() };
}

/**
 * Re-quote every liquidity_pool_exchange in order. When a later op trades the
 * same pool, it sees the balances after the earlier op. Ops on other pools are
 * quoted against those pools' original balances (the hops are only chained by
 * the amounts already written into the operations).
 */
export function sequentialSwapChecks(ops: Operation[], pools: PoolObject[], assets: Record<string, SwapAsset>): ExchangeCheck[] {
  const state = new Map(pools.map((p) => [p.id, p]));
  const out: ExchangeCheck[] = [];
  ops.forEach((op, i) => {
    if (op[0] !== EXCHANGE_OP) return;
    const d = op[1] as {
      pool?: string;
      amount_to_sell?: { amount?: string | number; asset_id?: string };
      min_to_receive?: { amount?: string | number; asset_id?: string };
    };
    const pool = state.get(String(d.pool ?? '')) ?? null;
    const minAmount = String(d.min_to_receive?.amount ?? '');
    const base: ExchangeCheck = { path: String(i), pool, minToReceive: minAmount };
    if (!pool) { out.push({ ...base, error: '链上找不到该流动池' }); return; }
    try {
      const sellAsset = String(d.amount_to_sell?.asset_id ?? '');
      const q = quoteExchange(pool, sellAsset, big(d.amount_to_sell?.amount ?? 0), assets);
      if (q.receiveAsset !== String(d.min_to_receive?.asset_id ?? '')) throw new Error('接收资产与流动池不匹配');
      state.set(pool.id, applyExchange(pool, q));
      out.push({
        ...base,
        pool,
        expectedReceive: q.receive.toString(),
        enough: q.receive >= big(minAmount || 0),
        priceImpactBps: q.priceImpactBps,
      });
    } catch (e) {
      out.push({ ...base, error: (e as Error).message });
    }
  });
  return out;
}
