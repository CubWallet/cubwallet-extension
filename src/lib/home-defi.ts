/**
 * Home-page DeFi positions.
 *
 * LP amounts are the share of current pool reserves (floor division), not the
 * amount a withdraw would pay: BitShares charges a withdrawal fee on the way out,
 * and that fee is not part of "what this share is worth" in the pool.
 * Share tokens that appear here are omitted from the Tokens tab.
 */
import { biError } from './amount';
import type { Currency } from './settings';
import type { AssetRef, CallPositionView } from './messages';

export interface PoolShareInput {
  poolId: string;
  assetA: AssetRef;
  assetB: AssetRef;
  share: AssetRef;
  balanceA: string;
  balanceB: string;
  shareSupply: string;
  userShares: string;
}

export interface CreditOfferInput {
  id: string;
  owner: string;
  assetId: string;
  symbol?: string;
  precision: number;
  /** Original offer size (total_balance). */
  balance: string;
  /** Still available to borrow (current_balance). */
  currentBalance: string;
  feeRate: number;
  maxDurationSeconds: number;
  enabled: boolean;
}

export interface CreditDealInput {
  id: string;
  borrower: string;
  borrowerName?: string;
  offerOwner: string;
  offerOwnerName?: string;
  debtAsset: string;
  debtSymbol?: string;
  debtPrecision: number;
  debtAmount: string;
  collateralAsset: string;
  collateralSymbol?: string;
  collateralPrecision: number;
  collateralAmount: string;
  latestRepayTime: string;
}

export interface HomeLpPosition {
  poolId: string;
  shareAssetId: string;
  shareSymbol: string;
  sharePrecision: number;
  shareAmount: string;
  assetA: AssetRef;
  assetB: AssetRef;
  /** Integer amount of asset A this share represents. */
  amountA: string;
  /** Integer amount of asset B this share represents. */
  amountB: string;
}

export interface HomeCreditOfferPosition {
  id: string;
  assetId: string;
  symbol: string;
  precision: number;
  available: string;
  total: string;
  feeRate: number;
  maxDurationSeconds: number;
  enabled: boolean;
}

export interface HomeCreditDealPosition {
  id: string;
  role: 'borrower' | 'lender';
  debtAsset: string;
  debtSymbol: string;
  debtPrecision: number;
  debtAmount: string;
  collateralAsset: string;
  collateralSymbol: string;
  collateralPrecision: number;
  collateralAmount: string;
  latestRepayTime: string;
  counterpartyId: string;
  counterpartyName?: string;
}

export interface HomeDefiNote { zh: string; en: string }

export interface HomeDefiView {
  pools: HomeLpPosition[];
  offers: HomeCreditOfferPosition[];
  borrows: HomeCreditDealPosition[];
  lends: HomeCreditDealPosition[];
  calls: CallPositionView[];
  /** Share-asset ids moved out of the Tokens list. */
  lpShareAssetIds: string[];
  notes: { pools?: HomeDefiNote; credit?: HomeDefiNote; calls?: HomeDefiNote };
}

export function lpUnderlyingAmounts(
  shareAmount: bigint, balanceA: bigint, balanceB: bigint, shareSupply: bigint,
): { amountA: bigint; amountB: bigint } {
  if (balanceA < 0n || balanceB < 0n) throw biError('池余额无效', 'Invalid pool balance');
  if (shareAmount <= 0n || shareSupply <= 0n) return { amountA: 0n, amountB: 0n };
  const shares = shareAmount > shareSupply ? shareSupply : shareAmount;
  return {
    amountA: (shares * balanceA) / shareSupply,
    amountB: (shares * balanceB) / shareSupply,
  };
}

function parseBig(v: string): bigint | null {
  try {
    return BigInt(v);
  } catch {
    return null;
  }
}

export function mapLpPosition(p: PoolShareInput): HomeLpPosition | null {
  if (!/^1\.19\.\d+$/.test(p.poolId)) return null;
  const shares = parseBig(p.userShares);
  const supply = parseBig(p.shareSupply);
  const balA = parseBig(p.balanceA);
  const balB = parseBig(p.balanceB);
  if (shares == null || supply == null || balA == null || balB == null) return null;
  if (shares <= 0n) return null;
  let u: { amountA: bigint; amountB: bigint };
  try {
    u = lpUnderlyingAmounts(shares, balA, balB, supply);
  } catch {
    return null;
  }
  return {
    poolId: p.poolId,
    shareAssetId: p.share.id,
    shareSymbol: p.share.symbol,
    sharePrecision: p.share.precision,
    shareAmount: shares.toString(),
    assetA: p.assetA,
    assetB: p.assetB,
    amountA: u.amountA.toString(),
    amountB: u.amountB.toString(),
  };
}

function mapOffer(o: CreditOfferInput, accountId: string): HomeCreditOfferPosition | null {
  if (!/^1\.21\.\d+$/.test(o.id) || o.owner !== accountId) return null;
  return {
    id: o.id,
    assetId: o.assetId,
    symbol: o.symbol || o.assetId,
    precision: o.precision,
    available: o.currentBalance,
    total: o.balance,
    feeRate: o.feeRate,
    maxDurationSeconds: o.maxDurationSeconds,
    enabled: o.enabled,
  };
}

function mapDeal(d: CreditDealInput, role: 'borrower' | 'lender', accountId: string): HomeCreditDealPosition | null {
  if (!/^1\.22\.\d+$/.test(d.id)) return null;
  if (role === 'borrower' && d.borrower !== accountId) return null;
  if (role === 'lender' && d.offerOwner !== accountId) return null;
  return {
    id: d.id,
    role,
    debtAsset: d.debtAsset,
    debtSymbol: d.debtSymbol || d.debtAsset,
    debtPrecision: d.debtPrecision,
    debtAmount: d.debtAmount,
    collateralAsset: d.collateralAsset,
    collateralSymbol: d.collateralSymbol || d.collateralAsset,
    collateralPrecision: d.collateralPrecision,
    collateralAmount: d.collateralAmount,
    latestRepayTime: d.latestRepayTime,
    counterpartyId: role === 'borrower' ? d.offerOwner : d.borrower,
    counterpartyName: role === 'borrower' ? d.offerOwnerName : d.borrowerName,
  };
}

function dedupeDeals(rows: HomeCreditDealPosition[]): HomeCreditDealPosition[] {
  const seen = new Set<string>();
  const out: HomeCreditDealPosition[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

export function mapHomeDefi(input: {
  accountId: string;
  pools: readonly PoolShareInput[];
  offers: readonly CreditOfferInput[];
  borrowDeals: readonly CreditDealInput[];
  lendDeals: readonly CreditDealInput[];
  calls: readonly CallPositionView[];
}): HomeDefiView {
  const pools: HomeLpPosition[] = [];
  const seenPools = new Set<string>();
  for (const p of input.pools) {
    if (seenPools.has(p.poolId)) continue;
    const row = mapLpPosition(p);
    if (!row) continue;
    seenPools.add(p.poolId);
    pools.push(row);
  }
  const shareIds: string[] = [];
  const seenShares = new Set<string>();
  for (const p of pools) {
    if (seenShares.has(p.shareAssetId)) continue;
    seenShares.add(p.shareAssetId);
    shareIds.push(p.shareAssetId);
  }
  return {
    pools,
    offers: input.offers.map((o) => mapOffer(o, input.accountId)).filter((x): x is HomeCreditOfferPosition => !!x),
    borrows: dedupeDeals(input.borrowDeals.map((d) => mapDeal(d, 'borrower', input.accountId)).filter((x): x is HomeCreditDealPosition => !!x)),
    lends: dedupeDeals(input.lendDeals.map((d) => mapDeal(d, 'lender', input.accountId)).filter((x): x is HomeCreditDealPosition => !!x)),
    calls: input.calls.filter((c) => /^1\.8\.\d+$/.test(c.id)),
    lpShareAssetIds: shareIds,
    notes: {},
  };
}

/** Drop LP share tokens from the Tokens tab once their pool position is known. */
export function tokenRowsExcludingLp<T extends { asset_id: string }>(rows: readonly T[], lpShareAssetIds: readonly string[]): T[] {
  if (!lpShareAssetIds.length) return rows.slice();
  const hide = new Set(lpShareAssetIds);
  return rows.filter((r) => !hide.has(r.asset_id));
}

/**
 * Fiat (or BTS) value of a position. Null unless every positive leg has a price,
 * so a missing quote cannot look like a complete value.
 */
export function positionFiat(
  parts: readonly { assetId: string; amount: string; precision: number }[],
  prices: Record<string, { USD?: number | null; CNY?: number | null; EUR?: number | null; bts?: number | null }>,
  currency: Currency,
): number | null {
  if (currency === 'none') return null;
  let sum = 0;
  let any = false;
  for (const p of parts) {
    let amt: number;
    try {
      amt = Number(BigInt(p.amount)) / 10 ** p.precision;
    } catch {
      return null;
    }
    if (!Number.isFinite(amt) || amt === 0) continue;
    any = true;
    const per = currency === 'BTS'
      ? (p.assetId === '1.3.0' ? 1 : prices[p.assetId]?.bts)
      : prices[p.assetId]?.[currency];
    if (per == null || !Number.isFinite(per)) return null;
    sum += amt * per;
  }
  return any ? sum : null;
}

export function sectionNote(kind: 'pools' | 'credit' | 'calls', unsupported: boolean, error?: string): HomeDefiNote | undefined {
  if (!unsupported && !error) return undefined;
  if (unsupported) {
    if (kind === 'pools') return { zh: '当前节点不支持流动池查询', en: 'This node does not support liquidity pool queries' };
    if (kind === 'credit') return { zh: '当前节点不支持借贷查询', en: 'This node does not support credit queries' };
    return { zh: '当前节点不支持抵押债仓查询', en: 'This node does not support margin position queries' };
  }
  const msg = error || '查询失败';
  return { zh: msg, en: msg };
}

export function formatCreditDuration(sec: number, zh: boolean): string {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  if (sec % 86400 === 0) {
    const n = sec / 86400;
    return zh ? `${n} 天` : `${n} ${n === 1 ? 'day' : 'days'}`;
  }
  if (sec % 3600 === 0) {
    const n = sec / 3600;
    return zh ? `${n} 小时` : `${n} ${n === 1 ? 'hour' : 'hours'}`;
  }
  return zh ? `${sec} 秒` : `${sec} ${sec === 1 ? 'second' : 'seconds'}`;
}
