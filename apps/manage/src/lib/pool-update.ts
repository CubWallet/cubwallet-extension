import { percentToHundredths } from './fees';

export interface PoolFeeUpdate {
  taker_fee_percent?: number;
  withdrawal_fee_percent?: number;
}

/**
 * Build a liquidity_pool_update payload.
 * The chain only accepts withdrawal_fee_percent when it is 0, and a taker-fee
 * change is rejected while the current withdrawal fee is nonzero unless that
 * fee is also set to 0 in the same operation.
 */
export function buildPoolFeeUpdate(opts: {
  currentTaker: number;
  currentWithdrawal: number;
  takerText: string;
  withdrawalText: string;
}): PoolFeeUpdate {
  const nextTaker = percentToHundredths(opts.takerText);
  const nextWithdrawal = percentToHundredths(opts.withdrawalText);
  if (nextWithdrawal !== opts.currentWithdrawal && nextWithdrawal !== 0) {
    throw new Error('撤资手续费只能保持原值，或改为 0');
  }
  const takerChanged = nextTaker !== opts.currentTaker;
  const withdrawalChanged = nextWithdrawal !== opts.currentWithdrawal;
  if (!takerChanged && !withdrawalChanged) throw new Error('没有要修改的费率');
  if (takerChanged && opts.currentWithdrawal !== 0 && nextWithdrawal !== 0) {
    throw new Error('当前撤资手续费不是 0。修改兑换手续费时，必须同时把撤资手续费改为 0');
  }
  const out: PoolFeeUpdate = {};
  if (takerChanged) out.taker_fee_percent = nextTaker;
  if (withdrawalChanged) out.withdrawal_fee_percent = nextWithdrawal;
  return out;
}
