/** Uniswap-style add-liquidity maths for native V2 pools and V3 grid ranges. */
import { plainAmount } from '../../../../src/lib/amount';
import { proportionalDeposit, quoteDeposit, type PoolObject } from '../../../../src/lib/swap';
import { GRID_PRICE_PRECISION, gridPrice, parsePrice } from './grid-v3';
import { poolMatchesPair } from './pool-filter';

export type ExactField = 'A' | 'B';
export type RangeSide = 'below' | 'inside' | 'above';

export interface AssetLike {
  id: string;
  symbol: string;
  precision: number;
}

export interface PoolLike {
  id: string;
  assetA: { id: string; precision?: number };
  assetB: { id: string; precision?: number };
  balanceA?: string;
  balanceB?: string;
  takerFeePercent?: number;
}

export const CORE_ASSET_ID = '1.3.0';

const SCALE = 10n ** BigInt(GRID_PRICE_PRECISION);

export function trimPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '';
  return n.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
}

function stripPriceZeros(text: string): string {
  return text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** Compact read-only price text. Order placement still uses the full stored price. */
export function formatDisplayPrice(price: string, significant = 6): string {
  const raw = String(price ?? '').trim();
  const n = Number(raw);
  if (!raw || !Number.isFinite(n) || n <= 0) return raw;
  const digits = Math.min(6, Math.max(4, Math.round(significant) || 6));
  const text = n.toPrecision(digits);
  if (/e/i.test(text)) {
    const exp = Math.floor(Math.log10(n));
    const decimals = Math.min(12, Math.max(0, digits - 1 - exp));
    return stripPriceZeros(n.toFixed(decimals));
  }
  return stripPriceZeros(text);
}

/** `1 BTS = 0.03578 CNY` with a hover title carrying the full stored price. */
export function formatQuotedPrice(price: string, baseSymbol: string, quoteSymbol: string): { text: string; title: string } {
  const raw = String(price ?? '').trim();
  if (!raw || !(Number(raw) > 0) || !baseSymbol || !quoteSymbol) {
    return { text: '—', title: raw };
  }
  return {
    text: `1 ${baseSymbol} = ${formatDisplayPrice(raw)} ${quoteSymbol}`,
    title: `1 ${baseSymbol} = ${raw} ${quoteSymbol}`,
  };
}

export function priceUnitLabel(baseSymbol: string, quoteSymbol: string): string {
  if (!baseSymbol || !quoteSymbol) return '';
  return `${quoteSymbol} / ${baseSymbol}`;
}

export function isIncompleteAmount(text: string): boolean {
  const t = String(text ?? '').trim();
  return t === '.' || t.endsWith('.') || t.startsWith('.');
}

export function amountInputHint(text: string, precision: number): string | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  try {
    parseLooseAmount(t, precision);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export function parseLooseAmount(text: string, precision: number): bigint {
  const raw = String(text ?? '').trim();
  if (!raw) return 0n;
  if (!/^\d*\.?\d*$/.test(raw) || raw === '.') throw new Error('金额格式不正确');
  const t = raw.startsWith('.') ? `0${raw}` : raw.endsWith('.') ? raw.slice(0, -1) || '0' : raw;
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('金额格式不正确');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > precision) throw new Error(`该资产最多 ${precision} 位小数`);
  return BigInt((i || '0') + f.padEnd(precision, '0'));
}

export function tryParseLooseAmount(text: string, precision: number): { ok: true; value: bigint } | { ok: false; error: string } {
  try {
    return { ok: true, value: parseLooseAmount(text, precision) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function percentOfRaw(raw: string, percent: number): bigint {
  if (!Number.isInteger(percent) || percent <= 0 || percent > 100) throw new Error('比例须在 1 到 100 之间');
  return (BigInt(raw || '0') * BigInt(percent)) / 100n;
}

export function percentAmountText(raw: string, precision: number, percent: number): string {
  return plainAmount(percentOfRaw(raw, percent).toString(), precision);
}

export function exceedsBalance(amountText: string, balanceRaw: string, precision: number): boolean {
  try {
    const need = parseLooseAmount(amountText, precision);
    return need > BigInt(balanceRaw || '0');
  } catch {
    return false;
  }
}

export function invertPriceText(price: string): string {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return '';
  return trimPrice(1 / n);
}

export function displayFromCanonical(canonical: string, inverted: boolean): string {
  if (!canonical) return '';
  return inverted ? invertPriceText(canonical) : canonical;
}

export function canonicalFromDisplay(display: string, inverted: boolean): string {
  if (!display) return '';
  return inverted ? invertPriceText(display) : display;
}

/** Invert twice and keep the original quote-per-base direction within 1e-9 relative error. */
export function invertRoundTrip(price: string): string {
  return invertPriceText(invertPriceText(price));
}

export function rangeFromPreset(current: string, pct: number): { min: string; max: string } {
  const n = Number(current);
  if (!Number.isFinite(n) || n <= 0) throw new Error('当前价格无效');
  if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) throw new Error('区间百分比无效');
  return { min: trimPrice(n * (1 - pct / 100)), max: trimPrice(n * (1 + pct / 100)) };
}

/** When the UI is inverted, apply the preset on the displayed price, then convert back. */
export function presetRangeCanonical(currentCanonical: string, pct: number, inverted: boolean): { min: string; max: string } {
  if (!inverted) return rangeFromPreset(currentCanonical, pct);
  const display = displayFromCanonical(currentCanonical, true);
  const next = rangeFromPreset(display, pct);
  return {
    min: canonicalFromDisplay(next.max, true),
    max: canonicalFromDisplay(next.min, true),
  };
}

export function nudgePrice(price: string, dir: 1 | -1, stepPct = 1): string {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) throw new Error('价格无效');
  const next = n * (1 + (dir * stepPct) / 100);
  if (!(next > 0)) throw new Error('价格必须大于 0');
  return trimPrice(next);
}

export function offsetPercent(price: string, current: string): string {
  const p = Number(price);
  const c = Number(current);
  if (!Number.isFinite(p) || !Number.isFinite(c) || c <= 0) return '';
  const pct = (p / c - 1) * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

export function pricesFromOffsets(current: string, minOff: number, maxOff: number): { min: string; max: string } {
  const n = Number(current);
  if (!Number.isFinite(n) || n <= 0) throw new Error('当前价格无效');
  const min = n * (1 + minOff / 100);
  const max = n * (1 + maxOff / 100);
  if (!(max > min) || !(min > 0)) throw new Error('最高价必须高于最低价');
  return { min: trimPrice(min), max: trimPrice(max) };
}

function precisionOf(pool: PoolLike, assetId: string): number {
  if (pool.assetA.id === assetId) return pool.assetA.precision ?? 0;
  if (pool.assetB.id === assetId) return pool.assetB.precision ?? 0;
  return 0;
}

function rawReserve(pool: PoolLike, assetId: string): bigint {
  if (pool.assetA.id === assetId) return BigInt(pool.balanceA || '0');
  if (pool.assetB.id === assetId) return BigInt(pool.balanceB || '0');
  return 0n;
}

/** Human-readable reserve of one asset, using that asset's precision. */
export function humanReserve(pool: PoolLike, assetId: string): number {
  const raw = rawReserve(pool, assetId);
  const precision = precisionOf(pool, assetId);
  return Number(raw) / 10 ** precision;
}

export function poolPairSortKey(pool: PoolLike, assetA: string, assetB: string): number {
  const a = humanReserve(pool, assetA);
  if (a > 0) return a;
  return humanReserve(pool, assetB);
}

export function listPoolsForPair<T extends PoolLike>(pools: T[], assetA: string, assetB: string): T[] {
  return pools.filter((p) => poolMatchesPair(p, assetA, assetB)).slice().sort((a, b) => {
    const da = poolPairSortKey(a, assetA, assetB);
    const db = poolPairSortKey(b, assetA, assetB);
    return da === db ? 0 : da > db ? -1 : 1;
  });
}

export function findPoolForPair<T extends PoolLike>(pools: T[], assetA: string, assetB: string): T | null {
  return listPoolsForPair(pools, assetA, assetB)[0] ?? null;
}

export function userReserve(pool: PoolObject, userAssetId: string): bigint {
  return userAssetId === pool.asset_a ? BigInt(pool.balance_a) : BigInt(pool.balance_b);
}

export function v2PoolPrice(pool: PoolObject, assetA: AssetLike, assetB: AssetLike): string {
  const rawA = userReserve(pool, assetA.id);
  const rawB = userReserve(pool, assetB.id);
  if (rawA <= 0n || rawB <= 0n) return '';
  const humanA = Number(rawA) / 10 ** assetA.precision;
  const humanB = Number(rawB) / 10 ** assetB.precision;
  if (!(humanA > 0)) return '';
  return trimPrice(humanB / humanA);
}

export function v2OtherAmount(input: {
  pool: PoolObject;
  userA: AssetLike;
  userB: AssetLike;
  exactField: ExactField;
  exactAmount: string;
}): string {
  const knownAsset = input.exactField === 'A' ? input.userA : input.userB;
  const otherAsset = input.exactField === 'A' ? input.userB : input.userA;
  const known = parseLooseAmount(input.exactAmount, knownAsset.precision);
  if (known <= 0n) return '';
  const knownIsPoolA = knownAsset.id === input.pool.asset_a;
  const other = proportionalDeposit(input.pool, knownIsPoolA, known);
  return other > 0n ? plainAmount(other.toString(), otherAsset.precision) : '';
}

export function v2ApplyPercent(input: {
  pool: PoolObject;
  userA: AssetLike;
  userB: AssetLike;
  field: ExactField;
  percent: number;
  balanceA: string;
  balanceB: string;
}): { amountA: string; amountB: string; exactField: ExactField } {
  const field = input.field;
  const asset = field === 'A' ? input.userA : input.userB;
  const raw = field === 'A' ? input.balanceA : input.balanceB;
  const exactAmount = percentAmountText(raw, asset.precision, input.percent);
  const other = v2OtherAmount({
    pool: input.pool, userA: input.userA, userB: input.userB, exactField: field, exactAmount,
  });
  return field === 'A'
    ? { amountA: exactAmount, amountB: other, exactField: 'A' }
    : { amountA: other, amountB: exactAmount, exactField: 'B' };
}

export function v2SyncAfterRefresh(input: {
  pool: PoolObject;
  userA: AssetLike;
  userB: AssetLike;
  amountA: string;
  amountB: string;
  exactField: ExactField;
}): { amountA: string; amountB: string } {
  if (input.exactField === 'A') {
    return { amountA: input.amountA, amountB: v2OtherAmount({ ...input, exactAmount: input.amountA }) };
  }
  return { amountA: v2OtherAmount({ ...input, exactAmount: input.amountB }), amountB: input.amountB };
}

export function v2Insufficient(input: {
  amountA: string;
  amountB: string;
  balanceA: string;
  balanceB: string;
  userA: AssetLike;
  userB: AssetLike;
}): boolean {
  return exceedsBalance(input.amountA, input.balanceA, input.userA.precision)
    || exceedsBalance(input.amountB, input.balanceB, input.userB.precision);
}

export function v2DepositQuote(input: {
  pool: PoolObject;
  userA: AssetLike;
  userB: AssetLike;
  amountA: string;
  amountB: string;
  shareSupply: string;
  maxSupply: string;
}): { paidA: string; paidB: string; shares: string; poolSharePct: string } | null {
  try {
    const rawA = parseLooseAmount(input.amountA, input.userA.precision);
    const rawB = parseLooseAmount(input.amountB, input.userB.precision);
    if (rawA <= 0n || rawB <= 0n) return null;
    const poolA = input.userA.id === input.pool.asset_a ? rawA : rawB;
    const poolB = input.userA.id === input.pool.asset_a ? rawB : rawA;
    const q = quoteDeposit(input.pool, poolA, poolB, BigInt(input.shareSupply || '0'), BigInt(input.maxSupply || '0'));
    const supply = BigInt(input.shareSupply || '0');
    const next = supply + q.shares;
    const pct = next > 0n ? Number((q.shares * 10000n) / next) / 100 : 0;
    return {
      paidA: (input.userA.id === input.pool.asset_a ? q.paidA : q.paidB).toString(),
      paidB: (input.userA.id === input.pool.asset_a ? q.paidB : q.paidA).toString(),
      shares: q.shares.toString(),
      poolSharePct: pct.toFixed(4),
    };
  } catch {
    return null;
  }
}

export function gridSideCounts(minPrice: string, maxPrice: string, currentPrice: string, gridN: number): {
  buy: number; sell: number; empty: number; side: RangeSide;
} {
  const min = parsePrice(minPrice);
  const max = parsePrice(maxPrice);
  const current = parsePrice(currentPrice);
  if (max <= min) throw new Error('最高价必须高于最低价');
  let buy = 0;
  let sell = 0;
  let empty = 0;
  for (let i = 0; i < gridN; i++) {
    const price = gridPrice(min, max, gridN, i);
    if (price > current) sell += 1;
    else if (price < current) buy += 1;
    else empty += 1;
  }
  const side: RangeSide = current < min ? 'below' : current > max ? 'above' : 'inside';
  return { buy, sell, empty, side };
}

export function gridSpread(minPrice: string, maxPrice: string, gridN: number, _currentPrice?: string): { percent: string; bps: number } {
  const min = Number(minPrice);
  const max = Number(maxPrice);
  const n = Math.floor(Number(gridN));
  if (!(max > min) || !(min > 0) || n < 2) return { percent: '0.00', bps: 1 };
  const ratio = (max / min) ** (1 / (n - 1)) - 1;
  const pct = ratio * 100;
  return { percent: pct.toFixed(2), bps: Math.max(1, Math.round(pct * 100)) };
}

export type GridPreviewCell = {
  index: number;
  price: string;
  side: 'sell' | 'buy' | 'empty';
};

export type GridPreviewRow<T extends GridPreviewCell = GridPreviewCell> =
  | { kind: 'order'; cell: T; displayPrice: string }
  | { kind: 'market'; displayPrice: string };

/** Order-book preview: display price high to low, with a current-market separator. */
export function buildGridPreviewRows<T extends GridPreviewCell>(
  cells: T[],
  currentPrice: string,
  inverted: boolean,
): Array<GridPreviewRow<T>> {
  const displayCurrent = displayFromCanonical(currentPrice, inverted) || currentPrice;
  const market = Number(displayCurrent);
  const orders = cells
    .filter((cell) => cell.side !== 'empty')
    .map((cell) => {
      const displayPrice = inverted ? invertPriceText(cell.price) : cell.price;
      return { cell, displayPrice, n: Number(displayPrice) };
    })
    .sort((a, b) => (b.n - a.n) || (Number(b.cell.price) - Number(a.cell.price)));
  const rows: Array<GridPreviewRow<T>> = [];
  let placed = false;
  for (const row of orders) {
    if (!placed && Number.isFinite(market) && Number.isFinite(row.n) && row.n < market) {
      rows.push({ kind: 'market', displayPrice: displayCurrent });
      placed = true;
    }
    rows.push({ kind: 'order', cell: row.cell, displayPrice: row.displayPrice });
  }
  if (!placed) rows.push({ kind: 'market', displayPrice: displayCurrent });
  return rows;
}

function quoteFromBase(amountA: bigint, price: string, precA: number, precB: number, buy: number, sell: number): bigint {
  if (amountA <= 0n || sell <= 0 || buy <= 0) return 0n;
  const scaled = parsePrice(price);
  return (amountA * scaled * BigInt(buy) * 10n ** BigInt(precB)) / (SCALE * BigInt(sell) * 10n ** BigInt(precA));
}

function baseFromQuote(amountB: bigint, price: string, precA: number, precB: number, buy: number, sell: number): bigint {
  if (amountB <= 0n || sell <= 0 || buy <= 0) return 0n;
  const scaled = parsePrice(price);
  return (amountB * SCALE * BigInt(sell) * 10n ** BigInt(precA)) / (scaled * BigInt(buy) * 10n ** BigInt(precB));
}

export function v3LinkedDeposit(input: {
  minPrice: string;
  maxPrice: string;
  currentPrice: string;
  gridN: number;
  exactField: ExactField;
  exactAmount: string;
  assetA: AssetLike;
  assetB: AssetLike;
  linked: boolean;
}): { amountA: string; amountB: string; side: RangeSide; lockA: boolean; lockB: boolean } {
  const counts = gridSideCounts(input.minPrice, input.maxPrice, input.currentPrice, input.gridN);
  if (counts.side === 'below') {
    return {
      amountA: input.exactField === 'A' ? input.exactAmount : '',
      amountB: '',
      side: 'below',
      lockA: false,
      lockB: true,
    };
  }
  if (counts.side === 'above') {
    return {
      amountA: '',
      amountB: input.exactField === 'B' ? input.exactAmount : '',
      side: 'above',
      lockA: true,
      lockB: false,
    };
  }
  if (!input.linked) {
    return {
      amountA: input.exactField === 'A' ? input.exactAmount : '',
      amountB: input.exactField === 'B' ? input.exactAmount : '',
      side: 'inside',
      lockA: false,
      lockB: false,
    };
  }
  if (input.exactField === 'A') {
    const rawA = parseLooseAmount(input.exactAmount, input.assetA.precision);
    const rawB = counts.sell > 0 && counts.buy > 0
      ? quoteFromBase(rawA, input.currentPrice, input.assetA.precision, input.assetB.precision, counts.buy, counts.sell)
      : 0n;
    return {
      amountA: input.exactAmount,
      amountB: rawB > 0n ? plainAmount(rawB.toString(), input.assetB.precision) : (counts.buy === 0 ? '' : '0'),
      side: 'inside',
      lockA: false,
      lockB: counts.buy === 0,
    };
  }
  const rawB = parseLooseAmount(input.exactAmount, input.assetB.precision);
  const rawA = counts.sell > 0 && counts.buy > 0
    ? baseFromQuote(rawB, input.currentPrice, input.assetA.precision, input.assetB.precision, counts.buy, counts.sell)
    : 0n;
  return {
    amountA: rawA > 0n ? plainAmount(rawA.toString(), input.assetA.precision) : (counts.sell === 0 ? '' : '0'),
    amountB: input.exactAmount,
    side: 'inside',
    lockA: counts.sell === 0,
    lockB: false,
  };
}

export function v3ApplyPercent(input: {
  minPrice: string;
  maxPrice: string;
  currentPrice: string;
  gridN: number;
  field: ExactField;
  percent: number;
  balanceA: string;
  balanceB: string;
  assetA: AssetLike;
  assetB: AssetLike;
  linked: boolean;
  amountA?: string;
  amountB?: string;
}): { amountA: string; amountB: string; exactField: ExactField; side: RangeSide } {
  const counts = gridSideCounts(input.minPrice, input.maxPrice, input.currentPrice, input.gridN);
  const field: ExactField = counts.side === 'below' ? 'A' : counts.side === 'above' ? 'B' : input.field;
  const asset = field === 'A' ? input.assetA : input.assetB;
  const raw = field === 'A' ? input.balanceA : input.balanceB;
  const exactAmount = percentAmountText(raw, asset.precision, input.percent);
  if (!input.linked && counts.side === 'inside') {
    return field === 'A'
      ? { amountA: exactAmount, amountB: input.amountB ?? '', exactField: 'A', side: 'inside' }
      : { amountA: input.amountA ?? '', amountB: exactAmount, exactField: 'B', side: 'inside' };
  }
  const linked = v3LinkedDeposit({
    ...input, exactField: field, exactAmount, linked: input.linked || counts.side !== 'inside',
  });
  return { amountA: linked.amountA, amountB: linked.amountB, exactField: field, side: linked.side };
}

export function v3SyncAfterRefresh(input: {
  minPrice: string;
  maxPrice: string;
  currentPrice: string;
  gridN: number;
  amountA: string;
  amountB: string;
  exactField: ExactField;
  assetA: AssetLike;
  assetB: AssetLike;
  linked: boolean;
}): { amountA: string; amountB: string } {
  const exactAmount = input.exactField === 'A' ? input.amountA : input.amountB;
  if (!exactAmount) return { amountA: input.amountA, amountB: input.amountB };
  const next = v3LinkedDeposit({ ...input, exactAmount });
  if (next.side === 'inside' && !input.linked) return { amountA: input.amountA, amountB: input.amountB };
  return { amountA: next.amountA, amountB: next.amountB };
}

export function sliderWindow(
  current: string,
  minPrice?: string,
  maxPrice?: string,
  prev?: { min: number; max: number } | null,
): { min: number; max: number } {
  const n = Number(current);
  const anchored = Number.isFinite(n) && n > 0 ? { min: n * 0.5, max: n * 1.5 } : { min: 0, max: 1 };
  let min = prev && prev.max > prev.min ? prev.min : anchored.min;
  let max = prev && prev.max > prev.min ? prev.max : anchored.max;
  if (Number.isFinite(n) && n > 0 && (n < min || n > max)) {
    min = anchored.min;
    max = anchored.max;
  }
  const lo = Number(minPrice);
  const hi = Number(maxPrice);
  if (Number.isFinite(lo) && lo > 0 && lo < min) min = Math.min(lo * 0.9, lo);
  if (Number.isFinite(hi) && hi > max) max = hi * 1.1;
  if (!(max > min) || !(min >= 0)) return anchored;
  return { min, max };
}

export function priceToSlider(price: string, current: string, minPrice?: string, maxPrice?: string, win?: { min: number; max: number }): number {
  const window = win ?? sliderWindow(current, minPrice, maxPrice);
  const n = Number(price);
  if (!Number.isFinite(n) || window.max <= window.min) return 0;
  return Math.min(100, Math.max(0, ((n - window.min) / (window.max - window.min)) * 100));
}

export function sliderToPrice(pct: number, current: string, minPrice?: string, maxPrice?: string, win?: { min: number; max: number }): string {
  const window = win ?? sliderWindow(current, minPrice, maxPrice);
  const n = window.min + ((window.max - window.min) * Math.min(100, Math.max(0, pct))) / 100;
  return trimPrice(n);
}

export function reserveCoreFee(balanceRaw: string, feeRaw: string | null | undefined): { spendable: string; reserved: boolean } {
  const balance = BigInt(balanceRaw || '0');
  const fee = BigInt(feeRaw || '0');
  if (fee <= 0n) return { spendable: balance.toString(), reserved: false };
  const next = balance > fee ? balance - fee : 0n;
  return { spendable: next.toString(), reserved: true };
}

export function corePercentBalance(assetId: string, balanceRaw: string, percent: number, feeRaw: string | null | undefined): string {
  if (assetId === CORE_ASSET_ID && percent === 100) return reserveCoreFee(balanceRaw, feeRaw).spendable;
  return balanceRaw;
}
