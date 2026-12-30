/**
 * Client for the pool-creation HTTP API.
 * The page sends the account, pair, amounts and fee tier, then asks the wallet
 * to sign. This module does not assemble or co-sign a transaction.
 */
import { biError } from '../../../../src/lib/amount';

export const LP_API_ORIGIN = 'https://p2p.bitface.date';
export const LP_UNAVAILABLE_ZH = '建池服务暂不可用';
export const LP_UNAVAILABLE_EN = 'Pool creation is unavailable right now';
export const LP_POOL_EXISTS_ZH = '该流动池已存在';
export const LP_POOL_EXISTS_EN = 'This liquidity pool already exists';
const LP_TIMEOUT_MS = 12_000;

export interface LpFeeTier {
  id: string;
  takerFeePercent: number;
  label: string;
}

export interface LpConfig {
  feeTiers: LpFeeTier[];
  prices: Record<string, number>;
  /** Live estimate from the pool service. Null when the service did not send one. */
  createFeeBts: string | null;
}

export interface LpFeeItem {
  label: string;
  amountBts: string;
}

export interface LpPrepareRequest {
  account: string;
  asset_a: string;
  asset_b: string;
  amount_a: string;
  amount_b: string;
  fee_tier: string;
}

export interface LpDetailRow {
  label: string;
  value: string;
}

export interface LpPrepareResult {
  transaction: Record<string, unknown>;
  details: Record<string, unknown>;
  feeBts: string | null;
  feeItems: LpFeeItem[];
  detailRows: LpDetailRow[];
}

export interface LpSubmitRequest {
  transaction: unknown;
  signatures: string[];
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

function unavailable(): Error {
  return biError(LP_UNAVAILABLE_ZH, LP_UNAVAILABLE_EN);
}

function duplicatePool(): Error {
  return biError(LP_POOL_EXISTS_ZH, LP_POOL_EXISTS_EN);
}

export function duplicatePoolPayload(raw: unknown): boolean {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  return /该流动池已存在|流动池已存在|pool already exists|already exists.*pool|duplicate pool|pool.*duplicate/i.test(text);
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

function feeLabel(hundredths: number): string {
  const whole = Math.floor(hundredths / 100);
  const frac = hundredths % 100;
  if (frac === 0) return `${whole}%`;
  if (frac % 10 === 0) return `${whole}.${frac / 10}%`;
  return `${whole}.${String(frac).padStart(2, '0')}%`;
}

function parseHundredths(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (Number.isInteger(raw) && raw >= 0 && raw <= 10_000 && raw > 100) return raw;
    if (raw >= 0 && raw <= 100) {
      const n = Math.round(raw * 100);
      return n >= 0 && n <= 10_000 ? n : null;
    }
  }
  if (typeof raw === 'string' && raw.trim()) {
    const t = raw.trim().replace(/%$/, '');
    if (/^\d+$/.test(t) && Number(t) > 100 && Number(t) <= 10_000) return Number(t);
    if (/^\d+(\.\d{1,2})?$/.test(t)) {
      const [i, f = ''] = t.split('.');
      const n = Number(i) * 100 + Number((f + '00').slice(0, 2));
      return n >= 0 && n <= 10_000 ? n : null;
    }
  }
  return null;
}

function parseTier(raw: unknown, index: number): LpFeeTier | null {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const hundredths = parseHundredths(raw);
    if (hundredths == null) return null;
    return { id: String(raw), takerFeePercent: hundredths, label: feeLabel(hundredths) };
  }
  const o = asRecord(raw);
  if (!o) return null;
  const chainUnits = o.taker_fee_percent ?? o.takerFeePercent ?? o.fee_hundredths;
  const hundredths = chainUnits != null && chainUnits !== ''
    ? (Number.isInteger(Number(chainUnits)) && Number(chainUnits) >= 0 && Number(chainUnits) <= 10_000 ? Number(chainUnits) : null)
    : parseHundredths(o.fee ?? o.percent ?? o.value);
  if (hundredths == null) return null;
  const id = String(o.id ?? o.fee_tier ?? o.tier ?? o.name ?? hundredths);
  const label = typeof o.label === 'string' && o.label.trim() ? o.label.trim() : feeLabel(hundredths);
  return { id: id || String(index), takerFeePercent: hundredths, label };
}

const INTERNAL_ID = /\b1\.(?:2|3|19)\.\d+\b/;

function hidesInternal(text: string): boolean {
  return INTERNAL_ID.test(text) || /LPTOKEN|CUBLP/i.test(text);
}

export function parseBtsAmount(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'object') {
    const o = asRecord(raw);
    if (!o) return null;
    return parseBtsAmount(o.bts ?? o.amount_bts ?? o.amountBts ?? o.create_fee_bts ?? o.fee_bts ?? o.amount ?? o.value ?? o.fee);
  }
  const s = String(raw).trim().replace(/,/g, '').replace(/\s*BTS$/i, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return s;
}

export function formatLpFeeBts(raw: string): string {
  const n = Number(String(raw).replace(/,/g, ''));
  if (!Number.isFinite(n)) return raw;
  return n.toLocaleString('en-US', { maximumFractionDigits: 8 });
}

const DETAIL_SKIP = new Set([
  'items', 'fees', 'breakdown', 'fee_items', 'transaction', 'operations', 'signatures',
  'create_fee_bts', 'fee_bts', 'actual_fee_bts', 'actualFeeBts', 'fee', 'total_fee', 'totalFee',
]);

function detailValue(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw === 'boolean') return raw ? 'true' : 'false';
  if (typeof raw === 'string') {
    const s = raw.trim();
    return s && !hidesInternal(s) ? s : null;
  }
  return null;
}

function parseDetailRows(raw: unknown): LpDetailRow[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((row) => {
      const o = asRecord(row);
      if (!o) return [];
      const label = String(o.label ?? o.name ?? o.title ?? o.item ?? '').trim();
      const value = detailValue(o.value ?? o.text ?? o.amount_bts ?? o.amountBts ?? o.amount ?? o.fee);
      if (!label || !value || hidesInternal(label)) return [];
      return [{ label, value }];
    });
  }
  const o = asRecord(raw);
  if (!o) return [];
  return Object.entries(o).flatMap(([label, value]) => {
    if (DETAIL_SKIP.has(label)) return [];
    const text = detailValue(value);
    if (!label.trim() || !text || hidesInternal(label)) return [];
    return [{ label: label.trim(), value: text }];
  });
}

function parseFeeItems(raw: unknown): LpFeeItem[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((row) => {
      const o = asRecord(row);
      if (!o) return [];
      const label = String(o.label ?? o.name ?? o.title ?? o.item ?? o.op ?? '').trim();
      const amountBts = parseBtsAmount(o.amount_bts ?? o.amountBts ?? o.bts ?? o.fee_bts ?? o.fee ?? o.amount);
      if (!label || !amountBts || hidesInternal(label)) return [];
      return [{ label, amountBts }];
    });
  }
  const o = asRecord(raw);
  if (!o) return [];
  return Object.entries(o).flatMap(([label, value]) => {
    const amountBts = parseBtsAmount(value);
    if (!label.trim() || !amountBts || hidesInternal(label)) return [];
    return [{ label: label.trim(), amountBts }];
  });
}

function parsePrices(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const o = asRecord(raw);
  if (!o) return out;
  for (const [k, v] of Object.entries(o)) {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : typeof v === 'object' && v && 'usd' in (v as object) ? Number((v as { usd: unknown }).usd) : NaN;
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}

export function parseLpConfig(raw: unknown): LpConfig {
  const o = asRecord(raw);
  if (!o) throw unavailable();
  const tierSrc = o.fee_tiers ?? o.feeTiers ?? o.tiers ?? o.fees;
  if (!Array.isArray(tierSrc) || !tierSrc.length) throw unavailable();
  const feeTiers = tierSrc.map(parseTier).filter((x): x is LpFeeTier => !!x);
  if (!feeTiers.length) throw unavailable();
  const prices = parsePrices(o.prices ?? o.asset_prices ?? o.assetPrices);
  const createFeeBts = parseBtsAmount(
    o.create_fee_bts ?? o.createFeeBts ?? o.estimated_fee_bts ?? o.estimatedFeeBts
    ?? o.estimated_create_fee_bts ?? o.create_fee ?? o.fee_bts ?? o.fee_estimate ?? o.feeEstimate,
  );
  return { feeTiers, prices, createFeeBts };
}

export function parseLpPrepare(raw: unknown): LpPrepareResult {
  const o = asRecord(raw);
  if (!o) throw biError('建池服务没有返回可签名的交易', 'The pool service did not return a signable transaction');
  const tx = asRecord(o.transaction ?? o.unsigned_transaction ?? o.unsignedTransaction ?? o.tx);
  if (!tx || !Array.isArray(tx.operations) || tx.operations.length < 1) {
    throw biError('建池服务没有返回可签名的交易', 'The pool service did not return a signable transaction');
  }
  const details = asRecord(o.details ?? o.summary ?? o.preview) ?? {};
  const feeBts = parseBtsAmount(
    o.create_fee_bts ?? o.fee_bts ?? o.actual_fee_bts ?? o.actualFeeBts ?? o.fee
    ?? details.create_fee_bts ?? details.fee_bts ?? details.actual_fee_bts ?? details.fee ?? details.total_fee ?? details.totalFee,
  );
  const feeItems = parseFeeItems(details.items ?? details.fees ?? details.breakdown ?? details.fee_items ?? o.items ?? o.fees ?? o.breakdown);
  const detailRows = parseDetailRows(details.lines ?? details.rows ?? details.summary_lines ?? details.fields ?? details);
  return { transaction: tx, details, feeBts, feeItems, detailRows };
}

export function parseLpSubmit(raw: unknown): string {
  const o = asRecord(raw);
  const id = o ? (o.txid ?? o.transaction_id ?? o.transactionId ?? o.id) : raw;
  if (typeof id !== 'string' || !/^[0-9a-f]{40}$/i.test(id)) {
    throw biError('建池服务没有返回交易编号', 'The pool service did not return a transaction id');
  }
  return id.toLowerCase();
}

async function lpRequest(path: string, init: { method: 'GET' | 'POST'; body?: unknown }, fetchImpl?: FetchLike): Promise<unknown> {
  const fetchFn = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  if (!fetchFn) throw unavailable();
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), LP_TIMEOUT_MS) : null;
  try {
    const res = await fetchFn(`${LP_API_ORIGIN}${path}`, {
      method: init.method,
      headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctrl?.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (path === '/api/lp/prepare' && duplicatePoolPayload(data)) throw duplicatePool();
    if (!res.ok) throw unavailable();
    if (path === '/api/lp/prepare' && duplicatePoolPayload(data) && !asRecord(data)?.transaction) throw duplicatePool();
    return data;
  } catch (e) {
    if (e && typeof e === 'object' && 'en' in e) throw e;
    throw unavailable();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchLpConfig(fetchImpl?: FetchLike): Promise<LpConfig> {
  return parseLpConfig(await lpRequest('/api/lp/config', { method: 'GET' }, fetchImpl));
}

export async function prepareLpCreate(body: LpPrepareRequest, fetchImpl?: FetchLike): Promise<LpPrepareResult> {
  return parseLpPrepare(await lpRequest('/api/lp/prepare', { method: 'POST', body }, fetchImpl));
}

export async function submitLpCreate(body: LpSubmitRequest, fetchImpl?: FetchLike): Promise<string> {
  return parseLpSubmit(await lpRequest('/api/lp/submit', { method: 'POST', body }, fetchImpl));
}

export function lpUnavailableMessage(t: (zh: string, en: string) => string): string {
  return t(LP_UNAVAILABLE_ZH, LP_UNAVAILABLE_EN);
}
