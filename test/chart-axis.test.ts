import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chartAxisPad } from '../src/lib/chart-axis';
import { displayPrice, formatOrderPrice } from '../src/lib/market-mid';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('restored limit and chart price precision', () => {
  it('keeps v0.92.0 order-price and display precision', () => {
    expect(formatOrderPrice(0.00501536, 4)).toBe('0.00501536');
    expect(formatOrderPrice(0.0681346, 4)).toBe('0.0681346');
    expect(displayPrice(0.00501536)).toBe('0.00501536');
    expect(displayPrice(0.0355193)).toBe('0.0355193');
  });

  it('wires trade and wallet limit forms back to formatOrderPrice and displayPrice', () => {
    const trade = read('apps/trade/src/components/SwapLimitForm.tsx');
    const orders = read('src/ui/orders.tsx');
    const form = read('src/lib/limit-order-form.ts');
    const chart = read('src/ui/price-chart.tsx');
    const pair = read('apps/trade/src/components/PairPriceChart.tsx');
    expect(trade).toContain('formatOrderPrice');
    expect(trade).toContain('displayPrice');
    expect(trade).not.toContain('formatLimitPrice');
    expect(orders).toContain('formatOrderPrice');
    expect(orders).toContain('displayPrice');
    expect(orders).not.toContain('formatLimitPrice');
    expect(form).toContain("from './market-mid'");
    expect(form).toContain('formatOrderPrice');
    expect(chart).toContain("from '../lib/chart-axis'");
    expect(chart).toContain('chartAxisPad');
    expect(chart).toContain('displayPrice');
    expect(chart).toContain('overflow="visible"');
    expect(pair).toContain('displayPrice');
    expect(pair).not.toContain('displayLimitPrice');
  });

  it('sizes the axis gutter from the longest restored price label', () => {
    expect(chartAxisPad(['0.0355193', '0.0372848'], true)).toBeGreaterThanOrEqual(54);
    expect(chartAxisPad(['0.00501536'], true)).toBeGreaterThan(chartAxisPad(['0.0355'], true));
    expect(chartAxisPad(['0.00501536'], false)).toBeGreaterThanOrEqual(64);
  });
});
