/** Credit borrow UI helpers: high-fee warnings and percent slices of the offer. */

export const CREDIT_HIGH_FEE_PERCENT = 10;
export const CREDIT_EXTREME_FEE_PERCENT = 50;

export function creditFeePercentValue(feeRateMillionths: number): number {
  if (!Number.isFinite(feeRateMillionths)) return 0;
  return feeRateMillionths / 10_000;
}

export function isHighCreditFee(feeRateMillionths: number): boolean {
  return creditFeePercentValue(feeRateMillionths) >= CREDIT_HIGH_FEE_PERCENT;
}

export function creditFeeRiskTone(feeRateMillionths: number): 'warn' | 'danger' | null {
  const pct = creditFeePercentValue(feeRateMillionths);
  if (pct >= CREDIT_EXTREME_FEE_PERCENT) return 'danger';
  if (pct >= CREDIT_HIGH_FEE_PERCENT) return 'warn';
  return null;
}

export function creditBorrowSlice(maxBorrow: bigint, pct: number): bigint {
  if (maxBorrow <= 0n) return 0n;
  if (!Number.isFinite(pct) || pct <= 0) return 0n;
  if (pct >= 100) return maxBorrow;
  return (maxBorrow * BigInt(Math.round(pct))) / 100n;
}

/** Percent buttons slice the plan cap, never the raw offer balance. */
export function creditBorrowPercentCap(planMaxBorrow: bigint | null | undefined): bigint {
  if (planMaxBorrow == null || planMaxBorrow <= 0n) return 0n;
  return planMaxBorrow;
}
