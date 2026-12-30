/**
 * Trade-site pool labels. The UI shows the two assets and the taker fee.
 * Share-asset symbols and object ids stay off the page.
 */
import { formatAmount, plainAmount } from '../../../../src/lib/amount';
import { formatPoolFeePercent } from '../../../../src/lib/pool-create';
import type { PoolVerifyResult } from '../../../../src/lib/pool-verify';
import { quoteWithdraw, type PoolObject } from '../../../../src/lib/swap';

export interface PoolAssetView {
  id: string;
  symbol: string;
  precision: number;
}

export interface PoolView {
  pool: PoolObject;
  assetA: PoolAssetView;
  assetB: PoolAssetView;
  sharePrecision: number;
  shareSupply: bigint;
  maxSupply: bigint;
  verify: PoolVerifyResult;
}

const OBJECT_ID = /\b1\.(?:2|3|19)\.\d+\b/;

export function poolFeeText(takerFeePercent: number): string {
  return formatPoolFeePercent(takerFeePercent);
}

/** Tag text for a non-zero withdrawal fee. Zero is left unlabeled. */
export function poolWithdrawalFeeTag(withdrawalFeePercent: number, lang: 'zh' | 'en'): string | null {
  if (!Number.isInteger(withdrawalFeePercent) || withdrawalFeePercent === 0) return null;
  const fee = formatPoolFeePercent(withdrawalFeePercent);
  return lang === 'en' ? `Withdrawal fee ${fee}` : `撤资费 ${fee}`;
}

/** Display order: BTS first when present, otherwise chain order (asset A then asset B). */
export function displayPair(assetA: PoolAssetView, assetB: PoolAssetView): [PoolAssetView, PoolAssetView] {
  if (assetB.symbol === 'BTS' && assetA.symbol !== 'BTS') return [assetB, assetA];
  return [assetA, assetB];
}

export function poolTitle(assetA: PoolAssetView, assetB: PoolAssetView, takerFeePercent: number): string {
  const [left, right] = displayPair(assetA, assetB);
  return `${left.symbol} / ${right.symbol} · ${poolFeeText(takerFeePercent)}`;
}

export function poolHref(
  assetA: PoolAssetView,
  assetB: PoolAssetView,
  takerFeePercent: number,
  index = 1,
  withdrawalFeePercent?: number | null,
): string {
  const [left, right] = displayPair(assetA, assetB);
  const q = new URLSearchParams();
  q.set('fee', feeQuery(takerFeePercent));
  if (withdrawalFeePercent != null && Number.isInteger(withdrawalFeePercent) && withdrawalFeePercent >= 0) {
    q.set('wd', feeQuery(withdrawalFeePercent));
  }
  if (index > 1) q.set('n', String(index));
  return `#/pool/${encodeURIComponent(left.symbol)}/${encodeURIComponent(right.symbol)}?${q.toString()}`;
}

/** List and position links include `wd` only when the pool charges a withdrawal fee. */
export function poolListWithdrawalQuery(withdrawalFeePercent: number): number | undefined {
  return Number.isInteger(withdrawalFeePercent) && withdrawalFeePercent > 0 ? withdrawalFeePercent : undefined;
}

export function feeQuery(takerFeePercent: number): string {
  return poolFeeText(takerFeePercent).replace(/%$/, '');
}

export function parseFeeQuery(raw: string | undefined): number | null {
  const t = String(raw ?? '').trim().replace(/%$/, '');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [i, f = ''] = t.split('.');
  if ((f ?? '').length > 2) return null;
  const n = Number(i) * 100 + Number(((f ?? '') + '00').slice(0, 2));
  return Number.isInteger(n) && n >= 0 && n <= 10_000 ? n : null;
}

export function sharePercent(shares: bigint, supply: bigint): string {
  if (supply <= 0n || shares <= 0n) return '0%';
  const bps = (shares * 1_000_000n) / supply; // 4 decimal places of a percent
  const whole = bps / 10_000n;
  const frac = (bps % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}%` : `${whole}%`;
}

export function redeemableAmounts(pool: PoolObject, shares: bigint, shareSupply: bigint): { a: bigint; b: bigint } {
  if (shares <= 0n || shareSupply <= 0n) return { a: 0n, b: 0n };
  try {
    const q = quoteWithdraw(pool, shares > shareSupply ? shareSupply : shares, shareSupply);
    return { a: q.receiveA, b: q.receiveB };
  } catch {
    return { a: 0n, b: 0n };
  }
}

/**
 * Pre-fee proportional claim on pool reserves.
 * Portfolio value uses this amount. Withdrawal fees are applied only in redeemableAmounts.
 */
export function proportionalAmounts(pool: PoolObject, shares: bigint, shareSupply: bigint): { a: bigint; b: bigint } {
  if (shares <= 0n || shareSupply <= 0n) return { a: 0n, b: 0n };
  const balA = BigInt(pool.balance_a || 0);
  const balB = BigInt(pool.balance_b || 0);
  if (balA <= 0n && balB <= 0n) return { a: 0n, b: 0n };
  const take = shares > shareSupply ? shareSupply : shares;
  if (take === shareSupply) return { a: balA, b: balB };
  return { a: (take * balA) / shareSupply, b: (take * balB) / shareSupply };
}

/** Portfolio label: pair, share kind and taker fee. Share symbols stay off the page. */
export function lpShareTitle(assetA: PoolAssetView, assetB: PoolAssetView, takerFeePercent: number, lang: 'zh' | 'en'): string {
  const [left, right] = displayPair(assetA, assetB);
  const kind = lang === 'en' ? 'pool shares' : '流动池份额';
  return `${left.symbol}/${right.symbol} ${kind} · ${poolFeeText(takerFeePercent)}`;
}

export function formatShareLine(shares: bigint, precision: number, percent: string, redeemA: string, redeemB: string, symA: string, symB: string): string {
  return `${formatAmount(shares, precision)} · ${percent} · ${redeemA} ${symA} + ${redeemB} ${symB}`;
}

export function amountText(raw: bigint, precision: number): string {
  return formatAmount(raw, precision);
}

export function amountPlain(raw: bigint, precision: number): string {
  return plainAmount(raw, precision);
}

export function poolIsEmpty(pool: PoolObject): boolean {
  return BigInt(pool.balance_a || 0) === 0n && BigInt(pool.balance_b || 0) === 0n;
}

export function textHidesInternalIds(text: string): boolean {
  return !OBJECT_ID.test(text);
}

export function poolMatchesRoute(
  view: { assetA: PoolAssetView; assetB: PoolAssetView; pool: PoolObject },
  left: string,
  right: string,
  fee: number,
  withdrawalFee?: number | null,
): boolean {
  if (view.pool.taker_fee_percent !== fee) return false;
  if (withdrawalFee != null && view.pool.withdrawal_fee_percent !== withdrawalFee) return false;
  const symbols = new Set([view.assetA.symbol, view.assetB.symbol]);
  return symbols.has(left) && symbols.has(right) && left !== right;
}

export function sortPoolsForRoute<T extends { pool: PoolObject; verify?: { verified?: boolean } }>(rows: T[]): T[] {
  return [...rows].sort((x, y) => {
    const vx = x.verify?.verified ? 1 : 0;
    const vy = y.verify?.verified ? 1 : 0;
    if (vx !== vy) return vy - vx;
    const tx = BigInt(x.pool.balance_a || 0) + BigInt(x.pool.balance_b || 0);
    const ty = BigInt(y.pool.balance_a || 0) + BigInt(y.pool.balance_b || 0);
    if (tx === ty) return x.pool.id < y.pool.id ? -1 : 1;
    return tx > ty ? -1 : 1;
  });
}

export function poolRefMatches(view: { pool: PoolObject }, ref: string | null | undefined): boolean {
  if (!ref) return false;
  return view.pool.id === ref || view.pool.share_asset === ref;
}

export const CREATED_POOL_STORAGE_KEY = 'lp-created-pool';

export function rememberCreatedPool(ref: string | null | undefined): void {
  try {
    if (ref) sessionStorage.setItem(CREATED_POOL_STORAGE_KEY, ref);
    else sessionStorage.removeItem(CREATED_POOL_STORAGE_KEY);
  } catch { /* ignore */ }
}

export function readCreatedPoolRef(): string | null {
  try {
    const raw = sessionStorage.getItem(CREATED_POOL_STORAGE_KEY);
    return raw && /^1\.(?:3|19)\.\d+$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function tvlBtsOf(pool: PoolObject, assetA: PoolAssetView, assetB: PoolAssetView, priceBts: (id: string, symbol: string) => number | null): number | null {
  const a = Number(pool.balance_a) / 10 ** assetA.precision;
  const b = Number(pool.balance_b) / 10 ** assetB.precision;
  const pa = assetA.id === '1.3.0' ? 1 : priceBts(assetA.id, assetA.symbol);
  const pb = assetB.id === '1.3.0' ? 1 : priceBts(assetB.id, assetB.symbol);
  if (pa != null && pb != null) return a * pa + b * pb;
  if (pa != null) return a * pa * 2;
  if (pb != null) return b * pb * 2;
  return null;
}
