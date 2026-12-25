import type { SwapRouteView, SwapRoutesView } from './messages';
import type { SwapAsset } from './swap';

/** Quote frozen when the user opens the swap confirmation page. */
export interface FrozenSwapQuote {
  fromId: string;
  toId: string;
  amount: string;
  slippageBps: number;
  route: SwapRouteView;
  assets: Record<string, SwapAsset>;
}

export function freezeSwapQuote(input: {
  fromId: string;
  toId: string;
  amount: string;
  slippageBps: number;
  route: SwapRouteView;
  assets: Record<string, SwapAsset> | undefined;
}): FrozenSwapQuote {
  return {
    fromId: input.fromId,
    toId: input.toId,
    amount: input.amount,
    slippageBps: input.slippageBps,
    route: input.route,
    assets: input.assets ?? {},
  };
}

/** True when a later quote no longer matches the path, expected output, or minimum the user is confirming. */
export function swapQuoteChanged(frozen: FrozenSwapQuote, live: SwapRoutesView | null | undefined): boolean {
  if (!live) return false;
  if (live.from !== frozen.fromId || live.to !== frozen.toId || live.amount !== frozen.amount) return true;
  if (live.slippageBps != null && live.slippageBps !== frozen.slippageBps) return true;
  const match = live.routes.find((r) => r.id === frozen.route.id);
  if (!match) return true;
  return match.expectedOut !== frozen.route.expectedOut
    || match.minOut !== frozen.route.minOut
    || match.poolIds.join(',') !== frozen.route.poolIds.join(',');
}

export function frozenSwapSubmit(frozen: FrozenSwapQuote, accountId: string, allowUnverified: boolean, ackHighImpact = false) {
  return {
    type: 'executeSwapRoute' as const,
    account: accountId,
    fromAsset: frozen.fromId,
    toAsset: frozen.toId,
    amount: frozen.amount,
    slippageBps: frozen.slippageBps,
    pools: frozen.route.poolIds,
    minToReceive: frozen.route.minOut,
    allowUnverified,
    ackHighImpact,
  };
}
