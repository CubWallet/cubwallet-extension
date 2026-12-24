/**
 * Vesting withdrawable amount, matching vesting_balance_object.cpp.
 * The chain does not store a kind; cashback / worker / witness pay are inferred
 * from the policy the chain uses when it creates the balance.
 */

export type VestingKind = 'cashback' | 'worker' | 'witness' | 'market_fee_sharing' | 'other';

/** Witness pay is a coin-days balance with a one-day vest. */
export const WITNESS_PAY_VESTING_SECONDS = 86400;

export interface VestingViewRow {
  id: string;
  kind: VestingKind;
  assetId: string;
  total: string;
  withdrawable: string;
}

export type VestingPolicy =
  | { kind: 'linear'; begin: number; cliff: number; duration: number; beginBalance: bigint }
  | { kind: 'cdd'; vestingSeconds: number; startClaim: number; earned: bigint; lastUpdate: number }
  | { kind: 'instant' }
  | { kind: 'unknown' };

type Policy = VestingPolicy;

function chainSec(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.floor(v);
  const raw = String(v ?? '').trim();
  if (/^\d+$/.test(raw)) return Number(raw);
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z');
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

function big(v: unknown): bigint {
  try { return BigInt(String(v ?? 0)); } catch { return 0n; }
}

export function parseVestingPolicy(policy: unknown): VestingPolicy {
  if (!Array.isArray(policy) || policy.length < 1) return { kind: 'unknown' };
  const idx = Number(policy[0]);
  const body = (policy[1] ?? {}) as Record<string, unknown>;
  if (idx === 0) {
    return {
      kind: 'linear',
      begin: chainSec(body.begin_timestamp),
      cliff: Number(body.vesting_cliff_seconds ?? 0),
      duration: Number(body.vesting_duration_seconds ?? 0),
      beginBalance: big(body.begin_balance),
    };
  }
  if (idx === 1) {
    return {
      kind: 'cdd',
      vestingSeconds: Number(body.vesting_seconds ?? 0),
      startClaim: chainSec(body.start_claim),
      earned: big(body.coin_seconds_earned),
      lastUpdate: chainSec(body.coin_seconds_earned_last_update),
    };
  }
  if (idx === 2) return { kind: 'instant' };
  return { kind: 'unknown' };
}

export function classifyVesting(policy: unknown, cashbackSeconds?: number, balanceType?: unknown): VestingKind {
  const named = String(balanceType ?? '').trim();
  if (named === 'cashback' || named === 'worker' || named === 'witness' || named === 'market_fee_sharing') return named;
  const p = parseVestingPolicy(policy);
  if (p.kind === 'linear') return 'worker';
  if (p.kind === 'cdd') {
    if (cashbackSeconds != null && p.vestingSeconds === cashbackSeconds) return 'cashback';
    if (p.vestingSeconds === WITNESS_PAY_VESTING_SECONDS && cashbackSeconds !== WITNESS_PAY_VESTING_SECONDS) return 'witness';
    return 'other';
  }
  return 'other';
}

/**
 * Amount that vesting_balance_withdraw may take at `nowSec`.
 * Linear: nothing until after begin and the cliff; then begin_balance * elapsed / duration, minus what was already taken.
 * CDD: coin-seconds (capped at balance * vesting period) / vesting period. Nothing at or before start_claim.
 * Instant: the whole balance.
 */
export function vestingWithdrawable(policy: unknown, balanceAmount: bigint, nowSec: number): bigint {
  if (balanceAmount < 0n) throw new Error('锁仓余额无效');
  if (!Number.isInteger(nowSec)) throw new Error('时间无效');
  const p = parseVestingPolicy(policy);
  if (p.kind === 'instant') return balanceAmount;
  if (p.kind === 'unknown') return 0n;
  if (p.kind === 'linear') {
    if (!Number.isFinite(p.begin) || nowSec <= p.begin) return 0n;
    const elapsed = nowSec - p.begin;
    if (elapsed < p.cliff) return 0n;
    const vested = p.duration > 0 && elapsed < p.duration
      ? (p.beginBalance * BigInt(elapsed)) / BigInt(p.duration)
      : p.beginBalance;
    const withdrawn = p.beginBalance - balanceAmount;
    const allowed = vested - (withdrawn > 0n ? withdrawn : 0n);
    if (allowed <= 0n) return 0n;
    return allowed > balanceAmount ? balanceAmount : allowed;
  }
  if (!Number.isFinite(p.startClaim) || !Number.isFinite(p.lastUpdate)) return 0n;
  if (nowSec <= p.startClaim) return 0n;
  const period = BigInt(Math.max(p.vestingSeconds, 1));
  const delta = BigInt(Math.max(0, nowSec - p.lastUpdate));
  let earned = p.earned + balanceAmount * delta;
  const cap = balanceAmount * period;
  if (earned > cap) earned = cap;
  if (earned < 0n) earned = 0n;
  const allowed = earned / period;
  return allowed > balanceAmount ? balanceAmount : allowed;
}

/**
 * Home banner skips a vesting balance that is not worth withdrawing.
 *
 * A row is dust when any of these holds:
 * - the amount is zero or negative;
 * - a withdraw fee for the same asset is known and the amount is not greater than that fee
 *   (the home banner looks this fee up for BTS only);
 * - precision is 4 or more and the amount is below 0.01 of one whole token
 *   (0.0011 EUR at precision 4 is 11 raw units, and 0.01 of the token is 100, so it is skipped);
 * - precision is 3 and the amount is below 0.001 of one whole token;
 * - precision is 0–2 and the amount is below 1 raw unit.
 *
 * The token cutoff is strict: exactly 0.01 (or 0.001) of a token is still shown.
 */
export function isVestingDust(amount: bigint, precision: number, withdrawFee?: bigint | null): boolean {
  if (amount <= 0n) return true;
  if (withdrawFee != null && withdrawFee > 0n && amount <= withdrawFee) return true;
  const prec = Math.max(0, Math.floor(precision));
  const exp = prec >= 4 ? prec - 2 : prec >= 3 ? prec - 3 : 0;
  return amount < 10n ** BigInt(exp);
}

export const VESTING_KIND_LABEL: Record<VestingKind, { zh: string; en: string }> = {
  cashback: { zh: '手续费返还', en: 'Cashback' },
  worker: { zh: '预算项目', en: 'Worker' },
  witness: { zh: '见证人报酬', en: 'Witness pay' },
  market_fee_sharing: { zh: '市场手续费分成', en: 'Market fee sharing' },
  other: { zh: '其他', en: 'Other' },
};
