/**
 * Limit-order price text: at most 4 decimal places (0.0001), trailing zeros stripped.
 * If 4 decimals would round a positive price to 0, keep 4 significant digits instead.
 */

export const LIMIT_PRICE_MAX_DECIMALS = 4;
export const LIMIT_PRICE_MIN_SIG_DIGITS = 4;

function stripTrailingZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Half-up rounding to `decimals` places, returned as a decimal string (no exponent). */
function roundHalfUp(v: number, decimals: number): string {
  const d = Math.max(0, Math.min(18, Math.floor(decimals)));
  const factor = 10 ** d;
  // Scale first, then restore 12 significant digits so 0.00015 rounds as 0.0002 rather than a float tail.
  const scaled = Number((v * factor).toPrecision(12));
  const rounded = Math.round(scaled);
  if (!(rounded > 0)) return '0';
  return stripTrailingZeros((rounded / factor).toFixed(d));
}

function significantDecimals(v: number, sig: number): number {
  const exp = Math.floor(Math.log10(v));
  return Math.max(0, sig - 1 - exp);
}

/**
 * Format a limit price for auto-fill and market display.
 * Empty string when the value is missing or not a positive finite number.
 */
export function formatLimitPrice(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '';
  const four = roundHalfUp(v, LIMIT_PRICE_MAX_DECIMALS);
  if (four && four !== '0' && Number(four) > 0) return four;
  const decimals = Math.min(18, Math.max(LIMIT_PRICE_MAX_DECIMALS, significantDecimals(v, LIMIT_PRICE_MIN_SIG_DIGITS)));
  const sig = roundHalfUp(v, decimals);
  return sig && sig !== '0' && Number(sig) > 0 ? sig : '';
}

/** Same rule as {@link formatLimitPrice}, with an em dash when there is no price. */
export function displayLimitPrice(v: number | null | undefined): string {
  return formatLimitPrice(v) || '—';
}

/** Right-axis gutter wide enough for the longest formatted chart price label. */
export function chartAxisPad(labels: readonly string[], compact = false): number {
  const fontPx = compact ? 10 : 11;
  const minPad = compact ? 54 : 64;
  const longest = labels.reduce((n, s) => Math.max(n, s && s !== '—' ? s.length : 0), 4);
  return Math.max(minPad, Math.ceil(longest * fontPx * 0.64) + 16);
}

/** Invert a typed price without the 4-decimal cap, so a user-entered value is not truncated. */
export function invertLimitPriceExact(price: string): string {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return '';
  const inv = 1 / n;
  if (!Number.isFinite(inv) || inv <= 0) return '';
  let s = inv.toFixed(16);
  if (s.includes('e') || s.includes('E')) s = inv.toFixed(18);
  return stripTrailingZeros(s);
}
