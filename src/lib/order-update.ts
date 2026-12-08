/**
 * limit_order_update (op 77): new price and the signed change in amount for sale.
 * Price is "receive units per 1 sell unit", the same convention as limit_order_create.
 * delta_amount_to_sell is next_for_sale - current_for_sale (negative refunds the seller).
 */
import { amountFromPrice } from './amount';

export interface ChainAssetAmt { amount: string; asset_id: string }
export interface ChainPrice { base: ChainAssetAmt; quote: ChainAssetAmt }

const PRICE_RE = /^\d+(\.\d+)?$/;

/** True when an asset's precision has been loaded. Zero is valid; missing is not. */
export function knownAssetPrecision(p: number | null | undefined): p is number {
  return typeof p === 'number' && Number.isInteger(p) && p >= 0 && p <= 18;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) { const t = y; y = x % y; x = t; }
  return x || 1n;
}

/** Integer price parts. `base` is the sell asset, `quote` is the receive asset. */
export function priceToChain(
  price: string,
  sellAssetId: string,
  sellPrecision: number,
  receiveAssetId: string,
  receivePrecision: number,
): ChainPrice {
  const t = price.trim();
  if (!PRICE_RE.test(t)) throw new Error('价格格式无效');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > 18) throw new Error('价格最多 18 位小数');
  const num = BigInt(i + f);
  if (num <= 0n) throw new Error('价格必须大于 0');
  if (!Number.isInteger(sellPrecision) || sellPrecision < 0 || sellPrecision > 18) throw new Error('卖出资产精度无效');
  if (!Number.isInteger(receivePrecision) || receivePrecision < 0 || receivePrecision > 18) throw new Error('买入资产精度无效');
  let baseSat = 10n ** BigInt(f.length) * 10n ** BigInt(sellPrecision);
  let quoteSat = num * 10n ** BigInt(receivePrecision);
  const g = gcd(baseSat, quoteSat);
  baseSat /= g;
  quoteSat /= g;
  if (baseSat <= 0n || quoteSat <= 0n) throw new Error('价格无效');
  if (baseSat >= 2n ** 63n || quoteSat >= 2n ** 63n) throw new Error('价格数值过大');
  // The encoded price must reproduce the same receive amount the create form would use.
  const check = amountFromPrice(baseSat, sellPrecision, receivePrecision, t);
  if (check !== quoteSat) throw new Error('价格无法按资产精度精确表示');
  return {
    base: { amount: baseSat.toString(), asset_id: sellAssetId },
    quote: { amount: quoteSat.toString(), asset_id: receiveAssetId },
  };
}

/** Decimal string of receive units per 1 sell unit, trimmed, at most `digits` fractional digits. */
export function humanPrice(baseAmt: bigint, quoteAmt: bigint, basePrecision: number, quotePrecision: number, digits = 8): string {
  if (baseAmt <= 0n || quoteAmt <= 0n) throw new Error('价格无效');
  const scale = 10n ** BigInt(digits);
  const v = (quoteAmt * 10n ** BigInt(basePrecision) * scale) / (baseAmt * 10n ** BigInt(quotePrecision));
  const s = v.toString().padStart(digits + 1, '0');
  const int = s.slice(0, s.length - digits);
  const frac = s.slice(s.length - digits).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

/** Signed change in the amount still for sale. Null when the amount is unchanged. */
export function deltaAmountToSell(currentForSale: bigint, nextForSale: bigint, assetId: string): ChainAssetAmt | null {
  if (nextForSale <= 0n) throw new Error('改单后的卖出数量必须大于 0');
  if (nextForSale >= 2n ** 63n) throw new Error('卖出数量过大');
  const d = nextForSale - currentForSale;
  if (d === 0n) return null;
  if (d <= -(2n ** 63n) || d >= 2n ** 63n) throw new Error('数量变化超出范围');
  return { amount: d.toString(), asset_id: assetId };
}

export interface LimitOrderUpdateInput {
  seller: string;
  orderId: string;
  sellAssetId: string;
  receiveAssetId: string;
  sellPrecision: number;
  receivePrecision: number;
  forSale: bigint;
  /** Current on-chain sell_price amounts (base = sell asset). */
  priceBase: bigint;
  priceQuote: bigint;
  nextForSale: bigint;
  /** Human price. Omit to keep the on-chain price. */
  nextPrice?: string | null;
  newExpiration?: string | null;
}

export interface LimitOrderUpdatePreview {
  delta: bigint;
  priceChanged: boolean;
  nextForSale: bigint;
  price: ChainPrice | null;
  humanPrice: string;
}

export function previewLimitOrderUpdate(input: LimitOrderUpdateInput): LimitOrderUpdatePreview {
  if (!/^1\.2\.\d+$/.test(input.seller)) throw new Error('账户 ID 格式不正确');
  if (!/^1\.7\.\d+$/.test(input.orderId)) throw new Error('订单 ID 格式不正确');
  if (input.forSale <= 0n) throw new Error('当前挂单数量无效');
  const delta = input.nextForSale - input.forSale;
  if (input.nextForSale <= 0n) throw new Error('改单后的卖出数量必须大于 0');
  const keep = input.nextPrice == null || input.nextPrice.trim() === '';
  const encoded = keep ? null : priceToChain(input.nextPrice!, input.sellAssetId, input.sellPrecision, input.receiveAssetId, input.receivePrecision);
  const sameRatio = encoded != null && input.priceQuote * BigInt(encoded.base.amount) === input.priceBase * BigInt(encoded.quote.amount);
  const priceChanged = encoded != null && !sameRatio;
  const shown = !keep && input.nextPrice ? input.nextPrice.trim() : humanPrice(input.priceBase, input.priceQuote, input.sellPrecision, input.receivePrecision);
  return { delta, priceChanged, nextForSale: input.nextForSale, price: priceChanged ? encoded : null, humanPrice: shown };
}

/** Build a limit_order_update operation. Omits fields the user did not change. */
export function buildLimitOrderUpdate(input: LimitOrderUpdateInput): [string, Record<string, unknown>] {
  const preview = previewLimitOrderUpdate(input);
  const data: Record<string, unknown> = {
    fee: { amount: 0, asset_id: '1.3.0' },
    seller: input.seller,
    order: input.orderId,
    extensions: [],
  };
  if (preview.price) data.new_price = preview.price;
  const delta = deltaAmountToSell(input.forSale, input.nextForSale, input.sellAssetId);
  if (delta) data.delta_amount_to_sell = delta;
  if (input.newExpiration) data.new_expiration = input.newExpiration;
  if (!data.new_price && !data.delta_amount_to_sell && !data.new_expiration) throw new Error('价格、数量和过期时间都没有变化');
  return ['limit_order_update', data];
}
