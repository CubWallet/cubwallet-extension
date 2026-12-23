/**
 * High-risk account_update builders: destroy, abandon, transfer authority,
 * and rotate owner / active / memo keys. Pure functions: no chain access,
 * no secret material.
 *
 * BitShares genesis accounts (libraries/protocol/config.hpp):
 *   null-account  1.2.3  owner/active threshold 1, empty keys — nobody can sign
 *   temp-account  1.2.4  owner/active threshold 0 — anyone can satisfy it
 *
 * Handing an account to another account means owner and active become
 * `{ weight_threshold: 1, account_auths: [[holder, 1]] }`, and memo_key
 * becomes that holder's current memo public key.
 */
import { canonicalAuthority, cloneAuthority, type Authority } from './authority';
import { buildVotingOptions, type AccountOptions } from './voting';

export const NULL_ACCOUNT_ID = '1.2.3';
export const NULL_ACCOUNT_NAME = 'null-account';
export const TEMP_ACCOUNT_ID = '1.2.4';
export const TEMP_ACCOUNT_NAME = 'temp-account';

/** Genesis special accounts. A wallet must not try to rewrite these. */
export const GENESIS_ACCOUNT_MAX = 5;

export type AccountControlKind = 'destroy' | 'abandon' | 'transfer' | 'rekey';
export type RekeyMode = 'password' | 'brain' | 'wif';

export interface HolderTarget {
  id: string;
  name: string;
  memoKey: string;
}

export function soleAccountAuthority(accountId: string): Authority {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  return canonicalAuthority({ weight_threshold: 1, account_auths: [[accountId, 1]], key_auths: [], address_auths: [] });
}

export function soleKeyAuthority(pub: string): Authority {
  const key = String(pub ?? '').trim();
  if (!key) throw new Error('公钥不能为空');
  return canonicalAuthority({ weight_threshold: 1, account_auths: [], key_auths: [[key, 1]], address_auths: [] });
}

export function isGenesisAccountId(id: string): boolean {
  const m = /^1\.2\.(\d+)$/.exec(id);
  return !!m && Number(m[1]) <= GENESIS_ACCOUNT_MAX;
}

export function holderForKind(kind: 'destroy' | 'abandon'): { id: string; name: string } {
  return kind === 'destroy'
    ? { id: NULL_ACCOUNT_ID, name: NULL_ACCOUNT_NAME }
    : { id: TEMP_ACCOUNT_ID, name: TEMP_ACCOUNT_NAME };
}

export function assertSpecialAccount(acc: { id?: unknown; name?: unknown } | null | undefined, id: string, name: string): void {
  if (!acc || String(acc.id) !== id || String(acc.name) !== name) {
    throw new Error(`链上 ${name} (${id}) 与预期不符,已取消操作`);
  }
}

export function preservedOptions(current: AccountOptions, memoKey: string): AccountOptions {
  const memo = String(memoKey ?? '').trim();
  if (!memo) throw new Error('目标账户缺少备注公钥');
  const opts = buildVotingOptions(current, {
    votingAccount: current.voting_account,
    votes: [...(current.votes ?? [])],
  });
  return { ...opts, memo_key: memo };
}

/** account_update that hands owner, active and memo to another account. */
export function buildHolderAccountUpdate(opts: {
  accountId: string;
  holderId: string;
  memoKey: string;
  currentOptions: AccountOptions;
}): Record<string, unknown> {
  if (opts.accountId === opts.holderId) throw new Error('不能把账户权限转给自己');
  if (isGenesisAccountId(opts.accountId)) throw new Error('不能修改创世特殊账户的权限');
  return {
    fee: { amount: 0, asset_id: '1.3.0' },
    account: opts.accountId,
    owner: soleAccountAuthority(opts.holderId),
    active: soleAccountAuthority(opts.holderId),
    new_options: preservedOptions(opts.currentOptions, opts.memoKey),
    extensions: [],
  };
}

/** account_update that replaces owner, active and memo with the given public keys. */
export function buildRekeyAccountUpdate(opts: {
  accountId: string;
  ownerPub: string;
  activePub: string;
  memoPub: string;
  currentOptions: AccountOptions;
}): Record<string, unknown> {
  if (isGenesisAccountId(opts.accountId)) throw new Error('不能修改创世特殊账户的权限');
  return {
    fee: { amount: 0, asset_id: '1.3.0' },
    account: opts.accountId,
    owner: soleKeyAuthority(opts.ownerPub),
    active: soleKeyAuthority(opts.activePub),
    new_options: preservedOptions(opts.currentOptions, opts.memoPub),
    extensions: [],
  };
}

export function sameHolderAuthority(a: Authority, holderId: string): boolean {
  const want = soleAccountAuthority(holderId);
  const got = cloneAuthority(a);
  return got.weight_threshold === want.weight_threshold
    && got.key_auths.length === 0
    && got.address_auths.length === 0
    && got.account_auths.length === 1
    && got.account_auths[0]![0] === holderId
    && Number(got.account_auths[0]![1]) === 1;
}

/** True only after the chain account actually holds the replacement owner, active and memo keys. */
export function rekeyAppliedOnChain(
  acc: { owner?: { key_auths?: [string, number][] }; active?: { key_auths?: [string, number][] }; options?: { memo_key?: unknown } } | null | undefined,
  keep: { owner: string; active: string; memo: string },
): boolean {
  if (!acc) return false;
  const has = (auth: { key_auths?: [string, number][] } | undefined, pub: string) =>
    !!auth?.key_auths?.some(([k]) => String(k) === pub);
  return has(acc.owner, keep.owner) && has(acc.active, keep.active) && String(acc.options?.memo_key ?? '') === keep.memo;
}

export function controlBroadcastBrief(kind: AccountControlKind): string {
  if (kind === 'destroy') return '销毁账户';
  if (kind === 'abandon') return '放弃账户';
  if (kind === 'transfer') return '转移账户权限';
  return '更新助记词或私钥';
}
