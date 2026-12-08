/**
 * Credit-offer math matching bitshares-core credit_offer_evaluator.
 * Fee is ceil(amount * fee_rate / 1_000_000), not annualized.
 * Collateral price has the debt asset as base; required collateral is
 * borrow.multiply_and_round_up(price) = ceil(borrow * quote / base).
 */

export const CREDIT_FEE_DENOM = 1_000_000n;

export const AUTO_REPAY = [
  { id: 0, zh: '不自动还款', en: 'No auto-repay' },
  { id: 1, zh: '余额够时一次还清', en: 'Repay in full only when the balance covers it' },
  { id: 2, zh: '有多少还多少', en: 'Repay as much as the balance allows' },
] as const;

export function assertFeeRate(feeRate: number): void {
  if (!Number.isInteger(feeRate) || feeRate < 0 || feeRate > Number(CREDIT_FEE_DENOM)) {
    throw new Error('费率必须是 0–1000000 的整数(百万分比)');
  }
}

/** Chain repay fee: round the product up. A zero amount or rate is zero. */
export function creditFee(amount: bigint, feeRate: number): bigint {
  if (amount < 0n) throw new Error('金额无效');
  assertFeeRate(feeRate);
  if (amount === 0n || feeRate === 0) return 0n;
  const num = amount * BigInt(feeRate);
  return (num + CREDIT_FEE_DENOM - 1n) / CREDIT_FEE_DENOM;
}

/**
 * Largest borrow whose rounded-up collateral requirement is still <= `collateral`.
 * ceil(borrow * quote / base) <= collateral  <=>  borrow <= floor(collateral * base / quote).
 */
export function maxBorrowForCollateral(collateral: bigint, priceBase: bigint, priceQuote: bigint): bigint {
  if (collateral < 0n) throw new Error('抵押数量无效');
  if (priceBase <= 0n || priceQuote <= 0n) throw new Error('抵押价格无效');
  if (collateral === 0n) return 0n;
  return (collateral * priceBase) / priceQuote;
}

/** Required collateral, rounded up the way the chain does. */
export function requiredCollateral(borrow: bigint, priceBase: bigint, priceQuote: bigint): bigint {
  if (borrow < 0n) throw new Error('借款数量无效');
  if (priceBase <= 0n || priceQuote <= 0n) throw new Error('抵押价格无效');
  if (borrow === 0n) return 0n;
  return (borrow * priceQuote + priceBase - 1n) / priceBase;
}

/** Collateral returned on a partial repay (floor). A full repay returns all of it. */
export function collateralReleased(repay: bigint, debt: bigint, collateral: bigint): bigint {
  if (repay < 0n || debt < 0n || collateral < 0n) throw new Error('数量无效');
  if (repay === 0n || debt === 0n || collateral === 0n) return 0n;
  if (repay >= debt) return collateral;
  return (repay * collateral) / debt;
}

export interface CreditAcceptInput {
  collateral: bigint;
  priceBase: bigint;
  priceQuote: bigint;
  offerBalance: bigint;
  minDeal: bigint;
  /** null when the offer has no borrower list. */
  borrowerRemaining: bigint | null;
  borrow: bigint;
  feeRate: number;
  minDurationSeconds: number;
  maxDurationSeconds: number;
}

export interface CreditAcceptPlan {
  /** Min of collateral capacity, offer balance and any borrower cap. */
  maxBorrow: bigint;
  requiredCollateral: bigint;
  /** Fee if `borrow` is later repaid in one payment. */
  fee: bigint;
  /** The chain sets the deal length to the offer's max duration. */
  loanSeconds: number;
  problems: string[];
}

export function creditAcceptPlan(p: CreditAcceptInput): CreditAcceptPlan {
  if (p.offerBalance < 0n || p.minDeal < 0n) throw new Error('报价数量无效');
  if (!Number.isInteger(p.minDurationSeconds) || p.minDurationSeconds < 0) throw new Error('最短期限无效');
  if (!Number.isInteger(p.maxDurationSeconds) || p.maxDurationSeconds < 0) throw new Error('最长期限无效');
  const byCollateral = maxBorrowForCollateral(p.collateral, p.priceBase, p.priceQuote);
  let maxBorrow = byCollateral < p.offerBalance ? byCollateral : p.offerBalance;
  if (p.borrowerRemaining != null) {
    const left = p.borrowerRemaining < 0n ? 0n : p.borrowerRemaining;
    if (left < maxBorrow) maxBorrow = left;
  }
  const problems: string[] = [];
  if (p.borrowerRemaining != null && p.borrowerRemaining <= 0n) problems.push('不在允许的借款人名单中或额度已用完');
  if (p.borrow > maxBorrow) problems.push('借款超过可借上限');
  if (p.borrow > 0n && p.borrow < p.minDeal) problems.push('低于该报价的最小成交额');
  if (p.minDurationSeconds > p.maxDurationSeconds) problems.push('最短期限长于报价允许的最长期限');
  const required = p.borrow > 0n ? requiredCollateral(p.borrow, p.priceBase, p.priceQuote) : 0n;
  if (p.borrow > 0n && required > p.collateral) problems.push('抵押不足');
  return {
    maxBorrow,
    requiredCollateral: required,
    fee: creditFee(p.borrow < 0n ? 0n : p.borrow, p.feeRate),
    loanSeconds: p.maxDurationSeconds,
    problems,
  };
}

/** Price whose base is 1.0 of the debt asset and quote is `perUnit` of collateral. */
export function collateralPriceFromPerUnit(
  debtAsset: string, debtPrecision: number, collateralAsset: string, collateralPrecision: number, perUnitRaw: bigint,
): { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } } {
  if (!/^1\.3\.\d+$/.test(debtAsset) || !/^1\.3\.\d+$/.test(collateralAsset)) throw new Error('抵押资产无效');
  if (debtAsset === collateralAsset) throw new Error('抵押资产不能与借款资产相同');
  if (perUnitRaw <= 0n) throw new Error('抵押比例必须大于 0');
  if (!Number.isInteger(debtPrecision) || debtPrecision < 0 || debtPrecision > 12) throw new Error('精度无效');
  const base = 10n ** BigInt(debtPrecision);
  return {
    base: { amount: base.toString(), asset_id: debtAsset },
    quote: { amount: perUnitRaw.toString(), asset_id: collateralAsset },
  };
}

export function chainTimePlus(seconds: number, nowMs = Date.now()): string {
  if (!Number.isInteger(seconds) || seconds < 0) throw new Error('时间无效');
  return new Date(nowMs + seconds * 1000).toISOString().slice(0, 19);
}

export function parseChainTime(chain: string): number {
  const raw = String(chain ?? '').trim();
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z');
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}
