/**
 * Max spendable amount for the send form: subtract the fee when it is paid
 * in the same asset as the transfer (typically BTS / 1.3.0).
 */
export function maxSpendable(balance: bigint, fee: bigint, feeSameAsset: boolean): bigint {
  const bal = balance < 0n ? 0n : balance;
  const f = fee < 0n ? 0n : fee;
  if (!feeSameAsset) return bal;
  const m = bal - f;
  return m < 0n ? 0n : m;
}

/** Decimal string with `precision` fraction digits, trimming trailing zeros. */
export function maxSpendableDisplay(balance: bigint, fee: bigint, feeSameAsset: boolean, precision: number): string {
  const raw = maxSpendable(balance, fee, feeSameAsset);
  if (precision < 0) precision = 0;
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const p = 10n ** BigInt(precision);
  const whole = v / p;
  const frac = v % p;
  if (frac === 0n) return `${neg ? '-' : ''}${whole}`;
  const fracStr = frac.toString().padStart(precision, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}.${fracStr}`;
}
