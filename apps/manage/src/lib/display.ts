/** Display helpers for grouped integers, dust amounts and compact prices. */
import { formatAmount } from '../../../../src/lib/amount';

/** Insert thousands separators into a plain numeric string. Leaves other text unchanged. */
export function formatGroupedNumber(value: string | number | null | undefined): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return raw;
  const neg = raw.startsWith('-');
  const body = neg ? raw.slice(1) : raw;
  const [intPart, frac] = body.split('.') as [string, string?];
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${frac != null ? `.${frac}` : ''}`;
}

/** Dust threshold in display units. Amounts at or above this stay fully visible. */
export const DUST_DISPLAY_UNITS = 0.0001;

/**
 * Format a chain integer amount with thousands separators.
 * Positive amounts smaller than 0.0001 (when the asset precision can represent that)
 * render as `<0.0001`. Normal small balances such as 0.0011 stay intact.
 */
export function formatDisplayAmount(raw: string | number | bigint, precision: number): string {
  let value: bigint;
  try { value = BigInt(raw); } catch { return formatAmount(raw as string, precision); }
  if (value === 0n) return '0';
  const prec = Math.max(0, Math.floor(precision) || 0);
  if (prec >= 4) {
    const abs = value < 0n ? -value : value;
    const threshold = 10n ** BigInt(prec - 4);
    if (abs > 0n && abs < threshold) return `${value < 0n ? '-' : ''}<0.0001`;
  }
  return formatAmount(value, prec);
}

export function isBlankMetric(value: string | null | undefined): boolean {
  const text = String(value ?? '').trim();
  return !text || text === '—' || text === '-' || text === '--';
}

export function isGlobalReadonlyHint(hint: string | null | undefined): boolean {
  const text = String(hint ?? '').trim();
  if (!text) return false;
  return /未检测到小熊钱包|请先连接钱包|未安装小熊钱包|CubWallet was not detected|Connect (the |your )?wallet|Please connect/i.test(text);
}
