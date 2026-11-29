import { describe, expect, it } from 'vitest';
import { fiatValue, formatFiatApprox, formatFiatFixed, invertPrice, pickBtsFiat, tickerMid } from '../src/lib/prices';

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
  it('formats with an approx prefix', () => {
    expect(formatFiatApprox(12.3, 'CNY')).toMatch(/^≈ ¥/);
    expect(formatFiatApprox(12.3, 'USD')).toMatch(/^≈ \$/);
    expect(formatFiatFixed(12.3, 'CNY')).toMatch(/12\.30/);
    expect(formatFiatFixed(1.2, 'USD')).toMatch(/1\.20/);
  });
  it('inverts opposite-direction tickers', () => {
    expect(invertPrice(20)).toBeCloseTo(0.05);
    expect(invertPrice(0)).toBeNull();
  });
  it('picks the first usable BTS fiat price', () => {
    expect(pickBtsFiat([null, 0, 0.063, 0.07])).toBe(0.063);
  });
});
