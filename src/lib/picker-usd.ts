/**
 * USD text for token-picker rows (unit price and balance value).
 * Shared by CubWallet Trade and the wallet asset picker.
 *
 * - Missing or non-finite values stay an em dash.
 * - Zero stays `$0.00`.
 * - Amounts ≥ 1 keep thousands separators and two decimal places.
 * - Positive amounts below $0.0001 show `<$0.0001`.
 * - Other amounts use at most 4 decimal places, half-up, trailing zeros stripped.
 */

export const PICKER_USD_MIN = 0.0001;
export const PICKER_USD_MAX_DECIMALS = 4;

function stripTrailingZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Half-up rounding to `decimals` places. */
function roundHalfUp(v: number, decimals: number): number {
  const d = Math.max(0, Math.min(18, Math.floor(decimals)));
  const factor = 10 ** d;
  const scaled = Number((v * factor).toPrecision(12));
  return Math.round(scaled) / factor;
}

function formatAtLeastOne(v: number): string {
  const cents = Math.round(Math.abs(v) * 100);
  const int = Math.floor(cents / 100);
  const frac = String(cents % 100).padStart(2, '0');
  const intFmt = String(int).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${intFmt}.${frac}`;
}

/** Format a picker USD amount. `null` / non-finite → `—`. */
export function formatPickerUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v < 0) return '-' + formatPickerUsd(-v);
  if (v === 0) return '$0.00';
  if (v >= 1) return formatAtLeastOne(v);
  if (v < PICKER_USD_MIN) return '<$0.0001';
  const rounded = roundHalfUp(v, PICKER_USD_MAX_DECIMALS);
  if (!(rounded > 0)) return '<$0.0001';
  if (rounded >= 1) return formatAtLeastOne(rounded);
  return '$' + stripTrailingZeros(rounded.toFixed(PICKER_USD_MAX_DECIMALS));
}
