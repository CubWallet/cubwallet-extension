/**
 * Smartcoin / MPA (bitasset) math: collateral ratio, call (liquidation) price,
 * settlement detection, and ratio warnings. Amounts are integer satoshis.
 * Ratios use GRAPHENE_COLLATERAL_RATIO_DENOM (1000): 1600 = 160.0%.
 *
 * Feed settlement_price is in debt/collateral (base = debt, quote = backing).
 * Collateralization is collateral/debt. A position is in margin-call territory
 * when collateral/debt <= ~settlement_price * (MCR / 1000).
 */
export const RATIO_DENOM = 1000;
export const MIN_COLLATERAL_RATIO = 1000;
export const MAX_COLLATERAL_RATIO = 10000;
/** Warn strongly when resulting CR is within this fraction of MCR (10%). */
export const NEAR_MCR_BPS = 1000; // 10% = 1000 bps of MCR

export interface AssetAmt { amount: string | number | bigint; asset_id: string }
export interface PriceLike { base: AssetAmt; quote: AssetAmt }

export function asBig(v: string | number | bigint): bigint {
  if (typeof v === 'bigint') return v;
  return BigInt(typeof v === 'number' ? Math.trunc(v) : String(v || '0'));
}

export function isGloballySettled(ba: {
  settlement_fund?: string | number;
  settlement_price?: PriceLike | null;
}): boolean {
  const fund = asBig(ba.settlement_fund ?? 0);
  const base = asBig(ba.settlement_price?.base?.amount ?? 0);
  const quote = asBig(ba.settlement_price?.quote?.amount ?? 0);
  return fund > 0n && base > 0n && quote > 0n;
}

/** Normalize a feed so base is the debt asset and quote is the backing/collateral asset. */
export function feedAsDebtPerCollateral(feed: PriceLike, debtAssetId: string): { base: bigint; quote: bigint; debt: string; backing: string } {
  const bId = String(feed.base.asset_id);
  const qId = String(feed.quote.asset_id);
  const b = asBig(feed.base.amount);
  const q = asBig(feed.quote.amount);
  if (b <= 0n || q <= 0n) throw new Error('喂价无效');
  if (bId === debtAssetId) return { base: b, quote: q, debt: bId, backing: qId };
  if (qId === debtAssetId) return { base: q, quote: b, debt: qId, backing: bId };
  throw new Error('喂价资产与债务资产不匹配');
}

/**
 * Collateral ratio in 1000ths (same unit as MCR). E.g. 2000 = 200.0%.
 * CR = collateral * feed_debt / (feed_backing * debt).
 */
export function collateralRatioX1000(collateral: bigint, debt: bigint, feed: PriceLike, debtAssetId: string): bigint | null {
  if (debt <= 0n || collateral < 0n) return null;
  const f = feedAsDebtPerCollateral(feed, debtAssetId);
  return (collateral * f.base * BigInt(RATIO_DENOM)) / (f.quote * debt);
}

export function formatRatioPct(x1000: bigint | number | null, digits = 1): string {
  if (x1000 == null) return '—';
  const n = typeof x1000 === 'number' ? x1000 : Number(x1000);
  if (!Number.isFinite(n)) return '—';
  return (n / RATIO_DENOM * 100).toFixed(digits) + '%';
}

/** Percent number (e.g. 200) to uint16 1000ths (2000). */
export function percentToRatio(percent: number): number {
  if (!Number.isFinite(percent)) throw new Error('抵押率无效');
  const r = Math.round(percent * 10);
  if (r < MIN_COLLATERAL_RATIO || r > MAX_COLLATERAL_RATIO) {
    throw new Error(`目标抵押率须在 ${MIN_COLLATERAL_RATIO / 10}%–${MAX_COLLATERAL_RATIO / 10}% 之间`);
  }
  return r;
}

/** Liquidation / call price in debt/collateral (same orientation as the feed). */
export function callPrice(collateral: bigint, debt: bigint, mcr: number, debtAssetId: string, backingAssetId: string): PriceLike {
  if (collateral <= 0n || debt <= 0n) throw new Error('仓位数量无效');
  if (!Number.isInteger(mcr) || mcr < MIN_COLLATERAL_RATIO) throw new Error('MCR 无效');
  return {
    base: { amount: (debt * BigInt(mcr)).toString(), asset_id: debtAssetId },
    quote: { amount: (collateral * BigInt(RATIO_DENOM)).toString(), asset_id: backingAssetId },
  };
}

/**
 * Human price: units of `quoteAsset` per 1 whole `baseAsset` (after precision).
 * For "1 CNY = X BTS", pass price with base=CNY, quote=BTS (debt/collateral feed).
 */
export function quotePerBase(price: PriceLike, basePrecision: number, quotePrecision: number): number | null {
  const b = asBig(price.base.amount);
  const q = asBig(price.quote.amount);
  if (b <= 0n || q <= 0n) return null;
  const num = Number(q) / 10 ** quotePrecision;
  const den = Number(b) / 10 ** basePrecision;
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return num / den;
}

export function formatQuotePerBase(
  price: PriceLike,
  baseSymbol: string,
  quoteSymbol: string,
  basePrecision: number,
  quotePrecision: number,
  digits = 6,
): string {
  const v = quotePerBase(price, basePrecision, quotePrecision);
  if (v == null || !Number.isFinite(v)) return '—';
  return `1 ${baseSymbol} ≈ ${v.toFixed(digits)} ${quoteSymbol}`;
}

export type RatioLevel = 'ok' | 'near' | 'danger' | 'nofeed';

export function ratioLevel(crX1000: bigint | null, mcr: number): RatioLevel {
  if (crX1000 == null) return 'danger';
  const m = BigInt(mcr);
  if (crX1000 <= m) return 'danger';
  const near = m + (m * BigInt(NEAR_MCR_BPS)) / 10000n;
  if (crX1000 <= near) return 'near';
  return 'ok';
}

/**
 * Home / notification level. `extraX1000` is added to MCR (300 = MCR + 0.3).
 * At or below MCR is danger; within the extra band is near.
 * A missing feed is `nofeed` (not a liquidation warning).
 */
export function callOrderAlertLevel(crX1000: bigint | null, mcr: number, extraX1000 = 300): RatioLevel {
  if (crX1000 == null) return 'nofeed';
  if (!Number.isInteger(mcr) || mcr < MIN_COLLATERAL_RATIO) return 'nofeed';
  const extra = Number.isInteger(extraX1000) && extraX1000 > 0 ? extraX1000 : 0;
  const m = BigInt(mcr);
  if (crX1000 <= m) return 'danger';
  if (crX1000 <= m + BigInt(extra)) return 'near';
  return 'ok';
}

export function ratioWarning(crX1000: bigint | null, mcr: number, tcr?: number | null): { level: RatioLevel; zh: string; en: string } | null {
  if (crX1000 == null) {
    return {
      level: 'nofeed',
      zh: '没有有效喂价,无法计算抵押率,这不是爆仓预警。',
      en: 'There is no price feed, so the collateral ratio cannot be calculated. This is not a liquidation warning.',
    };
  }
  const lvl = ratioLevel(crX1000, mcr);
  const mcrTxt = formatRatioPct(mcr);
  const crTxt = formatRatioPct(crX1000);
  if (lvl === 'danger') {
    return {
      level: 'danger',
      zh: `抵押率 ${crTxt} 已达到或低于维持抵押率 ${mcrTxt},仓位可能被强制平仓。`,
      en: `Collateral ratio ${crTxt} is at or below the maintenance ratio ${mcrTxt}; the position may be margin-called.`,
    };
  }
  if (lvl === 'near') {
    return {
      level: 'near',
      zh: `抵押率 ${crTxt} 已接近维持抵押率 ${mcrTxt},请谨慎减少抵押或增加债务。`,
      en: `Collateral ratio ${crTxt} is close to the maintenance ratio ${mcrTxt}. Be careful reducing collateral or increasing debt.`,
    };
  }
  if (tcr != null && tcr < mcr) {
    return {
      level: 'danger',
      zh: `目标抵押率 ${formatRatioPct(tcr)} 低于维持抵押率 ${mcrTxt}。`,
      en: `Target collateral ratio ${formatRatioPct(tcr)} is below the maintenance ratio ${mcrTxt}.`,
    };
  }
  if (tcr != null && ratioLevel(BigInt(tcr), mcr) === 'near') {
    return {
      level: 'near',
      zh: `目标抵押率 ${formatRatioPct(tcr)} 接近维持抵押率 ${mcrTxt}。`,
      en: `Target collateral ratio ${formatRatioPct(tcr)} is close to the maintenance ratio ${mcrTxt}.`,
    };
  }
  return null;
}

/** Apply signed deltas (positive delta_collateral locks more; positive delta_debt borrows more). */
export function applyDeltas(current: { collateral: bigint; debt: bigint }, deltaCol: bigint, deltaDebt: bigint): { collateral: bigint; debt: bigint } {
  const collateral = current.collateral + deltaCol;
  const debt = current.debt + deltaDebt;
  if (collateral < 0n) throw new Error('抵押不能为负');
  if (debt < 0n) throw new Error('债务不能为负');
  if (collateral === 0n && debt !== 0n) throw new Error('关闭仓位时须同时还清债务');
  if (debt === 0n && collateral !== 0n) throw new Error('还清债务时须同时取回抵押');
  return { collateral, debt };
}

export function signedAmt(amount: bigint, assetId: string): AssetAmt {
  return { amount: amount.toString(), asset_id: assetId };
}
