import { describe, expect, it } from 'vitest';
import { filterPoolsByAssets } from '../apps/manage/src/lib/pool-filter';
import {
  GRID_CATALOG, allocateMarkBase, buildGridConfig, buildGridOperations, cancelGridOperations,
  decodeGridStorage, encodeGridStorage, groupOrdersByGrid, markOfOrder, planGrid, takeProfitReceive,
} from '../apps/manage/src/lib/grid-v3';
import { normalizeOperations, serializeTransaction, deserializeTransaction } from '../src/lib/ops';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { quotePerBaseFromBook, quotePerBaseFromTicker } from '../apps/manage/src/lib/grid-chain';

const pools = [
  { id: '1.19.1', assetA: { id: '1.3.0' }, assetB: { id: '1.3.113' } },
  { id: '1.19.2', assetA: { id: '1.3.113' }, assetB: { id: '1.3.0' } },
  { id: '1.19.3', assetA: { id: '1.3.0' }, assetB: { id: '1.3.121' } },
  { id: '1.19.4', assetA: { id: '1.3.121' }, assetB: { id: '1.3.113' } },
];

describe('pool list filters', () => {
  it('lists pools that contain asset A when only A is selected', () => {
    expect(filterPoolsByAssets(pools, '1.3.0', null).map((p) => p.id)).toEqual(['1.19.1', '1.19.2', '1.19.3']);
  });

  it('lists a pair in either order when both assets are selected', () => {
    expect(filterPoolsByAssets(pools, '1.3.0', '1.3.113').map((p) => p.id)).toEqual(['1.19.1', '1.19.2']);
    expect(filterPoolsByAssets(pools, '1.3.113', '1.3.0').map((p) => p.id)).toEqual(['1.19.1', '1.19.2']);
  });
});

describe('grid v3 simulation', () => {
  const base = { id: '1.3.0', symbol: 'BTS', precision: 5 };
  const quote = { id: '1.3.113', symbol: 'CNY', precision: 4 };

  it('reads BTS/CNY as CNY per 1 BTS, not the reciprocal', () => {
    const price = quotePerBaseFromTicker('0.039004978064862689');
    expect(price).toBe('0.039004978065');
    expect(Number(price)).toBeLessThan(1);
    expect(Number(price)).not.toBeCloseTo(25.63775316927666, 2);
    expect(quotePerBaseFromBook({
      bids: [{ price: '0.038925633464983194' }],
      asks: [{ price: '0.033000205289489777' }],
    })).toBe('0.035962919377');
    const current = Number(price);
    const plan = planGrid({
      base, quote,
      minPrice: String(current * 0.8),
      maxPrice: String(current * 1.2),
      currentPrice: price!,
      gridN: 8, quotePerGrid: '10', markBase: 4200000000,
    });
    expect(Number(plan.minPrice)).toBeCloseTo(current * 0.8, 6);
    expect(Number(plan.maxPrice)).toBeCloseTo(current * 1.2, 6);
    expect(plan.cells.filter((c) => c.side === 'buy').every((c) => Number(c.price) < current)).toBe(true);
    expect(plan.cells.filter((c) => c.side === 'sell').every((c) => Number(c.price) > current)).toBe(true);
    const buy = plan.cells.find((c) => c.side === 'buy')!;
    const buyBase = Number(buy.receiveAmount) / 1e5;
    expect(buyBase).toBeGreaterThan(200);
    expect(buyBase).toBeLessThan(400);
  });

  it('places reverse orders on the adjacent grid price', () => {
    const plan = planGrid({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 8, quotePerGrid: '10', markBase: 4200000000,
    });
    const buy = plan.cells[0]!;
    const buyReverseQuote = takeProfitReceive(BigInt(buy.sellAmount), BigInt(buy.receiveAmount), buy.spreadPercent);
    const buyReversePrice = Number(buyReverseQuote) / 1e4 / (Number(buy.receiveAmount) / 1e5);
    expect(buy.side).toBe('buy');
    expect(buy.price).toBe('0.0312');
    expect(buyReversePrice).toBeCloseTo(Number(plan.cells[1]!.price), 4);
    const sell = plan.cells[6]!;
    const sellReverseBase = takeProfitReceive(BigInt(sell.sellAmount), BigInt(sell.receiveAmount), sell.spreadPercent);
    const sellReversePrice = (Number(sell.receiveAmount) / 1e4) / (Number(sellReverseBase) / 1e5);
    expect(sell.side).toBe('sell');
    expect(sell.price).toBe('0.0429');
    expect(sellReversePrice).toBeCloseTo(Number(plan.cells[5]!.price), 4);
  });

  it('places buys below the current price and sells above it', () => {
    const plan = planGrid({
      base, quote, minPrice: '0.02', maxPrice: '0.06', currentPrice: '0.04',
      gridN: 4, quotePerGrid: '10', markBase: 4200000000,
    });
    expect(plan.cells.map((c) => c.side)).toEqual(['buy', 'buy', 'empty', 'sell']);
    expect(BigInt(plan.needBase)).toBeGreaterThan(0n);
    expect(BigInt(plan.needQuote)).toBeGreaterThan(0n);
    expect(plan.cells.every((c) => c.side === 'empty' || (BigInt(c.sellAmount) > 0n && BigInt(c.receiveAmount) > 0n))).toBe(true);
  });

  it('makes the reverse take-profit receive more of the sold asset than a zero spread would', () => {
    const back = takeProfitReceive(10000000n, 1000n, 83);
    expect(back).toBeGreaterThan(10000000n);
  });

  it('encodes grid config with the custom storage pack and groups live orders by marker', () => {
    const plan = planGrid({
      base, quote, minPrice: '0.03', maxPrice: '0.05', currentPrice: '0.04',
      gridN: 4, quotePerGrid: '5', markBase: 4200000100,
    });
    const config = buildGridConfig(plan, 'ab'.repeat(16), 1714568596);
    const hex = encodeGridStorage(config);
    expect(hex.startsWith('00')).toBe(true);
    const decoded = decodeGridStorage(hex);
    expect(decoded?.catalog).toBe(GRID_CATALOG);
    expect(decoded?.config?.grid_n).toBe(4);
    expect(decoded?.config?.mark_base).toBe(4200000100);
    const ops = buildGridOperations(plan, '1.2.9', config);
    expect(ops.at(-1)?.[0]).toBe('custom');
    expect(ops.filter((op) => op[0] === 'limit_order_create').length).toBe(plan.cells.filter((c) => c.side !== 'empty').length);
    const first = ops[0]![1] as { extensions: { on_fill: Array<[number, { repeat: boolean; expiration_seconds: number; size_percent: number }]> } };
    expect(first.extensions.on_fill[0]![1].repeat).toBe(true);
    expect(first.extensions.on_fill[0]![1].size_percent).toBe(10000);
    expect(markOfOrder({ on_fill: first.extensions.on_fill })).toBe(first.extensions.on_fill[0]![1].expiration_seconds);

    const normalized = normalizeOperations(ops.map(([name, data]) => [name, data]));
    const tx = { ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: normalized, extensions: [] };
    const round = deserializeTransaction(serializeTransaction(tx));
    expect(round.operations).toHaveLength(ops.length);
    expect(() => assertWalletDefiOps(normalized.filter((op) => op[0] !== 35), '1.2.9')).not.toThrow();
    expect(normalized.some((op) => op[0] === 35)).toBe(true);

    const live = ops.filter((op) => op[0] === 'limit_order_create').map((op, i) => ({
      id: `1.7.${i + 1}`,
      mark: ((op[1] as { extensions: { on_fill: Array<[number, { expiration_seconds: number }]> } }).extensions.on_fill[0]![1].expiration_seconds),
      sellAsset: '1.3.0', sellAmount: '1', receiveAsset: '1.3.113', receiveAmount: '1',
    }));
    const grouped = groupOrdersByGrid(live, [config]);
    expect(grouped[0]?.orders).toHaveLength(live.length);
    const cancel = cancelGridOperations('1.2.9', live.map((o) => o.id), config);
    expect(cancel.filter((op) => op[0] === 'limit_order_cancel')).toHaveLength(live.length);
    expect(decodeGridStorage(String((cancel.at(-1)![1] as { data: string }).data))?.remove).toBe(true);
  });

  it('allocates a free marker range', () => {
    expect(allocateMarkBase([4200000000, 4200000001], 2)).toBe(4200000002);
  });
});
