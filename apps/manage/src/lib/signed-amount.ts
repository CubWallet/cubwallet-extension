import { parseAmount } from '../../../../src/lib/amount';

/** Parse a signed whole/decimal amount. A leading minus withdraws. Zero is rejected. */
export function parseSignedAmount(input: string, precision: number): bigint {
  const raw = input.trim();
  const neg = raw.startsWith('-');
  const body = neg ? raw.slice(1).trim() : raw;
  const value = parseAmount(body, precision);
  return neg ? -value : value;
}
