/**
 * Pure helpers for the manage-page smartcoin borrow form:
 * default USD/EUR/CNY selection, locked debt/ratio linkage, call price,
 * repay/all shortcuts, TCR slider mapping, and call_order_update deltas.
 */
import { biError } from '../../../../src/lib/amount';
import { feedAsDebtPerCollateral, RATIO_DENOM, type PriceLike } from '../../../../src/lib/smartcoin';

export const DEFAULT_SMART_SYMBOLS = ['USD', 'EUR', 'CNY'] as const;
export type DefaultSmartSymbol = (typeof DEFAULT_SMART_SYMBOLS)[number];

export const DEFAULT_RATIO_X1000 = 3000;
export const RATIO_SLIDER_MAX_X1000 = 10000;
export const RATIO_SLIDER_MIN_FLOOR = 1000;

export type LockField = 'debt' | 'ratio';

export interface LinkedPosition {
  collateral: bigint;
  debt: bigint;
  ratioX1000: number;
}

export function isDefaultSmartSymbol(symbol: string): symbol is DefaultSmartSymbol {
  return (DEFAULT_SMART_SYMBOLS as readonly string[]).includes(symbol.trim().toUpperCase());
}

/** Keep lookup results in USD / EUR / CNY order and drop missing or non-bitasset rows. */
export function orderDefaultSmartcoins<T extends { symbol: string }>(rows: Array<T | null | undefined>): T[] {
  const bySym = new Map<string, T>();
  for (const row of rows) {
    if (!row?.symbol) continue;
    const key = row.symbol.trim().toUpperCase();
    if (isDefaultSmartSymbol(key) && !bySym.has(key)) bySym.set(key, row);
  }
  return DEFAULT_SMART_SYMBOLS.map((s) => bySym.get(s)).filter((x): x is T => !!x);
}

/**
 * Route `asset` wins. Otherwise prefer an existing debt position (CNY first if held),
 * then default CNY, then USD, then EUR.
 */
export function pickInitialSmartAsset(opts: {
  routeAsset?: string;
  positionIds: string[];
  defaults: Array<{ id: string; symbol: string }>;
}): string {
  const route = (opts.routeAsset ?? '').trim();
  if (route) return route;
  const ordered = orderDefaultSmartcoins(opts.defaults);
  const bySym = (sym: string) => ordered.find((d) => d.symbol.trim().toUpperCase() === sym)?.id;
  if (opts.positionIds.length) {
    const cny = bySym('CNY');
    if (cny && opts.positionIds.includes(cny)) return cny;
    const usd = bySym('USD');
    if (usd && opts.positionIds.includes(usd)) return usd;
    return opts.positionIds[0]!;
  }
  return bySym('CNY') || bySym('USD') || bySym('EUR') || ordered[0]?.id || '';
}

export function parseTargetAmount(input: string, precision: number): bigint {
  const t = input.trim();
  if (!t) return 0n;
  if (!/^\d+(\.\d+)?$/.test(t)) throw biError('金额格式无效', 'Invalid amount');
  const [i, f = ''] = t.split('.') as [string, string?];
  if ((f ?? '').length > precision) throw biError(`该资产最多 ${precision} 位小数`, `This asset allows at most ${precision} decimal places`);
  const v = BigInt(i + (f ?? '').padEnd(precision, '0'));
  if (v >= 2n ** 63n) throw biError('金额过大', 'Amount is too large');
  return v;
}

/** Fill a settle / amount field with the account's entire available balance. */
export function fillAllAvailableAmount(raw: string | number | bigint, precision: number): string {
  let v = 0n;
  try { v = BigInt(raw || '0'); } catch { v = 0n; }
  if (v <= 0n) return '';
  return formatTargetAmount(v, precision);
}

export function formatTargetAmount(raw: bigint, precision: number): string {
  if (raw === 0n) return '';
  const neg = raw < 0n;
  let v = neg ? -raw : raw;
  const s = v.toString().padStart(precision + 1, '0');
  const int = s.slice(0, s.length - precision) || '0';
  let frac = precision > 0 ? s.slice(s.length - precision) : '';
  frac = frac.replace(/0+$/, '');
  return (neg ? '-' : '') + int + (frac ? '.' + frac : '');
}

export function ratioX1000FromMultiplier(mult: number): number {
  if (!Number.isFinite(mult)) throw new Error('抵押率无效');
  return Math.round(mult * RATIO_DENOM);
}

export function multiplierFromRatioX1000(x1000: number | bigint): number {
  const n = typeof x1000 === 'bigint' ? Number(x1000) : x1000;
  return n / RATIO_DENOM;
}

export function formatRatioMultiplier(x1000: number | bigint | null | undefined, digits = 2): string {
  if (x1000 == null) return '--';
  const n = typeof x1000 === 'bigint' ? Number(x1000) : x1000;
  if (!Number.isFinite(n) || n <= 0) return '--';
  return (n / RATIO_DENOM).toFixed(digits);
}

export function formatInitialRatio(x1000: number | null | undefined): string {
  if (x1000 == null || !Number.isFinite(x1000) || x1000 <= 0) return '--';
  return (x1000 / RATIO_DENOM).toFixed(3);
}

export function clampRatioX1000(x1000: number, minX1000: number, maxX1000 = RATIO_SLIDER_MAX_X1000): number {
  const lo = Math.max(RATIO_SLIDER_MIN_FLOOR, minX1000);
  const hi = Math.max(lo, maxX1000);
  if (!Number.isFinite(x1000)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(x1000)));
}

export function ratioSliderBounds(mcr: number): { min: number; max: number } {
  const min = Math.max(RATIO_SLIDER_MIN_FLOOR, Number.isFinite(mcr) ? mcr : 1750);
  return { min, max: RATIO_SLIDER_MAX_X1000 };
}

/** Human price: debt units per 1 collateral unit (e.g. 0.0006 CNY/BTS). */
export function debtPerCollateral(
  price: PriceLike,
  debtAssetId: string,
  debtPrecision: number,
  backingPrecision: number,
): number | null {
  const f = feedAsDebtPerCollateral(price, debtAssetId);
  if (f.base <= 0n || f.quote <= 0n) return null;
  const debt = Number(f.base) / 10 ** debtPrecision;
  const col = Number(f.quote) / 10 ** backingPrecision;
  if (!Number.isFinite(debt) || !Number.isFinite(col) || col === 0) return null;
  return debt / col;
}

export function formatDebtPerCollateral(value: number | null, digits = 4): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '--';
  if (value >= 1) return value.toFixed(Math.min(digits, 6));
  const mag = Math.floor(Math.log10(value));
  const decimals = Math.min(12, Math.max(6, digits, mag >= 0 ? digits : -mag + 3));
  const raw = value.toFixed(decimals);
  if (Number(raw) === 0) return value.toExponential(4);
  const trimmed = raw.replace(/0+$/, '').replace(/\.$/, '');
  const frac = trimmed.split('.')[1] ?? '';
  if (frac.length >= digits) return trimmed;
  return value.toFixed(Math.max(digits, decimals));
}

export function formatFeedPriceText(
  feed: PriceLike | null | undefined,
  debtAssetId: string,
  debtPrecision: number,
  backingPrecision: number,
): string {
  if (!feed) return '--';
  try {
    return formatDebtPerCollateral(debtPerCollateral(feed, debtAssetId, debtPrecision, backingPrecision));
  } catch {
    return '--';
  }
}

/** Call / liquidation price as debt per collateral. Shows `--` when debt or collateral is 0. */
export function formatCallPriceText(
  collateral: bigint,
  debt: bigint,
  mcr: number,
  debtAssetId: string,
  backingAssetId: string,
  debtPrecision: number,
  backingPrecision: number,
): string {
  if (collateral <= 0n || debt <= 0n) return '--';
  if (!Number.isInteger(mcr) || mcr < RATIO_SLIDER_MIN_FLOOR) return '--';
  const price: PriceLike = {
    base: { amount: (debt * BigInt(mcr)).toString(), asset_id: debtAssetId },
    quote: { amount: (collateral * BigInt(RATIO_DENOM)).toString(), asset_id: backingAssetId },
  };
  try {
    return formatDebtPerCollateral(debtPerCollateral(price, debtAssetId, debtPrecision, backingPrecision));
  } catch {
    return '--';
  }
}

export function collateralRatioFromAmounts(
  collateral: bigint,
  debt: bigint,
  feed: PriceLike,
  debtAssetId: string,
): number | null {
  if (debt <= 0n || collateral < 0n) return null;
  const f = feedAsDebtPerCollateral(feed, debtAssetId);
  const cr = (collateral * f.base * BigInt(RATIO_DENOM)) / (f.quote * debt);
  if (cr <= 0n) return null;
  return Number(cr);
}

export function debtFromCollateralAndRatio(
  collateral: bigint,
  ratioX1000: number,
  feed: PriceLike,
  debtAssetId: string,
): bigint {
  if (collateral <= 0n || ratioX1000 <= 0) return 0n;
  const f = feedAsDebtPerCollateral(feed, debtAssetId);
  return (collateral * f.base * BigInt(RATIO_DENOM)) / (f.quote * BigInt(Math.round(ratioX1000)));
}

export function collateralFromDebtAndRatio(
  debt: bigint,
  ratioX1000: number,
  feed: PriceLike,
  debtAssetId: string,
): bigint {
  if (debt <= 0n || ratioX1000 <= 0) return 0n;
  const f = feedAsDebtPerCollateral(feed, debtAssetId);
  return (debt * f.quote * BigInt(Math.round(ratioX1000))) / (f.base * BigInt(RATIO_DENOM));
}

function ratioOrKeep(collateral: bigint, debt: bigint, feed: PriceLike | null, debtAssetId: string, fallback: number): number {
  if (!feed || debt <= 0n || collateral <= 0n) return fallback;
  return collateralRatioFromAmounts(collateral, debt, feed, debtAssetId) ?? fallback;
}

/** Collateral changed: locked debt recomputes ratio; locked ratio recomputes debt. */
export function syncAfterCollateralChange(
  next: LinkedPosition,
  lock: LockField,
  feed: PriceLike | null,
  debtAssetId: string,
): LinkedPosition {
  const collateral = next.collateral < 0n ? 0n : next.collateral;
  if (lock === 'debt') {
    return { collateral, debt: next.debt, ratioX1000: ratioOrKeep(collateral, next.debt, feed, debtAssetId, next.ratioX1000) };
  }
  if (!feed) return { ...next, collateral };
  const debt = debtFromCollateralAndRatio(collateral, next.ratioX1000, feed, debtAssetId);
  return { collateral, debt, ratioX1000: next.ratioX1000 };
}

/** Debt changed: locked ratio recomputes collateral; locked debt recomputes ratio. */
export function syncAfterDebtChange(
  next: LinkedPosition,
  lock: LockField,
  feed: PriceLike | null,
  debtAssetId: string,
): LinkedPosition {
  const debt = next.debt < 0n ? 0n : next.debt;
  if (lock === 'ratio') {
    if (!feed) return { ...next, debt };
    const collateral = collateralFromDebtAndRatio(debt, next.ratioX1000, feed, debtAssetId);
    return { collateral, debt, ratioX1000: next.ratioX1000 };
  }
  return { collateral: next.collateral, debt, ratioX1000: ratioOrKeep(next.collateral, debt, feed, debtAssetId, next.ratioX1000) };
}

/** Ratio slider: locked ratio updates debt from collateral; locked debt updates collateral. */
export function syncAfterRatioChange(
  next: LinkedPosition,
  lock: LockField,
  feed: PriceLike | null,
  debtAssetId: string,
): LinkedPosition {
  const ratioX1000 = next.ratioX1000;
  if (!feed) return { ...next, ratioX1000 };
  if (lock === 'ratio') {
    if (next.collateral > 0n) {
      return { collateral: next.collateral, debt: debtFromCollateralAndRatio(next.collateral, ratioX1000, feed, debtAssetId), ratioX1000 };
    }
    if (next.debt > 0n) {
      return { collateral: collateralFromDebtAndRatio(next.debt, ratioX1000, feed, debtAssetId), debt: next.debt, ratioX1000 };
    }
    return { ...next, ratioX1000 };
  }
  if (next.debt > 0n) {
    return { collateral: collateralFromDebtAndRatio(next.debt, ratioX1000, feed, debtAssetId), debt: next.debt, ratioX1000 };
  }
  if (next.collateral > 0n) {
    return { collateral: next.collateral, debt: debtFromCollateralAndRatio(next.collateral, ratioX1000, feed, debtAssetId), ratioX1000 };
  }
  return { ...next, ratioX1000 };
}

/** Repay as much as the available smartcoin balance allows. Full cover zeros the debt. */
export function repayTargetDebt(currentDebt: bigint, available: bigint): bigint {
  if (currentDebt <= 0n) return 0n;
  if (available <= 0n) return currentDebt;
  return available >= currentDebt ? 0n : currentDebt - available;
}

/** 「全部」: current position collateral plus available backing balance. */
export function fillAllCollateral(positionCollateral: bigint, available: bigint): bigint {
  const pos = positionCollateral > 0n ? positionCollateral : 0n;
  const bal = available > 0n ? available : 0n;
  return pos + bal;
}

export function applyRepayShortcut(
  current: LinkedPosition,
  available: bigint,
  lock: LockField,
  feed: PriceLike | null,
  debtAssetId: string,
): LinkedPosition {
  const debt = repayTargetDebt(current.debt, available);
  if (debt === 0n) return { collateral: 0n, debt: 0n, ratioX1000: current.ratioX1000 };
  return syncAfterDebtChange({ ...current, debt }, lock, feed, debtAssetId);
}

export function applyFillAllShortcut(
  current: LinkedPosition,
  positionCollateral: bigint,
  available: bigint,
  lock: LockField,
  feed: PriceLike | null,
  debtAssetId: string,
): LinkedPosition {
  const collateral = fillAllCollateral(positionCollateral, available);
  return syncAfterCollateralChange({ ...current, collateral }, lock, feed, debtAssetId);
}

export function positionDeltas(
  targetCollateral: bigint,
  targetDebt: bigint,
  currentCollateral: bigint,
  currentDebt: bigint,
): { deltaCollateral: bigint; deltaDebt: bigint } {
  return {
    deltaCollateral: targetCollateral - currentCollateral,
    deltaDebt: targetDebt - currentDebt,
  };
}

/** Slider 0 = unset. Values between 0 and MCR snap up to MCR. */
export function tcrFromSlider(sliderX1000: number, mcr: number): number | null {
  if (!Number.isFinite(sliderX1000) || sliderX1000 <= 0) return null;
  const min = Math.max(RATIO_SLIDER_MIN_FLOOR, mcr);
  const snapped = sliderX1000 < min ? min : Math.round(sliderX1000);
  if (snapped > RATIO_SLIDER_MAX_X1000) return RATIO_SLIDER_MAX_X1000;
  return snapped;
}

export function sliderFromTcr(tcr: number | null | undefined): number {
  if (tcr == null || !Number.isFinite(tcr) || tcr <= 0) return 0;
  return Math.round(tcr);
}

export function tcrExtensions(
  next: number | null,
  current?: number | null,
): { target_collateral_ratio: number } | [] {
  if (next != null) return { target_collateral_ratio: next };
  if (current != null && current > 0) return { target_collateral_ratio: 0 };
  return [];
}

export function readInitialCollateralRatio(ba: {
  current_feed?: unknown;
  options?: unknown;
} | null | undefined, mcr: number): number {
  const fromExt = (ext: unknown): number | null => {
    if (!ext) return null;
    if (Array.isArray(ext)) {
      for (const item of ext) {
        if (Array.isArray(item) && item[0] === 0 && item[1] != null) {
          const n = Number(item[1]);
          if (Number.isFinite(n) && n > 0) return n;
        }
        if (Array.isArray(item) && item[0] === 'initial_collateral_ratio') {
          const n = Number(item[1]);
          if (Number.isFinite(n) && n > 0) return n;
        }
        if (item && typeof item === 'object' && 'initial_collateral_ratio' in (item as object)) {
          const n = Number((item as { initial_collateral_ratio?: unknown }).initial_collateral_ratio);
          if (Number.isFinite(n) && n > 0) return n;
        }
      }
      return null;
    }
    if (typeof ext === 'object' && ext && 'initial_collateral_ratio' in ext) {
      const n = Number((ext as { initial_collateral_ratio?: unknown }).initial_collateral_ratio);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  };
  const feed = (ba?.current_feed ?? {}) as { initial_collateral_ratio?: unknown; extensions?: unknown };
  const direct = Number(feed.initial_collateral_ratio);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const feedIcr = fromExt(feed.extensions);
  if (feedIcr != null) return feedIcr;
  const options = (ba?.options ?? {}) as { initial_collateral_ratio?: unknown; extensions?: unknown };
  const optDirect = Number(options.initial_collateral_ratio);
  if (Number.isFinite(optDirect) && optDirect > 0) return optDirect;
  const optIcr = fromExt(options.extensions);
  if (optIcr != null) return optIcr;
  return mcr;
}

export function defaultFormState(opts: {
  position?: { collateral: bigint; debt: bigint; target?: number | null } | null;
  feed: PriceLike | null;
  debtAssetId: string;
  mcr: number;
}): { collateral: bigint; debt: bigint; ratioX1000: number; tcr: number | null; lock: LockField } {
  const lock: LockField = 'ratio';
  if (opts.position && (opts.position.collateral > 0n || opts.position.debt > 0n)) {
    const ratio = opts.feed
      ? (collateralRatioFromAmounts(opts.position.collateral, opts.position.debt, opts.feed, opts.debtAssetId) ?? DEFAULT_RATIO_X1000)
      : DEFAULT_RATIO_X1000;
    return {
      collateral: opts.position.collateral,
      debt: opts.position.debt,
      ratioX1000: ratio,
      tcr: opts.position.target && opts.position.target > 0 ? opts.position.target : null,
      lock,
    };
  }
  return { collateral: 0n, debt: 0n, ratioX1000: DEFAULT_RATIO_X1000, tcr: null, lock };
}

export function tabFromRouteMode(mode: string, _globallySettled = false): 'borrow' | 'settle' | 'bid' {
  if (mode === 'settle') return 'settle';
  if (mode === 'bid') return 'bid';
  return 'borrow';
}
