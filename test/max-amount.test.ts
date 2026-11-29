import { describe, expect, it } from 'vitest';
import { maxSpendable, maxSpendableDisplay } from '../src/lib/max-amount';

describe('maxSpendable', () => {
  it('subtracts the fee when paid in the same asset', () => {
    expect(maxSpendable(1_000_000n, 50_000n, true)).toBe(950_000n);
    expect(maxSpendableDisplay(1_000_000n, 50_000n, true, 5)).toBe('9.5');
  });

  it('returns the full balance when the fee is paid in another asset', () => {
    expect(maxSpendable(1_000_000n, 50_000n, false)).toBe(1_000_000n);
    expect(maxSpendableDisplay(1_000_000n, 50_000n, false, 5)).toBe('10');
  });

  it('never goes negative when the fee exceeds the balance', () => {
    expect(maxSpendable(100n, 500n, true)).toBe(0n);
    expect(maxSpendableDisplay(100n, 500n, true, 5)).toBe('0');
  });

  it('treats empty or negative inputs as zero-floored', () => {
    expect(maxSpendable(0n, 0n, true)).toBe(0n);
    expect(maxSpendable(-10n, 1n, true)).toBe(0n);
    expect(maxSpendable(100n, -1n, true)).toBe(100n);
  });
});
