import { describe, expect, it } from 'vitest';
import { minToReceive, preExchangeState, quoteExchange, type PoolObject, type SwapAsset } from '../src/lib/swap';
import {
  INTERMEDIATE_TOLERANCE_CAP_BPS, WHITE_LIST_FLAG, accountWhitelistRestricted, applyExchange, findRoutes,
  indicativeRate, quoteRoute, reachableAssets, reserveNetworkFee, routeChainError, sequentialSwapChecks, slippageSplit,
  type HopLeg,
} from '../src/lib/route';
import { groupRoutedSwaps } from '../src/lib/history-export';
import type { HistoryEntry } from '../src/lib/messages';
import type { Operation } from '../src/lib/ops';

const BTS = '1.3.0';
const CNY = '1.3.113';
const USD = '1.3.121';
const TIX = '1.3.500';
const SCAM = '1.3.9999';
const GATED = '1.3.8888';

function asset(id: string, symbol: string, options: Partial<SwapAsset['options']> = {}): SwapAsset {
  return { id, symbol, precision: 5, options: { flags: 0, market_fee_percent: 0, max_market_fee: 0, ...options } };
}

const ASSETS: Record<string, SwapAsset> = {
  [BTS]: asset(BTS, 'BTS'),
  [CNY]: asset(CNY, 'CNY'),
  [USD]: asset(USD, 'USD'),
  [TIX]: asset(TIX, 'TWENTIX'),
  [SCAM]: asset(SCAM, 'SCAM'),
  [GATED]: asset(GATED, 'GATED', { flags: WHITE_LIST_FLAG, whitelist_authorities: ['1.2.5'] }),
};
const SAFE = new Set([BTS, CNY, USD]);

function pool(id: string, a: string, b: string, ba: bigint, bb: bigint, taker = 0): PoolObject {
  return {
    id, asset_a: a, asset_b: b, balance_a: ba.toString(), balance_b: bb.toString(),
    share_asset: '1.3.100000', taker_fee_percent: taker, withdrawal_fee_percent: 0, virtual_value: (ba * bb).toString(),
  };
}

const DEEP = 1_000_000_000_000n;
const direct = pool('1.19.1', TIX, CNY, 1_000_000n, 1_000_000n);
const deepBts = pool('1.19.3', TIX, BTS, DEEP, DEEP);
const deepCny = pool('1.19.4', BTS, CNY, DEEP, DEEP);
const viaUsd1 = pool('1.19.5', TIX, USD, DEEP, DEEP);
const viaUsd2 = pool('1.19.6', USD, CNY, DEEP, DEEP);
const viaScam1 = pool('1.19.7', TIX, SCAM, DEEP, DEEP);
const viaScam2 = pool('1.19.8', SCAM, CNY, DEEP, DEEP);
const viaGate1 = pool('1.19.9', TIX, GATED, DEEP, DEEP);
const viaGate2 = pool('1.19.10', GATED, CNY, DEEP, DEEP);
const empty = pool('1.19.11', TIX, CNY, 0n, 1_000_000n);

describe('slippage split (total, not per hop)', () => {
  it('caps the intermediate slice at 0.1% and leaves the rest for the final output', () => {
    expect(INTERMEDIATE_TOLERANCE_CAP_BPS).toBe(10);
    expect(slippageSplit(50)).toEqual({ hop1Bps: 10, remainingBps: 40 });
    expect(slippageSplit(100)).toEqual({ hop1Bps: 10, remainingBps: 90 });
    expect(slippageSplit(10)).toEqual({ hop1Bps: 5, remainingBps: 5 });
    expect(slippageSplit(1)).toEqual({ hop1Bps: 0, remainingBps: 1 });
    expect(slippageSplit(0)).toEqual({ hop1Bps: 0, remainingBps: 0 });
    expect(() => slippageSplit(5001)).toThrow(/滑点/);
    expect(() => slippageSplit(1.5)).toThrow(/滑点/);
  });
});

describe('route enumeration, ranking and intermediate policy', () => {
  const pools = [direct, deepBts, deepCny, viaUsd1, viaUsd2, viaScam1, viaScam2, viaGate1, viaGate2, empty];

  it('quotes direct and safe 2-hop paths together and picks the largest output', () => {
    const { routes, error } = findRoutes(pools, TIX, CNY, 100_000_000n, 50, ASSETS, SAFE);
    expect(error).toBeUndefined();
    const ids = routes.map((r) => r.id);
    expect(ids).toContain('1.19.1');
    expect(ids).toContain('1.19.3>1.19.4');
    expect(ids).toContain('1.19.5>1.19.6');
    expect(ids.some((id) => id.includes('1.19.7') || id.includes('1.19.9'))).toBe(false);
    expect(routes[0]!.expectedOut >= routes[1]!.expectedOut).toBe(true);
    expect(routes[0]!.hops.length).toBe(2);
    expect(routes[0]!.expectedOut).toBeGreaterThan(routes.find((r) => r.hops.length === 1)!.expectedOut);
    expect(routes.every((r) => !r.unverified)).toBe(true);
    for (let i = 1; i < routes.length; i++) expect(routes[i - 1]!.expectedOut >= routes[i]!.expectedOut).toBe(true);
  });

  it('ignores empty pools and never reuses a pool or an endpoint as the intermediate', () => {
    const only = findRoutes([direct, empty, deepBts], TIX, CNY, 1000n, 50, ASSETS, SAFE);
    expect(only.routes.map((r) => r.id)).toEqual(['1.19.1']);
    const same = findRoutes([pool('1.19.20', TIX, BTS, DEEP, DEEP)], TIX, CNY, 1000n, 50, ASSETS, SAFE);
    expect(same.routes).toEqual([]);
  });

  it('falls back to an unverified intermediate only when nothing safe quotes', () => {
    const fallback = findRoutes([viaScam1, viaScam2, viaGate1, viaGate2], TIX, CNY, 1000n, 50, ASSETS, SAFE);
    expect(fallback.routes).toHaveLength(1);
    expect(fallback.routes[0]!.unverified).toBe(true);
    expect(fallback.routes[0]!.intermediate).toBe(SCAM);
    expect(fallback.routes.some((r) => r.intermediate === GATED)).toBe(false);
  });

  it('skips intermediates with an account whitelist flag or whitelist_authorities', () => {
    expect(accountWhitelistRestricted(ASSETS[GATED])).toBe(true);
    const authsOnly = asset(SCAM, 'SCAM', { whitelist_authorities: ['1.2.9'] });
    expect(accountWhitelistRestricted(authsOnly)).toBe(true);
    expect(accountWhitelistRestricted(ASSETS[BTS])).toBe(false);
    const flagged = { ...ASSETS, [SCAM]: authsOnly };
    const none = findRoutes([viaScam1, viaScam2], TIX, CNY, 1000n, 50, flagged, SAFE);
    expect(none.routes).toEqual([]);
  });

  it('applies marketRestriction to each hop', () => {
    const blocked = {
      ...ASSETS,
      [USD]: asset(USD, 'USD', { blacklist_markets: [CNY] }),
    };
    const { routes } = findRoutes([viaUsd1, viaUsd2, deepBts, deepCny], TIX, CNY, 1000n, 50, blocked, SAFE);
    expect(routes.map((r) => r.id)).toEqual(['1.19.3>1.19.4']);
    const onlyBlocked = findRoutes([viaUsd1, viaUsd2], TIX, CNY, 1000n, 50, blocked, SAFE);
    expect(onlyBlocked.routes).toEqual([]);
    expect(onlyBlocked.error).toMatch(/黑名单/);
  });

  it('lists assets reachable in one or two hops, not through a gated intermediate', () => {
    const ids = reachableAssets(pools, TIX, ASSETS);
    expect(ids).toContain(CNY);
    expect(ids).toContain(BTS);
    expect(ids).toContain(USD);
    expect(ids).toContain(SCAM);
    expect(ids).toContain(GATED); // direct pool into GATED
    const onlyThroughGate = reachableAssets([viaGate1, viaGate2], TIX, ASSETS);
    expect(onlyThroughGate).toContain(GATED);
    expect(onlyThroughGate).not.toContain(CNY);
  });
});

describe('2-hop quote: conservative input and total slippage', () => {
  it('sells hop 1 minimum into hop 2 and keeps the worst case inside the user slippage', () => {
    const route = quoteRoute([deepBts, deepCny], TIX, CNY, 10_000_000n, 50, ASSETS, SAFE);
    const hop1 = route.hops[0]!, hop2 = route.hops[1]!;
    expect(route.unverified).toBe(false);
    expect(route.intermediate).toBe(BTS);
    expect(hop1.minReceive).toBe(minToReceive(hop1.expected, 10));
    expect(hop2.amountToSell).toBe(hop1.minReceive);
    expect(hop2.quote.amountToSell).toBe(hop1.minReceive);
    expect(route.expectedOut).toBe(hop2.expected);
    expect(route.minOut).toBe(minToReceive(route.expectedOut, 40));
    expect(route.minOut >= minToReceive(route.expectedOut, 50)).toBe(true);
    expect(route.intermediateDust).toBe(hop1.expected - hop1.minReceive);
    expect(route.priceImpactBps).toBeGreaterThanOrEqual(0);
    const standalone = quoteExchange(deepCny, BTS, hop1.expected, ASSETS);
    expect(hop2.expected < standalone.receive).toBe(true);
  });

  it('a direct route still uses the full slippage on its single minimum', () => {
    const route = quoteRoute([direct], TIX, CNY, 1000n, 50, ASSETS, SAFE);
    expect(route.hops).toHaveLength(1);
    expect(route.minOut).toBe(minToReceive(route.expectedOut, 50));
    expect(route.intermediateDust).toBe(0n);
    expect(route.priceImpactBps).toBe(route.hops[0]!.quote.priceImpactBps);
  });

  it('0% slippage puts the minimum on the expected output of both hops', () => {
    const route = quoteRoute([deepBts, deepCny], TIX, CNY, 1000n, 0, ASSETS, SAFE);
    expect(route.hops[0]!.minReceive).toBe(route.hops[0]!.expected);
    expect(route.hops[1]!.amountToSell).toBe(route.hops[0]!.expected);
    expect(route.minOut).toBe(route.expectedOut);
  });
});

describe('network fee reserve', () => {
  it('subtracts both operation fees when the sold asset is BTS', () => {
    const r = reserveNetworkFee(10_00000n, BTS, 10_00000n, 1_00000n, 2);
    expect(r.feeTotal).toBe(2_00000n);
    expect(r.maxSell).toBe(8_00000n);
    expect(r.feeCovered).toBe(true);
    const short = reserveNetworkFee(1_00000n, BTS, 1_00000n, 1_00000n, 2);
    expect(short.maxSell).toBe(0n);
    expect(short.feeCovered).toBe(false);
  });

  it('keeps the full non-BTS balance and still requires BTS for the fees', () => {
    const ok = reserveNetworkFee(50_00000n, CNY, 5_00000n, 1_00000n, 2);
    expect(ok.maxSell).toBe(50_00000n);
    expect(ok.feeTotal).toBe(2_00000n);
    expect(ok.feeCovered).toBe(true);
    const short = reserveNetworkFee(50_00000n, CNY, 1_00000n, 1_00000n, 2);
    expect(short.maxSell).toBe(50_00000n);
    expect(short.feeCovered).toBe(false);
  });
});

describe('hop chain validation', () => {
  const legs = (secondSell: bigint, finalMin: bigint): HopLeg[] => [
    { poolId: '1.19.3', sellAsset: TIX, receiveAsset: BTS, amountToSell: 1000n, minReceive: 900n },
    { poolId: '1.19.4', sellAsset: BTS, receiveAsset: CNY, amountToSell: secondSell, minReceive: finalMin },
  ];

  it('accepts a chain whose second sell is within the first minimum and whose floor matches the confirmation', () => {
    expect(routeChainError(legs(900n, 800n), TIX, CNY, 800n)).toBeNull();
    expect(routeChainError(legs(899n, 800n), TIX, CNY, 800n)).toBeNull();
  });

  it('rejects a broken chain, an oversized second hop, a lowered floor, and a repeated pool', () => {
    expect(routeChainError(legs(901n, 800n), TIX, CNY, 800n)).toMatch(/第二跳/);
    expect(routeChainError(legs(900n, 799n), TIX, CNY, 800n)).toMatch(/低于已确认/);
    const broken = legs(900n, 800n);
    broken[1] = { ...broken[1]!, sellAsset: USD };
    expect(routeChainError(broken, TIX, CNY, 800n)).toMatch(/不连续/);
    const dup = legs(900n, 800n);
    dup[1] = { ...dup[1]!, poolId: '1.19.3' };
    expect(routeChainError(dup, TIX, CNY, 800n)).toMatch(/重复/);
    expect(routeChainError(legs(900n, 800n), TIX, USD, 800n)).toMatch(/买入资产/);
    const loop = legs(900n, 800n);
    loop[0] = { ...loop[0]!, receiveAsset: TIX };
    loop[1] = { ...loop[1]!, sellAsset: TIX };
    expect(routeChainError(loop, TIX, CNY, 800n)).toMatch(/中间资产/);
  });
});

describe('sequential swapChecks', () => {
  const book = pool('1.19.30', BTS, CNY, 1_000_000n, 2_000_000n);
  const other = pool('1.19.31', USD, CNY, 5_000_000n, 5_000_000n);
  const op = (poolId: string, sell: string, amt: bigint, recv: string): Operation => [63, {
    pool: poolId,
    amount_to_sell: { amount: amt.toString(), asset_id: sell },
    min_to_receive: { amount: '1', asset_id: recv },
  }];

  it('a single exchange matches an independent quote', () => {
    const q = quoteExchange(book, BTS, 10_000n, ASSETS);
    const [check] = sequentialSwapChecks([op('1.19.30', BTS, 10_000n, CNY)], [book], ASSETS);
    expect(check!.expectedReceive).toBe(q.receive.toString());
    expect(check!.enough).toBe(true);
    expect(check!.priceImpactBps).toBe(q.priceImpactBps);
    expect(check!.path).toBe('0');
  });

  it('a later hop on the same pool is quoted after the earlier fill', () => {
    const first = quoteExchange(book, BTS, 50_000n, ASSETS);
    const after = quoteExchange(applyExchange(book, first), BTS, 50_000n, ASSETS);
    const alone = quoteExchange(book, BTS, 50_000n, ASSETS);
    const checks = sequentialSwapChecks([
      op('1.19.30', BTS, 50_000n, CNY),
      op('1.19.30', BTS, 50_000n, CNY),
    ], [book], ASSETS);
    expect(checks[0]!.expectedReceive).toBe(first.receive.toString());
    expect(checks[1]!.expectedReceive).toBe(after.receive.toString());
    expect(BigInt(checks[1]!.expectedReceive!)).toBeLessThan(alone.receive);
  });

  it('hops on different pools keep their own balances and still run in order', () => {
    const a = quoteExchange(book, BTS, 10_000n, ASSETS);
    const b = quoteExchange(other, USD, 10_000n, ASSETS);
    const checks = sequentialSwapChecks([
      [0, { from: '1.2.1', to: '1.2.2', amount: { amount: '1', asset_id: BTS } }],
      op('1.19.30', BTS, 10_000n, CNY),
      op('1.19.31', USD, 10_000n, CNY),
    ], [book, other], ASSETS);
    expect(checks.map((c) => c.path)).toEqual(['1', '2']);
    expect(checks[0]!.expectedReceive).toBe(a.receive.toString());
    expect(checks[1]!.expectedReceive).toBe(b.receive.toString());
  });

  it('applyExchange is the inverse of preExchangeState', () => {
    const q = quoteExchange(book, BTS, 12345n, ASSETS);
    const post = applyExchange(book, q);
    const pre = preExchangeState(post, BTS, q.amountToSell, q.receive, [q.makerMarketFee, q.takerMarketFee, q.poolTakerFee]);
    expect(pre.balance_a.toString()).toBe(book.balance_a.toString());
    expect(pre.balance_b.toString()).toBe(book.balance_b.toString());
  });

  it('a missing pool is reported and does not throw', () => {
    const [check] = sequentialSwapChecks([op('1.19.99', BTS, 1n, CNY)], [book], ASSETS);
    expect(check!.error).toMatch(/找不到/);
    expect(check!.pool).toBeNull();
  });
});

describe('history groups two exchange ops from one transaction', () => {
  const row = (id: string, opIn: number, sell: string, recv: string, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
    id, block_num: 10, trx_id: 'aa', trx_in_block: 1, op_in_trx: opIn, opId: 63,
    name: 'liquidity_pool_exchange', label: '流动池兑换', summary: 'one', brief: 'one', risk: 'normal',
    op: [63, { account: '1.2.5', pool: '1.19.1', amount_to_sell: { amount: '100', asset_id: sell }, min_to_receive: { amount: '90', asset_id: recv } }],
    assetIds: [sell],
    ...extra,
  });

  it('collapses a newer second hop with the previous hop into A → M → B', () => {
    const hop2 = row('1.11.20', 1, BTS, CNY);
    const hop1 = row('1.11.19', 0, TIX, BTS);
    const [merged] = groupRoutedSwaps([hop2, hop1], { [TIX]: { symbol: 'TWENTIX' }, [BTS]: { symbol: 'BTS' }, [CNY]: { symbol: 'CNY' } });
    expect(merged!.brief).toBe('TWENTIX → BTS → CNY');
    expect(merged!.briefEn).toBe('TWENTIX → BTS → CNY');
    expect(merged!.summary).toBe('兑换 TWENTIX → BTS → CNY');
    expect(merged!.label).toBe('两跳兑换');
    expect(merged!.assetIds).toEqual(expect.arrayContaining([TIX, BTS, CNY]));
  });

  it('leaves unrelated or non-consecutive exchanges alone', () => {
    const a = row('1.11.20', 2, BTS, CNY);
    const b = row('1.11.19', 0, TIX, BTS);
    expect(groupRoutedSwaps([a, b], {}).map((x) => x.id)).toEqual(['1.11.20', '1.11.19']);
    const other = row('1.11.18', 0, TIX, BTS, { trx_id: 'bb' });
    const hop2 = row('1.11.20', 1, BTS, CNY);
    expect(groupRoutedSwaps([hop2, other], {}).map((x) => x.brief)).toEqual(['one', 'one']);
  });
});

describe('indicative rate before an amount is typed', () => {
  it('prefers a deep safe path over an empty direct pool', () => {
    const rate = indicativeRate([empty, deepBts, deepCny], TIX, CNY, ASSETS, SAFE);
    expect(rate).not.toBeNull();
    expect(rate!).toBeGreaterThan(0);
  });
});
