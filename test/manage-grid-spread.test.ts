import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GRID_MAX_SPREAD_BPS, formatPrice, gridLadder, gridPrice, parsePrice, planGrid, planGridFromDeposits, spreadForNeighbor, takeProfitReceive,
} from '../apps/manage/src/lib/grid-v3';
import { buildGridPreviewRows, formatDisplayPrice, gridSpread, invertPriceText, rangeFromPreset } from '../apps/manage/src/lib/pool-add';

const base = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const quote = { id: '1.3.113', symbol: 'CNY', precision: 4 };

function spreadsClose(actual: number, expected: number, tol = 2) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
}

describe('geometric grid spread', () => {
  it('covers min and max exactly and stays strictly increasing', () => {
    for (const n of [2, 3, 6, 12, 20]) {
      const min = parsePrice('0.02');
      const max = parsePrice('0.06');
      const ladder = gridLadder(min, max, n);
      expect(ladder[0]).toBe(min);
      expect(ladder[n - 1]).toBe(max);
      expect(formatPrice(gridPrice(min, max, n, 0))).toBe('0.02');
      expect(formatPrice(gridPrice(min, max, n, n - 1))).toBe('0.06');
      for (let i = 1; i < n; i++) expect(ladder[i]! > ladder[i - 1]!).toBe(true);
    }
  });

  it('matches header gridSpread with each cell bps for ±20% and ±50%', () => {
    const current = '0.04';
    for (const pct of [20, 50]) {
      const range = rangeFromPreset(current, pct);
      for (const gridN of [2, 3, 6, 12, 20]) {
        const header = gridSpread(range.min, range.max, gridN, current);
        const plan = planGrid({
          base, quote, minPrice: range.min, maxPrice: range.max, currentPrice: current,
          gridN, quotePerGrid: '10', markBase: 4200000000,
        });
        expect(plan.cells[0]!.price).toBe(plan.minPrice);
        expect(plan.cells[gridN - 1]!.price).toBe(plan.maxPrice);
        const live = plan.cells.filter((c) => c.side !== 'empty');
        expect(live.length).toBeGreaterThan(0);
        for (const cell of live) {
          spreadsClose(cell.spreadPercent, header.bps, 1);
          expect(cell.spreadPercent).toBeLessThanOrEqual(GRID_MAX_SPREAD_BPS);
        }
        if (pct === 50 && gridN <= 3) {
          expect(header.bps).toBeGreaterThan(5000);
          expect(live.every((c) => c.spreadPercent > 5000)).toBe(true);
        }
      }
    }
  });

  it('does not collapse one-sided edge cells to 1 bps', () => {
    const sells = planGridFromDeposits({
      base, quote, minPrice: '0.05', maxPrice: '0.06', currentPrice: '0.04',
      gridN: 6, depositA: '12000', depositB: '0', markBase: 4200000400,
    });
    expect(sells.cells.every((c) => c.side === 'sell')).toBe(true);
    expect(sells.cells[0]!.spreadPercent).toBeGreaterThan(1);
    expect(sells.cells[0]!.price).toBe(sells.minPrice);

    const buys = planGridFromDeposits({
      base, quote, minPrice: '0.02', maxPrice: '0.03', currentPrice: '0.04',
      gridN: 6, depositA: '0', depositB: '180', markBase: 4200000500,
    });
    expect(buys.cells.every((c) => c.side === 'buy')).toBe(true);
    expect(buys.cells[5]!.spreadPercent).toBeGreaterThan(1);
    expect(buys.cells[5]!.price).toBe(buys.maxPrice);
  });

  it('searches take-profit spreads across the full uint16 range', () => {
    const sellRaw = 1_000_000n;
    const receiveRaw = 10_000n;
    const wide = takeProfitReceive(sellRaw, receiveRaw, 20000);
    expect(spreadForNeighbor(sellRaw, receiveRaw, wide)).toBe(20000);
    const maxed = takeProfitReceive(sellRaw, receiveRaw, GRID_MAX_SPREAD_BPS);
    expect(spreadForNeighbor(sellRaw, receiveRaw, maxed)).toBe(GRID_MAX_SPREAD_BPS);
    expect(spreadForNeighbor(sellRaw, receiveRaw, takeProfitReceive(sellRaw, receiveRaw, 1))).toBe(1);
  });

  it('sorts preview rows by display price high to low and inserts the market separator', () => {
    const plan = planGrid({
      base, quote, minPrice: '0.02', maxPrice: '0.06', currentPrice: '0.04',
      gridN: 6, quotePerGrid: '10', markBase: 4200000000,
    });
    const forward = buildGridPreviewRows(plan.cells, plan.currentPrice, false);
    const forwardPrices = forward.filter((r) => r.kind === 'order').map((r) => Number(r.displayPrice));
    expect(forwardPrices).toEqual([...forwardPrices].sort((a, b) => b - a));
    const marketAt = forward.findIndex((r) => r.kind === 'market');
    expect(marketAt).toBeGreaterThan(0);
    expect(forward[marketAt - 1]?.kind).toBe('order');
    expect((forward[marketAt - 1] as { cell: { side: string } }).cell.side).toBe('sell');
    expect((forward[marketAt + 1] as { cell: { side: string } }).cell.side).toBe('buy');
    expect(forward[marketAt]).toMatchObject({ kind: 'market', displayPrice: plan.currentPrice });

    const inverted = buildGridPreviewRows(plan.cells, plan.currentPrice, true);
    const invertedPrices = inverted.filter((r) => r.kind === 'order').map((r) => Number(r.displayPrice));
    expect(invertedPrices).toEqual([...invertedPrices].sort((a, b) => b - a));
    const invMarket = inverted.findIndex((r) => r.kind === 'market');
    expect(invMarket).toBeGreaterThan(0);
    expect(inverted[invMarket]).toMatchObject({ kind: 'market', displayPrice: invertPriceText(plan.currentPrice) });
    expect(Number(inverted[0] && inverted[0].kind === 'order' ? inverted[0].displayPrice : 0)).toBeGreaterThan(Number(invertPriceText(plan.currentPrice)));

    const wizard = readFileSync(join(__dirname, '../apps/manage/src/pages/PoolAddWizard.tsx'), 'utf8');
    const page = readFileSync(join(__dirname, '../apps/manage/src/pages/PoolGrid.tsx'), 'utf8');
    const book = readFileSync(join(__dirname, '../apps/manage/src/components/grid-order-book.tsx'), 'utf8');
    expect(wizard).toContain('<GridOrderBook');
    expect(page).toContain('<GridOrderBook');
    expect(book).toContain('buildGridPreviewRows(plan.cells, currentPrice, inverted)');
    expect(book).toContain('grid-market-row');
    expect(book).toContain('formatDisplayPrice(row.displayPrice)');
    expect(book).not.toContain('<th>#</th>');
  });

  it('formats long preview prices into compact display text without changing stored values', () => {
    expect(formatDisplayPrice('1234.56789')).toBe('1234.57');
    expect(formatDisplayPrice('123.456789')).toBe('123.457');
    expect(formatDisplayPrice('51.282051282051')).toBe('51.2821');
    expect(formatDisplayPrice('0.052939667168')).toBe('0.0529397');
    expect(formatDisplayPrice('0.039')).toBe('0.039');
    expect(formatDisplayPrice('0.001234567')).toBe('0.00123457');
    expect(formatDisplayPrice('0.0195')).toBe('0.0195');
    expect(formatDisplayPrice('0.035783431126')).toBe('0.0357834');
    const plan = planGrid({
      base, quote, minPrice: '0.0195', maxPrice: '0.0585', currentPrice: '0.039',
      gridN: 12, quotePerGrid: '10', markBase: 4200000000,
    });
    expect(plan.cells.some((c) => c.price.length > formatDisplayPrice(c.price).length)).toBe(true);
    expect(plan.cells[0]!.price).toBe(plan.minPrice);
    expect(plan.cells[11]!.price).toBe(plan.maxPrice);
  });
});
