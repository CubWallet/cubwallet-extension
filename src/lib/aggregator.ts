/**
 * BitShares aggregated swap client and local checks.
 * Quotes and unsigned operations come from the public aggregator API so routing
 * stays aligned with that service. The wallet still fills fees, ref_block and expiration
 * when it builds the transaction, except limit-order expiration which the API already sets.
 */
import { biError } from './amount';

export const AGGREGATOR_ORIGIN = 'https://swap.bitface.date';
export const AGGREGATOR_QUOTE_DEBOUNCE_MS = 500;
export const AGGREGATOR_QUOTE_REFRESH_MS = 12_000;
export const AGGREGATOR_TIMEOUT_MS = 12_000;
export const AGGREGATOR_MIN_GAP_MS = 450;
export const AGGREGATOR_DEFAULT_HOPS = 3;
export const AGGREGATOR_DEFAULT_SPLITS = 10;
export const AGGREGATOR_SLIPPAGES = [10, 50, 100] as const;

export interface AggregatorAsset {
  id: string;
  symbol: string;
  precision: number;
  hub?: boolean;
}

export interface AggregatorQuoteParams {
  asset_in: string;
  asset_out: string;
  amount_in: string;
  slippage_bps: number;
  max_hops: number;
  splits: number;
}

export interface AggregatorHop {
  type: string;
  venue?: string;
  pool?: string | null;
  from: string;
  to: string;
  from_symbol?: string;
  to_symbol?: string;
  amount_in?: string;
  amount_out?: string;
  min_to_receive?: string;
}

/** One split leg from build-tx. Hop order matches the swap operations. */
export interface AggregatorLeg {
  amount_in?: string;
  amount_out?: string;
  min_out?: string;
  hops: AggregatorHop[];
}

/** Expected receive of one swap operation, keyed by top-level operation index. */
export interface HopExpectedReceive {
  opIndex: number;
  receiveAsset: string;
  expected: bigint;
}

export interface AggregatorRoute {
  amount_in?: string;
  amount_in_human?: string;
  amount_out?: string;
  amount_out_human?: string;
  percent?: number;
  hops: AggregatorHop[];
  route_text?: string;
}

export interface AggregatorServiceFee {
  bps: number;
  amount: string;
  amount_human?: string;
  account?: string;
}

export interface AggregatorQuote {
  asset_in: AggregatorAsset;
  asset_out: AggregatorAsset;
  amount_in: string;
  amount_in_human?: string;
  routed_amount_in?: string;
  service_fee?: AggregatorServiceFee | null;
  amount_out: string;
  amount_out_human: string;
  min_amount_out: string;
  min_amount_out_human: string;
  slippage_bps?: number;
  effective_rate?: number | null;
  strategy?: string;
  routes: AggregatorRoute[];
  best_single?: { amount_out_human?: string; route_text?: string } | null;
  best_direct?: { amount_out_human?: string } | null;
  aggregation_gain?: string;
  aggregation_gain_human?: string;
  aggregation_gain_percent?: number | null;
  network_fee_bts?: string;
  network_fee_bts_human?: string;
  max_hops?: number;
  splits?: number;
  cached?: boolean;
  candidates?: { evaluated?: number };
}

export interface AggregatorBuild {
  operations: unknown[];
  expected_out?: string;
  expected_out_human?: string;
  min_out?: string;
  min_out_human?: string;
  warnings?: string[];
  quote?: AggregatorQuote;
  /** Split legs. Each hop's amount_out is the expected receive of the matching operation. */
  legs?: AggregatorLeg[];
}

export interface AggregatorCheck {
  accountId: string;
  assetIn: string;
  assetOut: string;
  serviceFeeAmount: string;
  serviceFeeAsset: string;
  serviceFeeTo?: string;
}

export type AggregatorOp = [number, Record<string, unknown>];

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const ASSET_ID = /^1\.3\.\d+$/;
const ACCOUNT_ID = /^1\.2\.\d+$/;
const POOL_ID = /^1\.19\.\d+$/;

let paceChain: Promise<void> = Promise.resolve();
let paceLast = 0;
let quoteAbort: AbortController | null = null;
let quoteEpoch = 0;

/** Test helper: drop in-flight quote pacing so cases do not leak timers. */
export function resetAggregatorPaceForTests() {
  paceChain = Promise.resolve();
  paceLast = 0;
  quoteAbort = null;
  quoteEpoch = 0;
}

/** Cancel quote/assets requests that have not finished, so build-tx can start immediately. */
export function abortAggregatorQuotes() {
  quoteEpoch += 1;
  quoteAbort?.abort();
  quoteAbort = null;
}

export function aggregatorQuoteBody(input: {
  assetIn: string;
  assetOut: string;
  amountIn: string;
  slippageBps: number;
  maxHops: number;
  split: boolean;
}): AggregatorQuoteParams {
  const amount = input.amountIn.trim();
  if (!ASSET_ID.test(input.assetIn) || !ASSET_ID.test(input.assetOut)) {
    throw biError('资产编号格式不正确', 'The asset id is not valid');
  }
  if (input.assetIn === input.assetOut) throw biError('不能兑换相同资产', 'Cannot swap an asset for itself');
  if (!amount || !(Number(amount) > 0)) throw biError('数量必须大于 0', 'Amount must be greater than 0');
  const hops = Math.floor(input.maxHops);
  if (hops < 1 || hops > 3) throw biError('最大跳数须为 1、2 或 3', 'Max hops must be 1, 2 or 3');
  const slip = Math.round(input.slippageBps);
  if (!Number.isFinite(slip) || slip < 0 || slip > 5000) throw biError('滑点无效', 'Slippage is invalid');
  return {
    asset_in: input.assetIn,
    asset_out: input.assetOut,
    amount_in: amount,
    slippage_bps: slip,
    max_hops: hops,
    splits: input.split ? AGGREGATOR_DEFAULT_SPLITS : 1,
  };
}

export function filterAggregatorAssets(assets: AggregatorAsset[], query: string, limit = 200): AggregatorAsset[] {
  const q = query.trim().toLowerCase();
  const list = !q ? assets : assets.filter((a) => a.symbol.toLowerCase().includes(q) || a.id.includes(q));
  return list.slice(0, limit);
}

export function hopVenueLabel(hop: AggregatorHop, lang: 'zh' | 'en'): string {
  if (hop.type === 'ob' || hop.type === 'book' || hop.type === 'orderbook') return lang === 'en' ? 'order book' : '订单簿';
  if (hop.pool) return lang === 'en' ? `pool ${hop.pool}` : `池子 ${hop.pool}`;
  return hop.venue || (lang === 'en' ? 'route' : '路径');
}

export function formatAggregatorHop(hop: AggregatorHop, lang: 'zh' | 'en'): string {
  const from = hop.from_symbol || hop.from;
  const to = hop.to_symbol || hop.to;
  return `${from} → ${hopVenueLabel(hop, lang)} → ${to}`;
}

export function formatAggregatorRoute(route: AggregatorRoute, lang: 'zh' | 'en'): string {
  return (route.hops ?? []).map((h) => formatAggregatorHop(h, lang)).join(' · ');
}

export function aggregatorGainPositive(quote: AggregatorQuote): boolean {
  try { return BigInt(quote.aggregation_gain || '0') > 0n; } catch { return false; }
}

/** Pick the route with the larger expected receive amount. Ties keep the pool swap. */
export function preferSwapSource(poolOut: string | null | undefined, aggOut: string | null | undefined): 'pool' | 'aggregator' | null {
  const pool = rawAmount(poolOut);
  const agg = rawAmount(aggOut);
  if (pool == null && agg == null) return null;
  if (pool == null) return 'aggregator';
  if (agg == null) return 'pool';
  return agg > pool ? 'aggregator' : 'pool';
}

/** Quote requests stay independent of the wallet balance so a short balance still shows the receive amount. */
export function swapQuoteWanted(amount: string, assetIn: string | null | undefined, assetOut: string | null | undefined): boolean {
  return !!assetIn && !!assetOut && assetIn !== assetOut && !!amount.trim() && Number(amount) > 0;
}

export function amountExceedsBalance(amountRaw: bigint | null | undefined, balanceRaw: bigint | string | null | undefined): boolean {
  if (amountRaw == null || amountRaw <= 0n) return false;
  let bal = 0n;
  try { bal = BigInt(balanceRaw ?? '0'); } catch { bal = 0n; }
  return amountRaw > bal;
}

export function parseSlippageBps(customPercent: string, presetBps: number): number | null {
  if (!customPercent.trim()) return presetBps;
  const n = Number(customPercent);
  if (!Number.isFinite(n) || n < 0 || n > 50) return null;
  return Math.round(n * 100);
}

export function serviceFeeText(quote: AggregatorQuote, noneLabel: string): string {
  const fee = quote.service_fee;
  if (!fee || fee.bps <= 0) return noneLabel;
  return `${fee.amount_human ?? fee.amount} ${quote.asset_in.symbol}（${fee.bps / 100}%）`;
}

function rawAmount(v: string | null | undefined): bigint | null {
  if (v == null || v === '') return null;
  try {
    const n = BigInt(v);
    return n > 0n ? n : null;
  } catch {
    return null;
  }
}

export function classifyAggregatorFailure(err: unknown, status?: number): { zh: string; en: string } {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (status === 429 || /429|rate.?limit|too many|限流/i.test(raw)) {
    return { zh: '报价请求过于频繁，请稍后再试。', en: 'Quotes are rate-limited. Try again shortly.' };
  }
  if (/abort|timeout|timed out|超时/i.test(raw)) {
    return { zh: '报价超时，请稍后重试。', en: 'The quote timed out. Try again later.' };
  }
  if (/failed to fetch|network|unavailable|ECONN|ENOTFOUND|聚合服务不可用/i.test(raw) || (status != null && status >= 500)) {
    return { zh: '报价服务暂时不可用，请稍后重试。', en: 'The quote service is unavailable. Try again later.' };
  }
  if (raw) return { zh: `报价失败：${raw}`, en: `Quote failed: ${raw}` };
  return { zh: '报价服务暂时不可用，请稍后重试。', en: 'The quote service is unavailable. Try again later.' };
}

export function aggregatorFailure(err: unknown, status?: number): Error {
  const m = classifyAggregatorFailure(err, status);
  return biError(m.zh, m.en);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function paced<T>(fn: () => Promise<T>): Promise<T> {
  let release: () => void = () => {};
  const prev = paceChain;
  paceChain = new Promise<void>((resolve) => { release = resolve; });
  await prev;
  try {
    const wait = Math.max(0, AGGREGATOR_MIN_GAP_MS - (Date.now() - paceLast));
    if (wait) await sleep(wait);
    return await fn();
  } finally {
    paceLast = Date.now();
    release();
  }
}

async function aggregatorRequest<T>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown; priority?: 'quote' | 'build' },
  fetchImpl?: FetchLike,
): Promise<T> {
  const fetchFn = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  if (!fetchFn) throw aggregatorFailure(new Error('fetch unavailable'));
  const priority = init.priority ?? 'quote';
  const epoch = quoteEpoch;
  const run = async (signal?: AbortSignal) => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const onAbort = () => ctrl?.abort();
    if (signal && ctrl) {
      if (signal.aborted) ctrl.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = ctrl ? setTimeout(() => ctrl.abort(), AGGREGATOR_TIMEOUT_MS) : null;
    try {
      const res = await fetchFn(`${AGGREGATOR_ORIGIN}${path}`, {
        method: init.method,
        headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: ctrl?.signal,
      });
      const data = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) throw aggregatorFailure(new Error(data?.error || `HTTP ${res.status}`), res.status);
      return data as T;
    } catch (e) {
      if (e && typeof e === 'object' && 'en' in e) throw e;
      throw aggregatorFailure(e);
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && ctrl) signal.removeEventListener('abort', onAbort);
    }
  };
  if (fetchImpl) return run();
  if (priority === 'build') {
    abortAggregatorQuotes();
    try {
      return await run();
    } finally {
      paceLast = Date.now();
    }
  }
  return paced(async () => {
    if (epoch !== quoteEpoch) throw aggregatorFailure(new Error('aborted'));
    if (typeof AbortController !== 'undefined') {
      quoteAbort = new AbortController();
      try {
        return await run(quoteAbort.signal);
      } finally {
        quoteAbort = null;
      }
    }
    return run();
  });
}

export async function fetchAggregatorAssets(fetchImpl?: FetchLike): Promise<AggregatorAsset[]> {
  const data = await aggregatorRequest<{ assets?: AggregatorAsset[] }>('/api/assets', { method: 'GET' }, fetchImpl);
  return Array.isArray(data.assets) ? data.assets : [];
}

export async function fetchAggregatorQuote(params: AggregatorQuoteParams, fetchImpl?: FetchLike): Promise<AggregatorQuote> {
  return aggregatorRequest<AggregatorQuote>('/api/quote', { method: 'POST', body: params, priority: 'quote' }, fetchImpl);
}

export async function fetchAggregatorBuild(params: AggregatorQuoteParams & { account_id: string }, fetchImpl?: FetchLike): Promise<AggregatorBuild> {
  if (!ACCOUNT_ID.test(params.account_id)) throw biError('账户 ID 格式不正确', 'The account id is not valid');
  const built = await aggregatorRequest<AggregatorBuild>('/api/build-tx', { method: 'POST', body: params, priority: 'build' }, fetchImpl);
  if (!Array.isArray(built.operations) || !built.operations.length) {
    throw biError('聚合服务没有返回可签名的操作', 'The aggregator did not return signable operations');
  }
  return { ...built, operations: reorderAggregatorFeeLast(built.operations) };
}

function isAggregatorTransferOp(op: unknown): boolean {
  if (!Array.isArray(op) || op.length < 1) return false;
  const t = op[0];
  return t === 0 || t === '0' || t === 'transfer';
}

/** Keep swap operations in their original relative order and put the service-fee transfer last. */
export function reorderAggregatorFeeLast<T>(operations: readonly T[]): T[] {
  const rest: T[] = [];
  const fees: T[] = [];
  for (const op of operations) {
    if (isAggregatorTransferOp(op)) fees.push(op);
    else rest.push(op);
  }
  return [...rest, ...fees];
}

function asAmount(v: unknown, labelZh: string, labelEn: string): bigint {
  const raw = v && typeof v === 'object' ? (v as { amount?: unknown }).amount : undefined;
  if (raw == null || raw === '') throw biError(`${labelZh}数量无效`, `${labelEn} amount is invalid`);
  try {
    const n = BigInt(String(raw));
    if (n < 0n) throw new Error('neg');
    return n;
  } catch {
    throw biError(`${labelZh}数量无效`, `${labelEn} amount is invalid`);
  }
}

function assetOf(v: unknown, labelZh: string, labelEn: string): string {
  const id = v && typeof v === 'object' ? String((v as { asset_id?: unknown }).asset_id ?? '') : '';
  if (!ASSET_ID.test(id)) throw biError(`${labelZh}资产无效`, `${labelEn} asset is invalid`);
  return id;
}

function opCode(op: unknown): { id: number; data: Record<string, unknown> } {
  if (!Array.isArray(op) || op.length !== 2 || !op[1] || typeof op[1] !== 'object') {
    throw biError('聚合交易操作格式无效', 'Aggregator operation format is invalid');
  }
  const t = op[0];
  const id = t === 0 || t === '0' || t === 'transfer' ? 0
    : t === 1 || t === '1' || t === 'limit_order_create' ? 1
    : t === 63 || t === '63' || t === 'liquidity_pool_exchange' ? 63
    : -1;
  if (id < 0) throw biError(`聚合交易含有不允许的操作 ${String(t)}`, `Aggregator transaction contains a disallowed operation ${String(t)}`);
  return { id, data: op[1] as Record<string, unknown> };
}

function sellAssetOf(id: number, data: Record<string, unknown>): string {
  if (id === 63) return assetOf(data.amount_to_sell, '卖出', 'Sell');
  if (id === 1) return assetOf(data.amount_to_sell, '卖出', 'Sell');
  return assetOf(data.amount, '转账', 'Transfer');
}

/** Reject aggregator operations that do not match the quoted swap. */
export function assertAggregatorOperations(operations: unknown, check: AggregatorCheck): AggregatorOp[] {
  if (!ACCOUNT_ID.test(check.accountId)) throw biError('账户 ID 格式不正确', 'The account id is not valid');
  if (!ASSET_ID.test(check.assetIn) || !ASSET_ID.test(check.assetOut)) throw biError('资产编号格式不正确', 'The asset id is not valid');
  if (!Array.isArray(operations) || operations.length === 0) throw biError('交易没有操作', 'The transaction has no operations');
  if (operations.length > 50) throw biError('聚合交易操作过多', 'The aggregator transaction has too many operations');
  let feeCap = 0n;
  try { feeCap = BigInt(check.serviceFeeAmount || '0'); } catch { throw biError('服务费数量无效', 'Service fee amount is invalid'); }
  if (feeCap < 0n) throw biError('服务费数量无效', 'Service fee amount is invalid');
  if (check.serviceFeeAsset && check.serviceFeeAsset !== check.assetIn) {
    throw biError('服务费资产必须是支付资产', 'The service fee asset must be the asset you pay');
  }

  const out: AggregatorOp[] = [];
  let transfers = 0;
  let swaps = 0;
  let sawSwap = false;
  for (const raw of operations) {
    const { id, data } = opCode(raw);
    if (id === 0) {
      transfers += 1;
      if (transfers > 1) throw biError('聚合交易只能包含一笔服务费转账', 'The aggregator transaction may contain only one service-fee transfer');
      if (String(data.from ?? '') !== check.accountId) throw biError('服务费付款方必须是当前账户', 'The service-fee payer must be the current account');
      if (data.memo) throw biError('服务费转账不能带备注', 'The service-fee transfer cannot include a memo');
      const asset = assetOf(data.amount, '服务费', 'Service fee');
      if (asset !== check.assetIn) throw biError('服务费必须从支付资产中扣除', 'The service fee must be taken from the asset you pay');
      const amount = asAmount(data.amount, '服务费', 'Service fee');
      if (amount <= 0n) throw biError('服务费数量无效', 'Service fee amount is invalid');
      if (amount > feeCap) throw biError('服务费超过报价金额，已拒绝提交', 'The service fee exceeds the quoted amount; submission refused');
      const to = String(data.to ?? '');
      if (!ACCOUNT_ID.test(to)) throw biError('服务费收款账户无效', 'The service-fee recipient is invalid');
      if (to === check.accountId) throw biError('服务费不能转给当前账户', 'The service fee cannot be sent to the current account');
      if (check.serviceFeeTo && to !== check.serviceFeeTo) throw biError('服务费收款账户与报价不一致', 'The service-fee recipient does not match the quote');
    } else if (id === 63) {
      swaps += 1;
      if (String(data.account ?? '') !== check.accountId) throw biError('操作账户必须是当前账户', 'The operation account must be the current account');
      if (!POOL_ID.test(String(data.pool ?? ''))) throw biError('流动池 ID 格式不正确', 'The pool id is not valid');
      if (asAmount(data.amount_to_sell, '卖出', 'Sell') <= 0n) throw biError('卖出数量必须大于 0', 'The amount to sell must be greater than 0');
      if (asAmount(data.min_to_receive, '买入', 'Receive') <= 0n) throw biError('买入数量必须大于 0', 'The amount to receive must be greater than 0');
      assetOf(data.amount_to_sell, '卖出', 'Sell');
      assetOf(data.min_to_receive, '买入', 'Receive');
      if (!sawSwap) {
        if (sellAssetOf(id, data) !== check.assetIn) throw biError('第一跳卖出资产必须是支付资产', 'The first hop must sell the asset you pay');
        sawSwap = true;
      }
    } else {
      swaps += 1;
      if (String(data.seller ?? '') !== check.accountId) throw biError('操作账户必须是当前账户', 'The operation account must be the current account');
      if (data.fill_or_kill !== true) throw biError('聚合限价单必须全部成交否则取消', 'Aggregator limit orders must be fill-or-kill');
      if (!data.expiration) throw biError('挂单须指定过期时间', 'The order must set an expiration');
      if (asAmount(data.amount_to_sell, '卖出', 'Sell') <= 0n) throw biError('卖出数量必须大于 0', 'The amount to sell must be greater than 0');
      if (asAmount(data.min_to_receive, '买入', 'Receive') <= 0n) throw biError('买入数量必须大于 0', 'The amount to receive must be greater than 0');
      assetOf(data.amount_to_sell, '卖出', 'Sell');
      assetOf(data.min_to_receive, '买入', 'Receive');
      if (!sawSwap) {
        if (sellAssetOf(id, data) !== check.assetIn) throw biError('第一跳卖出资产必须是支付资产', 'The first hop must sell the asset you pay');
        sawSwap = true;
      }
    }
    out.push([id, data]);
  }
  if (!swaps) throw biError('聚合交易缺少兑换操作', 'The aggregator transaction has no swap operations');
  if (feeCap > 0n && transfers !== 1) throw biError('报价含服务费，但交易中没有对应的服务费转账', 'The quote includes a service fee, but the transaction has no matching transfer');
  if (feeCap === 0n && transfers !== 0) throw biError('报价不含服务费，交易却包含转账', 'The quote has no service fee, but the transaction includes a transfer');
  return reorderAggregatorFeeLast(out);
}

function hopAmount(v: unknown): bigint | null {
  if (v == null || v === '') return null;
  try {
    const n = BigInt(String(v));
    return n > 0n ? n : null;
  } catch {
    return null;
  }
}

function swapOperationLeg(op: unknown): { sell: string; receive: string; pool?: string } | null {
  if (!Array.isArray(op) || op.length < 2 || !op[1] || typeof op[1] !== 'object') return null;
  const t = op[0];
  const data = op[1] as Record<string, unknown>;
  const poolOp = t === 63 || t === '63' || t === 'liquidity_pool_exchange';
  const bookOp = t === 1 || t === '1' || t === 'limit_order_create';
  if (!poolOp && !bookOp) return null;
  const sell = data.amount_to_sell && typeof data.amount_to_sell === 'object'
    ? String((data.amount_to_sell as { asset_id?: unknown }).asset_id ?? '')
    : '';
  const receive = data.min_to_receive && typeof data.min_to_receive === 'object'
    ? String((data.min_to_receive as { asset_id?: unknown }).asset_id ?? '')
    : '';
  if (!ASSET_ID.test(sell) || !ASSET_ID.test(receive)) return null;
  const pool = poolOp ? String(data.pool ?? '') : undefined;
  return { sell, receive, ...(pool ? { pool } : {}) };
}

/**
 * Map build-tx legs (or quote.routes) onto swap operations in order.
 * A hop is used only when its assets, and pool when present, match that operation.
 */
export function aggregatorHopExpectedReceives(
  operations: readonly unknown[],
  source: { legs?: readonly AggregatorLeg[] | null; routes?: readonly AggregatorRoute[] | null },
): HopExpectedReceive[] {
  const hops = source.legs?.length
    ? source.legs.flatMap((leg) => leg.hops ?? [])
    : (source.routes ?? []).flatMap((route) => route.hops ?? []);
  if (!hops.length) return [];
  const out: HopExpectedReceive[] = [];
  let hopAt = 0;
  for (let opIndex = 0; opIndex < operations.length; opIndex++) {
    const leg = swapOperationLeg(operations[opIndex]);
    if (!leg) continue;
    const hop = hops[hopAt];
    hopAt += 1;
    if (!hop) break;
    if (String(hop.from) !== leg.sell || String(hop.to) !== leg.receive) break;
    if (leg.pool && hop.pool && String(hop.pool) !== leg.pool) break;
    const expected = hopAmount(hop.amount_out);
    if (expected == null) continue;
    out.push({ opIndex, receiveAsset: leg.receive, expected });
  }
  return out;
}

export function aggregatorCheckFromQuote(accountId: string, quote: AggregatorQuote): AggregatorCheck {
  const fee = quote.service_fee;
  return {
    accountId,
    assetIn: quote.asset_in.id,
    assetOut: quote.asset_out.id,
    serviceFeeAmount: fee?.amount ?? '0',
    serviceFeeAsset: quote.asset_in.id,
    ...(fee?.account ? { serviceFeeTo: fee.account } : {}),
  };
}
