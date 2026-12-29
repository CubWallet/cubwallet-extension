import { describe, expect, it } from 'vitest';
import { FIAT_SYMBOLS, fiatValue, formatDisplayTotal, formatFiatApprox, formatFiatFixed, invertPrice, pickBtsFiat, tickerMid, totalDisplayValue } from '../src/lib/prices';

describe('tickerMid', () => {
  it('prefers latest, then mid of bid/ask', () => {
    expect(tickerMid({ latest: '0.12', highest_bid: '0.11', lowest_ask: '0.13' })).toBe(0.12);
    expect(tickerMid({ latest: '0', highest_bid: '0.11', lowest_ask: '0.13' })).toBeCloseTo(0.12);
    expect(tickerMid({ latest: '0', highest_bid: '0', lowest_ask: '0' })).toBeNull();
    expect(tickerMid(null)).toBeNull();
  });
});

describe('fiatValue', () => {
  it('multiplies amount × BTS-per-asset × BTS-fiat', () => {
    expect(fiatValue(10, 1, 0.06)).toBeCloseTo(0.6);
    expect(fiatValue(2, 50, 0.06)).toBeCloseTo(6);
    expect(fiatValue(10, null, 0.06)).toBeNull();
    expect(fiatValue(10, 1, null)).toBeNull();
  });
  it('formats estimated values with exactly two decimal places', () => {
    expect(formatFiatApprox(12.3, 'CNY')).toMatch(/^≈ ¥12\.30$/);
    expect(formatFiatApprox(12.3, 'USD')).toMatch(/^≈ \$12\.30$/);
    expect(formatFiatFixed(12.3, 'CNY')).toBe('≈ ¥12.30');
    expect(formatFiatFixed(1.2, 'USD')).toBe('≈ $1.20');
    expect(formatFiatFixed(0.001234, 'USD')).toBe('≈ $0.00');
    expect(formatFiatApprox(1234.5, 'USD')).toBe('≈ $1,234.50');
    expect(formatFiatFixed(0.016, 'CNY')).toBe('≈ ¥0.02');
    expect(formatFiatFixed(12.3, 'EUR')).toBe('≈ €12.30');
  });
  it('inverts opposite-direction tickers', () => {
    expect(invertPrice(20)).toBeCloseTo(0.05);
    expect(invertPrice(0)).toBeNull();
  });
  it('picks the first usable BTS fiat price', () => {
    expect(pickBtsFiat([null, 0, 0.063, 0.07])).toBe(0.063);
  });
});

describe('account display totals', () => {
  const balances = [
    { asset_id: '1.3.0', amount: '100000', precision: 5 },
    { asset_id: '1.3.113', amount: '20000', precision: 4 },
  ];
  const prices = {
    '1.3.0': { bts: 1, CNY: 0.5, USD: 0.07 },
    '1.3.113': { bts: 3, CNY: 1.5, USD: 0.21 },
  };
  it('follows CNY, USD, or BTS, and is empty when nothing is quoted', () => {
    expect(totalDisplayValue(balances, prices, 'CNY')).toBeCloseTo(3.5);
    expect(totalDisplayValue(balances, prices, 'USD')).toBeCloseTo(0.49);
    expect(totalDisplayValue([
      { asset_id: '1.3.0', amount: '100000', precision: 5 },
      { asset_id: '1.3.113', amount: '20000', precision: 4 },
    ], {
      '1.3.0': { bts: 1, CNY: 0.5, USD: 0.07, EUR: 0.06 },
      '1.3.113': { bts: 3, CNY: 1.5, USD: 0.21, EUR: 0.18 },
    }, 'EUR')).toBeCloseTo(0.42);
    expect(totalDisplayValue(balances, prices, 'BTS')).toBeCloseTo(7);
    expect(totalDisplayValue(balances, prices, 'none')).toBeNull();
    expect(totalDisplayValue(balances, {
      '1.3.0': { bts: 1, CNY: null, USD: null },
      '1.3.113': { bts: null, CNY: null, USD: null },
    }, 'USD')).toBeNull();
    expect(totalDisplayValue(balances, {
      '1.3.0': { bts: 1, CNY: null, USD: null },
      '1.3.113': { bts: null, CNY: null, USD: null },
    }, 'BTS')).toBeCloseTo(1);
  });
  it('renders an em dash when there is no valuation', () => {
    expect(formatDisplayTotal(null, 'CNY')).toBe('—');
    expect(formatDisplayTotal(null, 'USD')).toBe('—');
    expect(formatDisplayTotal(12.3, 'none')).toBe('—');
    expect(formatDisplayTotal(Number.NaN, 'USD')).toBe('—');
    expect(formatDisplayTotal(3.5, 'CNY')).toBe('≈ ¥3.50');
    expect(formatDisplayTotal(0.49, 'USD')).toBe('≈ $0.49');
    expect(formatDisplayTotal(0.42, 'EUR')).toBe('≈ €0.42');
    expect(formatDisplayTotal(7, 'BTS')).toBe('≈ 7 BTS');
    expect(formatDisplayTotal(null, 'CNY')).not.toMatch(/…|\.\.\./);
  });
});

describe('FIAT_SYMBOLS', () => {
  it('uses on-chain smartcoins only (no XBTSX/GDEX gateway assets)', () => {
    expect(FIAT_SYMBOLS.CNY).toEqual(['CNY', 'HONEST.CNY']);
    expect(FIAT_SYMBOLS.USD).toEqual(['HONEST.USD', 'USD']);
    expect(FIAT_SYMBOLS.EUR).toEqual(['EUR']);
    const all = [...FIAT_SYMBOLS.CNY, ...FIAT_SYMBOLS.USD, ...FIAT_SYMBOLS.EUR].join(' ');
    expect(all).not.toMatch(/XBTSX|GDEX/);
  });
});
