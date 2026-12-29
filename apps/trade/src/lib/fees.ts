/**
 * Network-fee helpers for the trade page. Fees are estimated from the chain fee
 * schedule so the panel can show a BTS amount and refuse a submit that would fail
 * for lack of BTS. The wallet still fills the exact fee at signing time.
 */
import { chain } from './chain';

export const CORE_ASSET = '1.3.0';
/** limit_order_create */
export const OP_LIMIT_ORDER_CREATE = 1;
/** liquidity_pool_exchange */
export const OP_LIQUIDITY_POOL_EXCHANGE = 63;

export interface OpFeeParams { fee: bigint; pricePerKbyte: bigint }

let feeCache: Promise<unknown> | null = null;

/** Cached get_global_properties; a failed read clears the cache so the next call retries. */
export function loadGlobalProperties(): Promise<unknown> {
  return (feeCache ??= chain.db('get_global_properties').catch(() => { feeCache = null; return null; }));
}

/** Reset the in-memory fee cache (tests). */
export function resetFeeCache(): void {
  feeCache = null;
}

/** Fee-schedule entry for one operation id, with the committee scale applied. */
export function opFeeParams(globalProps: unknown, opId: number): OpFeeParams | null {
  const cf = (globalProps as { parameters?: { current_fees?: { parameters?: unknown; scale?: unknown } } } | null)
    ?.parameters?.current_fees;
  const entry = (Array.isArray(cf?.parameters) ? cf!.parameters : []).find((p: unknown) => Array.isArray(p) && p[0] === opId) as
    | [number, { fee?: unknown; price_per_kbyte?: unknown }]
    | undefined;
  if (!entry) return null;
  const scale = BigInt((cf?.scale as string | number | undefined) ?? 10000);
  const fee = (BigInt(String(entry[1]?.fee ?? 0)) * scale) / 10000n;
  const pricePerKbyte = (BigInt(String(entry[1]?.price_per_kbyte ?? 0)) * scale) / 10000n;
  return { fee, pricePerKbyte };
}

/** Flat operation fee (ops 1 and 63 have no kbyte component). */
export function estimateOpFee(p: OpFeeParams | null, hops = 1): bigint | null {
  if (!p) return null;
  const n = Number.isInteger(hops) && hops > 0 ? hops : 1;
  return p.fee * BigInt(n);
}

export interface FeeBalanceInput {
  sellAssetId: string;
  sellAmount: bigint;
  sellBalance: bigint;
  btsBalance: bigint;
  /** Estimated BTS fee; null skips the fee check (the wallet still validates). */
  fee: bigint | null;
}

export type FeeBalanceIssue = 'sell' | 'fee';

/**
 * Whether the connected account can pay the sell amount and the BTS network fee.
 * Selling BTS itself requires `sellAmount + fee <= BTS balance`.
 */
export function feeBalanceIssue(x: FeeBalanceInput): FeeBalanceIssue | null {
  if (x.sellAmount > x.sellBalance) return 'sell';
  const fee = x.fee ?? 0n;
  if (x.sellAssetId === CORE_ASSET) {
    if (x.sellAmount + fee > x.btsBalance) return 'fee';
    return null;
  }
  if (x.fee != null && fee > x.btsBalance) return 'fee';
  return null;
}

/** Largest sellable amount after reserving the BTS fee when the sold asset is BTS. */
export function maxSellAfterFee(sellAssetId: string, sellBalance: bigint, fee: bigint | null): bigint {
  if (sellBalance <= 0n) return 0n;
  if (sellAssetId !== CORE_ASSET || fee == null) return sellBalance;
  const left = sellBalance - fee;
  return left > 0n ? left : 0n;
}
