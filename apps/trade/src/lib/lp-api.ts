/**
 * Client for the pool-creation HTTP API.
 * The page sends the account, pair, amounts and fee tier, then asks the wallet
 * to sign. This module does not assemble or co-sign a transaction.
 */
import { biError, formatAmount, plainAmount, type BiError } from '../../../../src/lib/amount';

export const LP_API_ORIGIN = 'https://p2p.bitface.date';
export const LP_UNAVAILABLE_ZH = '建池服务暂不可用';
export const LP_UNAVAILABLE_EN = 'Pool creation is unavailable right now';
export const LP_POOL_EXISTS_ZH = '该流动池已存在';
export const LP_POOL_EXISTS_EN = 'This liquidity pool already exists';
export const LP_CHANGED_ZH = '刚好有人先建了池子，已为你重新生成交易，请再确认一次';
export const LP_CHANGED_EN = 'Someone created a pool first. A new transaction was generated; please confirm again.';
export const LP_SUBMIT_MAYBE_ZH = '交易可能已提交，请稍后在我的仓位查看';
export const LP_SUBMIT_MAYBE_EN = 'The transaction may have been submitted. Check My positions later.';
export const LP_EXPIRED_ZH = '交易已过期，已为你重新生成交易，请再确认一次';
export const LP_EXPIRED_EN = 'The transaction expired. A new one was generated; please confirm again.';
export const LP_PRICE_CHANGED_ZH = '建池费已变化，已为你重新生成交易，请再确认一次';
export const LP_PRICE_CHANGED_EN = 'The pool creation fee changed. A new transaction was generated; please confirm again.';
export const LP_DUPLICATE_SUBMIT_ZH = '这笔交易已经提交，请稍后在我的仓位查看';
export const LP_DUPLICATE_SUBMIT_EN = 'This transaction was already submitted. Check My positions later.';
export const LP_PRICE_HIGH_ZH = '当前链上手续费偏高，暂停建池';
export const LP_PRICE_HIGH_EN = 'On-chain fees are high right now, so pool creation is paused.';
export const BTS_PRECISION = 5;
export const LP_CONFIG_TIMEOUT_MS = 12_000;
export const LP_PREPARE_TIMEOUT_MS = 30_000;
export const LP_SUBMIT_TIMEOUT_MS = 60_000;

export interface LpFeeTier {
  id: string;
  takerFeePercent: number;
  label: string;
}

export interface LpWithdrawalFeeTier {
  id: string;
  withdrawalFeePercent: number;
  label: string;
}

/** Shortcut buttons on the create page. Chain units: percent × 100. */
export const DEFAULT_WITHDRAWAL_FEE_SHORTCUTS: LpWithdrawalFeeTier[] = [
  { id: '10', withdrawalFeePercent: 10, label: '0.1%' },
  { id: '30', withdrawalFeePercent: 30, label: '0.3%' },
  { id: '50', withdrawalFeePercent: 50, label: '0.5%' },
  { id: '100', withdrawalFeePercent: 100, label: '1%' },
];

/** Chain maximum when `/api/lp/config` omits `withdrawal_fee_max`. 10000 = 100%. */
export const DEFAULT_WITHDRAWAL_FEE_MAX = 10_000;
/** Default value when the switch is turned on. 10 = 0.1%. */
export const DEFAULT_WITHDRAWAL_FEE_ON = 10;
/** Values above 1% use the high-fee warning. */
export const HIGH_WITHDRAWAL_FEE_UNITS = 100;

export const LP_WITHDRAWAL_UNSUPPORTED_ZH = '建池服务暂不支持撤资费';
export const LP_WITHDRAWAL_UNSUPPORTED_EN = 'Pool creation does not support a withdrawal fee yet';

/** Matches the live `/api/lp/config` fee tiers: 0.1%, 0.3%, 1%. */
export const FALLBACK_FEE_TIERS: LpFeeTier[] = [
  { id: '10', takerFeePercent: 10, label: '0.1%' },
  { id: '30', takerFeePercent: 30, label: '0.3%' },
  { id: '100', takerFeePercent: 100, label: '1%' },
];

/** Preferred taker fee on the create-pool page. Chain units: 100 = 1%. */
export const DEFAULT_CREATE_FEE_TIER_PERCENT = 100;

/** Pick the create-page default tier. Prefer 1%; otherwise the first listed tier. */
export function defaultCreateFeeTierId(tiers: readonly Pick<LpFeeTier, 'id' | 'takerFeePercent'>[]): string {
  const preferred = tiers.find((tier) => tier.takerFeePercent === DEFAULT_CREATE_FEE_TIER_PERCENT);
  return preferred?.id || tiers[0]?.id || '';
}

/** Keep a still-valid selection; otherwise use the create-page default. */
export function resolveCreateFeeTierId(
  tiers: readonly Pick<LpFeeTier, 'id' | 'takerFeePercent'>[],
  current: string,
): string {
  if (current && tiers.some((tier) => tier.id === current)) return current;
  return defaultCreateFeeTierId(tiers);
}

export const LP_CONFIG_CACHE_KEY = 'bts-trade-lp-config';
export const LP_CONFIG_CACHE_TTL_MS = 10 * 60_000;

let memoryLpConfig: { at: number; cfg: LpConfig } | null = null;

export function fallbackLpConfig(): LpConfig {
  return {
    feeTiers: FALLBACK_FEE_TIERS,
    prices: {},
    createFeeBts: null,
    withdrawalFeeTiers: DEFAULT_WITHDRAWAL_FEE_SHORTCUTS,
    withdrawalFeeMax: DEFAULT_WITHDRAWAL_FEE_MAX,
    withdrawalFeeSupported: true,
  };
}

function readStoredLpConfig(now: number): LpConfig | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LP_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: unknown; cfg?: LpConfig };
    if (typeof parsed?.at !== 'number' || now - parsed.at >= LP_CONFIG_CACHE_TTL_MS) return null;
    if (!parsed.cfg?.feeTiers?.length) return null;
    memoryLpConfig = { at: parsed.at, cfg: parsed.cfg };
    return parsed.cfg;
  } catch {
    return null;
  }
}

export function readCachedLpConfig(now = Date.now()): LpConfig | null {
  if (memoryLpConfig && now - memoryLpConfig.at < LP_CONFIG_CACHE_TTL_MS) return memoryLpConfig.cfg;
  return readStoredLpConfig(now);
}

export function writeCachedLpConfig(cfg: LpConfig, now = Date.now()): void {
  memoryLpConfig = { at: now, cfg };
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LP_CONFIG_CACHE_KEY, JSON.stringify({ at: now, cfg }));
  } catch { /* ignore quota / private mode */ }
}

export function initialLpConfig(): LpConfig {
  return readCachedLpConfig() ?? fallbackLpConfig();
}

export function clearLpConfigCache(): void {
  memoryLpConfig = null;
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LP_CONFIG_CACHE_KEY);
  } catch { /* ignore */ }
}

export interface LpConfig {
  feeTiers: LpFeeTier[];
  prices: Record<string, number>;
  /** Live estimate from the pool service. Null when the service did not send one. */
  createFeeBts: string | null;
  /** Shortcut buttons. Free input is still allowed up to withdrawalFeeMax. */
  withdrawalFeeTiers: LpWithdrawalFeeTier[];
  /** Chain units, percent × 100. */
  withdrawalFeeMax: number;
  /** False only when config explicitly disables withdrawal fees or sets the max to 0. */
  withdrawalFeeSupported: boolean;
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
  /** Chain units, percent × 100. Omit or 0 when the withdrawal fee is off. */
  withdrawal_fee?: number;
}

export interface LpDetailRow {
  label: string;
  value: string;
}

export interface LpAssetLeg {
  symbol: string;
  precision: number;
  amount: string;
}

export interface LpCreateSummary {
  accountName: string;
  assetA: LpAssetLeg | null;
  assetB: LpAssetLeg | null;
  amountAText: string;
  amountBText: string;
  initialPriceText: string;
  feeTierLabel: string;
  withdrawalFeeText: string;
  createFeeBts: string | null;
  transferFeeBts: string | null;
  totalPayBts: string | null;
  shareAmountText: string;
  shareLabel: string;
  /** Formatted locked shares when the service reports a permanent lock. Empty when the field is absent. */
  lockedSharesText: string;
  feeItems: LpFeeItem[];
}

export interface LpPrepareResult {
  transaction: Record<string, unknown>;
  details: Record<string, unknown>;
  feeBts: string | null;
  feeItems: LpFeeItem[];
  detailRows: LpDetailRow[];
  summary: LpCreateSummary;
}

export interface LpSubmitRequest {
  transaction: unknown;
  signatures: string[];
}

export type LpErrorKind = 'unavailable' | 'exists' | 'changed' | 'expired' | 'reprepare' | 'submit_timeout' | 'duplicate' | 'client';

export interface LpError extends BiError {
  code?: string;
  status?: number;
  kind: LpErrorKind;
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

const CODE_MESSAGES: Record<string, { zh: string; en: string; kind: LpErrorKind }> = {
  invalid_request: { zh: '建池请求无效，请检查后重试', en: 'The pool creation request is invalid. Check it and try again.', kind: 'client' },
  invalid_json: { zh: '建池请求格式无效', en: 'The pool creation request format is invalid.', kind: 'client' },
  invalid_amount: { zh: '注入金额无效或超出上限', en: 'The deposit amount is invalid or above the limit.', kind: 'client' },
  amount_too_small: { zh: '注入数量太少，请增加数量', en: 'The deposit is too small. Increase the amount.', kind: 'client' },
  invalid_asset: { zh: '资产参数无效', en: 'The asset parameter is invalid.', kind: 'client' },
  asset_not_found: { zh: '资产不存在', en: 'The asset was not found.', kind: 'client' },
  account_not_found: { zh: '用户账户不存在', en: 'The account was not found.', kind: 'client' },
  invalid_fee_tier: { zh: '费率档位无效', en: 'The fee tier is invalid.', kind: 'client' },
  invalid_withdrawal_fee: { zh: '撤资费无效', en: 'The withdrawal fee is invalid.', kind: 'client' },
  asset_not_authorized: { zh: '该资产未授权用于建池', en: 'This asset is not authorized for pool creation', kind: 'client' },
  insufficient_balance: { zh: '余额不足，无法完成建池。请确认余额足够支付建池费、注入金额和转账手续费', en: 'Not enough balance to create this pool. Make sure the balance covers the creation fee, deposit, and transfer fees.', kind: 'client' },
  invalid_tx: { zh: '交易结构不符合建池流程', en: 'The transaction does not match the pool creation flow.', kind: 'client' },
  tx_tampered: { zh: '交易内容被改动，请重新生成交易', en: 'The transaction was changed. Generate a new one.', kind: 'client' },
  invalid_signature: { zh: '用户签名无效或不满足权限', en: 'The signature is missing, invalid, or does not meet the authority.', kind: 'client' },
  tx_expired: { zh: LP_EXPIRED_ZH, en: LP_EXPIRED_EN, kind: 'expired' },
  create_price_mismatch: { zh: LP_PRICE_CHANGED_ZH, en: LP_PRICE_CHANGED_EN, kind: 'reprepare' },
  missing_transaction: { zh: '提交时缺少交易', en: 'The submission is missing a transaction.', kind: 'client' },
  verified_pool_exists: { zh: LP_POOL_EXISTS_ZH, en: LP_POOL_EXISTS_EN, kind: 'exists' },
  share_symbol_changed: { zh: LP_CHANGED_ZH, en: LP_CHANGED_EN, kind: 'changed' },
  object_id_changed: { zh: LP_CHANGED_ZH, en: LP_CHANGED_EN, kind: 'changed' },
  duplicate_submit: { zh: LP_DUPLICATE_SUBMIT_ZH, en: LP_DUPLICATE_SUBMIT_EN, kind: 'duplicate' },
  conflict: { zh: '建池请求发生冲突，请稍后重试', en: 'The pool creation request conflicted. Try again later.', kind: 'client' },
  not_found: { zh: '建池接口不存在', en: 'The pool creation endpoint was not found.', kind: 'client' },
  payload_too_large: { zh: '建池请求过大', en: 'The pool creation request is too large.', kind: 'client' },
  rate_limited: { zh: '请求过于频繁，请稍后再试', en: 'Too many requests. Try again shortly.', kind: 'client' },
  broadcast_rejected: { zh: '链上拒绝了这笔建池交易', en: 'The chain rejected this pool transaction.', kind: 'client' },
  broadcast_timeout: { zh: LP_SUBMIT_MAYBE_ZH, en: LP_SUBMIT_MAYBE_EN, kind: 'submit_timeout' },
  create_price_exceeds_max: { zh: LP_PRICE_HIGH_ZH, en: LP_PRICE_HIGH_EN, kind: 'client' },
  service_unavailable: { zh: LP_UNAVAILABLE_ZH, en: LP_UNAVAILABLE_EN, kind: 'unavailable' },
  internal_error: { zh: '建池服务内部错误，请稍后重试', en: 'The pool service had an internal error. Try again later.', kind: 'client' },
};

const FACTORY_FEE_LABELS: { key: string; zh: string }[] = [
  { key: 'asset_create', zh: '创建份额资产' },
  { key: 'asset_claim_pool', zh: '提取手续费池' },
  { key: 'liquidity_pool_create', zh: '创建流动池' },
  { key: 'liquidity_pool_deposit', zh: '首笔注资' },
  { key: 'share_transfer', zh: '转出份额' },
  { key: 'share_lock_transfer', zh: '锁定最小流动性' },
  { key: 'asset_update_issuer', zh: '移交发行人' },
];

const TRANSFER_FEE_KEYS = [
  'user_transfer_fees', 'userTransferFees', 'user_transfer_fee', 'userTransferFee',
  'transfer_fees', 'transferFees', 'transfer_fee', 'transferFee',
  'user_network_fee', 'userNetworkFee',
];

const TOTAL_PAY_KEYS = [
  'user_bts_total', 'userBtsTotal',
  'user_total_bts', 'userTotalBts', 'user_total', 'userTotal',
  'total_pay_bts', 'totalPayBts', 'total_payment', 'totalPayment',
  'user_pay_bts', 'userPayBts', 'total_bts', 'totalBts',
];

function lpError(zh: string, en: string, kind: LpErrorKind, extra?: { code?: string; status?: number }): LpError {
  const e = biError(zh, en) as LpError;
  e.kind = kind;
  if (extra?.code) e.code = extra.code;
  if (extra?.status != null) e.status = extra.status;
  return e;
}

function unavailable(status?: number): LpError {
  return lpError(LP_UNAVAILABLE_ZH, LP_UNAVAILABLE_EN, 'unavailable', status != null ? { status } : undefined);
}

function duplicatePool(status?: number, code?: string): LpError {
  return lpError(LP_POOL_EXISTS_ZH, LP_POOL_EXISTS_EN, 'exists', { status, code });
}

export function isLpError(e: unknown): e is LpError {
  return !!e && typeof e === 'object' && 'kind' in e && typeof (e as LpError).kind === 'string';
}

export function duplicatePoolPayload(raw: unknown): boolean {
  const rec = asRecord(raw);
  if (rec && String(rec.code ?? '') === 'verified_pool_exists') return true;
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  return /该流动池已存在|流动池已存在|pool already exists|already exists.*pool|duplicate pool|pool.*duplicate/i.test(text);
}

export function lpChangedPayload(raw: unknown, status?: number): boolean {
  const rec = asRecord(raw);
  const code = rec ? String(rec.code ?? '') : '';
  if (code === 'share_symbol_changed' || code === 'object_id_changed') return true;
  const text = rec && typeof rec.error === 'string' ? rec.error : (typeof raw === 'string' ? raw : '');
  return status === 409 && /已变化/.test(text);
}

export function lpExpiredPayload(raw: unknown): boolean {
  const rec = asRecord(raw);
  if (rec && String(rec.code ?? '') === 'tx_expired') return true;
  const text = rec && typeof rec.error === 'string' ? rec.error : (typeof raw === 'string' ? raw : '');
  return /交易已过期|交易过期|tx expired|transaction expired/i.test(text);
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

function parseWithdrawalUnits(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (Number.isInteger(raw) && raw >= 0 && raw <= 10_000) return raw;
    if (raw > 0 && raw <= 100) {
      const n = Math.round(raw * 100);
      return n >= 0 && n <= 10_000 ? n : null;
    }
  }
  if (typeof raw === 'string' && raw.trim()) {
    const t = raw.trim().replace(/%$/, '');
    if (/^\d+$/.test(t) && Number(t) >= 0 && Number(t) <= 10_000) return Number(t);
    if (/^\d+(\.\d{1,2})?$/.test(t)) {
      const [i, f = ''] = t.split('.');
      const n = Number(i) * 100 + Number((f + '00').slice(0, 2));
      return n >= 0 && n <= 10_000 ? n : null;
    }
  }
  return null;
}

function parseWithdrawalTier(raw: unknown, index: number): LpWithdrawalFeeTier | null {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const hundredths = parseWithdrawalUnits(raw);
    if (hundredths == null || hundredths === 0) return null;
    return { id: String(raw), withdrawalFeePercent: hundredths, label: feeLabel(hundredths) };
  }
  const o = asRecord(raw);
  if (!o) return null;
  const chainUnits = o.withdrawal_fee_percent ?? o.withdrawalFeePercent ?? o.withdrawal_fee ?? o.withdrawalFee ?? o.fee_hundredths;
  const hundredths = chainUnits != null && chainUnits !== ''
    ? parseWithdrawalUnits(chainUnits)
    : parseHundredths(o.fee ?? o.percent ?? o.value ?? o.label);
  if (hundredths == null || hundredths === 0) return null;
  const id = String(o.id ?? o.withdrawal_fee ?? o.tier ?? o.name ?? hundredths);
  const label = typeof o.label === 'string' && o.label.trim() ? o.label.trim() : feeLabel(hundredths);
  return { id: id || String(index), withdrawalFeePercent: hundredths, label };
}

const WITHDRAWAL_TIER_KEYS = [
  'withdrawal_fee_tiers', 'withdrawalFeeTiers', 'withdrawal_fees', 'withdrawalFees',
  'withdrawal_fee_options', 'withdrawalFeeOptions',
];

function withdrawalTierSource(o: Record<string, unknown>): { present: boolean; value: unknown } {
  for (const key of WITHDRAWAL_TIER_KEYS) {
    if (key in o) return { present: true, value: o[key] };
  }
  return { present: false, value: undefined };
}

function parseWithdrawalFeeMax(o: Record<string, unknown>): number | null {
  const raw = o.withdrawal_fee_max ?? o.withdrawalFeeMax;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > DEFAULT_WITHDRAWAL_FEE_MAX) return null;
  return n;
}

export function parseWithdrawalFeeTiers(raw: unknown): { tiers: LpWithdrawalFeeTier[]; supported: boolean; max: number } {
  const o = asRecord(raw);
  if (!o) return { tiers: DEFAULT_WITHDRAWAL_FEE_SHORTCUTS, supported: true, max: DEFAULT_WITHDRAWAL_FEE_MAX };
  const max = parseWithdrawalFeeMax(o) ?? DEFAULT_WITHDRAWAL_FEE_MAX;
  if (o.withdrawal_fee_supported === false || o.withdrawalFeeSupported === false || max === 0) {
    return { tiers: [], supported: false, max: 0 };
  }
  const src = withdrawalTierSource(o);
  const listed = src.present && Array.isArray(src.value)
    ? src.value.map(parseWithdrawalTier).filter((x): x is LpWithdrawalFeeTier => !!x)
    : DEFAULT_WITHDRAWAL_FEE_SHORTCUTS;
  const tiers = (listed.length ? listed : DEFAULT_WITHDRAWAL_FEE_SHORTCUTS).filter((t) => t.withdrawalFeePercent <= max);
  return { tiers, supported: true, max };
}

/** Parse a create-page withdrawal fee. Empty or invalid text returns null. Chain units, percent × 100. */
export function parseCreateWithdrawalFee(raw: string, max = DEFAULT_WITHDRAWAL_FEE_MAX): number | null {
  const t = String(raw ?? '').trim().replace(/%$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [i, f = ''] = t.split('.');
  const n = Number(i) * 100 + Number((f + '00').slice(0, 2));
  if (!Number.isInteger(n) || n < 1 || n > max) return null;
  return n;
}

export function formatWithdrawalFeeInput(units: number): string {
  if (!Number.isInteger(units) || units < 0) return '';
  const whole = Math.floor(units / 100);
  const frac = units % 100;
  if (frac === 0) return String(whole);
  if (frac % 10 === 0) return `${whole}.${frac / 10}`;
  return `${whole}.${String(frac).padStart(2, '0')}`;
}

export function isHighWithdrawalFee(units: number): boolean {
  return Number.isInteger(units) && units > HIGH_WITHDRAWAL_FEE_UNITS;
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

function looksLikeAccountId(text: string): boolean {
  return /^1\.2\.\d+$/.test(text.trim());
}

export function parseMinUnits(raw: unknown): bigint | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'bigint') return raw >= 0n ? raw : null;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && Number.isSafeInteger(raw)) return BigInt(raw);
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return BigInt(raw.trim());
  const o = asRecord(raw);
  if (!o) return null;
  return parseMinUnits(o.amount ?? o.value ?? o.bts ?? o.satoshi);
}

export function btsFromMinUnits(raw: unknown): string | null {
  const n = parseMinUnits(raw);
  if (n == null) return null;
  return plainAmount(n, BTS_PRECISION);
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

function parseFeeBtsField(raw: unknown, minUnits: boolean): string | null {
  if (raw == null || raw === '') return null;
  if (minUnits) {
    const fromMin = btsFromMinUnits(raw);
    if (fromMin != null) return fromMin;
  }
  if (typeof raw === 'string' && raw.includes('.')) return parseBtsAmount(raw);
  if (minUnits) return null;
  return parseBtsAmount(raw);
}

function firstFeeBts(src: Record<string, unknown> | null, keys: string[], minUnits: boolean): string | null {
  if (!src) return null;
  for (const key of keys) {
    if (!(key in src)) continue;
    const parsed = parseFeeBtsField(src[key], minUnits);
    if (parsed != null) return parsed;
  }
  return null;
}

export function formatLpFeeBts(raw: string): string {
  const cleaned = String(raw).replace(/,/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return raw;
  const [i, f] = cleaned.split('.');
  const intFmt = (i ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return f != null ? `${intFmt}.${f}` : intFmt;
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

function parseAssetLeg(raw: unknown): LpAssetLeg | null {
  const o = asRecord(raw);
  if (!o) return null;
  const symbol = typeof o.symbol === 'string' ? o.symbol.trim() : '';
  const precision = Number(o.precision);
  const amount = parseMinUnits(o.amount);
  if (!symbol || hidesInternal(symbol) || !Number.isInteger(precision) || precision < 0 || precision > 18 || amount == null) return null;
  return { symbol, precision, amount: amount.toString() };
}

function formatLeg(leg: LpAssetLeg | null): string {
  if (!leg) return '';
  return `${formatAmount(BigInt(leg.amount), leg.precision)} ${leg.symbol}`;
}

function initialPriceText(a: LpAssetLeg | null, b: LpAssetLeg | null): string {
  if (!a || !b) return '';
  const amountA = BigInt(a.amount);
  const amountB = BigInt(b.amount);
  if (amountA <= 0n) return '';
  const scale = 8;
  const num = amountB * 10n ** BigInt(a.precision) * 10n ** BigInt(scale);
  const den = amountA * 10n ** BigInt(b.precision);
  if (den <= 0n) return '';
  const raw = num / den;
  const text = plainAmount(raw, scale);
  return `1 ${a.symbol} = ${text} ${b.symbol}`;
}

function factoryFeeItems(raw: unknown, serviceFee?: unknown): LpFeeItem[] {
  const o = asRecord(raw);
  const listed = o ? FACTORY_FEE_LABELS.flatMap((item) => {
    const amountBts = btsFromMinUnits(o[item.key]);
    if (amountBts == null) return [];
    return [{ label: item.zh, amountBts }];
  }) : [];
  const fee = parseMinUnits(serviceFee);
  if (fee != null && fee > 0n) listed.push({ label: '服务费', amountBts: plainAmount(fee, BTS_PRECISION) });
  return listed;
}

function pickNamedAmount(src: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (src[key] != null && src[key] !== '') return src[key];
  }
  return null;
}

function parseUserTransferFeeBts(details: Record<string, unknown>): string | null {
  const direct = pickNamedAmount(details, TRANSFER_FEE_KEYS);
  if (direct != null) {
    const asMin = btsFromMinUnits(direct);
    if (asMin != null && (typeof direct !== 'string' || !direct.includes('.'))) return asMin;
    const asBts = parseBtsAmount(direct);
    if (asBts != null) return asBts;
  }
  const factory = asRecord(details.factory_fees);
  const one = factory ? parseMinUnits(factory.share_transfer) : null;
  if (one != null && one > 0n) return plainAmount(one * 3n, BTS_PRECISION);
  return null;
}

function parseTotalPayBts(details: Record<string, unknown>, createFeeBts: string | null, transferFeeBts: string | null): string | null {
  const direct = pickNamedAmount(details, TOTAL_PAY_KEYS);
  if (direct != null) {
    const asMin = typeof direct === 'string' && direct.includes('.') ? null : btsFromMinUnits(direct);
    if (asMin != null) return asMin;
    const asBts = parseBtsAmount(direct);
    if (asBts != null) return asBts;
  }
  if (createFeeBts && transferFeeBts) {
    const total = btsDecimalToMin(createFeeBts) + btsDecimalToMin(transferFeeBts);
    return plainAmount(total, BTS_PRECISION);
  }
  return createFeeBts;
}

function btsDecimalToMin(raw: string): bigint {
  const s = raw.replace(/,/g, '');
  const [i, f = ''] = s.split('.');
  return BigInt((i || '0') + (f + '00000').slice(0, BTS_PRECISION));
}

function withdrawalFeeUnits(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (Number.isInteger(raw) && raw >= 0 && raw <= 10_000) return raw;
    if (raw > 0 && raw <= 100) return Math.round(raw * 100);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = parseWithdrawalUnits(raw);
    if (parsed != null) return parsed;
  }
  return null;
}

function withdrawalFeeText(raw: unknown): string {
  const n = withdrawalFeeUnits(raw);
  if (n == null || n === 0) return '0';
  return feeLabel(n);
}

function detailWithdrawalFee(details: Record<string, unknown>): unknown {
  if ('withdrawal_fee' in details) return details.withdrawal_fee;
  if ('withdrawalFee' in details) return details.withdrawalFee;
  return details.withdrawal_fee_percent ?? details.withdrawalFeePercent ?? 0;
}

function feeTierLabel(raw: unknown): string {
  const o = asRecord(raw);
  if (o && typeof o.label === 'string' && o.label.trim()) return o.label.trim();
  const tier = parseTier(raw, 0);
  return tier?.label ?? '';
}

export function parseLpCreateSummary(detailsRaw: unknown, feeBts: string | null): LpCreateSummary {
  const details = asRecord(detailsRaw) ?? {};
  const accountNameRaw = typeof details.account_name === 'string' ? details.account_name.trim()
    : typeof details.accountName === 'string' ? details.accountName.trim() : '';
  const accountName = accountNameRaw && !looksLikeAccountId(accountNameRaw) && !hidesInternal(accountNameRaw) ? accountNameRaw : '';
  const assetA = parseAssetLeg(details.asset_a ?? details.assetA);
  const assetB = parseAssetLeg(details.asset_b ?? details.assetB);
  const createFeeBts = feeBts
    ?? firstFeeBts(details, ['create_price', 'createPrice', 'factory_fee_total', 'factoryFeeTotal'], true)
    ?? firstFeeBts(details, ['create_fee_bts', 'fee_bts', 'fee'], false);
  const transferFeeBts = parseUserTransferFeeBts(details);
  const totalPayBts = parseTotalPayBts(details, createFeeBts, transferFeeBts);
  const sharePrecision = Number(details.share_precision ?? details.sharePrecision);
  const lockedShares = parseMinUnits(details.locked_shares ?? details.lockedShares);
  const shareTotal = parseMinUnits(details.share_amount_total ?? details.shareAmountTotal);
  const shareReceived = parseMinUnits(details.share_amount ?? details.shareAmount);
  const shareAmount = shareReceived
    ?? (shareTotal != null && lockedShares != null && shareTotal >= lockedShares ? shareTotal - lockedShares : shareTotal);
  const shareAmountText = shareAmount != null && Number.isInteger(sharePrecision) && sharePrecision >= 0
    ? formatAmount(shareAmount, sharePrecision)
    : '';
  const lockedSharesText = lockedShares != null && lockedShares > 0n && Number.isInteger(sharePrecision) && sharePrecision >= 0
    ? formatAmount(lockedShares, sharePrecision)
    : '';
  const feeItems = factoryFeeItems(details.factory_fees ?? details.factoryFees, details.service_fee ?? details.serviceFee);
  return {
    accountName,
    assetA,
    assetB,
    amountAText: formatLeg(assetA),
    amountBText: formatLeg(assetB),
    initialPriceText: initialPriceText(assetA, assetB),
    feeTierLabel: feeTierLabel(details.fee_tier ?? details.feeTier),
    withdrawalFeeText: withdrawalFeeText(detailWithdrawalFee(details)),
    createFeeBts,
    transferFeeBts,
    totalPayBts,
    shareAmountText,
    shareLabel: 'LPTOKEN',
    lockedSharesText,
    feeItems,
  };
}

function summaryRows(summary: LpCreateSummary): LpDetailRow[] {
  const rows: LpDetailRow[] = [];
  const push = (label: string, value: string) => { if (value) rows.push({ label, value }); };
  push('建池账户', summary.accountName);
  push('注入资产 A', summary.amountAText);
  push('注入资产 B', summary.amountBText);
  push('初始价格', summary.initialPriceText);
  push('费率档位', summary.feeTierLabel);
  push('撤资费', summary.withdrawalFeeText);
  if (summary.createFeeBts) push('建池费', `${formatLpFeeBts(summary.createFeeBts)} BTS`);
  if (summary.transferFeeBts) push('转账手续费', `${formatLpFeeBts(summary.transferFeeBts)} BTS`);
  if (summary.totalPayBts) push('需准备 BTS 合计', `${formatLpFeeBts(summary.totalPayBts)} BTS`);
  if (summary.shareAmountText) push('将获得', `${summary.shareAmountText} ${summary.shareLabel}`);
  if (summary.lockedSharesText) push('永久锁定', `${summary.lockedSharesText} ${summary.shareLabel}`);
  return rows;
}

export function parseLpConfig(raw: unknown): LpConfig {
  const o = asRecord(raw);
  if (!o) throw unavailable();
  if (o.available === false) throw unavailable();
  const tierSrc = o.fee_tiers ?? o.feeTiers ?? o.tiers ?? o.fees;
  if (!Array.isArray(tierSrc) || !tierSrc.length) throw unavailable();
  const feeTiers = tierSrc.map(parseTier).filter((x): x is LpFeeTier => !!x);
  if (!feeTiers.length) throw unavailable();
  const prices = parsePrices(o.prices ?? o.asset_prices ?? o.assetPrices);
  const createFeeBts = firstFeeBts(o, ['create_price', 'createPrice', 'factory_fee_total', 'factoryFeeTotal'], true)
    ?? firstFeeBts(o, [
      'create_fee_bts', 'createFeeBts', 'estimated_fee_bts', 'estimatedFeeBts',
      'estimated_create_fee_bts', 'create_fee', 'fee_bts', 'fee_estimate', 'feeEstimate',
    ], false);
  const withdrawal = parseWithdrawalFeeTiers(o);
  return {
    feeTiers, prices, createFeeBts,
    withdrawalFeeTiers: withdrawal.tiers,
    withdrawalFeeMax: withdrawal.max,
    withdrawalFeeSupported: withdrawal.supported,
  };
}

export function parseLpPrepare(raw: unknown): LpPrepareResult {
  const o = asRecord(raw);
  if (!o) throw biError('建池服务没有返回可签名的交易', 'The pool service did not return a signable transaction');
  const tx = asRecord(o.transaction ?? o.unsigned_transaction ?? o.unsignedTransaction ?? o.tx);
  if (!tx || !Array.isArray(tx.operations) || tx.operations.length < 1) {
    throw biError('建池服务没有返回可签名的交易', 'The pool service did not return a signable transaction');
  }
  const details = asRecord(o.details ?? o.summary ?? o.preview) ?? {};
  const feeBts = firstFeeBts(details, ['create_price', 'createPrice', 'factory_fee_total', 'factoryFeeTotal'], true)
    ?? firstFeeBts(o, ['create_price', 'createPrice', 'factory_fee_total', 'factoryFeeTotal'], true)
    ?? firstFeeBts(details, ['create_fee_bts', 'fee_bts', 'actual_fee_bts', 'actualFeeBts', 'fee', 'total_fee', 'totalFee'], false)
    ?? firstFeeBts(o, ['create_fee_bts', 'fee_bts', 'actual_fee_bts', 'actualFeeBts', 'fee'], false);
  const summary = parseLpCreateSummary(details, feeBts);
  const feeItems = summary.feeItems.length
    ? summary.feeItems
    : parseLegacyFeeItems(details.items ?? details.fees ?? details.breakdown ?? details.fee_items ?? o.items ?? o.fees ?? o.breakdown);
  const detailRows = summaryRows(summary);
  return { transaction: tx, details, feeBts: feeBts ?? summary.createFeeBts, feeItems, detailRows, summary };
}

function parseLegacyFeeItems(raw: unknown): LpFeeItem[] {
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
  return [];
}

export interface LpSubmitResult {
  txid: string;
  /** Pool id or share-asset id from the service. Used only to open the created pool; never shown. */
  pool: string | null;
}

function parseCreatedPoolRef(raw: unknown): string | null {
  if (typeof raw === 'string' && /^1\.(?:3|19)\.\d+$/.test(raw.trim())) return raw.trim();
  const o = asRecord(raw);
  if (!o) return null;
  for (const key of ['id', 'pool_id', 'poolId', 'share_asset', 'shareAsset', 'share_asset_id', 'shareAssetId']) {
    const hit = parseCreatedPoolRef(o[key]);
    if (hit) return hit;
  }
  return null;
}

export function parseLpSubmit(raw: unknown): string {
  return parseLpSubmitResult(raw).txid;
}

export function parseLpSubmitResult(raw: unknown): LpSubmitResult {
  const o = asRecord(raw);
  const id = o ? (o.txid ?? o.transaction_id ?? o.transactionId ?? o.id) : raw;
  if (typeof id !== 'string' || !/^[0-9a-f]{40}$/i.test(id)) {
    throw biError('建池服务没有返回交易编号', 'The pool service did not return a transaction id');
  }
  const pool = o ? (parseCreatedPoolRef(o.pool) ?? parseCreatedPoolRef(o.pool_id) ?? parseCreatedPoolRef(o.share_asset_id) ?? parseCreatedPoolRef(o.share_asset)) : null;
  return { txid: id.toLowerCase(), pool };
}

function timeoutFor(path: string): number {
  if (path === '/api/lp/prepare') return LP_PREPARE_TIMEOUT_MS;
  if (path === '/api/lp/submit') return LP_SUBMIT_TIMEOUT_MS;
  return LP_CONFIG_TIMEOUT_MS;
}

function isAbortError(e: unknown): boolean {
  return !!e && typeof e === 'object' && ((e as { name?: string }).name === 'AbortError' || /aborted|timeout|timed out/i.test(String((e as Error).message ?? '')));
}

export function mapLpHttpError(path: string, status: number, data: unknown): LpError {
  const rec = asRecord(data);
  const code = rec && typeof rec.code === 'string' ? rec.code.trim() : '';
  const server = rec && typeof rec.error === 'string' ? rec.error.trim() : '';
  if (code === 'broadcast_rejected') {
    const text = server || CODE_MESSAGES.broadcast_rejected!.zh;
    return lpError(text, text, 'client', { status, code });
  }
  const mapped = code ? CODE_MESSAGES[code] : undefined;
  if (mapped) return lpError(mapped.zh, mapped.en, mapped.kind, { status, code });
  if (duplicatePoolPayload(data) || code === 'verified_pool_exists') {
    return duplicatePool(status, 'verified_pool_exists');
  }
  if (lpChangedPayload(data, status)) {
    const changed = code || (status === 409 ? 'object_id_changed' : '');
    return lpError(LP_CHANGED_ZH, LP_CHANGED_EN, 'changed', { status, code: changed || undefined });
  }
  if (lpExpiredPayload(data)) {
    return lpError(LP_EXPIRED_ZH, LP_EXPIRED_EN, 'expired', { status, code: 'tx_expired' });
  }
  if (status === 503) return unavailable(status);
  if (status >= 400 && status < 500 && server) {
    return lpError(server, server, 'client', { status, code: code || undefined });
  }
  if (server && /[\u4e00-\u9fff]/.test(server)) {
    return lpError(server, server, status >= 500 ? 'unavailable' : 'client', { status, code: code || undefined });
  }
  return unavailable(status);
}

async function lpRequest(path: string, init: { method: 'GET' | 'POST'; body?: unknown }, fetchImpl?: FetchLike): Promise<unknown> {
  const fetchFn = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  if (!fetchFn) throw unavailable();
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutFor(path)) : null;
  try {
    const res = await fetchFn(`${LP_API_ORIGIN}${path}`, {
      method: init.method,
      headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctrl?.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (path === '/api/lp/prepare' && duplicatePoolPayload(data) && !asRecord(data)?.transaction) throw duplicatePool(res.status, 'verified_pool_exists');
    if (!res.ok) throw mapLpHttpError(path, res.status, data);
    if (path === '/api/lp/prepare' && duplicatePoolPayload(data) && !asRecord(data)?.transaction) throw duplicatePool(res.status);
    return data;
  } catch (e) {
    if (isLpError(e) || (e && typeof e === 'object' && 'en' in e)) throw e;
    if (isAbortError(e)) {
      if (path === '/api/lp/submit') return Promise.reject(lpError(LP_SUBMIT_MAYBE_ZH, LP_SUBMIT_MAYBE_EN, 'submit_timeout'));
      throw unavailable();
    }
    throw unavailable();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchLpConfig(fetchImpl?: FetchLike): Promise<LpConfig> {
  const cfg = parseLpConfig(await lpRequest('/api/lp/config', { method: 'GET' }, fetchImpl));
  writeCachedLpConfig(cfg);
  return cfg;
}

export async function prepareLpCreate(body: LpPrepareRequest, fetchImpl?: FetchLike): Promise<LpPrepareResult> {
  return parseLpPrepare(await lpRequest('/api/lp/prepare', { method: 'POST', body }, fetchImpl));
}

export async function submitLpCreate(body: LpSubmitRequest, fetchImpl?: FetchLike): Promise<LpSubmitResult> {
  return parseLpSubmitResult(await lpRequest('/api/lp/submit', { method: 'POST', body }, fetchImpl));
}

export function lpUnavailableMessage(t: (zh: string, en: string) => string): string {
  return t(LP_UNAVAILABLE_ZH, LP_UNAVAILABLE_EN);
}
