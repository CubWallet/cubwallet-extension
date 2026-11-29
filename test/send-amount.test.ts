import { describe, expect, it } from 'vitest';
import { assetToFiat, fiatToAssetDisplay, formatFiatInput, isInsufficient, parseDisplayAmount } from '../src/lib/send-amount';

describe('parseDisplayAmount', () => {
  it('parses decimals up to precision and rejects longer fractions', () => {
    expect(parseDisplayAmount('1.5', 5)).toBe(150000n);
    expect(parseDisplayAmount('0.00001', 5)).toBe(1n);
    expect(parseDisplayAmount('1,234.5', 5)).toBe(123450000n);
    expect(parseDisplayAmount('0', 5)).toBe(0n);
    expect(parseDisplayAmount('1.123456', 5)).toBeNull();
    expect(parseDisplayAmount('abc', 5)).toBeNull();
    expect(parseDisplayAmount('', 5)).toBeNull();
  });
});

describe('isInsufficient', () => {
  it('compares against max display and treats equality as sufficient', () => {
    expect(isInsufficient('10', 5, '9.5')).toBe(true);
    expect(isInsufficient('9.5', 5, '9.5')).toBe(false);
    expect(isInsufficient('0.00001', 5, '136288.20532')).toBe(false);
    expect(isInsufficient('136288.20533', 5, '136288.20532')).toBe(true);
  });
});

describe('asset ↔ fiat toggle', () => {
  it('converts with unit price and two-decimal fiat input', () => {
    expect(assetToFiat('10', 5, 0.0635)).toBeCloseTo(0.635);
    expect(formatFiatInput(0.635)).toBe('0.64');
    expect(formatFiatInput(1234.5)).toBe('1234.50');
    expect(fiatToAssetDisplay('0.64', 5, 0.0635)).toBe('10.07874');
    expect(fiatToAssetDisplay('1.27', 5, 0.0635)).toBeTruthy();
  });
});
