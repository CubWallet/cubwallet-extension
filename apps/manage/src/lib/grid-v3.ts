/**
 * Concentrated-range liquidity simulated with a BitShares limit-order grid.
 *
 * Full range stays the native constant-product pool (1.19.x). Custom range places
 * one limit order per grid cell. Each order carries BSIP-85 on_fill take-profit
 * with repeat=true, so a fill is replaced on chain by the reverse order.
 *
 * The reference mainnet grid (tx fd99fcaf…, account ebit) stores its config in a
 * custom operation using the custom_operations plugin pack:
 *   variant 0, remove=false, catalog, one key, JSON value.
 * That transaction used catalog `system.bots.grid_bots`. This wallet writes the
 * same pack under `cubwallet.grid.v1` so the record is ours and is not picked up
 * by that third-party bot.
 *
 * Live orders are grouped by on_fill.expiration_seconds. The reference used
 * 4294920000 + cell index. Those values are markers: added to the fill time they
 * pass time_point_sec::maximum(), so the reverse order expires at the chain
 * maximum, while repeat copies the same marker onto the replacement order.
 */
import { LIMIT_ORDER_EXPIRATION_MAX } from '../../../../src/lib/limit-order';

export const GRID_CATALOG = 'cubwallet.grid.v1';
/** Dedicated catalog key that stores the account's historical max position seq. */
export const GRID_SEQ_KEY = 'last_seq';
export const GRID_PRICE_PRECISION = 12;
export const GRID_MIN_CELLS = 2;
export const GRID_MAX_CELLS = 30;
export const GRID_MARK_ORIGIN = 4_200_000_000;
export const GRID_MARK_LIMIT = 4_294_000_000;
export const GRID_SIZE_PERCENT = 10_000;
/** On-chain `on_fill.spread_percent` is uint16. */
export const GRID_MAX_SPREAD_BPS = 65_535;

const TEXT = new TextEncoder();
const TEXT_DEC = new TextDecoder('utf-8', { fatal: true });
const SCALE = 10n ** BigInt(GRID_PRICE_PRECISION);

export interface GridAsset {
  id: string;
  symbol: string;
  precision: number;
}

export interface GridCell {
  index: number;
  price: string;
  side: 'sell' | 'buy' | 'empty';
  sellAmount: string;
  sellAsset: string;
  receiveAmount: string;
  receiveAsset: string;
  spreadPercent: number;
  mark: number;
}

export interface GridPlan {
  base: GridAsset;
  quote: GridAsset;
  minPrice: string;
  maxPrice: string;
  currentPrice: string;
  gridN: number;
  quotePerGrid: string;
  cells: GridCell[];
  needBase: string;
  needQuote: string;
  markBase: number;
  emptyIndex: number;
}

/** Compact on-chain adjustment: [unix seconds, 1=increase / 2=decrease, raw A, raw B]. */
export type GridAdjustment = [number, 1 | 2, string, string];

export interface GridConfig {
  v: 1;
  app: 'cubwallet';
  kind: 'grid';
  id: string;
  base: string;
  quote: string;
  min_price: string;
  max_price: string;
  price_precision: number;
  price_unit: 'quote_per_base';
  grid_n: number;
  quote_per_grid: string;
  mark_base: number;
  created: number;
  /** Position serial shown as #n. */
  seq?: number;
  /** Last update, unix seconds. */
  upd?: number;
  /** Cumulative deposited raw A / B. */
  da?: string;
  db?: string;
  /** Cumulative withdrawn raw A / B. */
  wa?: string;
  wb?: string;
  /** Initial deposit fallback used by older readers. */
  aa?: string;
  ab?: string;
  /** Typical neighbor spread in bps (same units as on_fill.spread_percent). */
  sb?: number;
  adj?: GridAdjustment[];
  depositedA?: string;
  depositedB?: string;
  withdrawnA?: string;
  withdrawnB?: string;
  amountA?: string;
  amountB?: string;
  spreadBps?: number;
  updatedAt?: number;
  createdAt?: number;
  markerBase?: number;
  gridCount?: number;
  minPrice?: string;
  maxPrice?: string;
}

/** Persistent per-account counter. Survives 100% exits so seq never rewinds. */
export interface GridSeqRecord {
  v: 1;
  app: 'cubwallet';
  kind: 'grid_seq';
  last_seq: number;
}

export interface GridPosition {
  id: string;
  seq: number;
  shortId: string;
  pair: { assetA: string; assetB: string };
  minPrice: string;
  maxPrice: string;
  gridCount: number;
  spreadBps: number;
  markerBase: number;
  createdAt: number;
  updatedAt: number;
  depositedA: string;
  depositedB: string;
  withdrawnA: string;
  withdrawnB: string;
  amountA: string;
  amountB: string;
  adjustments: GridAdjustment[];
  quotePerGrid: string;
  config: GridConfig;
}

export interface LiveGridOrder {
  id: string;
  mark: number;
  sellAsset: string;
  sellAmount: string;
  receiveAsset: string;
  receiveAmount: string;
}

export function parsePrice(text: string): bigint {
  const t = String(text ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('价格格式不正确');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > GRID_PRICE_PRECISION) throw new Error(`价格最多 ${GRID_PRICE_PRECISION} 位小数`);
  const scaled = BigInt(i + f.padEnd(GRID_PRICE_PRECISION, '0'));
  if (scaled <= 0n) throw new Error('价格必须大于 0');
  return scaled;
}

export function formatPrice(scaled: bigint): string {
  const neg = scaled < 0n;
  let v = neg ? -scaled : scaled;
  const s = v.toString().padStart(GRID_PRICE_PRECISION + 1, '0');
  const int = s.slice(0, s.length - GRID_PRICE_PRECISION) || '0';
  const frac = s.slice(s.length - GRID_PRICE_PRECISION).replace(/0+$/, '');
  return (neg ? '-' : '') + int + (frac ? `.${frac}` : '');
}

function bigintPow(base: bigint, exp: number): bigint {
  let result = 1n;
  let b = base;
  let e = exp;
  while (e > 0) {
    if (e & 1) result *= b;
    b *= b;
    e >>= 1;
  }
  return result;
}

/** Floor integer n-th root, then round to nearest. */
function integerNthRoot(value: bigint, n: number): bigint {
  if (n <= 1 || value < 2n) return value;
  let bits = 0;
  for (let v = value; v > 0n; v >>= 1n) bits += 1;
  let x = 1n << BigInt(Math.ceil(bits / n));
  if (x < 1n) x = 1n;
  const nBig = BigInt(n);
  const n1 = BigInt(n - 1);
  for (;;) {
    const denom = bigintPow(x, n - 1);
    if (denom === 0n) break;
    const y = (n1 * x + value / denom) / nBig;
    if (y >= x) break;
    x = y;
  }
  while (bigintPow(x + 1n, n) <= value) x += 1n;
  while (x > 0n && bigintPow(x, n) > value) x -= 1n;
  const lo = bigintPow(x, n);
  const hi = bigintPow(x + 1n, n);
  return hi - value < value - lo ? x + 1n : x;
}

/** Geometric ladder: index 0 = min, index gridN-1 = max, strictly increasing. */
export function gridLadder(minScaled: bigint, maxScaled: bigint, gridN: number): bigint[] {
  if (gridN < GRID_MIN_CELLS || gridN > GRID_MAX_CELLS) throw new Error(`格数须在 ${GRID_MIN_CELLS} 到 ${GRID_MAX_CELLS} 之间`);
  if (maxScaled <= minScaled) throw new Error('最高价必须高于最低价');
  const prices = Array.from({ length: gridN }, () => 0n);
  prices[0] = minScaled;
  prices[gridN - 1] = maxScaled;
  const steps = gridN - 1;
  for (let i = 1; i < steps; i++) {
    const product = bigintPow(minScaled, steps - i) * bigintPow(maxScaled, i);
    prices[i] = integerNthRoot(product, steps);
  }
  for (let i = 1; i < gridN; i++) {
    if (prices[i]! <= prices[i - 1]!) prices[i] = prices[i - 1]! + 1n;
  }
  prices[gridN - 1] = maxScaled;
  for (let i = gridN - 2; i >= 1; i--) {
    if (prices[i]! >= prices[i + 1]!) prices[i] = prices[i + 1]! - 1n;
  }
  if (prices[1]! <= minScaled) {
    throw new Error('价格区间太窄，无法按当前格数排出严格递增的等比网格');
  }
  return prices;
}

export function gridPrice(minScaled: bigint, maxScaled: bigint, gridN: number, index: number): bigint {
  if (index < 0 || index >= gridN) throw new Error('格子编号超出范围');
  return gridLadder(minScaled, maxScaled, gridN)[index]!;
}

/** Neighbor used for take-profit: adjacent cell, or one geometric step beyond a one-sided edge. */
export function gridNeighborPrice(minScaled: bigint, maxScaled: bigint, gridN: number, index: number, side: 'sell' | 'buy'): bigint {
  const prices = gridLadder(minScaled, maxScaled, gridN);
  const price = prices[index]!;
  if (side === 'sell') {
    if (index > 0) return prices[index - 1]!;
    const next = prices[1]!;
    let below = next > 0n ? (price * minScaled) / next : 0n;
    if (below <= 0n || below >= price) below = price > 1n ? price - 1n : 1n;
    return below;
  }
  if (index < gridN - 1) return prices[index + 1]!;
  const prev = prices[gridN - 2]!;
  let above = prev > 0n ? (price * maxScaled) / prev : price + 1n;
  if (above <= price) above = price + 1n;
  return above;
}

/** Base raw amount sold or bought for one grid, given a constant quote amount. Price is quote per base. */
export function baseForQuote(quoteRaw: bigint, priceScaled: bigint, basePrecision: number, quotePrecision: number): bigint {
  if (quoteRaw <= 0n || priceScaled <= 0n) throw new Error('每格数量和价格必须大于 0');
  const raw = (quoteRaw * SCALE * 10n ** BigInt(basePrecision)) / (priceScaled * 10n ** BigInt(quotePrecision));
  if (raw <= 0n) throw new Error('按当前价格算出的基础资产数量太小');
  return raw;
}

/** Quote raw amount for a base amount at a quote-per-base price. */
export function quoteForBase(baseRaw: bigint, priceScaled: bigint, basePrecision: number, quotePrecision: number): bigint {
  if (baseRaw <= 0n || priceScaled <= 0n) throw new Error('每格数量和价格必须大于 0');
  const raw = (baseRaw * priceScaled * 10n ** BigInt(quotePrecision)) / (SCALE * 10n ** BigInt(basePrecision));
  if (raw <= 0n) throw new Error('按当前价格算出的报价资产数量太小');
  return raw;
}

/** Chain take-profit: reverse min_to_receive after a full fill, size 100%. */
export function takeProfitReceive(sellRaw: bigint, receiveRaw: bigint, spreadPercent: number): bigint {
  if (sellRaw <= 0n || receiveRaw <= 0n) throw new Error('挂单数量必须大于 0');
  if (!Number.isInteger(spreadPercent) || spreadPercent <= 0 || spreadPercent > GRID_MAX_SPREAD_BPS) throw new Error('止盈价差必须大于 0');
  // ~price has base=receiveRaw, quote=sellRaw. Multiplying by 10000/(10000+spread) scales base/quote.
  const base = receiveRaw * 10000n;
  const quote = sellRaw * BigInt(10000 + spreadPercent);
  // Reverse order sells the received asset, which is the base of the inverted price.
  return (receiveRaw * quote + base - 1n) / base;
}

function absDiff(a: bigint, b: bigint): bigint {
  return a > b ? a - b : b - a;
}

export function spreadForNeighbor(sellRaw: bigint, receiveRaw: bigint, neighborSellRaw: bigint): number {
  if (sellRaw <= 0n || receiveRaw <= 0n) return 1;
  const target = neighborSellRaw > 0n ? neighborSellRaw : 1n;
  const estimate = Number((target * 10000n) / sellRaw) - 10000;
  let lo = 1;
  let hi = GRID_MAX_SPREAD_BPS;
  if (Number.isFinite(estimate)) {
    const mid = Math.min(GRID_MAX_SPREAD_BPS, Math.max(1, Math.round(estimate)));
    lo = Math.max(1, mid - 8);
    hi = Math.min(GRID_MAX_SPREAD_BPS, mid + 8);
    const loGot = takeProfitReceive(sellRaw, receiveRaw, lo);
    const hiGot = takeProfitReceive(sellRaw, receiveRaw, hi);
    if (loGot > target) {
      lo = 1;
    }
    if (hiGot < target) {
      hi = GRID_MAX_SPREAD_BPS;
    }
  }
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const got = takeProfitReceive(sellRaw, receiveRaw, mid);
    if (got < target) lo = mid + 1;
    else hi = mid;
  }
  let best = lo;
  let bestDiff = absDiff(takeProfitReceive(sellRaw, receiveRaw, best), target);
  for (const cand of [lo - 1, lo + 1]) {
    if (cand < 1 || cand > GRID_MAX_SPREAD_BPS) continue;
    const diff = absDiff(takeProfitReceive(sellRaw, receiveRaw, cand), target);
    if (diff < bestDiff) {
      best = cand;
      bestDiff = diff;
    }
  }
  return best;
}

export function newGridId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function shortGridId(id: string): string {
  const hex = String(id ?? '').replace(/[^0-9a-f]/gi, '');
  return (hex.slice(0, 6) || '000000').toLowerCase();
}

export function formatGridNftLabel(accountName: string | null | undefined, seq: number): string {
  const name = String(accountName ?? '').trim();
  const n = Number.isInteger(Number(seq)) && Number(seq) > 0 ? Number(seq) : 1;
  return name ? `${name} #${n}` : `#${n}`;
}

export function parseGridSeqValue(value: unknown): number {
  if (value == null) return 0;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isInteger(n) && n > 0 ? n : 0;
    }
    try { parsed = JSON.parse(trimmed); } catch { return 0; }
  }
  if (typeof parsed === 'number' && Number.isInteger(parsed) && parsed > 0) return parsed;
  if (parsed && typeof parsed === 'object') {
    const n = Number((parsed as { last_seq?: unknown }).last_seq);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return 0;
}

export function maxGridSeq(values: Iterable<number | string | undefined | null>): number {
  let max = 0;
  for (const value of values) {
    const n = Number(value);
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max;
}

export function resolveGridLastSeq(input: {
  counter?: number;
  historicalSeqs?: Array<number | undefined | null>;
  activeSeqs?: Array<number | undefined | null>;
}): number {
  return maxGridSeq([
    input.counter,
    ...(input.historicalSeqs ?? []),
    ...(input.activeSeqs ?? []),
  ]);
}

export function nextGridSeq(configs: Array<{ seq?: number }>, lastSeq = 0): number {
  return resolveGridLastSeq({
    counter: lastSeq,
    activeSeqs: configs.map((row) => row.seq),
  }) + 1;
}

export function buildGridSeqRecord(lastSeq: number): GridSeqRecord {
  const n = Number.isInteger(lastSeq) && lastSeq > 0 ? lastSeq : 1;
  return { v: 1, app: 'cubwallet', kind: 'grid_seq', last_seq: n };
}

function rawOr(value: unknown, fallback: string): string {
  const text = value == null ? '' : String(value).trim();
  return /^\d+$/.test(text) ? text : fallback;
}

function addRaw(a: string, b: string): string {
  return (BigInt(rawOr(a, '0')) + BigInt(rawOr(b, '0'))).toString();
}

function subRawFloor(a: string, b: string): string {
  const left = BigInt(rawOr(a, '0'));
  const right = BigInt(rawOr(b, '0'));
  return (left > right ? left - right : 0n).toString();
}

/** Net lock change after cancel-and-replace: surplus is deposited, shortfall is withdrawn. */
export function gridLockedDelta(beforeA: string, beforeB: string, afterA: string, afterB: string): {
  depositedA: string; depositedB: string; withdrawnA: string; withdrawnB: string;
} {
  return {
    depositedA: subRawFloor(afterA, beforeA),
    depositedB: subRawFloor(afterB, beforeB),
    withdrawnA: subRawFloor(beforeA, afterA),
    withdrawnB: subRawFloor(beforeB, afterB),
  };
}

export function lockedAfterPlan(plan: GridPlan | null): { amountA: string; amountB: string } {
  if (!plan) return { amountA: '0', amountB: '0' };
  return { amountA: rawOr(plan.needBase, '0'), amountB: rawOr(plan.needQuote, '0') };
}

/**
 * Which deposit sides the current price can actually lock.
 * Above the range only quote bids are placed; below the range only base asks.
 */
export function gridRangeDepositSides(currentPrice: string, minScaled: string, maxScaled: string): { needA: boolean; needB: boolean } {
  try {
    const current = parsePrice(currentPrice);
    const min = BigInt(minScaled);
    const max = BigInt(maxScaled);
    if (current > max) return { needA: false, needB: true };
    if (current < min) return { needA: true, needB: false };
    return { needA: true, needB: true };
  } catch {
    return { needA: true, needB: true };
  }
}

/**
 * Pair fiat value. `price` is quote per 1 base.
 * If only one side has a fiat price, derive the other from the pair price.
 * If both sides still cannot be priced, return null instead of treating a missing price as 0.
 */
export function gridPairFiatValue(input: {
  amountA: string;
  amountB: string;
  precisionA: number;
  precisionB: number;
  fiatA: number | null | undefined;
  fiatB: number | null | undefined;
  price?: string | number | null;
}): number | null {
  const valid = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
  let pa = valid(input.fiatA) ? input.fiatA : null;
  let pb = valid(input.fiatB) ? input.fiatB : null;
  const px = Number(input.price);
  const hasPrice = Number.isFinite(px) && px > 0;
  if (pa == null && pb != null && hasPrice) pa = pb * px;
  if (pb == null && pa != null && hasPrice) pb = pa / px;
  if (pa == null || pb == null) return null;
  const a = Number(input.amountA) / 10 ** input.precisionA;
  const b = Number(input.amountB) / 10 ** input.precisionB;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return pa * a + pb * b;
}

export function parseRawAllowZero(text: string, precision: number): bigint {
  const t = String(text ?? '').trim();
  if (!t) return 0n;
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('金额格式不正确');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > precision) throw new Error(`该资产最多 ${precision} 位小数`);
  return BigInt(i + f.padEnd(precision, '0'));
}

export function scaledPriceText(scaled: string): string {
  try {
    return formatPrice(BigInt(scaled));
  } catch {
    return scaled;
  }
}

export function inPriceRange(currentPrice: string, minScaled: string, maxScaled: string): boolean {
  try {
    const current = parsePrice(currentPrice);
    const min = BigInt(minScaled);
    const max = BigInt(maxScaled);
    return current >= min && current <= max;
  } catch {
    return false;
  }
}

export function rangeRatio(currentPrice: string, minScaled: string, maxScaled: string): number {
  try {
    const current = Number(formatPrice(parsePrice(currentPrice)));
    const min = Number(formatPrice(BigInt(minScaled)));
    const max = Number(formatPrice(BigInt(maxScaled)));
    if (!(max > min) || !Number.isFinite(current)) return 0;
    return Math.min(1, Math.max(0, (current - min) / (max - min)));
  } catch {
    return 0;
  }
}

export function averageSpreadBps(plan: GridPlan): number {
  const spreads = plan.cells.filter((c) => c.side !== 'empty').map((c) => c.spreadPercent);
  if (!spreads.length) return 1;
  return Math.max(1, Math.round(spreads.reduce((s, n) => s + n, 0) / spreads.length));
}

export function normalizeGridConfig(raw: GridConfig, fallback?: { amountA?: string; amountB?: string; seq?: number }): GridPosition {
  const amountA = rawOr(raw.aa ?? raw.amountA, rawOr(fallback?.amountA, '0'));
  const amountB = rawOr(raw.ab ?? raw.amountB, rawOr(fallback?.amountB, '0'));
  const depositedA = rawOr(raw.da ?? raw.depositedA, amountA);
  const depositedB = rawOr(raw.db ?? raw.depositedB, amountB);
  const withdrawnA = rawOr(raw.wa ?? raw.withdrawnA, '0');
  const withdrawnB = rawOr(raw.wb ?? raw.withdrawnB, '0');
  const seq = Number.isInteger(Number(raw.seq)) && Number(raw.seq) > 0 ? Number(raw.seq) : (fallback?.seq ?? 1);
  const createdAt = Number(raw.createdAt ?? raw.created) || 0;
  const updatedAt = Number(raw.upd ?? raw.updatedAt ?? createdAt) || createdAt;
  const spreadBps = Number(raw.sb ?? raw.spreadBps);
  const adjustments = Array.isArray(raw.adj) ? raw.adj.filter(isAdjustment).slice(-5) : [];
  const config: GridConfig = {
    ...raw,
    seq,
    upd: updatedAt,
    da: depositedA,
    db: depositedB,
    wa: withdrawnA,
    wb: withdrawnB,
    aa: amountA,
    ab: amountB,
    sb: Number.isInteger(spreadBps) && spreadBps > 0 ? spreadBps : 1,
    adj: adjustments,
  };
  return {
    id: raw.id,
    seq,
    shortId: shortGridId(raw.id),
    pair: { assetA: raw.base, assetB: raw.quote },
    minPrice: scaledPriceText(raw.min_price),
    maxPrice: scaledPriceText(raw.max_price),
    gridCount: raw.grid_n,
    spreadBps: config.sb ?? 1,
    markerBase: raw.mark_base,
    createdAt,
    updatedAt,
    depositedA,
    depositedB,
    withdrawnA,
    withdrawnB,
    amountA,
    amountB,
    adjustments,
    quotePerGrid: raw.quote_per_grid,
    config,
  };
}

function isAdjustment(row: unknown): row is GridAdjustment {
  return Array.isArray(row) && row.length >= 4 && Number.isInteger(Number(row[0])) && (row[1] === 1 || row[1] === 2) && /^\d+$/.test(String(row[2])) && /^\d+$/.test(String(row[3]));
}

function pushAdjustment(list: GridAdjustment[] | undefined, next: GridAdjustment): GridAdjustment[] {
  return [...(list ?? []).filter(isAdjustment), next].slice(-5);
}

export function allocateMarkBase(used: Iterable<number>, gridN: number): number {
  const taken = new Set([...used].filter((n) => Number.isInteger(n)));
  for (let base = GRID_MARK_ORIGIN; base + gridN < GRID_MARK_LIMIT; base += gridN) {
    let free = true;
    for (let i = 0; i < gridN; i++) if (taken.has(base + i)) { free = false; break; }
    if (free) return base;
  }
  throw new Error('没有可用的网格标记，请先撤掉不用的网格');
}

export function planGrid(input: {
  base: GridAsset;
  quote: GridAsset;
  minPrice: string;
  maxPrice: string;
  currentPrice: string;
  gridN: number;
  quotePerGrid: string;
  markBase: number;
}): GridPlan {
  if (input.base.id === input.quote.id) throw new Error('请选择两个不同的资产');
  const gridN = Math.floor(Number(input.gridN));
  if (!Number.isInteger(gridN) || gridN < GRID_MIN_CELLS || gridN > GRID_MAX_CELLS) {
    throw new Error(`格数须在 ${GRID_MIN_CELLS} 到 ${GRID_MAX_CELLS} 之间`);
  }
  const minScaled = parsePrice(input.minPrice);
  const maxScaled = parsePrice(input.maxPrice);
  const current = parsePrice(input.currentPrice);
  if (maxScaled <= minScaled) throw new Error('最高价必须高于最低价');
  const quoteRaw = parseRaw(input.quotePerGrid, input.quote.precision);
  const cells: GridCell[] = [];
  let needBase = 0n;
  let needQuote = 0n;
  let emptyIndex = -1;
  for (let i = 0; i < gridN; i++) {
    const price = gridPrice(minScaled, maxScaled, gridN, i);
    const baseRaw = baseForQuote(quoteRaw, price, input.base.precision, input.quote.precision);
    let side: GridCell['side'] = 'empty';
    if (price > current) side = 'sell';
    else if (price < current) side = 'buy';
    else if (emptyIndex < 0) emptyIndex = i;
    let spread = 1;
    if (side === 'sell') {
      const neighborPrice = gridNeighborPrice(minScaled, maxScaled, gridN, i, 'sell');
      const neighborBase = baseForQuote(quoteRaw, neighborPrice, input.base.precision, input.quote.precision);
      spread = spreadForNeighbor(baseRaw, quoteRaw, neighborBase);
    } else if (side === 'buy') {
      const neighborPrice = gridNeighborPrice(minScaled, maxScaled, gridN, i, 'buy');
      const neighborQuote = quoteForBase(baseRaw, neighborPrice, input.base.precision, input.quote.precision);
      spread = spreadForNeighbor(quoteRaw, baseRaw, neighborQuote > quoteRaw ? neighborQuote : quoteRaw + 1n);
    }
    if (side === 'sell') needBase += baseRaw;
    if (side === 'buy') needQuote += quoteRaw;
    cells.push({
      index: i,
      price: formatPrice(price),
      side,
      sellAmount: side === 'sell' ? baseRaw.toString() : side === 'buy' ? quoteRaw.toString() : '0',
      sellAsset: side === 'buy' ? input.quote.id : input.base.id,
      receiveAmount: side === 'sell' ? quoteRaw.toString() : side === 'buy' ? baseRaw.toString() : '0',
      receiveAsset: side === 'buy' ? input.base.id : input.quote.id,
      spreadPercent: spread,
      mark: input.markBase + i,
    });
  }
  if (!cells.some((c) => c.side !== 'empty')) throw new Error('当前价格下没有可挂的格子，请调整区间');
  return {
    base: input.base,
    quote: input.quote,
    minPrice: formatPrice(minScaled),
    maxPrice: formatPrice(maxScaled),
    currentPrice: formatPrice(current),
    gridN,
    quotePerGrid: quoteRaw.toString(),
    cells,
    needBase: needBase.toString(),
    needQuote: needQuote.toString(),
    markBase: input.markBase,
    emptyIndex,
  };
}

function splitRaw(total: bigint, n: number): bigint[] {
  if (n <= 0) return [];
  const each = total / BigInt(n);
  let rem = total % BigInt(n);
  return Array.from({ length: n }, () => {
    const extra = rem > 0n ? 1n : 0n;
    if (rem > 0n) rem -= 1n;
    return each + extra;
  });
}

/** Place a grid from total deposited A (base) and B (quote), splitting each side evenly. */
export function planGridFromDeposits(input: {
  base: GridAsset;
  quote: GridAsset;
  minPrice: string;
  maxPrice: string;
  currentPrice: string;
  gridN: number;
  depositA: string;
  depositB: string;
  markBase: number;
  raw?: boolean;
}): GridPlan {
  if (input.base.id === input.quote.id) throw new Error('请选择两个不同的资产');
  const gridN = Math.floor(Number(input.gridN));
  if (!Number.isInteger(gridN) || gridN < GRID_MIN_CELLS || gridN > GRID_MAX_CELLS) {
    throw new Error(`格数须在 ${GRID_MIN_CELLS} 到 ${GRID_MAX_CELLS} 之间`);
  }
  const minScaled = parsePrice(input.minPrice);
  const maxScaled = parsePrice(input.maxPrice);
  const current = parsePrice(input.currentPrice);
  if (maxScaled <= minScaled) throw new Error('最高价必须高于最低价');
  const depositA = input.raw ? BigInt(rawOr(input.depositA, '0')) : parseRawAllowZero(input.depositA, input.base.precision);
  const depositB = input.raw ? BigInt(rawOr(input.depositB, '0')) : parseRawAllowZero(input.depositB, input.quote.precision);
  if (depositA <= 0n && depositB <= 0n) throw new Error('请至少投入一种资产');

  const sides: Array<GridCell['side']> = [];
  let emptyIndex = -1;
  for (let i = 0; i < gridN; i++) {
    const price = gridPrice(minScaled, maxScaled, gridN, i);
    if (price > current) sides.push('sell');
    else if (price < current) sides.push('buy');
    else {
      sides.push('empty');
      if (emptyIndex < 0) emptyIndex = i;
    }
  }
  const sellIdx = sides.map((s, i) => (s === 'sell' ? i : -1)).filter((i) => i >= 0);
  const buyIdx = sides.map((s, i) => (s === 'buy' ? i : -1)).filter((i) => i >= 0);
  if (sellIdx.length && depositA <= 0n) throw new Error(`当前区间需要投入 ${input.base.symbol}`);
  if (buyIdx.length && depositB <= 0n) throw new Error(`当前区间需要投入 ${input.quote.symbol}`);
  const sellShares = splitRaw(depositA, sellIdx.length);
  const buyShares = splitRaw(depositB, buyIdx.length);
  if (sellShares.some((n) => n <= 0n) || buyShares.some((n) => n <= 0n)) throw new Error('投入数量太小，无法均匀分到每一格');

  const cells: GridCell[] = [];
  let needBase = 0n;
  let needQuote = 0n;
  let quotePerGrid = 0n;
  let sellCursor = 0;
  let buyCursor = 0;
  for (let i = 0; i < gridN; i++) {
    const price = gridPrice(minScaled, maxScaled, gridN, i);
    const side = sides[i]!;
    let sellAmount = 0n;
    let receiveAmount = 0n;
    let spread = 1;
    if (side === 'sell') {
      const neighborPrice = gridNeighborPrice(minScaled, maxScaled, gridN, i, 'sell');
      sellAmount = sellShares[sellCursor++]!;
      receiveAmount = quoteForBase(sellAmount, price, input.base.precision, input.quote.precision);
      let neighborBase = sellAmount;
      try { neighborBase = neighborPrice === price ? sellAmount : baseForQuote(receiveAmount, neighborPrice, input.base.precision, input.quote.precision); } catch { neighborBase = sellAmount; }
      spread = spreadForNeighbor(sellAmount, receiveAmount, neighborBase > 0n ? neighborBase : 1n);
      needBase += sellAmount;
    } else if (side === 'buy') {
      const neighborPrice = gridNeighborPrice(minScaled, maxScaled, gridN, i, 'buy');
      sellAmount = buyShares[buyCursor++]!;
      receiveAmount = baseForQuote(sellAmount, price, input.base.precision, input.quote.precision);
      let neighborQuote = sellAmount;
      try { neighborQuote = neighborPrice === price ? sellAmount : quoteForBase(receiveAmount, neighborPrice, input.base.precision, input.quote.precision); } catch { neighborQuote = sellAmount; }
      spread = spreadForNeighbor(sellAmount, receiveAmount, neighborQuote > sellAmount ? neighborQuote : sellAmount + 1n);
      needQuote += sellAmount;
      if (quotePerGrid === 0n) quotePerGrid = sellAmount;
    }
    cells.push({
      index: i,
      price: formatPrice(price),
      side,
      sellAmount: sellAmount.toString(),
      sellAsset: side === 'buy' ? input.quote.id : input.base.id,
      receiveAmount: receiveAmount.toString(),
      receiveAsset: side === 'buy' ? input.base.id : input.quote.id,
      spreadPercent: spread,
      mark: input.markBase + i,
    });
  }
  if (!cells.some((c) => c.side !== 'empty')) throw new Error('当前价格下没有可挂的格子，请调整区间');
  if (quotePerGrid <= 0n) {
    const sell = cells.find((c) => c.side === 'sell');
    quotePerGrid = sell ? BigInt(sell.receiveAmount) : 1n;
  }
  return {
    base: input.base,
    quote: input.quote,
    minPrice: formatPrice(minScaled),
    maxPrice: formatPrice(maxScaled),
    currentPrice: formatPrice(current),
    gridN,
    quotePerGrid: quotePerGrid.toString(),
    cells,
    needBase: needBase.toString(),
    needQuote: needQuote.toString(),
    markBase: input.markBase,
    emptyIndex,
  };
}

export function buildGridConfig(plan: GridPlan, id: string, created = Math.floor(Date.now() / 1000), extra?: {
  seq?: number;
  depositedA?: string;
  depositedB?: string;
  withdrawnA?: string;
  withdrawnB?: string;
  updated?: number;
  adjustments?: GridAdjustment[];
}): GridConfig {
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('网格编号无效');
  const depositedA = extra?.depositedA ?? plan.needBase;
  const depositedB = extra?.depositedB ?? plan.needQuote;
  return {
    v: 1,
    app: 'cubwallet',
    kind: 'grid',
    id,
    base: plan.base.id,
    quote: plan.quote.id,
    min_price: parsePrice(plan.minPrice).toString(),
    max_price: parsePrice(plan.maxPrice).toString(),
    price_precision: GRID_PRICE_PRECISION,
    price_unit: 'quote_per_base',
    grid_n: plan.gridN,
    quote_per_grid: plan.quotePerGrid,
    mark_base: plan.markBase,
    created,
    seq: extra?.seq ?? 1,
    upd: extra?.updated ?? created,
    da: depositedA,
    db: depositedB,
    wa: extra?.withdrawnA ?? '0',
    wb: extra?.withdrawnB ?? '0',
    aa: plan.needBase,
    ab: plan.needQuote,
    sb: averageSpreadBps(plan),
    adj: extra?.adjustments ?? [],
  };
}

export function encodeGridStorage(config: GridConfig, remove = false, extra?: { lastSeq?: number }): string {
  const entries: Array<{ key: string; value: string | null }> = [
    { key: config.id, value: remove ? null : JSON.stringify(config) },
  ];
  const lastSeq = extra?.lastSeq;
  if (!remove && Number.isInteger(lastSeq) && (lastSeq as number) > 0) {
    entries.push({ key: GRID_SEQ_KEY, value: JSON.stringify(buildGridSeqRecord(lastSeq as number)) });
  }
  return bytesToHex(packStorage({
    remove,
    catalog: GRID_CATALOG,
    entries,
  }));
}

export function decodeGridStorage(hex: string): {
  catalog: string;
  remove: boolean;
  id: string;
  config: GridConfig | null;
  lastSeq: number;
  entries: Array<{ key: string; value: string | null }>;
} | null {
  try {
    const map = unpackStorage(hexToBytes(hex));
    if (!map.entries.length) return null;
    let id = map.entries[0]!.key;
    let config: GridConfig | null = null;
    let lastSeq = 0;
    for (const entry of map.entries) {
      if (entry.key === GRID_SEQ_KEY) {
        lastSeq = Math.max(lastSeq, parseGridSeqValue(entry.value));
        continue;
      }
      if (!entry.value) {
        if (!config) id = entry.key;
        continue;
      }
      try {
        const parsed = JSON.parse(entry.value) as GridConfig;
        if (parsed?.kind === 'grid' && parsed.app === 'cubwallet' && parsed.id === entry.key) {
          config = normalizeGridConfig(parsed).config;
          id = entry.key;
          lastSeq = Math.max(lastSeq, Number(config.seq) || 0);
        }
      } catch { /* skip unrelated values */ }
    }
    return { catalog: map.catalog, remove: map.remove, id, config, lastSeq, entries: map.entries };
  } catch {
    return null;
  }
}

export function buildGridOperations(plan: GridPlan, accountId: string, config: GridConfig): Array<[string, Record<string, unknown>]> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('挂单账户无效');
  const ops: Array<[string, Record<string, unknown>]> = [];
  for (const cell of plan.cells) {
    if (cell.side === 'empty') continue;
    ops.push(['limit_order_create', {
      fee: { amount: 0, asset_id: '1.3.0' },
      seller: accountId,
      amount_to_sell: { amount: cell.sellAmount, asset_id: cell.sellAsset },
      min_to_receive: { amount: cell.receiveAmount, asset_id: cell.receiveAsset },
      expiration: LIMIT_ORDER_EXPIRATION_MAX,
      fill_or_kill: false,
      extensions: {
        on_fill: [[0, {
          fee_asset_id: '1.3.0',
          spread_percent: cell.spreadPercent,
          size_percent: GRID_SIZE_PERCENT,
          expiration_seconds: cell.mark,
          repeat: true,
          extensions: [],
        }]],
      },
    }]);
  }
  ops.push(['custom', {
    fee: { amount: 0, asset_id: '1.3.0' },
    payer: accountId,
    required_auths: [],
    id: 0,
    data: encodeGridStorage(config, false, { lastSeq: config.seq ?? 1 }),
  }]);
  return ops;
}

export function markOfOrder(order: { on_fill?: unknown }): number | null {
  const onFill = order.on_fill;
  if (!Array.isArray(onFill) || !onFill.length) return null;
  const first = onFill[0];
  const data = Array.isArray(first) ? first[1] : first;
  if (!data || typeof data !== 'object') return null;
  const seconds = Number((data as { expiration_seconds?: unknown }).expiration_seconds);
  if (!Number.isInteger(seconds) || seconds < GRID_MARK_ORIGIN || seconds >= GRID_MARK_LIMIT) return null;
  if ((data as { repeat?: unknown }).repeat !== true) return null;
  return seconds;
}

export function groupOrdersByGrid(orders: LiveGridOrder[], configs: GridConfig[]): Array<{ config: GridConfig | null; markBase: number; gridN: number; orders: LiveGridOrder[] }> {
  const used = new Set<string>();
  const groups: Array<{ config: GridConfig | null; markBase: number; gridN: number; orders: LiveGridOrder[] }> = [];
  for (const config of configs) {
    const rows = orders.filter((o) => o.mark >= config.mark_base && o.mark < config.mark_base + config.grid_n);
    rows.forEach((o) => used.add(o.id));
    groups.push({ config, markBase: config.mark_base, gridN: config.grid_n, orders: rows });
  }
  const leftover = orders.filter((o) => !used.has(o.id));
  const byMark = new Map<number, LiveGridOrder[]>();
  for (const order of leftover) {
    const list = byMark.get(order.mark) ?? [];
    list.push(order);
    byMark.set(order.mark, list);
  }
  // Unconfigured markers stay visible as single-cell groups so they can still be cancelled.
  for (const [mark, rows] of byMark) groups.push({ config: null, markBase: mark, gridN: 1, orders: rows });
  return groups;
}

export function cancelGridOperations(accountId: string, orderIds: string[], config: GridConfig | null): Array<[string, Record<string, unknown>]> {
  const ops: Array<[string, Record<string, unknown>]> = orderIds.map((id) => ['limit_order_cancel', {
    fee: { amount: 0, asset_id: '1.3.0' },
    fee_paying_account: accountId,
    order: id,
    extensions: [],
  }]);
  if (config) {
    ops.push(['custom', {
      fee: { amount: 0, asset_id: '1.3.0' },
      payer: accountId,
      required_auths: [],
      id: 0,
      data: encodeGridStorage(config, true),
    }]);
  }
  if (!ops.length) throw new Error('这个网格没有可撤的挂单');
  return ops;
}

export function lockedFromOrders(orders: LiveGridOrder[], assetA: string, assetB: string): { amountA: string; amountB: string } {
  let amountA = 0n;
  let amountB = 0n;
  for (const order of orders) {
    const sold = BigInt(rawOr(order.sellAmount, '0'));
    if (order.sellAsset === assetA) amountA += sold;
    else if (order.sellAsset === assetB) amountB += sold;
  }
  return { amountA: amountA.toString(), amountB: amountB.toString() };
}

export function rawToUnits(raw: string, precision: number): number {
  return Number(BigInt(rawOr(raw, '0'))) / 10 ** precision;
}

export interface GridEarnings {
  lockedA: string;
  lockedB: string;
  depositedA: string;
  depositedB: string;
  withdrawnA: string;
  withdrawnB: string;
  netA: string;
  netB: string;
  currentQuote: number;
  withdrawnQuote: number;
  totalQuote: number;
  hodlQuote: number;
  excessQuote: number;
  excessPct: number | null;
}

export function computeGridEarnings(input: {
  lockedA: string;
  lockedB: string;
  depositedA: string;
  depositedB: string;
  withdrawnA: string;
  withdrawnB: string;
  currentPrice: string;
  precisionA: number;
  precisionB: number;
}): GridEarnings {
  const price = Number(input.currentPrice);
  if (!Number.isFinite(price) || price <= 0) throw new Error('当前价格无效');
  const lockedA = rawOr(input.lockedA, '0');
  const lockedB = rawOr(input.lockedB, '0');
  const depositedA = rawOr(input.depositedA, '0');
  const depositedB = rawOr(input.depositedB, '0');
  const withdrawnA = rawOr(input.withdrawnA, '0');
  const withdrawnB = rawOr(input.withdrawnB, '0');
  const netA = (BigInt(lockedA) + BigInt(withdrawnA) - BigInt(depositedA)).toString();
  const netB = (BigInt(lockedB) + BigInt(withdrawnB) - BigInt(depositedB)).toString();
  const quoteOf = (a: string, b: string) => rawToUnits(a, input.precisionA) * price + rawToUnits(b, input.precisionB);
  const currentQuote = quoteOf(lockedA, lockedB);
  const withdrawnQuote = quoteOf(withdrawnA, withdrawnB);
  const totalQuote = currentQuote + withdrawnQuote;
  const hodlQuote = quoteOf(depositedA, depositedB);
  const excessQuote = totalQuote - hodlQuote;
  return {
    lockedA, lockedB, depositedA, depositedB, withdrawnA, withdrawnB, netA, netB,
    currentQuote, withdrawnQuote, totalQuote, hodlQuote, excessQuote,
    excessPct: hodlQuote > 0 ? excessQuote / hodlQuote : null,
  };
}

function cancelOps(accountId: string, orderIds: string[]): Array<[string, Record<string, unknown>]> {
  return orderIds.map((id) => ['limit_order_cancel', {
    fee: { amount: 0, asset_id: '1.3.0' },
    fee_paying_account: accountId,
    order: id,
    extensions: [],
  }]);
}

function customOp(accountId: string, config: GridConfig, remove = false): [string, Record<string, unknown>] {
  return ['custom', {
    fee: { amount: 0, asset_id: '1.3.0' },
    payer: accountId,
    required_auths: [],
    id: 0,
    data: encodeGridStorage(config, remove),
  }];
}

function createOps(plan: GridPlan, accountId: string): Array<[string, Record<string, unknown>]> {
  return buildGridOperations(plan, accountId, buildGridConfig(plan, '0'.repeat(32), 0)).filter((op) => op[0] === 'limit_order_create');
}

export function increaseGridOperations(input: {
  accountId: string;
  position: GridPosition;
  orders: LiveGridOrder[];
  plan: GridPlan;
  addA: string;
  addB: string;
  now?: number;
}): Array<[string, Record<string, unknown>]> {
  if (!/^1\.2\.\d+$/.test(input.accountId)) throw new Error('挂单账户无效');
  const addA = rawOr(input.addA, '0');
  const addB = rawOr(input.addB, '0');
  if (BigInt(addA) <= 0n && BigInt(addB) <= 0n) throw new Error('请填写要追加的资产数量');
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const before = lockedFromOrders(input.orders, input.position.pair.assetA, input.position.pair.assetB);
  const after = lockedAfterPlan(input.plan);
  const delta = gridLockedDelta(before.amountA, before.amountB, after.amountA, after.amountB);
  const next = normalizeGridConfig({
    ...input.position.config,
    da: addRaw(input.position.depositedA, delta.depositedA),
    db: addRaw(input.position.depositedB, delta.depositedB),
    wa: addRaw(input.position.withdrawnA, delta.withdrawnA),
    wb: addRaw(input.position.withdrawnB, delta.withdrawnB),
    aa: after.amountA,
    ab: after.amountB,
    upd: now,
    sb: averageSpreadBps(input.plan),
    quote_per_grid: input.plan.quotePerGrid,
    adj: pushAdjustment(input.position.adjustments, [now, 1, delta.depositedA, delta.depositedB]),
  }).config;
  const ops = [
    ...cancelOps(input.accountId, input.orders.map((o) => o.id)),
    ...createOps(input.plan, input.accountId),
    customOp(input.accountId, next),
  ];
  if (ops.length < 2) throw new Error('增加资金后没有可挂的网格单');
  return ops;
}

export function previewDecrease(lockedA: string, lockedB: string, percent: number): {
  withdrawA: string; withdrawB: string; remainA: string; remainB: string;
} {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) throw new Error('提取比例须在 1% 到 100% 之间');
  const a = BigInt(rawOr(lockedA, '0'));
  const b = BigInt(rawOr(lockedB, '0'));
  const withdrawA = (a * BigInt(percent)) / 100n;
  const withdrawB = (b * BigInt(percent)) / 100n;
  return {
    withdrawA: withdrawA.toString(),
    withdrawB: withdrawB.toString(),
    remainA: (a - withdrawA).toString(),
    remainB: (b - withdrawB).toString(),
  };
}

export function decreaseGridOperations(input: {
  accountId: string;
  position: GridPosition;
  orders: LiveGridOrder[];
  plan: GridPlan | null;
  withdrawA: string;
  withdrawB: string;
  now?: number;
}): Array<[string, Record<string, unknown>]> {
  if (!/^1\.2\.\d+$/.test(input.accountId)) throw new Error('挂单账户无效');
  if (!input.orders.length) throw new Error('当前没有可提取的挂单资产');
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const before = lockedFromOrders(input.orders, input.position.pair.assetA, input.position.pair.assetB);
  const after = lockedAfterPlan(input.plan);
  const withdrawnA = subRawFloor(before.amountA, after.amountA);
  const withdrawnB = subRawFloor(before.amountB, after.amountB);
  const next = normalizeGridConfig({
    ...input.position.config,
    da: input.position.depositedA,
    db: input.position.depositedB,
    wa: addRaw(input.position.withdrawnA, withdrawnA),
    wb: addRaw(input.position.withdrawnB, withdrawnB),
    aa: after.amountA,
    ab: after.amountB,
    upd: now,
    sb: input.plan ? averageSpreadBps(input.plan) : input.position.spreadBps,
    quote_per_grid: input.plan?.quotePerGrid ?? input.position.quotePerGrid,
    adj: pushAdjustment(input.position.adjustments, [now, 2, withdrawnA, withdrawnB]),
  }).config;
  const creates = input.plan ? createOps(input.plan, input.accountId) : [];
  return [
    ...cancelOps(input.accountId, input.orders.map((o) => o.id)),
    ...creates,
    customOp(input.accountId, next),
  ];
}

export function deleteGridOperations(accountId: string, orderIds: string[], config: GridConfig): Array<[string, Record<string, unknown>]> {
  return cancelGridOperations(accountId, orderIds, config);
}

export function planRemainingGrid(input: {
  base: GridAsset;
  quote: GridAsset;
  minPrice: string;
  maxPrice: string;
  currentPrice: string;
  gridN: number;
  remainA: string;
  remainB: string;
  markBase: number;
}): GridPlan | null {
  const remainA = BigInt(rawOr(input.remainA, '0'));
  const remainB = BigInt(rawOr(input.remainB, '0'));
  if (remainA <= 0n && remainB <= 0n) return null;
  try {
    return planGridFromDeposits({
      ...input,
      depositA: remainA.toString(),
      depositB: remainB.toString(),
      raw: true,
    });
  } catch {
    const current = parsePrice(input.currentPrice);
    const minScaled = parsePrice(input.minPrice);
    const maxScaled = parsePrice(input.maxPrice);
    let sells = 0;
    let buys = 0;
    for (let i = 0; i < input.gridN; i++) {
      const price = gridPrice(minScaled, maxScaled, input.gridN, i);
      if (price > current) sells += 1;
      else if (price < current) buys += 1;
    }
    const useA = sells > 0 && remainA > 0n ? remainA.toString() : '0';
    const useB = buys > 0 && remainB > 0n ? remainB.toString() : '0';
    if (useA === '0' && useB === '0') return null;
    try {
      return planGridFromDeposits({ ...input, depositA: useA, depositB: useB, raw: true });
    } catch {
      return null;
    }
  }
}

function parseRaw(text: string, precision: number): bigint {
  const t = String(text ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('每格数量格式不正确');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > precision) throw new Error(`该资产最多 ${precision} 位小数`);
  const v = BigInt(i + f.padEnd(precision, '0'));
  if (v <= 0n) throw new Error('每格数量必须大于 0');
  return v;
}

function packStorage(map: { remove: boolean; catalog: string; entries: Array<{ key: string; value: string | null }> }): Uint8Array {
  const w = new Writer();
  w.varint(0);
  w.bool(map.remove);
  w.str(map.catalog);
  w.varint(map.entries.length);
  for (const entry of map.entries) {
    w.str(entry.key);
    w.bool(entry.value != null);
    if (entry.value != null) w.str(entry.value);
  }
  return w.finish();
}

function unpackStorage(bytes: Uint8Array): { remove: boolean; catalog: string; entries: Array<{ key: string; value: string | null }> } {
  const r = new Reader(bytes);
  if (r.varint() !== 0) throw new Error('不认识的存储变体');
  const remove = r.bool();
  const catalog = r.str();
  const n = r.varint();
  const entries: Array<{ key: string; value: string | null }> = [];
  for (let i = 0; i < n; i++) {
    const key = r.str();
    const present = r.bool();
    entries.push({ key, value: present ? r.str() : null });
  }
  if (!r.done) throw new Error('存储数据有尾部字节');
  return { remove, catalog, entries };
}

class Writer {
  private parts: number[] = [];
  bool(v: boolean) { this.parts.push(v ? 1 : 0); }
  varint(v: number) {
    let x = v >>> 0;
    while (x >= 0x80) { this.parts.push((x & 0x7f) | 0x80); x >>>= 7; }
    this.parts.push(x);
  }
  str(s: string) {
    const b = TEXT.encode(s);
    this.varint(b.length);
    for (const x of b) this.parts.push(x);
  }
  finish() { return Uint8Array.from(this.parts); }
}

class Reader {
  private o = 0;
  constructor(private readonly b: Uint8Array) {}
  get done() { return this.o >= this.b.length; }
  u8() {
    if (this.o >= this.b.length) throw new Error('数据意外结束');
    return this.b[this.o++]!;
  }
  bool() {
    const b = this.u8();
    if (b > 1) throw new Error('布尔值无效');
    return b === 1;
  }
  varint() {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.u8();
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
    }
    throw new Error('变长整数过长');
  }
  str() {
    const n = this.varint();
    if (this.o + n > this.b.length) throw new Error('数据意外结束');
    const slice = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return TEXT_DEC.decode(slice);
  }
}

function hexToBytes(hex: string): Uint8Array {
  const s = hex.trim().toLowerCase();
  if (s.length % 2 !== 0 || !/^[0-9a-f]*$/.test(s)) throw new Error('十六进制无效');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}
