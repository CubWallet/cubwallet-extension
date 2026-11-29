/**
 * Display/parse helpers for the multi-step Send amount screen
 * (asset ↔ fiat toggle, max / insufficient checks). Integer compare via bigint.
 */
import { formatAmount, parseAmount } from './amount';

/** Parse a user-typed decimal (commas allowed) to satoshis; 0 is allowed. Invalid → null. */
export function parseDisplayAmount(input: string, precision: number): bigint | null {
  const t = input.trim().replace(/,/g, '');
  if (!t || t === '.' || t === '-.') return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [i, f = ''] = t.split('.') as [string, string];
  if (f.length > precision) return null;
  try {
    return BigInt(i + f.padEnd(precision, '0'));
  } catch {
    return null;
  }
}

export function isInsufficient(input: string, precision: number, maxDisplay: string): boolean {
  const v = parseDisplayAmount(input, precision);
  const max = parseDisplayAmount(String(maxDisplay).replace(/,/g, ''), precision);
  if (v == null || max == null) return false;
  return v > max;
}

export function assetToFiat(input: string, precision: number, unitPrice: number): number | null {
  const v = parseDisplayAmount(input, precision);
  if (v == null || !(unitPrice > 0) || !Number.isFinite(unitPrice)) return null;
  const amt = Number(v) / 10 ** precision;
  if (!Number.isFinite(amt)) return null;
  return amt * unitPrice;
}

/** Convert a fiat entry to an asset display string (no thousands separators), rounded to precision. */
export function fiatToAssetDisplay(fiatInput: string, precision: number, unitPrice: number): string | null {
  const n = Number(String(fiatInput).trim().replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0 || !(unitPrice > 0)) return null;
  const raw = BigInt(Math.round(n / unitPrice * 10 ** precision));
  return formatAmount(raw.toString(), precision).replace(/,/g, '');
}

/** Two-decimal string for the fiat-mode amount input (no currency symbol). */
export function formatFiatInput(value: number): string {
  if (!Number.isFinite(value)) return '0.00';
  const sign = value < 0 ? '-' : '';
  const cents = Math.round(Math.abs(value) * 100);
  const int = Math.floor(cents / 100);
  const frac = String(cents % 100).padStart(2, '0');
  return `${sign}${int}.${frac}`;
}

export function tryParseAmount(input: string, precision: number): bigint | null {
  try {
    return parseAmount(input.trim().replace(/,/g, ''), precision);
  } catch {
    return null;
  }
}
