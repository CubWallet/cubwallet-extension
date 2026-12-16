/**
 * 广告列表：价格最优，同价按更新时间早的在前。
 * 成交数和成交率只根据已算出的订单，不在这里读链。
 */
import { COMMITTEE_ACCOUNT, parseDecimal, type AdRecord, type Limits } from './protocol';
import type { OrderState, OrderView } from './machine';

export interface ChainAuthority {
  weight_threshold: number;
  account_auths: [string, number][];
  key_auths?: unknown[];
  address_auths?: unknown[];
}

const OPEN: ReadonlySet<OrderState> = new Set(['accepted', 'locked', 'paid', 'negotiating', 'nopay', 'nopay_claim']);
const RESERVED: ReadonlySet<OrderState> = new Set(['ordered', 'accepted', 'locked', 'paid', 'negotiating', 'nopay', 'nopay_claim', 'done']);

export function comparePrice(a: string, b: string): number {
  const pa = parseDecimal(a, 8);
  const pb = parseDecimal(b, 8);
  if (!pa || !pb) return a < b ? -1 : a > b ? 1 : 0;
  const left = pa.units * 10n ** BigInt(pb.scale);
  const right = pb.units * 10n ** BigInt(pa.scale);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function sortAds<T extends { ad: AdRecord; updated: number }>(rows: readonly T[], side: 'sell' | 'buy'): T[] {
  return [...rows].sort((a, b) => {
    const price = comparePrice(a.ad.price, b.ad.price);
    const directed = side === 'sell' ? price : -price;
    if (directed !== 0) return directed;
    return a.updated - b.updated;
  });
}

export function reservedAmount(orders: readonly { ad: string; amount: string; state: OrderState }[], adRef: string): bigint {
  return orders.reduce((sum, order) => {
    if (order.ad !== adRef || !RESERVED.has(order.state)) return sum;
    return sum + BigInt(order.amount);
  }, 0n);
}

export function remainingAmount(total: string, orders: readonly { ad: string; amount: string; state: OrderState }[], adRef: string): bigint {
  const left = BigInt(total) - reservedAmount(orders, adRef);
  return left > 0n ? left : 0n;
}

/**
 * 成交率的暂定口径：分母不含仍在接受时限内的订单，也不含协商取消、未付款全额退回和未付款争议。
 * 商家拒绝或接受超时计入分母。分子只算已经放币的订单。窗口按下单区块时间。
 */
export function merchantCredit(orders: readonly OrderView[], merchant: string, now: number, windowSecs = 30 * 24 * 60 * 60): { trades: number; rate: number | null } {
  let trades = 0;
  let denominator = 0;
  for (const order of orders) {
    if (order.parties.merchant !== merchant) continue;
    if (order.orderTime > now || now - order.orderTime > windowSecs) continue;
    if (order.state === 'done') { trades += 1; denominator += 1; }
    else if (order.state === 'expired' || OPEN.has(order.state)) denominator += 1;
  }
  return { trades, rate: denominator === 0 ? null : trades / denominator };
}

export function isDisplayAuthority(auth: ChainAuthority | null | undefined, merchant: string, platform: string, committee = COMMITTEE_ACCOUNT): boolean {
  if (!auth || auth.weight_threshold !== 2) return false;
  if ((auth.key_auths?.length ?? 0) > 0 || (auth.address_auths?.length ?? 0) > 0) return false;
  if (auth.account_auths.length !== 3) return false;
  const got = new Map(auth.account_auths);
  if (got.size !== 3) return false;
  for (const id of [merchant, platform, committee]) {
    if (got.get(id) !== 1) return false;
  }
  return true;
}

export function requiredDeposit(ad: AdRecord, limits: Limits): bigint {
  const stated = BigInt(ad.display_deposit);
  const floor = BigInt(limits.displayDeposit);
  return stated > floor ? stated : floor;
}
