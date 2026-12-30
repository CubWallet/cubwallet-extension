/**
 * Shared Swap → Limit form helpers used by the wallet and CubWallet Trade.
 * Price is receive units per 1 sold unit, matching limit_order_create.
 */
import { amountFromPrice, formatAmount, parseAmount } from './amount';
import { formatOrderPrice } from './market-mid';
import {
  isPermanentExpiration, limitOrderExpiration, takeProfitFromOnFill, takeProfitSummary,
  type TakeProfitAction,
} from './limit-order';
import { formatProposalExpiration } from './proposal-wrap';
import { formatQuotePerBase } from './smartcoin';

export const LIMIT_ORDER_DAY_CHIPS = ['1', '7', '28'] as const;
export const LIMIT_ORDER_PCT_CHIPS = [1, 5, 10] as const;
/** Default receive asset for Swap → Limit: the current network asset whose symbol is exactly USD. */
export const DEFAULT_LIMIT_RECV_SYMBOL = 'USD';
export const DEFAULT_LIMIT_SELL_SYMBOL = 'BTS';

export function invertLimitPriceText(price: string, precision: number): string {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return '';
  return formatOrderPrice(1 / n, precision);
}

/** Sell amount that covers `recvRaw` at `price`, rounded up so the order is not below the asked receive. */
export function sellAmountFromReceive(recvRaw: bigint, sellPrecision: number, receivePrecision: number, price: string): bigint {
  const t = price.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('价格格式无效');
  const [i, f = ''] = t.split('.') as [string, string?];
  const num = BigInt(i + f);
  if (num <= 0n || recvRaw <= 0n) throw new Error('价格必须大于 0');
  const n = recvRaw * 10n ** BigInt(sellPrecision) * 10n ** BigInt(f.length);
  const d = num * 10n ** BigInt(receivePrecision);
  return (n + d - 1n) / d;
}

export function typedLimitPrice(price: string, inverted: boolean, receivePrecision: number): string {
  if (!inverted) return price;
  return invertLimitPriceText(price, receivePrecision);
}

export function shownLimitPrice(price: string, inverted: boolean, sellPrecision: number): string {
  return inverted ? invertLimitPriceText(price, sellPrecision) : price;
}

export function applyInvertedPriceInput(raw: string, inverted: boolean, receivePrecision: number): string {
  const v = raw.trim();
  if (!inverted) return v;
  if (!v) return '';
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return invertLimitPriceText(v, receivePrecision);
  return '';
}

export function limitDaysFromInput(raw: string): string {
  return raw.trim() || 'forever';
}

export function isLimitDayChip(days: string): days is typeof LIMIT_ORDER_DAY_CHIPS[number] {
  return (LIMIT_ORDER_DAY_CHIPS as readonly string[]).includes(days);
}

/** Same expiration rule as the wallet Swap → Limit form. */
export function limitExpirationFromDays(days: string): string {
  return days === 'forever' ? limitOrderExpiration('forever') : limitOrderExpiration(Number(days) || 28);
}

export function canPlaceLimitOrder(input: {
  sellId?: string | null;
  receiveId?: string | null;
  price: string;
  side: 'sell' | 'buy';
  sellAmount: string;
  buyAmount: string;
}): boolean {
  return !!input.sellId && !!input.receiveId && !!input.price && (input.side === 'buy' ? !!input.buyAmount : !!input.sellAmount);
}

export function resolveLimitPlaceAmounts(input: {
  side: 'sell' | 'buy';
  sellAmount: string;
  buyAmount: string;
  price: string;
  sellPrecision: number;
  receivePrecision: number;
}): { sellAmt: bigint; recvAmt: bigint } {
  const sellAmt = input.side === 'buy'
    ? sellAmountFromReceive(parseAmount(input.buyAmount, input.receivePrecision), input.sellPrecision, input.receivePrecision, input.price)
    : parseAmount(input.sellAmount, input.sellPrecision);
  const recvAmt = input.side === 'buy'
    ? parseAmount(input.buyAmount, input.receivePrecision)
    : amountFromPrice(sellAmt, input.sellPrecision, input.receivePrecision, input.price);
  if (sellAmt <= 0n) throw new Error('卖出数量必须大于 0');
  if (recvAmt <= 0n) throw new Error('买入数量必须大于 0');
  return { sellAmt, recvAmt };
}

export function openOrderMinReceive(forSale: string | number | bigint, baseAmount: string | number | bigint, quoteAmount: string | number | bigint): bigint {
  const sale = BigInt(forSale);
  const base = BigInt(baseAmount);
  const quote = BigInt(quoteAmount);
  return base > 0n ? (sale * quote) / base : 0n;
}

export function limitOrderExpirationLabel(expiration: string, lang: 'zh' | 'en'): string {
  if (isPermanentExpiration(expiration)) return lang === 'en' ? 'Never' : '永久';
  return formatProposalExpiration(expiration).local;
}

export interface OpenLimitOrderLike {
  id: string;
  expiration: string;
  for_sale: string | number;
  sell_price: {
    base: { amount: string | number; asset_id: string };
    quote: { amount: string | number; asset_id: string };
  };
  on_fill?: unknown;
}

export interface OpenLimitOrderView {
  sellText: string;
  minReceiveText: string;
  priceText: string;
  expirationLabel: string;
  takeProfit: TakeProfitAction | null;
  takeProfitText: string | null;
}

/** Same open-order lines as the wallet Swap → Limit list. */
export function describeOpenLimitOrder(
  order: OpenLimitOrderLike,
  sell: { symbol: string; precision: number } | null | undefined,
  receive: { symbol: string; precision: number } | null | undefined,
  lang: 'zh' | 'en',
): OpenLimitOrderView {
  const sellSymbol = sell?.symbol ?? order.sell_price.base.asset_id;
  const recvSymbol = receive?.symbol ?? order.sell_price.quote.asset_id;
  const sellPrec = sell?.precision;
  const recvPrec = receive?.precision;
  const minRaw = openOrderMinReceive(order.for_sale, order.sell_price.base.amount, order.sell_price.quote.amount);
  const takeProfit = takeProfitFromOnFill(order.on_fill);
  return {
    sellText: sellPrec == null ? `${order.for_sale} ${sellSymbol}` : `${formatAmount(order.for_sale, sellPrec)} ${sellSymbol}`,
    minReceiveText: recvPrec == null ? `${minRaw.toString()} ${recvSymbol}` : `${formatAmount(minRaw, recvPrec)} ${recvSymbol}`,
    priceText: sellPrec == null || recvPrec == null
      ? '—'
      : formatQuotePerBase(
        { base: order.sell_price.base, quote: order.sell_price.quote },
        sellSymbol, recvSymbol, sellPrec, recvPrec,
      ),
    expirationLabel: limitOrderExpirationLabel(order.expiration, lang),
    takeProfit,
    takeProfitText: takeProfit ? takeProfitSummary(takeProfit, lang) : null,
  };
}
