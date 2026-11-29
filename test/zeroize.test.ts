import { describe, it, expect } from 'vitest';
import { wipe, wipeAll, ZEROIZATION_LIMITS } from '../src/lib/bytes';

describe('zeroization helpers', () => {
  it('wipes a Uint8Array in place', () => {
    const b = new Uint8Array([1, 2, 3, 255]);
    wipe(b);
    expect([...b]).toEqual([0, 0, 0, 0]);
  });
  it('wipe is a no-op on null/undefined', () => {
    expect(() => wipe(null)).not.toThrow();
    expect(() => wipe(undefined)).not.toThrow();
  });
  it('wipeAll clears every entry', () => {
    const a = new Uint8Array([9, 8]);
    const b = new Uint8Array([7]);
    wipeAll([a, b, null]);
    expect([...a]).toEqual([0, 0]);
    expect([...b]).toEqual([0]);
  });
  it('documents JavaScript limits', () => {
    expect(ZEROIZATION_LIMITS).toMatch(/strings are immutable/i);
    expect(ZEROIZATION_LIMITS).toMatch(/fill\(0\)/);
  });
});
