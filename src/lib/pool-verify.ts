/**
 * Factory-pool verification for native liquidity pools.
 *
 * A pool is verified only when it was created by the factory:
 * - the share asset symbol is `<LP_SHARE_PARENT_SYMBOL>.<index>`
 * - the share asset issuer is null-account (1.2.3)
 * - the withdrawal fee is 0
 *
 * Every other pool is unverified, even if its on-chain settings look safe.
 * Unverified pools still get a risk list from those settings. Underlying-asset
 * issuer powers are reported separately and do not change verified status.
 *
 * Callers must not render the share symbol or object ids.
 */
import { NULL_ACCOUNT_ID } from './account-control';
import { formatPoolFeePercent } from './pool-create';

/** Parent asset whose children are factory pool shares. Only the parent issuer can create them. */
export const LP_SHARE_PARENT_SYMBOL = 'LPTOKEN';
export const POOL_SHARE_ISSUER = NULL_ACCOUNT_ID;

export const CHARGE_MARKET_FEE = 0x01;
export const WHITE_LIST = 0x02;
export const OVERRIDE_AUTHORITY = 0x04;
export const TRANSFER_RESTRICTED = 0x08;

export interface PoolVerifyAsset {
  id: string;
  symbol: string;
  issuer?: string;
  bitasset_data_id?: string;
  options?: {
    flags?: number;
    issuer_permissions?: number;
    market_fee_percent?: number | string;
    max_market_fee?: number | string;
    whitelist_authorities?: string[];
    blacklist_authorities?: string[];
  };
}

export interface PoolVerifyInput {
  withdrawalFeePercent: number;
  share: PoolVerifyAsset | null | undefined;
  assetA: PoolVerifyAsset | null | undefined;
  assetB: PoolVerifyAsset | null | undefined;
}

export interface PoolRisk {
  code: string;
  zh: string;
  en: string;
}

export interface PoolVerifyResult {
  verified: boolean;
  factoryShare: boolean;
  risks: PoolRisk[];
  assetRisks: PoolRisk[];
}

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function ids(list: unknown): string[] {
  return Array.isArray(list) ? list.map((x) => String(x)).filter(Boolean) : [];
}

function risk(code: string, zh: string, en: string): PoolRisk {
  return { code, zh, en };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when the symbol is a child of the factory share parent, such as LPTOKEN.12. Index starts at 1 and has no leading zero. */
export function isFactoryShareSymbol(symbol: string | null | undefined, parent = LP_SHARE_PARENT_SYMBOL): boolean {
  if (!symbol || !parent) return false;
  return new RegExp(`^${escapeRegExp(parent)}\\.[1-9]\\d*$`).test(symbol);
}

function featureOn(asset: PoolVerifyAsset | null | undefined, bit: number): boolean {
  const flags = num(asset?.options?.flags);
  const perms = num(asset?.options?.issuer_permissions);
  return (flags & bit) !== 0 || (perms & bit) !== 0;
}

function shareSettingRisks(share: PoolVerifyAsset, withdrawalFeePercent: number): PoolRisk[] {
  const risks: PoolRisk[] = [];
  if (share.issuer !== POOL_SHARE_ISSUER) {
    risks.push(risk('issuer-mutable', '创建者可修改费率', 'The creator can change the pool fees'));
  }
  if (!Number.isInteger(withdrawalFeePercent) || withdrawalFeePercent !== 0) {
    const fee = formatPoolFeePercent(withdrawalFeePercent);
    risks.push(risk('withdrawal-fee', `撤资费 ${fee}`, `Withdrawal fee ${fee}`));
  }
  const marketFee = num(share.options?.market_fee_percent);
  if (marketFee !== 0 || featureOn(share, CHARGE_MARKET_FEE)) {
    risks.push(risk('share-market-fee', '份额收取市场手续费', 'The share asset charges a market fee'));
  }
  const authorities = ids(share.options?.whitelist_authorities).length + ids(share.options?.blacklist_authorities).length;
  if (featureOn(share, WHITE_LIST) || authorities > 0) {
    risks.push(risk('share-whitelist', '份额启用白名单', 'The share asset uses a whitelist'));
  }
  if (featureOn(share, OVERRIDE_AUTHORITY)) {
    risks.push(risk('share-override', '份额可被发行人划转', 'The share issuer can move holder balances'));
  }
  if (featureOn(share, TRANSFER_RESTRICTED)) {
    risks.push(risk('share-frozen', '份额可被冻结', 'Share balances can be frozen'));
  }
  if (share.bitasset_data_id) {
    risks.push(risk('share-bitasset', '份额资产带有发行人可干预的智能资产权限', 'The share asset has issuer-controlled smartcoin permissions'));
  }
  return risks;
}

function underlyingRisks(asset: PoolVerifyAsset | null | undefined): PoolRisk[] {
  if (!asset?.id) return [];
  const symbol = asset.symbol && !isFactoryShareSymbol(asset.symbol) ? asset.symbol : '资产';
  const risks: PoolRisk[] = [];
  const marketFee = num(asset.options?.market_fee_percent);
  if (marketFee !== 0 || (num(asset.options?.flags) & CHARGE_MARKET_FEE) !== 0) {
    risks.push(risk(`asset-market-fee:${asset.id}`, `${symbol} 收取市场手续费`, `${symbol} charges a market fee`));
  }
  const authorities = ids(asset.options?.whitelist_authorities).length + ids(asset.options?.blacklist_authorities).length;
  if (featureOn(asset, WHITE_LIST) || authorities > 0) {
    risks.push(risk(`asset-whitelist:${asset.id}`, `${symbol} 启用白名单`, `${symbol} uses a whitelist`));
  }
  if (featureOn(asset, OVERRIDE_AUTHORITY)) {
    risks.push(risk(`asset-override:${asset.id}`, `${symbol} 发行人可划转持有人资产`, `${symbol} issuer can move holder balances`));
  }
  if (featureOn(asset, TRANSFER_RESTRICTED)) {
    risks.push(risk(`asset-frozen:${asset.id}`, `${symbol} 可被冻结`, `${symbol} balances can be frozen`));
  }
  return risks;
}

export function verifyPool(input: PoolVerifyInput): PoolVerifyResult {
  const share = input.share;
  const factoryShare = isFactoryShareSymbol(share?.symbol);
  const issuerLocked = share?.issuer === POOL_SHARE_ISSUER;
  const withdrawalClear = Number.isInteger(input.withdrawalFeePercent) && input.withdrawalFeePercent === 0;
  const verified = !!share?.id && factoryShare && issuerLocked && withdrawalClear;
  const risks: PoolRisk[] = [];
  if (!verified) {
    if (!share?.id) risks.push(risk('share-missing', '无法读取份额资产状态', 'Could not read the share asset'));
    else {
      if (!factoryShare) risks.push(risk('not-factory', '不是工厂创建的流动池', 'This pool was not created by the factory'));
      risks.push(...shareSettingRisks(share, input.withdrawalFeePercent));
    }
  }
  return {
    verified,
    factoryShare,
    risks,
    assetRisks: [...underlyingRisks(input.assetA), ...underlyingRisks(input.assetB)],
  };
}

export function poolRiskText(item: PoolRisk, lang: 'zh' | 'en'): string {
  return lang === 'en' ? item.en : item.zh;
}
