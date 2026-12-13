/** Integer-only amount formatting/parsing (no floating point). */
import { presentError } from './error-en';

export interface BiError extends Error { en: string }

export function shownError(e: unknown, tr: (zh: string, en: string) => string): string {
  const err = e as BiError;
  const parts = presentError(err?.message || String(e), err?.en);
  if (parts.en) return tr(parts.zh, parts.en);
  return parts.zh;
}

export function biError(zh: string, en: string): BiError {
  const e = new Error(zh) as BiError;
  e.en = en;
  return e;
}

/** Same digits as formatAmount, without thousand separators. */
export function plainAmount(raw: string | number | bigint, precision: number): string {
  let v = BigInt(raw);
  const neg = v < 0n;
  if (neg) v = -v;
  const s = v.toString().padStart(precision + 1, '0');
  const int = s.slice(0, s.length - precision) || '0';
  let frac = precision > 0 ? s.slice(s.length - precision) : '';
  frac = frac.replace(/0+$/, '');
  return (neg ? '-' : '') + int + (frac ? '.' + frac : '');
}

export function formatAmount(raw: string | number | bigint, precision: number): string {
  let v = BigInt(raw);
  const neg = v < 0n;
  if (neg) v = -v;
  const s = v.toString().padStart(precision + 1, '0');
  const int = s.slice(0, s.length - precision) || '0';
  let frac = precision > 0 ? s.slice(s.length - precision) : '';
  frac = frac.replace(/0+$/, '');
  const intFmt = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + intFmt + (frac ? '.' + frac : '');
}

export function parseAmount(input: string, precision: number): bigint {
  const t = input.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw biError('金额格式无效', 'Invalid amount');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > precision) throw biError(`该资产最多 ${precision} 位小数`, `This asset allows at most ${precision} decimal places`);
  const v = BigInt(i + f.padEnd(precision, '0'));
  if (v <= 0n) throw biError('金额必须大于 0', 'Amount must be greater than 0');
  if (v >= 2n ** 63n) throw biError('金额过大', 'Amount is too large');
  return v;
}

/** Receive raw amount: `price` is receive units per 1 sell unit. */
export function amountFromPrice(sellRaw: bigint, sellPrecision: number, receivePrecision: number, price: string): bigint {
  if (sellRaw <= 0n) throw biError('卖出数量必须大于 0', 'The amount to sell must be greater than 0');
  // The price may have more decimals than the receive asset (e.g. 0.0000123 per unit): exact rational math.
  const t = price.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw biError('价格格式无效', 'The price format is invalid');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > 18) throw biError('价格最多 18 位小数', 'The price can have at most 18 decimal places');
  const num = BigInt(i + f);
  if (num <= 0n) throw biError('价格必须大于 0', 'The price must be greater than 0');
  return (sellRaw * num * 10n ** BigInt(receivePrecision)) / (10n ** BigInt(f.length) * 10n ** BigInt(sellPrecision));
}
