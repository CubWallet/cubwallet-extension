/**
 * Open-order board: classify ordinary vs grid orders and build cancel / update ops.
 * limit_order_update fields follow src/lib/ops.ts op 77.
 */
import { amountFromPrice, formatAmount, parseAmount } from '../../../../src/lib/amount';
import { LIMIT_ORDER_EXPIRATION_MAX } from '../../../../src/lib/limit-order';
import { GRID_MARK_ORIGIN } from './grid-v3';
import { FEE } from './wallet';

export type OrderKindFilter = 'all' | 'plain' | 'grid';

export interface LiveOrder {
  id: string;
  seller: string;
  forSale: string;
  sellAsset: string;
  sellSymbol: string;
  sellPrecision: number;
  receiveAsset: string;
  receiveSymbol: string;
  receivePrecision: number;
  minReceive: string;
  priceBase: string;
  priceQuote: string;
  expiration: string;
  pair: string;
  grid: boolean;
  onFill: unknown;
}

export function orderUnitPrice(row: Pick<LiveOrder, 'priceBase' | 'priceQuote' | 'sellPrecision' | 'receivePrecision'>): number | null {
  const text = orderUnitPriceText(row);
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Exact receive-per-sell decimal from the on-chain price ratio. Never uses Number. */
export function orderUnitPriceText(row: Pick<LiveOrder, 'priceBase' | 'priceQuote' | 'sellPrecision' | 'receivePrecision'>): string | null {
  try {
    const base = BigInt(row.priceBase || '0');
    const quote = BigInt(row.priceQuote || '0');
    if (base <= 0n || quote <= 0n) return null;
    return formatPriceRatio(quote, row.receivePrecision, base, row.sellPrecision);
  } catch {
    return null;
  }
}

function formatPriceRatio(quoteRaw: bigint, receivePrecision: number, baseRaw: bigint, sellPrecision: number, maxFrac = 18): string {
  const num = quoteRaw * 10n ** BigInt(Math.max(0, sellPrecision));
  const den = baseRaw * 10n ** BigInt(Math.max(0, receivePrecision));
  const whole = num / den;
  let rem = num % den;
  if (rem === 0n) return whole.toString();
  let frac = '';
  for (let i = 0; i < maxFrac && rem !== 0n; i++) {
    rem *= 10n;
    frac += (rem / den).toString();
    rem %= den;
  }
  frac = frac.replace(/0+$/, '');
  return frac ? `${whole.toString()}.${frac}` : whole.toString();
}

function parsePriceRational(text: string): { num: bigint; den: bigint } | null {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [i, f = ''] = t.split('.') as [string, string?];
  const num = BigInt((i || '0') + (f || ''));
  if (num <= 0n) return null;
  return { num, den: 10n ** BigInt((f || '').length) };
}

export function orderExpectedReceiveRaw(row: Pick<LiveOrder, 'forSale' | 'priceBase' | 'priceQuote'>): string {
  const base = BigInt(row.priceBase || '0');
  const quote = BigInt(row.priceQuote || '0');
  const sale = BigInt(row.forSale || '0');
  if (base <= 0n) return '0';
  return ((sale * quote) / base).toString();
}

export function orderPriceEditError(newSell: string, newReceive: string): string | null {
  const sell = newSell.trim();
  const recv = newReceive.trim();
  if (!sell && !recv) return null;
  if (!sell || !recv) return '修改价格时需同时填写卖出量与接收量';
  return null;
}

function plainAmountText(raw: bigint, precision: number): string {
  return formatAmount(raw, precision).replace(/,/g, '');
}

/** Keep sell quantity, recompute the receive amount from a target unit price. */
export function linkedOrderPriceAmounts(input: {
  sellAmount: string;
  targetPrice: string;
  sellPrecision: number;
  receivePrecision: number;
}): { newSell: string; newReceive: string } {
  const sellText = input.sellAmount.trim();
  const priceText = input.targetPrice.trim();
  if (!sellText || !priceText) throw new Error('请填写卖出数量和目标价格');
  const sellRaw = parseAmount(sellText, input.sellPrecision);
  const receiveRaw = amountFromPrice(sellRaw, input.sellPrecision, input.receivePrecision, priceText);
  if (receiveRaw <= 0n) throw new Error('按目标价格算出的接收数量必须大于 0');
  return { newSell: plainAmountText(sellRaw, input.sellPrecision), newReceive: plainAmountText(receiveRaw, input.receivePrecision) };
}

export function orderPriceMoved(currentPrice: number | string | null, targetPrice: string): boolean {
  if (currentPrice == null) return false;
  const curText = typeof currentPrice === 'number'
    ? (Number.isFinite(currentPrice) && currentPrice > 0 ? String(currentPrice) : '')
    : currentPrice.trim();
  const a = parsePriceRational(curText);
  const b = parsePriceRational(targetPrice);
  if (a && b) {
    const left = a.num * b.den;
    const right = b.num * a.den;
    const diff = left > right ? left - right : right - left;
    return diff * 1_000_000_000n > left;
  }
  const next = Number(targetPrice);
  const cur = typeof currentPrice === 'number' ? currentPrice : Number(currentPrice);
  if (!Number.isFinite(next) || next <= 0 || !Number.isFinite(cur) || cur <= 0) return false;
  return Math.abs(next - cur) / cur > 1e-9;
}

function onFillSeconds(order: { on_fill?: unknown; extensions?: { on_fill?: unknown } }): number | null {
  const raw = order.on_fill ?? order.extensions?.on_fill;
  if (!Array.isArray(raw) || !raw.length) return null;
  const first = raw[0];
  const data = Array.isArray(first) ? first[1] : first;
  if (!data || typeof data !== 'object') return null;
  const seconds = Number((data as { expiration_seconds?: unknown }).expiration_seconds);
  return Number.isInteger(seconds) ? seconds : null;
}

/** Grid strategy orders use the wallet marker (expiration_seconds >= 4_200_000_000) or carry on_fill. */
export function isGridStrategyOrder(order: { on_fill?: unknown; extensions?: { on_fill?: unknown } }): boolean {
  const raw = order.on_fill ?? order.extensions?.on_fill;
  if (Array.isArray(raw) && raw.length) return true;
  const seconds = onFillSeconds(order);
  return seconds != null && seconds >= GRID_MARK_ORIGIN;
}

export function orderPairKey(sellSymbol: string, receiveSymbol: string): string {
  return `${sellSymbol}/${receiveSymbol}`;
}

export function filterOrders(rows: LiveOrder[], pair: string, kind: OrderKindFilter): LiveOrder[] {
  return rows.filter((row) => {
    if (pair && pair !== 'all' && row.pair !== pair) return false;
    if (kind === 'plain' && row.grid) return false;
    if (kind === 'grid' && !row.grid) return false;
    return true;
  });
}

export function uniquePairs(rows: LiveOrder[]): string[] {
  return [...new Set(rows.map((r) => r.pair))].sort();
}

export function buildLimitOrderCancel(accountId: string, orderId: string): [string, Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('撤单账户无效');
  if (!/^1\.7\.\d+$/.test(orderId)) throw new Error('挂单 ID 无效');
  return ['limit_order_cancel', { fee: FEE, fee_paying_account: accountId, order: orderId, extensions: [] }];
}

export function buildLimitOrderCancelBatch(accountId: string, orderIds: string[]): Array<[string, Record<string, unknown>]> {
  if (!orderIds.length) throw new Error('请先勾选要撤销的挂单');
  return orderIds.map((id) => buildLimitOrderCancel(accountId, id));
}

export interface LimitOrderUpdateInput {
  seller: string;
  order: string;
  sellAsset: string;
  sellPrecision: number;
  receiveAsset: string;
  receivePrecision: number;
  /** Human amounts. Empty means leave the current price. */
  newSell?: string;
  newReceive?: string;
  /** Signed human delta of the asset being sold. Empty means no change. */
  deltaSell?: string;
  newExpiration?: string;
  onFill?: unknown;
}

function signedAmount(text: string, precision: number): bigint {
  const raw = text.trim();
  if (!raw) throw new Error('增减数量不能为空');
  const neg = raw.startsWith('-');
  const body = neg ? raw.slice(1) : raw.startsWith('+') ? raw.slice(1) : raw;
  const value = parseAmount(body, precision);
  if (value === 0n) throw new Error('增减数量不能为 0');
  return neg ? -value : value;
}

export function buildLimitOrderUpdate(input: LimitOrderUpdateInput): [string, Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(input.seller)) throw new Error('挂单账户无效');
  if (!/^1\.7\.\d+$/.test(input.order)) throw new Error('挂单 ID 无效');
  if (!/^1\.3\.\d+$/.test(input.sellAsset) || !/^1\.3\.\d+$/.test(input.receiveAsset)) throw new Error('资产 ID 无效');
  const body: Record<string, unknown> = {
    fee: FEE,
    seller: input.seller,
    order: input.order,
    extensions: [],
  };
  const sellText = (input.newSell ?? '').trim();
  const recvText = (input.newReceive ?? '').trim();
  if (sellText || recvText) {
    if (!sellText || !recvText) throw new Error('修改价格时需同时填写卖出量与接收量');
    const sell = parseAmount(sellText, input.sellPrecision);
    const recv = parseAmount(recvText, input.receivePrecision);
    if (sell <= 0n || recv <= 0n) throw new Error('改价数量必须大于 0');
    body.new_price = {
      base: { amount: sell.toString(), asset_id: input.sellAsset },
      quote: { amount: recv.toString(), asset_id: input.receiveAsset },
    };
  }
  const deltaText = (input.deltaSell ?? '').trim();
  if (deltaText) {
    body.delta_amount_to_sell = { amount: signedAmount(deltaText, input.sellPrecision).toString(), asset_id: input.sellAsset };
  }
  const exp = (input.newExpiration ?? '').trim();
  if (exp) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(exp)) throw new Error('到期时间格式无效');
    body.new_expiration = exp;
  }
  if (input.onFill !== undefined) body.on_fill = input.onFill;
  if (!body.new_price && !body.delta_amount_to_sell && !body.new_expiration && body.on_fill === undefined) {
    throw new Error('没有要修改的挂单字段');
  }
  return ['limit_order_update', body];
}

export function defaultOrderExpiration(): string {
  return LIMIT_ORDER_EXPIRATION_MAX;
}
