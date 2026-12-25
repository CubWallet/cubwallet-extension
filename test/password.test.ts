import { describe, it, expect } from 'vitest';
import { MIN_NEW_PASSWORD_LENGTH, passwordStrength } from '../src/lib/password';

describe('password strength', () => {
  it('requires at least 10 characters for a new password', () => {
    expect(MIN_NEW_PASSWORD_LENGTH).toBe(10);
    expect(passwordStrength('short').score).toBe(0);
    expect(passwordStrength('aaaaaaaa').score).toBe(0);
    expect(passwordStrength('12345678').score).toBe(0);
    expect(passwordStrength('Xk9#mpq2').score).toBe(0);
    expect(passwordStrength('Xk9#mpq2ab').score).toBeGreaterThanOrEqual(2);
    expect(passwordStrength('correct-Horse-battery-9').score).toBe(4);
  });
});
