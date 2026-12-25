import { PRICE_IMPACT_HIGH_BPS } from '../../../../src/lib/swap';
import { assertSwapRouteConfirm } from '../../../../src/lib/swap-guard';

export { PRICE_IMPACT_HIGH_BPS };

export function highImpactNeedsAck(priceImpactBps: number, ackHighImpact: boolean): boolean {
  return priceImpactBps >= PRICE_IMPACT_HIGH_BPS && !ackHighImpact;
}

export function swapSubmitBlocked(input: {
  priceImpactBps: number;
  ackHighImpact: boolean;
  restriction: string | null;
}): boolean {
  if (input.restriction) return true;
  return highImpactNeedsAck(input.priceImpactBps, input.ackHighImpact);
}

export function assertTradeSwapConfirm(input: {
  priceImpactBps: number;
  ackHighImpact?: boolean;
}): void {
  assertSwapRouteConfirm({ priceImpactBps: input.priceImpactBps, ackHighImpact: input.ackHighImpact });
}
