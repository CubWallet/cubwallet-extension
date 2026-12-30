/**
 * Portfolio LP shares: detect pool-share assets, name them by pool, and value
 * the underlying reserves. Share symbols and object ids stay off the page.
 */
import { formatAmount } from '../../../../src/lib/amount';
import type { PoolObject } from '../../../../src/lib/swap';
import {
  amountText, displayPair, lpShareTitle, poolHref, poolIsEmpty, poolListWithdrawalQuery,
  poolWithdrawalFeeTag, proportionalAmounts, redeemableAmounts, sharePercent, textHidesInternalIds,
  type PoolAssetView, type PoolView,
} from './pool-display';

export type LpLoadStatus = 'loading' | 'ready' | 'missing';

export interface LpAmountView {
  id: string;
  symbol: string;
  precision: number;
  amount: bigint;
  text: string;
}

export interface LpHolding {
  status: LpLoadStatus;
  poolId: string | null;
  titleZh: string;
  titleEn: string;
  href: string | null;
  verified: boolean | null;
  withdrawalFeePercent: number;
  withdrawalFeeTagZh: string | null;
  withdrawalFeeTagEn: string | null;
  sharePercent: string | null;
  shareText: string | null;
  left: PoolAssetView | null;
  right: PoolAssetView | null;
  underlying: LpAmountView[];
  redeemable: LpAmountView[] | null;
  empty: boolean;
  breakdown: string;
  redeemBreakdown: string | null;
}

export function poolIdOfShareAsset(asset: { for_liquidity_pool?: string | null } | null | undefined): string | null {
  const id = String(asset?.for_liquidity_pool ?? '').trim();
  return /^1\.19\.\d+$/.test(id) ? id : null;
}

export function isLpShareAsset(asset: { for_liquidity_pool?: string | null } | null | undefined): boolean {
  return poolIdOfShareAsset(asset) != null;
}

/** Same BTS price path as a normal portfolio holding. */
export function portfolioPriceBts(
  id: string,
  tokens: Array<{ id: string; priceBts: number | null }>,
  liquidity: Map<string, { price_bts: number | null }>,
): number | null {
  if (id === '1.3.0') return 1;
  const tok = tokens.find((x) => x.id === id);
  return tok?.priceBts ?? liquidity.get(id)?.price_bts ?? null;
}

export function uniquePoolIds(ids: Array<string | null | undefined>): string[] {
  return [...new Set(ids.filter((id): id is string => !!id && /^1\.19\.\d+$/.test(id)))];
}

export function chunkIds(ids: string[], size = 100): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

function amountView(asset: PoolAssetView, amount: bigint): LpAmountView {
  return { id: asset.id, symbol: asset.symbol, precision: asset.precision, amount, text: amountText(amount, asset.precision) };
}

function pairAmounts(view: PoolView, amounts: { a: bigint; b: bigint }): LpAmountView[] {
  const [left, right] = displayPair(view.assetA, view.assetB);
  const leftAmt = left.id === view.assetA.id ? amounts.a : amounts.b;
  const rightAmt = right.id === view.assetA.id ? amounts.a : amounts.b;
  return [amountView(left, leftAmt), amountView(right, rightAmt)];
}

export function formatLpBreakdown(rows: LpAmountView[]): string {
  if (rows.length < 2) return '';
  return `≈ ${rows[0]!.text} ${rows[0]!.symbol} + ${rows[1]!.text} ${rows[1]!.symbol}`;
}

function unorderedPair(pool: PoolObject): string {
  return pool.asset_a < pool.asset_b ? `${pool.asset_a}/${pool.asset_b}` : `${pool.asset_b}/${pool.asset_a}`;
}

function poolSize(pool: PoolObject): bigint {
  return BigInt(pool.balance_a || 0) + BigInt(pool.balance_b || 0);
}

/** Index among market pools with the same pair, taker fee and withdrawal fee. */
export function lpRouteIndex(pool: PoolObject, pools: PoolObject[]): number {
  const wd = pool.withdrawal_fee_percent;
  const same = pools.filter((p) => (
    unorderedPair(p) === unorderedPair(pool)
    && p.taker_fee_percent === pool.taker_fee_percent
    && (wd > 0 ? p.withdrawal_fee_percent === wd : true)
  ));
  same.sort((x, y) => {
    const sx = poolSize(x), sy = poolSize(y);
    if (sx === sy) return x.id < y.id ? -1 : 1;
    return sx > sy ? -1 : 1;
  });
  const idx = same.findIndex((p) => p.id === pool.id);
  return Math.max(1, idx + 1);
}

export function lpPoolHref(view: PoolView, pools: PoolObject[]): string {
  return poolHref(
    view.assetA,
    view.assetB,
    view.pool.taker_fee_percent,
    lpRouteIndex(view.pool, pools.length ? pools : [view.pool]),
    poolListWithdrawalQuery(view.pool.withdrawal_fee_percent),
  );
}

export function lpTitleOf(holding: LpHolding, lang: 'zh' | 'en'): string {
  return lang === 'en' ? holding.titleEn : holding.titleZh;
}

export function lpWithdrawalTagOf(holding: LpHolding, lang: 'zh' | 'en'): string | null {
  return lang === 'en' ? holding.withdrawalFeeTagEn : holding.withdrawalFeeTagZh;
}

export function pendingLpHolding(sharePrecision: number, shares: bigint): LpHolding {
  return {
    status: 'loading',
    poolId: null,
    titleZh: '流动池份额',
    titleEn: 'Pool shares',
    href: null,
    verified: null,
    withdrawalFeePercent: 0,
    withdrawalFeeTagZh: null,
    withdrawalFeeTagEn: null,
    sharePercent: null,
    shareText: sharePrecision >= 0 ? formatAmount(shares, sharePrecision) : null,
    left: null,
    right: null,
    underlying: [],
    redeemable: null,
    empty: false,
    breakdown: '',
    redeemBreakdown: null,
  };
}

export function missingLpHolding(sharePrecision: number, shares: bigint): LpHolding {
  return {
    ...pendingLpHolding(sharePrecision, shares),
    status: 'missing',
    titleZh: '流动池份额（无法读取）',
    titleEn: 'Pool shares (unavailable)',
  };
}

export function buildLpHolding(view: PoolView, shares: bigint, pools: PoolObject[]): LpHolding {
  const [left, right] = displayPair(view.assetA, view.assetB);
  const empty = poolIsEmpty(view.pool) || view.shareSupply <= 0n;
  const underlyingRaw = empty ? { a: 0n, b: 0n } : proportionalAmounts(view.pool, shares, view.shareSupply);
  const underlying = pairAmounts(view, underlyingRaw);
  const fee = view.pool.withdrawal_fee_percent;
  const redeemable = !empty && fee > 0 ? pairAmounts(view, redeemableAmounts(view.pool, shares, view.shareSupply)) : null;
  const href = lpPoolHref(view, pools);
  return {
    status: 'ready',
    poolId: view.pool.id,
    titleZh: lpShareTitle(view.assetA, view.assetB, view.pool.taker_fee_percent, 'zh'),
    titleEn: lpShareTitle(view.assetA, view.assetB, view.pool.taker_fee_percent, 'en'),
    href,
    verified: view.verify.verified,
    withdrawalFeePercent: fee,
    withdrawalFeeTagZh: poolWithdrawalFeeTag(fee, 'zh'),
    withdrawalFeeTagEn: poolWithdrawalFeeTag(fee, 'en'),
    sharePercent: sharePercent(shares, view.shareSupply),
    shareText: formatAmount(shares, view.sharePrecision),
    left,
    right,
    underlying,
    redeemable,
    empty,
    breakdown: formatLpBreakdown(underlying),
    redeemBreakdown: redeemable ? formatLpBreakdown(redeemable) : null,
  };
}

export function valueLpUnderlying(
  rows: LpAmountView[],
  priceBts: (id: string) => number | null,
  btsUsd: number | null,
): number | null {
  if (!rows.length || btsUsd == null || !(btsUsd > 0)) return null;
  let usd = 0;
  for (const row of rows) {
    const px = priceBts(row.id);
    if (px == null || !Number.isFinite(px)) return null;
    const units = Number(row.amount) / 10 ** row.precision;
    if (!Number.isFinite(units)) return null;
    usd += units * px * btsUsd;
  }
  return Number.isFinite(usd) ? usd : null;
}

export function lpDisplayHidesSecrets(holding: LpHolding): boolean {
  const texts = [holding.titleZh, holding.titleEn, holding.href ?? '', holding.breakdown, holding.redeemBreakdown ?? '', holding.sharePercent ?? ''];
  return texts.every((text) => textHidesInternalIds(text) && !/LPTOKEN/i.test(text));
}
