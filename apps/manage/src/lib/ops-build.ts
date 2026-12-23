/**
 * Builders for manage-page operations that the extension already serializes.
 * Field names follow src/lib/ops.ts and BitShares-Core FC_REFLECT.
 */
import { canonicalAuthority } from '../../../../src/lib/authority';
import { FEE } from './wallet';

const accountOk = (id: string, label: string) => {
  if (!/^1\.2\.\d+$/.test(id)) throw new Error(`${label}账户 ID 无效`);
};
const assetOk = (id: string, label: string) => {
  if (!/^1\.3\.\d+$/.test(id)) throw new Error(`${label}资产 ID 无效`);
};
const amountOk = (amount: bigint, label: string) => {
  if (amount <= 0n) throw new Error(`${label}数量必须大于 0`);
};

export const WHITELIST_LISTING = [
  { id: 0, zh: '取消名单', en: 'No listing' },
  { id: 1, zh: '加入白名单', en: 'Whitelist' },
  { id: 2, zh: '加入黑名单', en: 'Blacklist' },
  { id: 3, zh: '白名单和黑名单', en: 'Whitelist and blacklist' },
] as const;

export function buildAccountWhitelist(authorizing: string, accountToList: string, listing: number): [string, Record<string, unknown>] {
  accountOk(authorizing, '授权');
  accountOk(accountToList, '目标');
  if (!Number.isInteger(listing) || listing < 0 || listing > 3) throw new Error('名单类型无效');
  return ['account_whitelist', { fee: FEE, authorizing_account: authorizing, account_to_list: accountToList, new_listing: listing, extensions: [] }];
}

export function buildAssetGlobalSettle(issuer: string, assetId: string, settlePrice: { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } }): [string, Record<string, unknown>] {
  accountOk(issuer, '发行');
  assetOk(assetId, '');
  assetOk(settlePrice.base.asset_id, '清算价');
  assetOk(settlePrice.quote.asset_id, '清算价');
  if (BigInt(settlePrice.base.amount) <= 0n || BigInt(settlePrice.quote.amount) <= 0n) throw new Error('全局清算价格必须大于 0');
  return ['asset_global_settle', { fee: FEE, issuer, asset_to_settle: assetId, settle_price: settlePrice, extensions: [] }];
}

export function buildOverrideTransfer(issuer: string, from: string, to: string, assetId: string, amount: bigint): [string, Record<string, unknown>] {
  accountOk(issuer, '发行');
  accountOk(from, '转出');
  accountOk(to, '接收');
  assetOk(assetId, '');
  amountOk(amount, '强制转移');
  if (from === to) throw new Error('转出和接收账户不能相同');
  return ['override_transfer', {
    fee: FEE, issuer, from, to, amount: { amount: amount.toString(), asset_id: assetId }, extensions: [],
  }];
}

export function buildWithdrawPermissionCreate(input: {
  from: string; authorized: string; assetId: string; limit: bigint; periodSec: number; periods: number; start: string;
}): [string, Record<string, unknown>] {
  accountOk(input.from, '付款');
  accountOk(input.authorized, '授权');
  assetOk(input.assetId, '');
  amountOk(input.limit, '每期上限');
  if (input.from === input.authorized) throw new Error('不能授权给自己');
  if (!Number.isInteger(input.periodSec) || input.periodSec <= 0) throw new Error('提款周期必须大于 0 秒');
  if (!Number.isInteger(input.periods) || input.periods <= 0) throw new Error('期数必须大于 0');
  if (!input.start) throw new Error('请填写开始时间');
  return ['withdraw_permission_create', {
    fee: FEE, withdraw_from_account: input.from, authorized_account: input.authorized,
    withdrawal_limit: { amount: input.limit.toString(), asset_id: input.assetId },
    withdrawal_period_sec: input.periodSec, periods_until_expiration: input.periods, period_start_time: input.start,
  }];
}

export function buildWithdrawPermissionUpdate(input: {
  from: string; authorized: string; permissionId: string; assetId: string; limit: bigint; periodSec: number; periods: number; start: string;
}): [string, Record<string, unknown>] {
  accountOk(input.from, '付款');
  accountOk(input.authorized, '授权');
  if (!/^1\.12\.\d+$/.test(input.permissionId)) throw new Error('提款授权 ID 无效');
  assetOk(input.assetId, '');
  amountOk(input.limit, '每期上限');
  if (!Number.isInteger(input.periodSec) || input.periodSec <= 0) throw new Error('提款周期必须大于 0 秒');
  if (!Number.isInteger(input.periods) || input.periods <= 0) throw new Error('期数必须大于 0');
  if (!input.start) throw new Error('请填写开始时间');
  return ['withdraw_permission_update', {
    fee: FEE, withdraw_from_account: input.from, authorized_account: input.authorized,
    permission_to_update: input.permissionId,
    withdrawal_limit: { amount: input.limit.toString(), asset_id: input.assetId },
    withdrawal_period_sec: input.periodSec, period_start_time: input.start, periods_until_expiration: input.periods,
  }];
}

export function buildWithdrawPermissionClaim(input: {
  permissionId: string; from: string; to: string; assetId: string; amount: bigint;
}): [string, Record<string, unknown>] {
  if (!/^1\.12\.\d+$/.test(input.permissionId)) throw new Error('提款授权 ID 无效');
  accountOk(input.from, '付款');
  accountOk(input.to, '收款');
  assetOk(input.assetId, '');
  amountOk(input.amount, '领取');
  return ['withdraw_permission_claim', {
    fee: FEE, withdraw_permission: input.permissionId, withdraw_from_account: input.from, withdraw_to_account: input.to,
    amount_to_withdraw: { amount: input.amount.toString(), asset_id: input.assetId },
  }];
}

export function buildWithdrawPermissionDelete(from: string, authorized: string, permissionId: string): [string, Record<string, unknown>] {
  accountOk(from, '付款');
  accountOk(authorized, '授权');
  if (!/^1\.12\.\d+$/.test(permissionId)) throw new Error('提款授权 ID 无效');
  return ['withdraw_permission_delete', {
    fee: FEE, withdraw_from_account: from, authorized_account: authorized, withdrawal_permission: permissionId,
  }];
}

export type VestingPolicyKind = 'linear' | 'cdd' | 'instant';

/** Chain `vesting_policy_initializer`: 0 linear, 1 CDD, 2 instant. */
export function vestingPolicy(kind: VestingPolicyKind, input: {
  begin?: string; cliffSec?: number; durationSec?: number; startClaim?: string; vestingSec?: number;
}): [number, Record<string, unknown>] {
  if (kind === 'instant') return [2, {}];
  if (kind === 'cdd') {
    const start = String(input.startClaim ?? '').trim();
    const vesting = Number(input.vestingSec);
    if (!start) throw new Error('请填写 CDD 开始领取时间');
    if (!Number.isInteger(vesting) || vesting <= 0) throw new Error('CDD 锁仓秒数必须大于 0');
    return [1, { start_claim: start, vesting_seconds: vesting }];
  }
  const begin = String(input.begin ?? '').trim();
  const cliff = Number(input.cliffSec ?? 0);
  const duration = Number(input.durationSec);
  if (!begin) throw new Error('请填写线性释放开始时间');
  if (!Number.isInteger(cliff) || cliff < 0) throw new Error('悬崖期必须是非负整数秒');
  if (!Number.isInteger(duration) || duration <= 0) throw new Error('释放时长必须大于 0 秒');
  if (cliff > duration) throw new Error('悬崖期不能长于释放时长');
  return [0, { begin_timestamp: begin, vesting_cliff_seconds: cliff, vesting_duration_seconds: duration }];
}

export function buildVestingBalanceCreate(input: {
  creator: string; owner: string; assetId: string; amount: bigint; policy: [number, Record<string, unknown>];
}): [string, Record<string, unknown>] {
  accountOk(input.creator, '创建');
  accountOk(input.owner, '接收');
  assetOk(input.assetId, '');
  amountOk(input.amount, '锁仓');
  return ['vesting_balance_create', {
    fee: FEE, creator: input.creator, owner: input.owner,
    amount: { amount: input.amount.toString(), asset_id: input.assetId },
    policy: input.policy,
  }];
}

export function buildCommitteeMemberCreate(accountId: string, url: string): [string, Record<string, unknown>] {
  accountOk(accountId, '理事');
  return ['committee_member_create', { fee: FEE, committee_member_account: accountId, url: url.trim() }];
}

export function buildCommitteeMemberUpdate(accountId: string, memberId: string, url: string): [string, Record<string, unknown>] {
  accountOk(accountId, '理事');
  if (!/^1\.5\.\d+$/.test(memberId)) throw new Error('理事会成员 ID 无效');
  return ['committee_member_update', {
    fee: FEE, committee_member: memberId, committee_member_account: accountId, new_url: url.trim(),
  }];
}

export type WorkerInitKind = 'refund' | 'vesting' | 'burn';

/** Chain `worker_initializer`: 0 refund, 1 vesting, 2 burn. */
export function workerInitializer(kind: WorkerInitKind, vestingDays?: number): [number, Record<string, unknown>] {
  if (kind === 'refund') return [0, {}];
  if (kind === 'burn') return [2, {}];
  const days = Number(vestingDays);
  if (!Number.isInteger(days) || days <= 0) throw new Error('锁仓发放天数必须大于 0');
  return [1, { pay_vesting_period_days: days }];
}

export function buildWorkerCreate(input: {
  owner: string; begin: string; end: string; dailyPay: bigint; name: string; url: string; initializer: [number, Record<string, unknown>];
}): [string, Record<string, unknown>] {
  accountOk(input.owner, '项目');
  if (!input.begin || !input.end) throw new Error('请填写预算项目起止时间');
  if (input.end <= input.begin) throw new Error('结束时间必须晚于开始时间');
  if (input.dailyPay <= 0n) throw new Error('日薪必须大于 0');
  if (!input.name.trim()) throw new Error('请填写预算项目名称');
  return ['worker_create', {
    fee: FEE, owner: input.owner, work_begin_date: input.begin, work_end_date: input.end,
    daily_pay: input.dailyPay.toString(), name: input.name.trim(), url: input.url.trim(), initializer: input.initializer,
  }];
}

export function emptyAuthority(): { weight_threshold: number; account_auths: [string, number][]; key_auths: [string, number][]; address_auths: [string, number][] } {
  return { weight_threshold: 1, account_auths: [], key_auths: [], address_auths: [] };
}

export function buildCustomAuthorityCreate(input: {
  account: string; enabled: boolean; validFrom: string; validTo: string; operationType: number;
  auth: { weight_threshold: number; account_auths: [string, number][]; key_auths: [string, number][]; address_auths: [string, number][] };
  restrictions?: unknown[];
}): [string, Record<string, unknown>] {
  accountOk(input.account, '');
  if (!Number.isInteger(input.operationType) || input.operationType < 0) throw new Error('操作类型无效');
  if (!input.validFrom || !input.validTo) throw new Error('请填写自定义权限有效期');
  if (input.validTo <= input.validFrom) throw new Error('结束时间必须晚于开始时间');
  if (!input.auth.account_auths.length && !input.auth.key_auths.length && !input.auth.address_auths.length) {
    throw new Error('自定义权限至少需要一个账户或公钥');
  }
  return ['custom_authority_create', {
    fee: FEE, account: input.account, enabled: input.enabled, valid_from: input.validFrom, valid_to: input.validTo,
    operation_type: input.operationType, auth: canonicalAuthority(input.auth), restrictions: input.restrictions ?? [], extensions: [],
  }];
}

export function buildCustomAuthorityUpdate(input: {
  account: string; authorityId: string; enabled?: boolean; validFrom?: string; validTo?: string;
  auth?: { weight_threshold: number; account_auths: [string, number][]; key_auths: [string, number][]; address_auths: [string, number][] };
}): [string, Record<string, unknown>] {
  accountOk(input.account, '');
  if (!/^1\.17\.\d+$/.test(input.authorityId)) throw new Error('自定义权限 ID 无效');
  const body: Record<string, unknown> = {
    fee: FEE, account: input.account, authority_to_update: input.authorityId,
    restrictions_to_remove: [], restrictions_to_add: [], extensions: [],
  };
  if (input.enabled != null) body.new_enabled = input.enabled;
  if (input.validFrom) body.new_valid_from = input.validFrom;
  if (input.validTo) body.new_valid_to = input.validTo;
  if (input.auth) body.new_auth = canonicalAuthority(input.auth);
  if (body.new_enabled == null && !body.new_valid_from && !body.new_valid_to && !body.new_auth) {
    throw new Error('没有要修改的自定义权限字段');
  }
  return ['custom_authority_update', body];
}

export function buildCustomAuthorityDelete(account: string, authorityId: string): [string, Record<string, unknown>] {
  accountOk(account, '');
  if (!/^1\.17\.\d+$/.test(authorityId)) throw new Error('自定义权限 ID 无效');
  return ['custom_authority_delete', { fee: FEE, account, authority_to_delete: authorityId, extensions: [] }];
}

export function parseIdList(text: string, kind: 'account' | 'asset'): string[] {
  const re = kind === 'account' ? /^1\.2\.\d+$/ : /^1\.3\.\d+$/;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[\s,，]+/).filter(Boolean)) {
    if (!re.test(part)) throw new Error(`${part} 不是有效的${kind === 'account' ? '账户' : '资产'} ID`);
    if (seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out;
}

export function displayResolvedList(ids: string[], labels: Record<string, string>): string {
  return ids.map((id) => labels[id] || id).join(', ');
}

export function firstAuthAccount(auth: Record<string, unknown> | null | undefined): string {
  const rows = Array.isArray(auth?.account_auths) ? auth!.account_auths as unknown[] : [];
  for (const row of rows) {
    if (Array.isArray(row) && /^1\.2\.\d+$/.test(String(row[0] ?? ''))) return String(row[0]);
    if (row && typeof row === 'object' && /^1\.2\.\d+$/.test(String((row as { 0?: unknown })[0] ?? ''))) return String((row as { 0?: unknown })[0]);
  }
  return '';
}

export function chainIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => String(x ?? '')).filter(Boolean);
}

export function sameIdList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, i) => id === right[i]);
}

/** Keep a chain timestamp in the `YYYY-MM-DDTHH:mm:ss` form the serializer expects. */
export function toChainTime(input: string): string {
  const raw = input.trim().replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return `${raw}:00`;
  const ms = Date.parse(/Z$/.test(raw) ? raw : `${raw}Z`);
  if (!Number.isFinite(ms)) throw new Error('时间格式无效，请使用 YYYY-MM-DDTHH:mm:ss');
  return new Date(ms).toISOString().slice(0, 19);
}

export { chainTimeToLocalInput, localInputToChainTime, localInputToChainTimeOrNow, localTimeZoneLabel, nowLocalInput, plusDaysLocalInput } from './local-time';
