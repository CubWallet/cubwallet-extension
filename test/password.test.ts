import { describe, it, expect } from 'vitest';
import { passwordStrength } from '../src/lib/password';
describe('password strength', () => {
  it('scores', () => {
    expect(passwordStrength('short').score).toBe(0);
    expect(passwordStrength('aaaaaaaa').score).toBeLessThanOrEqual(1);
    expect(passwordStrength('12345678').score).toBeLessThanOrEqual(1);
    expect(passwordStrength('Xk9#mpq2').score).toBeGreaterThanOrEqual(2);
    expect(passwordStrength('correct-Horse-battery-9').score).toBe(4);
  });
});
