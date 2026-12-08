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

export interface UnpaidDeal {
  offerId: string;
  borrower: string;
  /** Remaining debt_amount on the deal (unpaid principal). */
  debt: bigint;
}

/**
 * Sum of unpaid debt_amount for one borrower on one offer.
 * That is credit_deal_summary.total_debt_amount: the evaluator reads it as already_borrowed.
 * Deals for other offers or other borrowers are ignored.
 */
export function sumUnpaidOnOffer(deals: readonly UnpaidDeal[], offerId: string, borrower: string): bigint {
  let sum = 0n;
  for (const d of deals) {
    if (d.offerId !== offerId || d.borrower !== borrower) continue;
    if (d.debt < 0n) throw new Error('未还数量无效');
    sum += d.debt;
  }
  return sum;
}

export interface BorrowRoom {
  /**
   * acceptable_borrowers[borrower] - already_borrowed, floored at 0.
   * null when acceptable_borrowers is empty: the evaluator skips the whitelist check.
   */
  remainingAllowance: bigint | null;
  alreadyBorrowed: bigint;
  /** Min of the caps before the min_deal_amount gate. */
  headroom: bigint;
  /**
   * Largest new borrow that is >= min_deal_amount and still within current_balance,
   * collateral capacity, and the whitelist remainder. 0 when no such amount exists.
   */
  maxBorrow: bigint;
}

/**
 * Caps from credit_offer_accept_evaluator::do_evaluate (bitshares-core):
 *   borrow_amount <= offer.current_balance
 *   borrow_amount >= offer.min_deal_amount
 *   if (!offer.acceptable_borrowers.empty()):
 *     borrower must be in that map
 *     already_borrowed + borrow_amount <= acceptable_borrowers[borrower]
 *   already_borrowed = credit_deal_summary(offer, borrower).total_debt_amount
 *     (sum of still-unpaid deal.debt_amount for that pair; 0 when no summary)
 * current_balance is already net of outstanding deals, so unpaid is not subtracted from it again.
 * Collateral capacity is the caller's multiply_and_round_up limit.
 */
export function borrowRoom(p: {
  currentBalance: bigint;
  minDeal: bigint;
  collateralMax: bigint;
  /** null or empty: acceptable_borrowers is empty. */
  whitelist: readonly { accountId: string; limit: bigint }[] | null;
  borrower: string;
  alreadyBorrowed: bigint;
}): BorrowRoom {
  if (p.currentBalance < 0n || p.minDeal < 0n || p.collateralMax < 0n || p.alreadyBorrowed < 0n) {
    throw new Error('数量无效');
  }
  const restricted = p.whitelist != null && p.whitelist.length > 0;
  let remainingAllowance: bigint | null = null;
  if (restricted) {
    const row = p.whitelist!.find((w) => w.accountId === p.borrower);
    if (!row || row.limit < 0n) remainingAllowance = 0n;
    else {
      const left = row.limit - p.alreadyBorrowed;
      remainingAllowance = left > 0n ? left : 0n;
    }
  }
  let room = p.collateralMax < p.currentBalance ? p.collateralMax : p.currentBalance;
  if (remainingAllowance != null && remainingAllowance < room) room = remainingAllowance;
  return {
    remainingAllowance,
    alreadyBorrowed: p.alreadyBorrowed,
    headroom: room,
    maxBorrow: room >= p.minDeal ? room : 0n,
  };
}

export interface CreditAcceptInput {
  collateral: bigint;
  priceBase: bigint;
  priceQuote: bigint;
  offerBalance: bigint;
  minDeal: bigint;
  /** null or empty: the offer does not restrict borrowers. */
  whitelist: readonly { accountId: string; limit: bigint }[] | null;
  borrower: string;
  /** Sum of this borrower's unpaid debt on this offer. Ignored by the chain when the whitelist is empty. */
  alreadyBorrowed: bigint;
  /** False while that sum has not been loaded and the offer has a whitelist. */
  unpaidKnown: boolean;
  borrow: bigint;
  feeRate: number;
  minDurationSeconds: number;
  maxDurationSeconds: number;
}

export interface CreditAcceptPlan {
  /** Min of collateral capacity, offer balance, whitelist remainder, then dropped to 0 when below min_deal. */
  maxBorrow: bigint;
  remainingAllowance: bigint | null;
  alreadyBorrowed: bigint;
  requiredCollateral: bigint;
  /** Fee if `borrow` is later repaid in one payment. */
  fee: bigint;
  /** The chain sets the deal length to the offer's max duration. */
  loanSeconds: number;
  problems: { zh: string; en: string }[];
}

export function creditAcceptPlan(p: CreditAcceptInput): CreditAcceptPlan {
  if (p.offerBalance < 0n || p.minDeal < 0n) throw new Error('报价数量无效');
  if (!Number.isInteger(p.minDurationSeconds) || p.minDurationSeconds < 0) throw new Error('最短期限无效');
  if (!Number.isInteger(p.maxDurationSeconds) || p.maxDurationSeconds < 0) throw new Error('最长期限无效');
  const byCollateral = maxBorrowForCollateral(p.collateral, p.priceBase, p.priceQuote);
  const restricted = p.whitelist != null && p.whitelist.length > 0;
  const problems: { zh: string; en: string }[] = [];
  if (restricted && !p.unpaidKnown) {
    problems.push({ zh: '还没读到该报价上的未还,不能计算剩余额度', en: 'Unpaid debt on this offer is not loaded yet, so the remaining allowance cannot be calculated' });
    return {
      maxBorrow: 0n,
      remainingAllowance: null,
      alreadyBorrowed: p.alreadyBorrowed,
      requiredCollateral: 0n,
      fee: creditFee(p.borrow < 0n ? 0n : p.borrow, p.feeRate),
      loanSeconds: p.maxDurationSeconds,
      problems,
    };
  }
  const room = borrowRoom({
    currentBalance: p.offerBalance,
    minDeal: p.minDeal,
    collateralMax: byCollateral,
    whitelist: p.whitelist,
    borrower: p.borrower,
    alreadyBorrowed: p.alreadyBorrowed,
  });
  const listed = !restricted || p.whitelist!.some((w) => w.accountId === p.borrower);
  if (restricted && !listed) problems.push({ zh: '不在允许的借款人名单中', en: 'This account is not on the borrower list' });
  else if (room.remainingAllowance === 0n) problems.push({ zh: '名单额度已被未还借款用完', en: 'Unpaid debt has used up the borrower allowance' });
  else if (room.headroom > 0n && room.headroom < p.minDeal) problems.push({ zh: '剩余可借低于最小成交额', en: 'The amount you can still borrow is below the minimum deal' });
  if (p.borrow > room.maxBorrow) problems.push({ zh: '借款超过可借上限', en: 'Borrow amount is above the maximum' });
  if (p.borrow > 0n && p.borrow < p.minDeal) problems.push({ zh: '低于该报价的最小成交额', en: 'Below this offer’s minimum deal' });
  if (p.minDurationSeconds > p.maxDurationSeconds) problems.push({ zh: '最短期限长于报价允许的最长期限', en: 'Minimum duration is longer than the offer allows' });
  const required = p.borrow > 0n ? requiredCollateral(p.borrow, p.priceBase, p.priceQuote) : 0n;
  if (p.borrow > 0n && required > p.collateral) problems.push({ zh: '抵押不足', en: 'Not enough collateral' });
  return {
    maxBorrow: room.maxBorrow,
    remainingAllowance: room.remainingAllowance,
    alreadyBorrowed: room.alreadyBorrowed,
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

/** Enabled offers with balance, then enabled empty, then disabled. Within a group, larger balance first. */
export function sortCreditOffers<T extends { enabled: boolean; currentBalance: string }>(rows: T[]): T[] {
  const bal = (o: T) => {
    try { return BigInt(o.currentBalance); } catch { return 0n; }
  };
  const rank = (o: T) => {
    const n = bal(o);
    if (o.enabled && n > 0n) return 0;
    if (o.enabled) return 1;
    return 2;
  };
  return [...rows].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const ba = bal(a);
    const bb = bal(b);
    if (ba !== bb) return ba > bb ? -1 : 1;
    return String((a as { id?: string }).id ?? '').localeCompare(String((b as { id?: string }).id ?? ''));
  });
}

export function creditOfferIdle<T extends { enabled: boolean; currentBalance: string }>(o: T): boolean {
  let bal = 0n;
  try { bal = BigInt(o.currentBalance); } catch { bal = 0n; }
  return !o.enabled || bal <= 0n;
}

/** Fee rate (millionths) and max duration from a wallet credit_offer_create, including inside a proposal. */
export function creditCreateTerms(ops: unknown[] | null | undefined): { feeRate: number; maxDurationSeconds: number } | null {
  const walk = (list: unknown[]): { feeRate: number; maxDurationSeconds: number } | null => {
    for (const item of list) {
      if (!Array.isArray(item) || item.length < 2) {
        const wrapped = item as { op?: unknown };
        if (wrapped?.op) {
          const hit = walk([wrapped.op]);
          if (hit) return hit;
        }
        continue;
      }
      const data = item[1] as Record<string, unknown>;
      const name = typeof item[0] === 'string' ? item[0] : '';
      if (name === 'credit_offer_create' || item[0] === 69) {
        const feeRate = Number(data.fee_rate);
        const maxDurationSeconds = Number(data.max_duration_seconds);
        if (Number.isFinite(feeRate) && Number.isFinite(maxDurationSeconds)) return { feeRate, maxDurationSeconds };
      }
      const inner = data?.proposed_ops;
      if (Array.isArray(inner)) {
        const hit = walk(inner.map((w) => (w as { op?: unknown })?.op ?? w));
        if (hit) return hit;
      }
    }
    return null;
  };
  return Array.isArray(ops) ? walk(ops) : null;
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
