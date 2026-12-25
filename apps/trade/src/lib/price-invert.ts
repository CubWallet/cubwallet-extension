/** Exact decimal reciprocal for the limit-price invert control. No IEEE floats. */

const PRICE_RE = /^\d+(\.\d+)?$/;

function splitDecimal(price: string): { digits: bigint; fracLen: number } | null {
  const t = price.trim();
  if (!PRICE_RE.test(t)) return null;
  const [i, f = ''] = t.split('.') as [string, string?];
  const digits = BigInt((i || '0') + f);
  if (digits <= 0n) return null;
  return { digits, fracLen: f.length };
}

function formatScaled(scaled: bigint, decimals: number): string {
  const neg = scaled < 0n;
  let v = neg ? -scaled : scaled;
  const s = v.toString().padStart(decimals + 1, '0');
  const int = s.slice(0, s.length - decimals) || '0';
  let frac = decimals > 0 ? s.slice(s.length - decimals) : '';
  frac = frac.replace(/0+$/, '');
  return (neg ? '-' : '') + int + (frac ? '.' + frac : '');
}

/** Reciprocal of a positive decimal string, rounded half-up to `decimals` places. */
export function invertDecimalPrice(price: string, decimals = 12): string {
  const p = splitDecimal(price);
  if (!p) return '';
  const d = Math.max(0, Math.min(18, Math.floor(decimals)));
  const scaleIn = 10n ** BigInt(p.fracLen);
  const scaleOut = 10n ** BigInt(d);
  // 1 / (digits / 10^frac) = 10^frac / digits; round half up into `d` places.
  const num = scaleIn * scaleOut;
  const scaled = (num * 2n + p.digits) / (p.digits * 2n);
  if (scaled <= 0n) return '';
  return formatScaled(scaled, d);
}

/** Canonical quote-per-token string shown in the input. Invert never rewrites the stored quote. */
export function shownLimitPrice(canonical: string, inverted: boolean, invertedDraft: string | null, decimals: number): string {
  if (!inverted) return canonical;
  if (invertedDraft != null) return invertedDraft;
  return invertDecimalPrice(canonical, decimals);
}

/** Convert a typed inverted price back to canonical quote-per-token. */
export function canonicalFromInvertedInput(invertedInput: string, decimals: number): string {
  return invertDecimalPrice(invertedInput, decimals);
}

/** Flip away and back without editing: restore the original canonical string (no second reciprocal). */
export function restoreCanonicalPrice(original: string): string {
  return original;
}
