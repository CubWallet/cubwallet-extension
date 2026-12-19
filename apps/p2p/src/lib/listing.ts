/**
 * 广告列表：价格最优，同价按更新时间早的在前。
 * 成交数和成交率只根据已算出的订单，不在这里读链。
 */
import { COMMITTEE_ACCOUNT, fiatCents, formatFiat, parseDecimal, type AdRecord, type Limits, type PayMethod } from './protocol';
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

/** 单笔限额的法币金额：USD 最小单位 × 价格，向上取整到分，与下单 fiat_amount 同一规则。 */
export function cnyLimit(usdAmount: string, price: string): string | null {
  let units: bigint;
  try { units = BigInt(usdAmount); } catch { return null; }
  const cents = fiatCents(units, price);
  return cents == null ? null : groupDecimal(formatFiat(cents));
}

/** 交易金额筛选。空字符串表示不筛选；非法输入返回 null。单位是分。 */
export function parseAmountFilter(input: string): bigint | null | undefined {
  const text = input.trim().replace(/,/g, '');
  if (!text) return undefined;
  if (!/^(0|[1-9]\d*)(\.\d{0,2})?$/.test(text) || text.endsWith('.')) return null;
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole ?? '0') * 100n + BigInt(frac.padEnd(2, '0'));
}

export function adMatchesFilters(ad: AdRecord, filters: { amountCents?: bigint | null; pay?: PayMethod | '' }): boolean {
  if (filters.pay && !ad.pay.includes(filters.pay)) return false;
  if (filters.amountCents == null) return true;
  const min = fiatCents(BigInt(ad.min), ad.price);
  const max = fiatCents(BigInt(ad.max), ad.price);
  if (min == null || max == null) return false;
  return filters.amountCents >= min && filters.amountCents <= max;
}

export function formatUsdAmount(amount: string): string {
  return groupDecimal(formatUnits(amount, 4, 2));
}

/** 按时长显示。整小时写小时，否则写分钟或秒。 */
export function windowWords(secs: number): [string, string] {
  if (secs > 0 && secs % 3600 === 0) {
    const hours = secs / 3600;
    return [`${hours} 小时`, hours === 1 ? '1 hour' : `${hours} hours`];
  }
  if (secs > 0 && secs % 60 === 0) {
    const minutes = secs / 60;
    return [`${minutes} 分钟`, minutes === 1 ? '1 minute' : `${minutes} minutes`];
  }
  return [`${secs} 秒`, secs === 1 ? '1 second' : `${secs} seconds`];
}

export function payWindowLabel(secs: number): string {
  return windowWords(secs)[0];
}

export function groupDecimal(value: string): string {
  const [whole, frac] = value.split('.');
  const grouped = (whole ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac != null && frac !== '' ? `${grouped}.${frac}` : grouped;
}

function formatUnits(amount: string, precision: number, minFrac: number): string {
  const value = BigInt(amount);
  const scale = 10n ** BigInt(precision);
  const whole = value / scale;
  let frac = (value % scale).toString().padStart(precision, '0');
  while (frac.length > minFrac && frac.endsWith('0')) frac = frac.slice(0, -1);
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function requiredDeposit(ad: AdRecord, limits: Limits): bigint {
  const stated = BigInt(ad.display_deposit);
  const floor = BigInt(limits.displayDeposit);
  return stated > floor ? stated : floor;
}
