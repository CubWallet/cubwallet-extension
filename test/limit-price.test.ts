import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chartAxisPad, displayLimitPrice, formatLimitPrice, invertLimitPriceExact } from '../src/lib/limit-price';
import { invertLimitPriceText, typedLimitPrice } from '../src/lib/limit-order-form';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('limit price rounding', () => {
  it('rounds to at most 4 decimal places and strips trailing zeros', () => {
    expect(formatLimitPrice(0.0681346)).toBe('0.0681');
    expect(formatLimitPrice(15.73270261)).toBe('15.7327');
    expect(formatLimitPrice(0.065)).toBe('0.065');
    expect(formatLimitPrice(0.07)).toBe('0.07');
    expect(formatLimitPrice(1.2300)).toBe('1.23');
    expect(formatLimitPrice(2)).toBe('2');
    expect(formatLimitPrice(0.0001)).toBe('0.0001');
    expect(formatLimitPrice(0.00015)).toBe('0.0002');
    expect(formatLimitPrice(1.00004)).toBe('1');
  });

  it('keeps 4 significant digits when 4 decimal places would collapse to 0', () => {
    expect(formatLimitPrice(0.00001234567)).toBe('0.00001235');
    expect(formatLimitPrice(0.00004)).toBe('0.00004');
    expect(formatLimitPrice(0.00004999)).toBe('0.00004999');
    expect(formatLimitPrice(0.000000123456)).toBe('0.0000001235');
    expect(Number(formatLimitPrice(0.00001234567))).toBeGreaterThan(0);
  });

  it('returns empty or an em dash for missing prices, and inverts without the 4-decimal cap', () => {
    expect(formatLimitPrice(null)).toBe('');
    expect(formatLimitPrice(0)).toBe('');
    expect(formatLimitPrice(-1)).toBe('');
    expect(displayLimitPrice(null)).toBe('—');
    expect(displayLimitPrice(0.0681346)).toBe('0.0681');
    expect(invertLimitPriceExact('0.0681346')).toMatch(/^14\.6768/);
    expect(invertLimitPriceText('2', 4)).toBe('0.5');
    expect(typedLimitPrice('0.5', true, 5)).toBe('2');
  });

  it('wires the shared rule into the trade and wallet limit forms', () => {
    const trade = read('apps/trade/src/components/SwapLimitForm.tsx');
    const orders = read('src/ui/orders.tsx');
    const form = read('src/lib/limit-order-form.ts');
    expect(trade).toContain('formatLimitPrice');
    expect(trade).toContain('displayLimitPrice');
    expect(trade).not.toContain('formatOrderPrice');
    expect(orders).toContain('formatLimitPrice');
    expect(orders).toContain('displayLimitPrice');
    expect(orders).not.toContain('formatOrderPrice');
    expect(form).toContain("from './limit-price'");
    expect(form).toContain('formatLimitPrice');
    expect(trade).toContain('onPriceInput');
    expect(trade).toContain('setPrice(v)');
  });

  it('formats chart hover, axis and last-price labels with the same rule, and sizes the axis gutter to fit', () => {
    expect(displayLimitPrice(0.0355193)).toBe('0.0355');
    expect(displayLimitPrice(0.0372848)).toBe('0.0373');
    const chart = read('src/ui/price-chart.tsx');
    expect(chart).toContain("from '../lib/limit-price'");
    expect(chart).toContain('displayLimitPrice');
    expect(chart).toContain('chartAxisPad');
    expect(chart).not.toContain('fmtPrice(p, g.sig)');
    expect(chart).not.toContain('fmtPrice(last.close, g.sig)');
    expect(chartAxisPad(['0.0355', '0.0373'], true)).toBeGreaterThanOrEqual(54);
    expect(chartAxisPad(['0.00001235'], true)).toBeGreaterThan(chartAxisPad(['0.0355'], true));
    expect(chartAxisPad(['0.00001235'], false)).toBeGreaterThanOrEqual(64);
  });
});
