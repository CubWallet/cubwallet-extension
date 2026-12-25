import { describe, expect, it } from 'vitest';
import { filterPoolsByAssets } from '../apps/manage/src/lib/pool-filter';
import {
  GRID_CATALOG, GRID_SEQ_KEY, allocateMarkBase, buildGridConfig, buildGridOperations, cancelGridOperations,
  computeGridEarnings, decodeGridStorage, decreaseGridOperations, deleteGridOperations,
  encodeGridStorage, formatGridNftLabel, gridPairFiatValue, groupOrdersByGrid, increaseGridOperations, lockedFromOrders, markOfOrder,
  nextGridSeq, normalizeGridConfig, planGrid, planGridFromDeposits, planRemainingGrid, previewDecrease, resolveGridLastSeq, takeProfitReceive,
} from '../apps/manage/src/lib/grid-v3';
import { gridNftLabelLayout, renderGridNftSvg } from '../apps/manage/src/lib/grid-nft';
import { previewGridPositions } from '../apps/manage/src/lib/grid-preview';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeOperations, serializeTransaction, deserializeTransaction } from '../src/lib/ops';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { quotePerBaseFromBook, quotePerBaseFromTicker, quotePerBaseFromTickerQuote } from '../apps/manage/src/lib/grid-chain';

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
    expect(Number(sell.price)).toBeGreaterThan(Number(plan.cells[5]!.price));
    expect(Number(sell.price)).toBeLessThan(Number(plan.maxPrice));
    expect(plan.cells[7]!.price).toBe(plan.maxPrice);
    expect(sellReversePrice).toBeCloseTo(Number(plan.cells[5]!.price), 4);
  });

  it('places buys below the current price and sells above it', () => {
    const plan = planGrid({
      base, quote, minPrice: '0.02', maxPrice: '0.06', currentPrice: '0.04',
      gridN: 4, quotePerGrid: '10', markBase: 4200000000,
    });
    expect(plan.cells.map((c) => c.side)).toEqual(['buy', 'buy', 'sell', 'sell']);
    expect(plan.cells[0]!.price).toBe('0.02');
    expect(plan.cells[3]!.price).toBe('0.06');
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
    expect(ops.filter((op) => op[0] === 'custom')).toHaveLength(1);
    const created = decodeGridStorage(String((ops.at(-1)![1] as { data: string }).data));
    expect(created?.entries.map((row) => row.key)).toEqual([config.id, GRID_SEQ_KEY]);
    expect(created?.lastSeq).toBe(config.seq);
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

describe('grid position NFT', () => {
  const base = { id: '1.3.0', symbol: 'BTS', precision: 5 };
  const quote = { id: '1.3.113', symbol: 'CNY', precision: 4 };

  it('normalizes a new position and falls back for old cubwallet.grid.v1 records', () => {
    const plan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 8, depositA: '12000', depositB: '180', markBase: 4200000000,
    });
    const config = buildGridConfig(plan, 'ab'.repeat(16), 1714568596, { seq: 3 });
    const pos = normalizeGridConfig(config);
    expect(pos.seq).toBe(3);
    expect(pos.shortId).toBe('ababab');
    expect(pos.pair).toEqual({ assetA: '1.3.0', assetB: '1.3.113' });
    expect(pos.gridCount).toBe(8);
    expect(pos.markerBase).toBe(4200000000);
    expect(BigInt(pos.depositedA)).toBe(BigInt(plan.needBase));
    expect(pos.withdrawnA).toBe('0');
    expect(config.da).toBe(plan.needBase);
    expect(JSON.stringify(config).length).toBeLessThan(1200);

    const legacy = normalizeGridConfig({
      v: 1, app: 'cubwallet', kind: 'grid', id: 'cd'.repeat(16),
      base: '1.3.0', quote: '1.3.113', min_price: '31200000000', max_price: '46800000000',
      price_precision: 12, price_unit: 'quote_per_base', grid_n: 4, quote_per_grid: '50000',
      mark_base: 4200000100, created: 1714568596, amountA: '90000000', amountB: '250000',
    });
    expect(legacy.depositedA).toBe('90000000');
    expect(legacy.depositedB).toBe('250000');
    expect(legacy.withdrawnA).toBe('0');
    expect(legacy.withdrawnB).toBe('0');
    const bare = normalizeGridConfig({
      v: 1, app: 'cubwallet', kind: 'grid', id: 'ef'.repeat(16),
      base: '1.3.0', quote: '1.3.113', min_price: '31200000000', max_price: '46800000000',
      price_precision: 12, price_unit: 'quote_per_base', grid_n: 4, quote_per_grid: '50000',
      mark_base: 4200000200, created: 1714568596,
    }, { amountA: '111', amountB: '222', seq: 2 });
    expect(bare.depositedA).toBe('111');
    expect(bare.depositedB).toBe('222');
    expect(bare.withdrawnA).toBe('0');
  });

  it('renders black-titanium vault card content for in-range and out-of-range positions', () => {
    const inn = renderGridNftSvg({
      seq: 1, shortId: 'a1b2c3', pair: 'BTS/CNY', minPrice: '0.0312', maxPrice: '0.0468',
      gridCount: 8, spreadBps: 86, inRange: true, accountName: 'clone', currentPrice: '0.039',
      assetAId: '1.3.0', assetBId: '1.3.113', instanceId: 'pos-1',
    });
    expect(inn).toContain('viewBox="0 0 290 500"');
    expect(inn).toContain('BTS / CNY');
    expect(inn).toContain('clone #1');
    expect(inn).toContain('MIN');
    expect(inn).toContain('0.0312');
    expect(inn).toContain('MAX');
    expect(inn).toContain('0.0468');
    expect(inn).toContain('0.86%');
    expect(inn).toContain('8 格');
    expect(inn).toContain('区间内');
    expect(inn).toContain('#f7fbff');
    expect(inn).not.toContain('textPath');
    const out = renderGridNftSvg({
      seq: 2, shortId: '90f8e7', pair: 'BTS/CNY', minPrice: '0.045', maxPrice: '0.06',
      gridCount: 6, spreadBps: 72, inRange: false, accountName: 'clone', currentPrice: '0.039',
      instanceId: 'pos-2',
    });
    expect(out).toContain('clone #2');
    expect(out).toContain('超区间');
    expect(out).toContain('#f0c27a');
    const preview = previewGridPositions();
    expect(preview.positions).toHaveLength(2);
    expect(preview.positions[0]?.seq).toBe(1);
    expect(preview.positions[1]?.seq).toBe(2);
    expect(preview.accountName).toBe('committee-account');
    expect(preview.lastSeq).toBe(2);
    expect(formatGridNftLabel(preview.accountName, preview.positions[0]!.seq)).toBe('committee-account #1');
  });

  it('keeps long account names inside the SVG card without dropping the serial', () => {
    const longName = 'abcdefghijklmnopqrstuvwxyz0123456789abcdefghijk';
    const layout = gridNftLabelLayout(longName, 12);
    expect(layout.fontSize).toBeLessThan(12);
    expect(layout.text.endsWith('#12')).toBe(true);
    const svg = renderGridNftSvg({
      seq: 12, shortId: 'abc123', pair: 'BTS/CNY', minPrice: '0.03', maxPrice: '0.05',
      gridCount: 4, spreadBps: 20, inRange: true, accountName: longName, instanceId: 'long-name',
    });
    expect(svg).toContain(`font-size="${layout.fontSize}"`);
    expect(svg).toContain('#12');
    expect(svg).toContain('clip-path');
  });

  it('shows the namespaced NFT label on the manage grid page', () => {
    const page = readFileSync(join(__dirname, '../apps/manage/src/pages/PoolGrid.tsx'), 'utf8');
    expect(page).toContain('formatGridNftLabel(accountName, position.seq)');
    expect(page).toContain('formatGridNftLabel(accountName, nextSeq)');
    expect(page).toContain('grid-nft-preview-seq');
    expect(page).toContain('grid-nft-detail-title');
    expect(page).toContain('accountName');
    expect(page).toContain("t('相对持仓超额收益', 'Excess vs HODL')");
    expect(page).not.toContain("t('网格收益', 'Grid PnL')");
    expect(page).toContain('grid-add-range-hint');
    const wizard = readFileSync(join(__dirname, '../apps/manage/src/pages/PoolAddWizard.tsx'), 'utf8');
    expect(wizard).toContain('formatGridNftLabel(accountName, nextSeq)');
    expect(wizard).toContain('previewGridPositions()');
  });

  it('continues seq after every position is deleted and stays compatible with old records', () => {
    expect(nextGridSeq([{ seq: 1 }, { seq: 2 }])).toBe(3);
    expect(nextGridSeq([], 2)).toBe(3);
    expect(resolveGridLastSeq({ counter: 0, historicalSeqs: [1, 2], activeSeqs: [] })).toBe(2);
    expect(resolveGridLastSeq({ counter: 4, historicalSeqs: [1, 2], activeSeqs: [2] })).toBe(4);
    expect(nextGridSeq([{ seq: 2 }], 2)).toBe(3);
    const legacy = normalizeGridConfig({
      v: 1, app: 'cubwallet', kind: 'grid', id: 'aa'.repeat(16),
      base: '1.3.0', quote: '1.3.113', min_price: '31200000000', max_price: '46800000000',
      price_precision: 12, price_unit: 'quote_per_base', grid_n: 4, quote_per_grid: '50000',
      mark_base: 4200000100, created: 1714568596,
    });
    expect(legacy.seq).toBe(1);
    expect(nextGridSeq([legacy.config], 0)).toBe(2);
  });

  it('computes locked value, net change, HODL excess and principal after deposits and withdrawals', () => {
    const earn = computeGridEarnings({
      lockedA: '150000000', lockedB: '800000',
      depositedA: '180000000', depositedB: '420000',
      withdrawnA: '20000000', withdrawnB: '50000',
      currentPrice: '0.04', precisionA: 5, precisionB: 4,
    });
    expect(earn.lockedA).toBe('150000000');
    expect(earn.currentQuote).toBeCloseTo(1500 * 0.04 + 80, 8);
    expect(earn.netA).toBe('-10000000');
    expect(earn.netB).toBe('430000');
    const hodl = 1800 * 0.04 + 42;
    const total = (1500 + 200) * 0.04 + (80 + 5);
    expect(earn.hodlQuote).toBeCloseTo(hodl, 8);
    expect(earn.totalQuote).toBeCloseTo(total, 8);
    expect(earn.excessQuote).toBeCloseTo(total - hodl, 8);
    expect(earn.excessPct).toBeCloseTo((total - hodl) / hodl, 8);

    const afterIncrease = computeGridEarnings({
      lockedA: '160000000', lockedB: '900000',
      depositedA: '190000000', depositedB: '520000',
      withdrawnA: '20000000', withdrawnB: '50000',
      currentPrice: '0.04', precisionA: 5, precisionB: 4,
    });
    expect(afterIncrease.depositedA).toBe('190000000');
    expect(afterIncrease.depositedB).toBe('520000');
    const afterDecrease = computeGridEarnings({
      lockedA: '120000000', lockedB: '675000',
      depositedA: '190000000', depositedB: '520000',
      withdrawnA: '60000000', withdrawnB: '275000',
      currentPrice: '0.04', precisionA: 5, precisionB: 4,
    });
    expect(afterDecrease.withdrawnA).toBe('60000000');
    expect(afterDecrease.withdrawnB).toBe('275000');
  });

  it('builds atomic increase, decrease and delete operations with compact custom payloads', () => {
    const plan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 4, depositA: '8000', depositB: '120', markBase: 4200000300,
    });
    const config = buildGridConfig(plan, '11'.repeat(16), 1714568596, { seq: 1 });
    const position = normalizeGridConfig(config);
    const live = plan.cells.filter((c) => c.side !== 'empty').map((c, i) => ({
      id: `1.7.${i + 1}`,
      mark: c.mark,
      sellAsset: c.sellAsset,
      sellAmount: c.sellAmount,
      receiveAsset: c.receiveAsset,
      receiveAmount: c.receiveAmount,
    }));
    const locked = lockedFromOrders(live, base.id, quote.id);
    const addPlan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 4, depositA: (BigInt(locked.amountA) + 100000000n).toString(),
      depositB: (BigInt(locked.amountB) + 200000n).toString(), markBase: 4200000300, raw: true,
    });
    const increased = increaseGridOperations({
      accountId: '1.2.9', position, orders: live, plan: addPlan, addA: '100000000', addB: '200000', now: 1714568600,
    });
    expect(increased.filter((op) => op[0] === 'limit_order_cancel')).toHaveLength(live.length);
    expect(increased.filter((op) => op[0] === 'limit_order_create').length).toBeGreaterThan(0);
    expect(increased.at(-1)?.[0]).toBe('custom');
    const incDecoded = decodeGridStorage(String((increased.at(-1)![1] as { data: string }).data));
    expect(incDecoded?.remove).toBe(false);
    expect(incDecoded?.config?.da).toBe((BigInt(position.depositedA) + 100000000n).toString());
    expect(incDecoded?.config?.db).toBe((BigInt(position.depositedB) + 200000n).toString());
    expect(incDecoded?.config?.mark_base).toBe(4200000300);
    expect((incDecoded?.config?.adj ?? []).at(-1)?.[1]).toBe(1);

    const cut = previewDecrease(locked.amountA, locked.amountB, 25);
    expect(BigInt(cut.withdrawA) + BigInt(cut.remainA)).toBe(BigInt(locked.amountA));
    const remainPlan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 4, depositA: cut.remainA, depositB: cut.remainB, markBase: 4200000300, raw: true,
    });
    const decreased = decreaseGridOperations({
      accountId: '1.2.9', position, orders: live, plan: remainPlan,
      withdrawA: cut.withdrawA, withdrawB: cut.withdrawB, now: 1714568700,
    });
    expect(decreased.filter((op) => op[0] === 'limit_order_cancel')).toHaveLength(live.length);
    const decDecoded = decodeGridStorage(String((decreased.at(-1)![1] as { data: string }).data));
    expect(decDecoded?.config?.wa).toBe(cut.withdrawA);
    expect(decDecoded?.config?.wb).toBe(cut.withdrawB);
    const full = previewDecrease(locked.amountA, locked.amountB, 100);
    expect(full.withdrawA).toBe(locked.amountA);
    expect(full.remainA).toBe('0');
    expect(full.remainB).toBe('0');

    const removed = deleteGridOperations('1.2.9', live.map((o) => o.id), position.config);
    expect(removed.filter((op) => op[0] === 'limit_order_cancel')).toHaveLength(live.length);
    const removedDecoded = decodeGridStorage(String((removed.at(-1)![1] as { data: string }).data));
    expect(removedDecoded?.remove).toBe(true);
    expect(removedDecoded?.entries.map((row) => row.key)).toEqual([position.id]);
    expect(removedDecoded?.entries.some((row) => row.key === GRID_SEQ_KEY)).toBe(false);

    const normalized = normalizeOperations(increased.map(([name, data]) => [name, data]));
    expect(normalized.some((op) => op[0] === 35)).toBe(true);
    expect(() => assertWalletDefiOps(normalized.filter((op) => op[0] !== 35), '1.2.9')).not.toThrow();
  });

  it('records actual returned funds on partial withdraw when the remainder cannot be replaced', () => {
    const plan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 4, depositA: '8000', depositB: '120', markBase: 4200000600,
    });
    const config = buildGridConfig(plan, '22'.repeat(16), 1714568596, { seq: 1 });
    const position = normalizeGridConfig(config);
    const live = liveOrders(plan);
    const locked = lockedFromOrders(live, base.id, quote.id);
    const cut = previewDecrease(locked.amountA, locked.amountB, 50);
    const remainPlan = planRemainingGrid({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 4, remainA: '1', remainB: '1', markBase: 4200000600,
    });
    expect(remainPlan).toBeNull();
    const decreased = decreaseGridOperations({
      accountId: '1.2.9', position, orders: live, plan: remainPlan,
      withdrawA: cut.withdrawA, withdrawB: cut.withdrawB, now: 1714568800,
    });
    expect(decreased.filter((op) => op[0] === 'limit_order_create')).toHaveLength(0);
    const decoded = decodeGridStorage(String((decreased.at(-1)![1] as { data: string }).data));
    expect(decoded?.config?.wa).toBe(locked.amountA);
    expect(decoded?.config?.wb).toBe(locked.amountB);
    expect(decoded?.config?.aa).toBe('0');
    expect(decoded?.config?.ab).toBe('0');
    const earn = computeGridEarnings({
      lockedA: '0', lockedB: '0',
      depositedA: decoded!.config!.da!, depositedB: decoded!.config!.db!,
      withdrawnA: decoded!.config!.wa!, withdrawnB: decoded!.config!.wb!,
      currentPrice: '0.039', precisionA: 5, precisionB: 4,
    });
    expect(earn.excessQuote).toBeCloseTo(0, 8);
    expect(earn.excessPct).toBeCloseTo(0, 8);
  });

  it('records the discarded one-sided remainder when price is outside the range', () => {
    const plan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 4, depositA: '8000', depositB: '120', markBase: 4200000700,
    });
    const config = buildGridConfig(plan, '33'.repeat(16), 1714568596, { seq: 1 });
    const position = normalizeGridConfig(config);
    const live = liveOrders(plan);
    const locked = lockedFromOrders(live, base.id, quote.id);
    const cut = previewDecrease(locked.amountA, locked.amountB, 25);
    const remainPlan = planRemainingGrid({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.05',
      gridN: 4, remainA: cut.remainA, remainB: cut.remainB, markBase: 4200000700,
    });
    expect(remainPlan).not.toBeNull();
    expect(remainPlan!.needBase).toBe('0');
    expect(BigInt(remainPlan!.needQuote)).toBe(BigInt(cut.remainB));
    const decreased = decreaseGridOperations({
      accountId: '1.2.9', position, orders: live, plan: remainPlan,
      withdrawA: cut.withdrawA, withdrawB: cut.withdrawB, now: 1714568900,
    });
    const decoded = decodeGridStorage(String((decreased.at(-1)![1] as { data: string }).data));
    expect(decoded?.config?.wa).toBe(locked.amountA);
    expect(decoded?.config?.wb).toBe((BigInt(locked.amountB) - BigInt(remainPlan!.needQuote)).toString());
    expect(decoded?.config?.aa).toBe('0');
    expect(decoded?.config?.ab).toBe(remainPlan!.needQuote);
    const earn = computeGridEarnings({
      lockedA: remainPlan!.needBase, lockedB: remainPlan!.needQuote,
      depositedA: decoded!.config!.da!, depositedB: decoded!.config!.db!,
      withdrawnA: decoded!.config!.wa!, withdrawnB: decoded!.config!.wb!,
      currentPrice: '0.05', precisionA: 5, precisionB: 4,
    });
    expect(earn.excessQuote).toBeCloseTo(0, 8);
    expect(earn.excessPct).toBeCloseTo(0, 8);
  });

  it('books out-of-range increases from the actual lock change, including a mistyped unused side', () => {
    const plan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
      gridN: 4, depositA: '8000', depositB: '120', markBase: 4200000800,
    });
    const config = buildGridConfig(plan, '44'.repeat(16), 1714568596, { seq: 1 });
    const position = normalizeGridConfig(config);
    const live = liveOrders(plan);
    const locked = lockedFromOrders(live, base.id, quote.id);
    const addA = '100000000';
    const addB = '200000';
    const addPlan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.05',
      gridN: 4, depositA: (BigInt(locked.amountA) + BigInt(addA)).toString(),
      depositB: (BigInt(locked.amountB) + BigInt(addB)).toString(), markBase: 4200000800, raw: true,
    });
    expect(addPlan.needBase).toBe('0');
    expect(BigInt(addPlan.needQuote)).toBe(BigInt(locked.amountB) + BigInt(addB));
    const increased = increaseGridOperations({
      accountId: '1.2.9', position, orders: live, plan: addPlan, addA, addB, now: 1714569000,
    });
    const decoded = decodeGridStorage(String((increased.at(-1)![1] as { data: string }).data));
    expect(decoded?.config?.da).toBe(position.depositedA);
    expect(decoded?.config?.db).toBe((BigInt(position.depositedB) + BigInt(addB)).toString());
    expect(decoded?.config?.wa).toBe(locked.amountA);
    expect(decoded?.config?.wb).toBe('0');
    expect(decoded?.config?.aa).toBe('0');
    expect(decoded?.config?.ab).toBe(addPlan.needQuote);
    const earn = computeGridEarnings({
      lockedA: addPlan.needBase, lockedB: addPlan.needQuote,
      depositedA: decoded!.config!.da!, depositedB: decoded!.config!.db!,
      withdrawnA: decoded!.config!.wa!, withdrawnB: decoded!.config!.wb!,
      currentPrice: '0.05', precisionA: 5, precisionB: 4,
    });
    expect(earn.excessQuote).toBeCloseTo(0, 8);
    expect(earn.excessPct).toBeCloseTo(0, 8);

    const belowPlan = planGridFromDeposits({
      base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.02',
      gridN: 4, depositA: (BigInt(locked.amountA) + BigInt(addA)).toString(),
      depositB: (BigInt(locked.amountB) + BigInt(addB)).toString(), markBase: 4200000800, raw: true,
    });
    expect(belowPlan.needQuote).toBe('0');
    const belowOps = increaseGridOperations({
      accountId: '1.2.9', position, orders: live, plan: belowPlan, addA, addB, now: 1714569100,
    });
    const belowDecoded = decodeGridStorage(String((belowOps.at(-1)![1] as { data: string }).data));
    expect(belowDecoded?.config?.da).toBe((BigInt(position.depositedA) + BigInt(addA)).toString());
    expect(belowDecoded?.config?.db).toBe(position.depositedB);
    expect(belowDecoded?.config?.wb).toBe(locked.amountB);
    const belowEarn = computeGridEarnings({
      lockedA: belowPlan.needBase, lockedB: belowPlan.needQuote,
      depositedA: belowDecoded!.config!.da!, depositedB: belowDecoded!.config!.db!,
      withdrawnA: belowDecoded!.config!.wa!, withdrawnB: belowDecoded!.config!.wb!,
      currentPrice: '0.02', precisionA: 5, precisionB: 4,
    });
    expect(belowEarn.excessQuote).toBeCloseTo(0, 8);
  });

  it('derives the missing fiat price from the pair price and returns null when neither side can be priced', () => {
    const both = gridPairFiatValue({
      amountA: '100000000', amountB: '400000', precisionA: 5, precisionB: 4,
      fiatA: 0.04, fiatB: 1, price: '0.04',
    });
    expect(both).toBeCloseTo(1000 * 0.04 + 40, 8);
    const fromQuote = gridPairFiatValue({
      amountA: '100000000', amountB: '400000', precisionA: 5, precisionB: 4,
      fiatA: null, fiatB: 1, price: '0.04',
    });
    expect(fromQuote).toBeCloseTo(1000 * 0.04 + 40, 8);
    const fromBase = gridPairFiatValue({
      amountA: '100000000', amountB: '400000', precisionA: 5, precisionB: 4,
      fiatA: 0.04, fiatB: null, price: '0.04',
    });
    expect(fromBase).toBeCloseTo(1000 * 0.04 + 40, 8);
    expect(gridPairFiatValue({
      amountA: '100000000', amountB: '400000', precisionA: 5, precisionB: 4,
      fiatA: null, fiatB: 1, price: '',
    })).toBeNull();
    expect(gridPairFiatValue({
      amountA: '100000000', amountB: '400000', precisionA: 5, precisionB: 4,
      fiatA: null, fiatB: null, price: '0.04',
    })).toBeNull();
  });

  it('prefers a live bid/ask mid over a stale last trade for pair prices', () => {
    expect(quotePerBaseFromTickerQuote({
      latest: '0.01', highest_bid: '0.038', lowest_ask: '0.040',
    })).toBe('0.039');
    expect(quotePerBaseFromTickerQuote({
      latest: '0.039', highest_bid: '0', lowest_ask: '0',
    })).toBe('0.039');
    expect(quotePerBaseFromTicker('0.039004978064862689')).toBe('0.039004978065');
  });
});

function liveOrders(plan: ReturnType<typeof planGridFromDeposits>) {
  return plan.cells.filter((c) => c.side !== 'empty').map((c, i) => ({
    id: `1.7.${i + 1}`,
    mark: c.mark,
    sellAsset: c.sellAsset,
    sellAmount: c.sellAmount,
    receiveAsset: c.receiveAsset,
    receiveAmount: c.receiveAmount,
  }));
}
