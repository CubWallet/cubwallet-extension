/**
 * Swap execute must re-check the same confirmation flags the swap page collected.
 */
import { PRICE_IMPACT_HIGH_BPS } from './swap';

export const SWAP_HIGH_IMPACT_REQUIRED = '价格影响很大,需要确认后才能兑换';
export const SWAP_UNVERIFIED_REQUIRED = '未验证中间资产需要确认';

export function assertSwapRouteConfirm(input: {
  priceImpactBps: number;
  ackHighImpact?: boolean;
  unverified?: boolean;
  allowUnverified?: boolean;
}): void {
  if (input.priceImpactBps >= PRICE_IMPACT_HIGH_BPS && !input.ackHighImpact) {
    throw new Error(SWAP_HIGH_IMPACT_REQUIRED);
  }
  if (input.unverified && !input.allowUnverified) {
    throw new Error(SWAP_UNVERIFIED_REQUIRED);
  }
}
