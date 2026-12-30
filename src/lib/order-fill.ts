/**
 * Estimate a market sell against resting limit orders.
 * Used by the pre-sign preview when a fill-or-kill hop has no aggregator amount_out.
 * Returns null when the visible book cannot fill the whole sell amount.
 */

export interface LimitOrderLevel {
  for_sale?: string | number;
  sell_price?: {
    base?: { amount?: string | number; asset_id?: string };
    quote?: { amount?: string | number; asset_id?: string };
  };
}

function asBig(v: unknown): bigint | null {
  if (v == null || v === '') return null;
  try {
    const n = BigInt(String(v));
    return n >= 0n ? n : null;
  } catch {
    return null;
  }
}

/**
 * Sell `sellAmount` of `sellAsset` into orders that sell `receiveAsset` for `sellAsset`.
 * `orders` is mutated so a later hop on the same market sees the remaining book.
 */
export function takeLimitSell(
  orders: LimitOrderLevel[],
  sellAmount: bigint,
  sellAsset: string,
  receiveAsset: string,
): bigint | null {
  if (sellAmount <= 0n) return null;
  let remain = sellAmount;
  let received = 0n;
  for (const order of orders) {
    if (remain <= 0n) break;
    const baseAsset = String(order.sell_price?.base?.asset_id ?? '');
    const quoteAsset = String(order.sell_price?.quote?.asset_id ?? '');
    if (baseAsset !== receiveAsset || quoteAsset !== sellAsset) continue;
    const base = asBig(order.sell_price?.base?.amount);
    const quote = asBig(order.sell_price?.quote?.amount);
    const forSale = asBig(order.for_sale);
    if (base == null || quote == null || forSale == null || base <= 0n || quote <= 0n || forSale <= 0n) continue;
    const cost = (forSale * quote) / base;
    if (cost <= remain) {
      received += forSale;
      remain -= cost;
      order.for_sale = '0';
      continue;
    }
    const part = (remain * base) / quote;
    if (part <= 0n) break;
    received += part;
    order.for_sale = (forSale - part).toString();
    remain = 0n;
  }
  if (remain > 0n || received <= 0n) return null;
  return received;
}

/** Same fill, without changing the caller's order list. */
export function simulateLimitSell(
  orders: readonly LimitOrderLevel[],
  sellAmount: bigint,
  sellAsset: string,
  receiveAsset: string,
): bigint | null {
  return takeLimitSell(orders.map((order) => ({
    for_sale: order.for_sale,
    sell_price: order.sell_price ? {
      base: order.sell_price.base ? { ...order.sell_price.base } : undefined,
      quote: order.sell_price.quote ? { ...order.sell_price.quote } : undefined,
    } : undefined,
  })), sellAmount, sellAsset, receiveAsset);
}
