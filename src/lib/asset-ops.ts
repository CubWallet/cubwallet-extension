/**
 * Builders and validation for issuer asset operations (UIA and optional MPA).
 * Amounts are integer satoshis. Permissions may only lose bits on update.
 */
import { errorEnOf } from './error-en';
import { OPS_BY_NAME, type Operation } from './ops';
import { flagNames } from './asset-info';

export const CORE_ASSET = '1.3.0';
/** Placeholder the chain expects as the new asset in asset_create's core exchange rate. */
export const NEW_ASSET_PLACEHOLDER = '1.3.1';
export const MAX_ASSET_PRECISION = 12;
export const MAX_SHARE_SUPPLY = 1_000_000_000_000_000n; // 10^15
export const GRAPHENE_100_PERCENT = 10_000;
/** BitShares `GRAPHENE_MIN_ASSET_SYMBOL_LENGTH`. */
export const MIN_SYMBOL_LENGTH = 3;
export const MAX_SYMBOL_LENGTH = 16;

/** Error whose `.message` stays Chinese (existing tests) and `.en` is the English UI string. */
export class AssetInputError extends Error {
  readonly en: string;
  constructor(zh: string, en: string) {
    super(zh);
    this.name = 'AssetInputError';
    this.en = en;
  }
}
function fail(zh: string, en: string): never {
  throw new AssetInputError(zh, en);
}
export function assetErrorText(err: unknown, lang: 'zh' | 'en'): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (lang !== 'en') return msg;
  if (err instanceof AssetInputError) return err.en;
  const extra = err as { en?: string };
  return extra.en || errorEnOf(msg) || msg;
}

/** UIA permission bits. Force-settle / global-settle / feed bits require a bitasset. */
export const UIA_PERMISSION_MASK = 0x01 | 0x02 | 0x04 | 0x08 | 0x40;
export const MPA_PERMISSION_EXTRA = 0x10 | 0x20 | 0x80 | 0x100;
export const ALL_PERMISSION_MASK = UIA_PERMISSION_MASK | MPA_PERMISSION_EXTRA;

export interface AssetAmt { amount: string; asset_id: string }
export interface Price { base: AssetAmt; quote: AssetAmt }

export interface AssetOptionsInput {
  maxSupply: bigint;
  marketFeePercent: number;
  maxMarketFee: bigint;
  issuerPermissions: number;
  flags: number;
  coreExchangeRate: Price;
  description: string;
  rewardPercent?: number;
  takerFeePercent?: number;
  /** When omitted, create/update writes empty lists. Pass the current chain lists to keep them. */
  whitelistAuthorities?: string[];
  blacklistAuthorities?: string[];
  whitelistMarkets?: string[];
  blacklistMarkets?: string[];
  /** Extra option extensions already on chain, kept unless reward/taker fees are set. */
  extensions?: Record<string, unknown>;
}

export interface BitassetOptionsInput {
  feedLifetimeSec: number;
  minimumFeeds: number;
  forceSettlementDelaySec: number;
  forceSettlementOffsetPercent: number;
  maximumForceSettlementVolume: number;
  shortBackingAsset: string;
  maintenanceCollateralRatio?: number;
  maximumShortSqueezeRatio?: number;
  initialCollateralRatio?: number;
  marginCallFeeRatio?: number;
  forceSettleFeePercent?: number;
  blackSwanResponseMethod?: number;
}

const FEE = { amount: 0, asset_id: CORE_ASSET };

const KIND_EN: Record<string, string> = {
  '发行': 'issuer', '接收': 'recipient', '销毁': 'burn', '注资': 'funding',
  '喂价': 'feed', '喂价人': 'feed producer', '新发行': 'new issuer', '提取': 'claim',
};
function kindEn(kind: string): string {
  return kind ? (KIND_EN[kind] ?? kind) : '';
}
function idOk(id: string, kind: string): void {
  const en = kindEn(kind);
  if (!/^1\.2\.\d+$/.test(id)) fail(`${kind}账户 ID 无效`, en ? `Invalid ${en} account id` : 'Invalid account id');
}
function assetOk(id: string, kind: string): void {
  const en = kindEn(kind);
  if (!/^1\.3\.\d+$/.test(id)) fail(`${kind}资产 ID 无效`, en ? `Invalid ${en} asset id` : 'Invalid asset id');
}

export function validateSymbol(raw: string): string {
  const symbol = String(raw ?? '').trim().toUpperCase();
  const dots = symbol.split('.').length - 1;
  const ok = symbol.length >= MIN_SYMBOL_LENGTH && symbol.length <= MAX_SYMBOL_LENGTH
    && /^[A-Z][A-Z0-9.]*[A-Z0-9]$/.test(symbol)
    && dots <= 1;
  if (!ok) {
    fail(
      '资产符号须为 3–16 位:以大写字母开头,以字母或数字结尾,只能包含大写字母、数字和最多一个点',
      'Asset symbol must be 3–16 characters: start with a letter, end with a letter or digit, and contain only A–Z, 0–9 and at most one dot',
    );
  }
  return symbol;
}

export function validatePrecision(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > MAX_ASSET_PRECISION) fail(`精度须在 0–${MAX_ASSET_PRECISION} 之间`, `Precision must be 0–${MAX_ASSET_PRECISION}`);
  return n;
}

export function validateMaxSupply(raw: bigint): bigint {
  if (raw <= 0n) fail('最大供应量必须大于 0', 'Max supply must be greater than 0');
  if (raw > MAX_SHARE_SUPPLY) fail('最大供应量不能超过 10^15(链上整数上限)', 'Max supply cannot exceed 10^15 (the chain integer limit)');
  return raw;
}

export function validateMarketFee(percentHundredths: number, maxFee: bigint): void {
  if (!Number.isInteger(percentHundredths) || percentHundredths < 0 || percentHundredths > GRAPHENE_100_PERCENT) {
    fail('市场手续费须在 0–100% 之间', 'Market fee must be between 0% and 100%');
  }
  if (maxFee < 0n || maxFee > MAX_SHARE_SUPPLY) fail('市场手续费上限无效', 'Market fee cap is invalid');
}

function bitList(mask: number, lang: 'zh' | 'en'): string {
  const names = flagNames(mask);
  if (!names.length) return lang === 'en' ? 'unknown bits' : '未知标志';
  return names.map((n) => (lang === 'en' ? n.en : n.zh)).join(', ');
}

/**
 * Chain rule (`asset_options::validate`): flags must be a subset of the *new*
 * issuer_permissions. Keeping a historical flag whose permission was already
 * removed is still rejected. Permissions themselves cannot gain bits
 * (`asset_update_evaluator`).
 */
export function validatePermissions(perms: number, flags: number, mpa: boolean, previousFlags?: number): void {
  if (!Number.isInteger(perms) || perms < 0 || !Number.isInteger(flags) || flags < 0) fail('权限或标志无效', 'Permissions or flags are invalid');
  if ((perms & ~ALL_PERMISSION_MASK) !== 0 || (flags & ~ALL_PERMISSION_MASK) !== 0) fail('包含未知的权限位', 'Unknown permission bits');
  const illegal = flags & ~perms & ALL_PERMISSION_MASK;
  if (illegal) {
    const zhBits = bitList(illegal, 'zh');
    const enBits = bitList(illegal, 'en');
    const unchanged = previousFlags != null && flags === previousFlags;
    if (unchanged) {
      fail(
        `链上要求标志必须是本次提交的发行人权限的子集。这些标志对应的权限已经不在,保持原样会被拒绝:${zhBits}。请先取消这些标志,再修改其它参数。`,
        `The chain requires flags to be a subset of the issuer permissions in this update. These flags no longer have that permission, so leaving them unchanged would be rejected: ${enBits}. Turn those flags off before changing anything else.`,
      );
    }
    fail(`标志必须是权限的子集:${zhBits}`, `Flags must be a subset of permissions: ${enBits}`);
  }
  if (!mpa && (perms & MPA_PERMISSION_EXTRA) !== 0) fail('用户发行资产不能开启清算或喂价权限;请改为智能资产', 'A user-issued asset cannot enable settlement or feed permissions; create a smartcoin instead');
  if ((perms & 0x80) !== 0 && (perms & 0x100) !== 0) fail('不能同时开启见证人喂价和理事会喂价', 'Witness-fed and committee-fed cannot both be enabled');
}

/** New permission bits must be a subset of the current ones (bits can only be removed). */
export function assertPermissionsRemovedOnly(previous: number, next: number): void {
  if ((previous & next) !== next) fail('发行人权限只能取消,不能重新打开', 'Issuer permissions can only be removed, not turned back on');
}

export interface AssetUpdateDiffLine { zh: string; en: string }

/** Human diff of asset_update fields the form is about to submit. */
export function assetUpdateDiff(input: {
  symbol: string;
  assetId: string;
  precision: number;
  previousDescription: string;
  previousMaxSupply: bigint;
  previousMarketFeeRaw: number;
  previousFlags: number;
  previousPermissions: number;
  next: AssetOptionsInput;
}): AssetUpdateDiffLine[] {
  const lines: AssetUpdateDiffLine[] = [
    { zh: `资产 ${input.symbol} (${input.assetId})`, en: `Asset ${input.symbol} (${input.assetId})` },
  ];
  if (input.next.description !== input.previousDescription) {
    lines.push({ zh: `描述:${input.previousDescription || '（空）'} → ${input.next.description || '（空）'}`, en: `Description: ${input.previousDescription || '(empty)'} → ${input.next.description || '(empty)'}` });
  }
  if (input.next.maxSupply !== input.previousMaxSupply) {
    lines.push({ zh: `最大供应量:${input.previousMaxSupply.toString()} → ${input.next.maxSupply.toString()}`, en: `Max supply: ${input.previousMaxSupply.toString()} → ${input.next.maxSupply.toString()}` });
  }
  if (input.next.marketFeePercent !== input.previousMarketFeeRaw) {
    lines.push({ zh: `市场手续费:${input.previousMarketFeeRaw / 100}% → ${input.next.marketFeePercent / 100}%`, en: `Market fee: ${input.previousMarketFeeRaw / 100}% → ${input.next.marketFeePercent / 100}%` });
  }
  const removed = input.previousPermissions & ~input.next.issuerPermissions;
  if (removed) lines.push({ zh: `取消权限:${bitList(removed, 'zh')}`, en: `Remove permissions: ${bitList(removed, 'en')}` });
  const flagOff = input.previousFlags & ~input.next.flags;
  const flagOn = input.next.flags & ~input.previousFlags;
  if (flagOff) lines.push({ zh: `关闭标志:${bitList(flagOff, 'zh')}`, en: `Turn flags off: ${bitList(flagOff, 'en')}` });
  if (flagOn) lines.push({ zh: `打开标志:${bitList(flagOn, 'zh')}`, en: `Turn flags on: ${bitList(flagOn, 'en')}` });
  if (lines.length === 1) lines.push({ zh: '其它参数保持不变', en: 'Other parameters stay the same' });
  return lines;
}

export function assetDescription(main: string, shortName?: string): string {
  const m = main.trim().slice(0, 200);
  const s = (shortName ?? '').trim().slice(0, 32);
  if (!m && !s) return '';
  return JSON.stringify({ main: m || s, short_name: s || m.slice(0, 32), market: '' });
}

export function wholeToSat(whole: string, precision: number): bigint {
  validatePrecision(precision);
  const t = whole.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) fail('数量格式无效', 'Amount format is invalid');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > precision) fail(`该资产最多 ${precision} 位小数`, `This asset allows at most ${precision} decimal places`);
  const v = BigInt(i + f.padEnd(precision, '0'));
  if (v <= 0n) fail('数量必须大于 0', 'Amount must be greater than 0');
  if (v > MAX_SHARE_SUPPLY) fail('数量超过链上上限', 'Amount exceeds the chain limit');
  return v;
}

function op(name: string, data: Record<string, unknown>): Operation {
  const id = OPS_BY_NAME.get(name)?.id;
  if (id == null) throw new Error(`未知操作 ${name}`);
  return [id, data];
}

function idList(raw: string[] | undefined, kind: 'account' | 'asset'): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of raw ?? []) {
    const v = String(id ?? '').trim();
    if (!v) continue;
    if (kind === 'account') idOk(v, '');
    else assetOk(v, '');
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function optionsOf(o: AssetOptionsInput): Record<string, unknown> {
  validateMaxSupply(o.maxSupply);
  validateMarketFee(o.marketFeePercent, o.maxMarketFee);
  if (o.coreExchangeRate.base.amount === '0' || o.coreExchangeRate.quote.amount === '0') fail('手续费兑换率必须大于 0', 'Core exchange rate must be greater than 0');
  const ext: Record<string, unknown> = { ...(o.extensions && typeof o.extensions === 'object' && !Array.isArray(o.extensions) ? o.extensions : {}) };
  if (o.rewardPercent != null) ext.reward_percent = o.rewardPercent;
  if (o.takerFeePercent != null) ext.taker_fee_percent = o.takerFeePercent;
  return {
    max_supply: o.maxSupply.toString(),
    market_fee_percent: o.marketFeePercent,
    max_market_fee: o.maxMarketFee.toString(),
    issuer_permissions: o.issuerPermissions,
    flags: o.flags,
    core_exchange_rate: o.coreExchangeRate,
    whitelist_authorities: idList(o.whitelistAuthorities, 'account'),
    blacklist_authorities: idList(o.blacklistAuthorities, 'account'),
    whitelist_markets: idList(o.whitelistMarkets, 'asset'),
    blacklist_markets: idList(o.blacklistMarkets, 'asset'),
    description: o.description,
    extensions: ext,
  };
}

function bitassetOf(b: BitassetOptionsInput): Record<string, unknown> {
  assetOk(b.shortBackingAsset, '背书');
  const u32 = (n: number, label: string, max = 86400 * 365) => {
    if (!Number.isInteger(n) || n < 0 || n > max) fail(`${label}无效`, `${label} is invalid`);
    return n;
  };
  const ext: Record<string, number> = {};
  if (b.maintenanceCollateralRatio != null) ext.maintenance_collateral_ratio = b.maintenanceCollateralRatio;
  if (b.maximumShortSqueezeRatio != null) ext.maximum_short_squeeze_ratio = b.maximumShortSqueezeRatio;
  if (b.initialCollateralRatio != null) ext.initial_collateral_ratio = b.initialCollateralRatio;
  if (b.marginCallFeeRatio != null) ext.margin_call_fee_ratio = b.marginCallFeeRatio;
  if (b.forceSettleFeePercent != null) ext.force_settle_fee_percent = b.forceSettleFeePercent;
  if (b.blackSwanResponseMethod != null) ext.black_swan_response_method = b.blackSwanResponseMethod;
  for (const [k, n] of Object.entries(ext)) {
    if (k === 'black_swan_response_method') {
      if (!Number.isInteger(n) || n < 0 || n > 2) fail('黑天鹅处理方式无效', 'Black swan response method is invalid');
      continue;
    }
    if (!Number.isInteger(n) || n < 0 || n > 10000) fail('抵押率参数须在 0–10000 之间', 'Collateral ratio must be between 0 and 10000');
    if ((k === 'maintenance_collateral_ratio' || k === 'maximum_short_squeeze_ratio' || k === 'initial_collateral_ratio') && (n < 1000 || n > 10000)) {
      fail('抵押率参数须在 100.0%–1000.0% 之间', 'Collateral ratio must be between 100.0% and 1000.0%');
    }
  }
  if (ext.maximum_short_squeeze_ratio != null && ext.maintenance_collateral_ratio != null && ext.maximum_short_squeeze_ratio > ext.maintenance_collateral_ratio) {
    fail('强制平仓比率不能高于维持抵押率', 'Short squeeze ratio cannot be above the maintenance ratio');
  }
  return {
    feed_lifetime_sec: u32(b.feedLifetimeSec, '喂价有效期', 86400 * 3650),
    minimum_feeds: u32(b.minimumFeeds, '最少喂价数', 10),
    force_settlement_delay_sec: u32(b.forceSettlementDelaySec, '清算延迟'),
    force_settlement_offset_percent: u32(b.forceSettlementOffsetPercent, '清算偏移', GRAPHENE_100_PERCENT),
    maximum_force_settlement_volume: u32(b.maximumForceSettlementVolume, '清算量上限', GRAPHENE_100_PERCENT),
    short_backing_asset: b.shortBackingAsset,
    extensions: ext,
  };
}

export function defaultCoreRate(precision: number, assetId: string, quoteAmount = 10n ** 5n): Price {
  validatePrecision(precision);
  assetOk(assetId, '');
  const base = 10n ** BigInt(precision);
  return {
    base: { amount: base.toString(), asset_id: assetId },
    quote: { amount: quoteAmount.toString(), asset_id: CORE_ASSET },
  };
}

export function buildAssetCreate(input: {
  issuer: string;
  symbol: string;
  precision: number;
  options: AssetOptionsInput;
  bitasset?: BitassetOptionsInput | null;
  predictionMarket?: boolean;
}): Operation {
  idOk(input.issuer, '发行');
  const symbol = validateSymbol(input.symbol);
  const precision = validatePrecision(input.precision);
  const mpa = !!input.bitasset;
  validatePermissions(input.options.issuerPermissions, input.options.flags, mpa);
  if (input.options.coreExchangeRate.base.asset_id !== NEW_ASSET_PLACEHOLDER) throw new Error('创建资产时手续费兑换率的 base 必须是 1.3.1');
  if (input.options.coreExchangeRate.quote.asset_id !== CORE_ASSET) throw new Error('手续费兑换率的 quote 必须是核心资产');
  if (input.predictionMarket && !mpa) throw new Error('预测市场必须是智能资产');
  return op('asset_create', {
    fee: FEE,
    issuer: input.issuer,
    symbol,
    precision,
    common_options: optionsOf(input.options),
    bitasset_opts: input.bitasset ? bitassetOf(input.bitasset) : null,
    is_prediction_market: !!input.predictionMarket,
    extensions: [],
  });
}

export function buildAssetUpdate(input: {
  issuer: string;
  assetId: string;
  previousPermissions: number;
  options: AssetOptionsInput;
  mpa: boolean;
  previousFlags?: number;
  skipCoreExchangeRate?: boolean;
}): Operation {
  idOk(input.issuer, '发行');
  assetOk(input.assetId, '');
  validatePermissions(input.options.issuerPermissions, input.options.flags, input.mpa, input.previousFlags);
  assertPermissionsRemovedOnly(input.previousPermissions, input.options.issuerPermissions);
  assetOk(input.options.coreExchangeRate.base.asset_id, '兑换率');
  assetOk(input.options.coreExchangeRate.quote.asset_id, '兑换率');
  const ext: Record<string, unknown> = {};
  if (input.skipCoreExchangeRate) ext.skip_core_exchange_rate = true;
  return op('asset_update', {
    fee: FEE,
    issuer: input.issuer,
    asset_to_update: input.assetId,
    new_options: optionsOf(input.options),
    extensions: ext,
  });
}

export function buildAssetUpdateBitasset(issuer: string, assetId: string, options: BitassetOptionsInput): Operation {
  idOk(issuer, '发行');
  assetOk(assetId, '');
  return op('asset_update_bitasset', { fee: FEE, issuer, asset_to_update: assetId, new_options: bitassetOf(options), extensions: [] });
}

export function buildAssetUpdateFeedProducers(issuer: string, assetId: string, producers: string[]): Operation {
  idOk(issuer, '发行');
  assetOk(assetId, '');
  const ids = [...new Set(producers.map((id) => id.trim()))];
  if (ids.length > 30) throw new Error('喂价人过多');
  for (const id of ids) idOk(id, '喂价人');
  return op('asset_update_feed_producers', { fee: FEE, issuer, asset_to_update: assetId, new_feed_producers: ids, extensions: [] });
}

export function buildAssetIssue(issuer: string, assetId: string, amount: bigint, to: string, precision: number): Operation {
  idOk(issuer, '发行');
  idOk(to, '接收');
  assetOk(assetId, '');
  validatePrecision(precision);
  validateMaxSupply(amount);
  return op('asset_issue', {
    fee: FEE, issuer, asset_to_issue: { amount: amount.toString(), asset_id: assetId }, issue_to_account: to, extensions: [],
  });
}

export function buildAssetReserve(payer: string, assetId: string, amount: bigint): Operation {
  idOk(payer, '销毁');
  assetOk(assetId, '');
  validateMaxSupply(amount);
  return op('asset_reserve', { fee: FEE, payer, amount_to_reserve: { amount: amount.toString(), asset_id: assetId }, extensions: [] });
}

export function buildAssetFundFeePool(from: string, assetId: string, coreAmount: bigint): Operation {
  idOk(from, '注资');
  assetOk(assetId, '');
  if (coreAmount <= 0n || coreAmount > MAX_SHARE_SUPPLY) throw new Error('注资金额无效');
  return op('asset_fund_fee_pool', { fee: FEE, from_account: from, asset_id: assetId, amount: coreAmount.toString(), extensions: [] });
}

export function buildAssetClaimFees(issuer: string, assetId: string, amount: bigint): Operation {
  idOk(issuer, '发行');
  assetOk(assetId, '');
  validateMaxSupply(amount);
  return op('asset_claim_fees', { fee: FEE, issuer, amount_to_claim: { amount: amount.toString(), asset_id: assetId }, extensions: [] });
}

export function buildAssetClaimPool(issuer: string, assetId: string, coreAmount: bigint): Operation {
  idOk(issuer, '发行');
  assetOk(assetId, '');
  if (coreAmount <= 0n || coreAmount > MAX_SHARE_SUPPLY) throw new Error('提取金额无效');
  return op('asset_claim_pool', { fee: FEE, issuer, asset_id: assetId, amount_to_claim: { amount: coreAmount.toString(), asset_id: CORE_ASSET }, extensions: [] });
}

export function buildAssetPublishFeed(input: {
  publisher: string;
  assetId: string;
  settlement: Price;
  coreExchange: Price;
  maintenanceCollateralRatio: number;
  maximumShortSqueezeRatio: number;
  initialCollateralRatio?: number;
}): Operation {
  idOk(input.publisher, '喂价');
  assetOk(input.assetId, '');
  const mcr = input.maintenanceCollateralRatio;
  const mssr = input.maximumShortSqueezeRatio;
  if (!Number.isInteger(mcr) || mcr < 1000 || mcr > 10000) throw new Error('维持抵押率无效');
  if (!Number.isInteger(mssr) || mssr < 1000 || mssr > mcr) throw new Error('强制平仓比率必须介于 100% 和维持抵押率之间');
  const ext: Record<string, number> = {};
  if (input.initialCollateralRatio != null) {
    if (!Number.isInteger(input.initialCollateralRatio) || input.initialCollateralRatio < mcr || input.initialCollateralRatio > 10000) {
      throw new Error('初始抵押率不能低于维持抵押率');
    }
    ext.initial_collateral_ratio = input.initialCollateralRatio;
  }
  return op('asset_publish_feed', {
    fee: FEE,
    publisher: input.publisher,
    asset_id: input.assetId,
    feed: {
      settlement_price: input.settlement,
      maintenance_collateral_ratio: mcr,
      maximum_short_squeeze_ratio: mssr,
      core_exchange_rate: input.coreExchange,
    },
    extensions: ext,
  });
}

export function buildAssetUpdateIssuer(issuer: string, assetId: string, newIssuer: string): Operation {
  idOk(issuer, '发行');
  idOk(newIssuer, '新发行');
  assetOk(assetId, '');
  if (issuer === newIssuer) throw new Error('新发行人不能是当前发行人');
  return op('asset_update_issuer', { fee: FEE, issuer, asset_to_update: assetId, new_issuer: newIssuer, extensions: [] });
}

function posInt(v: unknown, label: string): void {
  const s = String((v as { amount?: unknown })?.amount ?? '');
  if (!/^\d+$/.test(s) || BigInt(s) <= 0n) fail(`${label}数量必须大于 0`, `${kindEn(label) || 'The'} amount must be greater than 0`.replace(/^the/i, 'The'));
  assetOk(String((v as { asset_id?: string })?.asset_id ?? ''), label);
}

/** Shape check for wallet-built asset operations (direct or inside a proposal). */
export function assertAssetOpShape(name: string, data: Record<string, unknown>): void {
  switch (name) {
    case 'asset_create': {
      validateSymbol(String(data.symbol ?? ''));
      validatePrecision(Number(data.precision));
      idOk(String(data.issuer ?? ''), '发行');
      if (!data.common_options || typeof data.common_options !== 'object') throw new Error('创建资产缺少参数');
      if (data.is_prediction_market && !data.bitasset_opts) throw new Error('预测市场必须是智能资产');
      return;
    }
    case 'asset_update':
      idOk(String(data.issuer ?? ''), '发行');
      assetOk(String(data.asset_to_update ?? ''), '');
      if (!data.new_options || typeof data.new_options !== 'object') throw new Error('修改资产缺少新参数');
      return;
    case 'asset_update_bitasset':
      idOk(String(data.issuer ?? ''), '发行');
      assetOk(String(data.asset_to_update ?? ''), '');
      if (!data.new_options) throw new Error('修改智能资产缺少新参数');
      return;
    case 'asset_update_feed_producers':
      idOk(String(data.issuer ?? ''), '发行');
      assetOk(String(data.asset_to_update ?? ''), '');
      if (!Array.isArray(data.new_feed_producers)) throw new Error('喂价人列表无效');
      return;
    case 'asset_issue':
      idOk(String(data.issuer ?? ''), '发行');
      idOk(String(data.issue_to_account ?? ''), '接收');
      posInt(data.asset_to_issue, '发行');
      return;
    case 'asset_reserve':
      idOk(String(data.payer ?? ''), '销毁');
      posInt(data.amount_to_reserve, '销毁');
      return;
    case 'asset_fund_fee_pool':
      idOk(String(data.from_account ?? ''), '注资');
      assetOk(String(data.asset_id ?? ''), '');
      if (!/^\d+$/.test(String(data.amount ?? '')) || BigInt(String(data.amount)) <= 0n) throw new Error('注资金额无效');
      return;
    case 'asset_claim_fees':
      idOk(String(data.issuer ?? ''), '发行');
      posInt(data.amount_to_claim, '提取');
      return;
    case 'asset_claim_pool':
      idOk(String(data.issuer ?? ''), '发行');
      assetOk(String(data.asset_id ?? ''), '');
      posInt(data.amount_to_claim, '提取');
      return;
    case 'asset_publish_feed':
      idOk(String(data.publisher ?? ''), '喂价');
      assetOk(String(data.asset_id ?? ''), '');
      if (!data.feed || typeof data.feed !== 'object') throw new Error('喂价内容无效');
      return;
    case 'asset_update_issuer':
      idOk(String(data.issuer ?? ''), '发行');
      idOk(String(data.new_issuer ?? ''), '新发行');
      assetOk(String(data.asset_to_update ?? ''), '');
      if (data.issuer === data.new_issuer) throw new Error('新发行人不能是当前发行人');
      return;
    default:
      throw new Error(`不是资产操作 ${name}`);
  }
}

export const ASSET_OP_NAMES = [
  'asset_create', 'asset_update', 'asset_update_bitasset', 'asset_update_feed_producers',
  'asset_issue', 'asset_reserve', 'asset_fund_fee_pool', 'asset_claim_fees', 'asset_claim_pool',
  'asset_publish_feed', 'asset_update_issuer',
] as const;
