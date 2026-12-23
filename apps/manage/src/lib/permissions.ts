/**
 * Account-permission helpers for the manage page: classify add-member input,
 * validate memo keys, and build an account_update that only carries changed fields.
 */
import { canonicalAuthority, cloneAuthority, sameAuthority, validateAuthority, type Authority } from '../../../../src/lib/authority';
import { parsePublicKey, parsePublicKeyAllowNull } from '../../../../src/lib/keys';
import { parseAddress } from '../../../../src/lib/serializer';
import type { AccountOptions } from '../../../../src/lib/voting';
import { formatAmount } from '../../../../src/lib/amount';
import { fetchNodeHistory } from '../../../../src/lib/history';
import { chain } from './chain';
import { assetsById } from './data';
import { FEE } from './wallet';

export type AuthInputKind = 'empty' | 'key' | 'invalid-key' | 'address' | 'account';

export interface AuthInputClass {
  kind: AuthInputKind;
  value: string;
}

const ACCOUNT_NAME = /^[a-z][a-z0-9.-]{0,62}$/;
const ACCOUNT_ID = /^1\.2\.\d+$/;

function looksLikePrefixedKey(value: string, prefix: string): boolean {
  return value.startsWith(prefix) && value.length >= prefix.length + 40;
}

/** Classify a single "account name or public key" field. */
export function classifyAuthInput(raw: string, prefix: string): AuthInputClass {
  const value = raw.trim();
  if (!value) return { kind: 'empty', value };
  try {
    const parsed = parsePublicKey(value);
    if (parsed.prefix === prefix) return { kind: 'key', value };
    return { kind: 'invalid-key', value };
  } catch {
    if (looksLikePrefixedKey(value, prefix) || looksLikePrefixedKey(value, 'BTS') || looksLikePrefixedKey(value, 'TEST')) {
      return { kind: 'invalid-key', value };
    }
  }
  try {
    parseAddress(value);
    return { kind: 'address', value };
  } catch { /* not an address */ }
  if (ACCOUNT_ID.test(value) || ACCOUNT_NAME.test(value.toLowerCase())) return { kind: 'account', value };
  return { kind: 'account', value };
}

export function parseWeight(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return n;
}

export function parseThreshold(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

export type MemoKeyStatus = 'empty' | 'valid' | 'invalid';

export function memoKeyStatus(raw: string, prefix: string): MemoKeyStatus {
  const value = raw.trim();
  if (!value) return 'empty';
  try {
    const parsed = parsePublicKeyAllowNull(value);
    return parsed.prefix === prefix ? 'valid' : 'invalid';
  } catch {
    return 'invalid';
  }
}

export function sameAuthDraft(a: Authority, b: Authority): boolean {
  if (!sameAuthority(a, b)) return false;
  const norm = (rows: [string, number][]) => [...rows].map(([k, w]) => `${k}:${w}`).sort().join('|');
  return norm(a.address_auths) === norm(b.address_auths);
}

export function permissionDraftDirty(opts: {
  owner: Authority | null;
  loadedOwner: Authority | null;
  active: Authority | null;
  loadedActive: Authority | null;
  memo: string;
  loadedMemo: string;
}): boolean {
  if (opts.owner && opts.loadedOwner && !sameAuthDraft(opts.owner, opts.loadedOwner)) return true;
  if (opts.active && opts.loadedActive && !sameAuthDraft(opts.active, opts.loadedActive)) return true;
  return opts.memo.trim() !== opts.loadedMemo.trim();
}

function validateDraftAuthority(a: Authority, opts: { prefix: string; label: string; selfId?: string }): void {
  if (!a.address_auths.length) {
    validateAuthority(a, opts);
    return;
  }
  const keysAndAccounts = a.account_auths.length + a.key_auths.length;
  if (keysAndAccounts) validateAuthority({ ...a, address_auths: [] }, opts);
  else {
    const th = Number(a.weight_threshold);
    if (!Number.isInteger(th) || th < 1) throw new Error(`${opts.label}:阈值必须是 ≥ 1 的整数`);
  }
  const total = [...a.account_auths, ...a.key_auths, ...a.address_auths].reduce((s, [, w]) => s + Number(w), 0);
  if (total < Number(a.weight_threshold)) throw new Error(`${opts.label}:权重合计 ${total} 小于阈值 ${a.weight_threshold},该权限将永远无法满足`);
}

export function buildPermissionUpdateBody(opts: {
  accountId: string;
  owner: Authority;
  loadedOwner: Authority;
  active: Authority;
  loadedActive: Authority;
  memo: string;
  loadedMemo: string;
  currentOptions: AccountOptions;
  prefix: string;
}): Record<string, unknown> {
  const ownerChanged = !sameAuthDraft(opts.owner, opts.loadedOwner);
  const activeChanged = !sameAuthDraft(opts.active, opts.loadedActive);
  const memoChanged = opts.memo.trim() !== opts.loadedMemo.trim();
  if (!ownerChanged && !activeChanged && !memoChanged) throw new Error('没有要修改的内容');
  if (ownerChanged) validateDraftAuthority(opts.owner, { prefix: opts.prefix, label: 'owner', selfId: opts.accountId });
  if (activeChanged) validateDraftAuthority(opts.active, { prefix: opts.prefix, label: 'active', selfId: opts.accountId });
  if (memoChanged && memoKeyStatus(opts.memo, opts.prefix) !== 'valid') throw new Error('备注公钥无效');
  const body: Record<string, unknown> = { fee: FEE, account: opts.accountId, extensions: [] };
  if (ownerChanged) body.owner = canonicalAuthority(opts.owner);
  if (activeChanged) body.active = canonicalAuthority(opts.active);
  if (memoChanged) body.new_options = { ...opts.currentOptions, memo_key: opts.memo.trim() };
  return body;
}

export interface AccountUpdateHistoryRow {
  id: string;
  type: string;
  info: string;
  fee: string;
  time: string;
}

export function describeAccountUpdate(op: Record<string, unknown>, accountName: string): string {
  const parts: string[] = [];
  if (op.owner) parts.push('账户权限');
  if (op.active) parts.push('资金权限');
  if (op.new_options) parts.push('备注密钥或账户选项');
  return `${accountName} 更新了${parts.join('、') || '账户数据'}`;
}

export function formatHistoryTime(raw: string | undefined): string {
  if (!raw) return '—';
  const ms = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`);
  if (!Number.isFinite(ms)) return raw;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Recent account_update rows. Returns null when the node history API is unavailable. */
export async function loadRecentAccountUpdates(accountId: string, accountName: string, limit = 8): Promise<AccountUpdateHistoryRow[] | null> {
  try {
    const call = (api: 'database' | 'history', method: string, params: unknown[]) => chain.call(api, method, params);
    const items: Awaited<ReturnType<typeof fetchNodeHistory>>['items'] = [];
    let before: number | null = null;
    for (let pageNo = 0; pageNo < 5 && items.length < limit; pageNo++) {
      const page = await fetchNodeHistory(call, { accountId, limit: 100, before, opTypes: [6] });
      items.push(...page.items);
      if (page.next == null) break;
      before = page.next;
    }
    items.splice(limit);
    if (!items.length) return [];
    const assetIds = items.map((it) => String((it.op[1]?.fee as { asset_id?: string } | undefined)?.asset_id ?? '1.3.0'));
    const assets = await assetsById(assetIds).catch(() => ({} as Record<string, { symbol: string; precision: number }>));
    return items.map((it) => {
      const fee = (it.op[1]?.fee ?? {}) as { amount?: string | number; asset_id?: string };
      const assetId = String(fee.asset_id ?? '1.3.0');
      const asset = assets[assetId];
      const feeText = asset
        ? `${formatAmount(String(fee.amount ?? 0), asset.precision)} ${asset.symbol}`
        : `${fee.amount ?? 0} ${assetId}`;
      return {
        id: it.id,
        type: 'UPDATE ACCOUNT',
        info: describeAccountUpdate(it.op[1] ?? {}, accountName),
        fee: feeText,
        time: formatHistoryTime(it.time),
      };
    });
  } catch {
    return null;
  }
}
