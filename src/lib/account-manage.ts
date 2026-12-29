/**
 * Account-management helpers. Grouping uses only fields already stored on
 * AccountMeta: watch-only, a saved backup phrase, or other local private keys.
 * Brain-key imports that never saved a phrase cannot be told apart from WIF
 * imports, so they stay in the private-key group.
 */
import type { AccountMeta } from './messages';

export type AccountManageGroupId = 'phrase' | 'keys' | 'watch';

export const ACCOUNT_MANAGE_GROUP_ORDER: AccountManageGroupId[] = ['phrase', 'keys', 'watch'];

export const ACCOUNT_KEY_ROLES = ['owner', 'active', 'memo'] as const;
export type AccountKeyRole = (typeof ACCOUNT_KEY_ROLES)[number];

export const ACCOUNT_EXPORT_HIDE_MS = 30_000;

export function accountManageGroupId(account: Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase'>): AccountManageGroupId {
  if (account.watchOnly) return 'watch';
  if (account.hasBackupPhrase) return 'phrase';
  return 'keys';
}

export function accountMatchesQuery(account: Pick<AccountMeta, 'name' | 'label' | 'id'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return account.name.toLowerCase().includes(q)
    || (account.label ?? '').toLowerCase().includes(q)
    || account.id.toLowerCase().includes(q);
}

export function filterManagedAccounts<T extends Pick<AccountMeta, 'name' | 'label' | 'id'>>(accounts: readonly T[], query: string): T[] {
  return accounts.filter((a) => accountMatchesQuery(a, query));
}

export function groupManagedAccounts<T extends Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase'>>(accounts: readonly T[]): { id: AccountManageGroupId; accounts: T[] }[] {
  const buckets: Record<AccountManageGroupId, T[]> = { phrase: [], keys: [], watch: [] };
  for (const account of accounts) buckets[accountManageGroupId(account)].push(account);
  return ACCOUNT_MANAGE_GROUP_ORDER
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({ id, accounts: buckets[id] }));
}

export function accountManageGroupTitle(id: AccountManageGroupId, lang: 'zh' | 'en'): string {
  if (id === 'phrase') return lang === 'en' ? 'Mnemonic / backup phrase' : '助记词 / 备份短语';
  if (id === 'watch') return lang === 'en' ? 'Watch-only' : '观察账户';
  return lang === 'en' ? 'Private-key accounts' : '私钥账户';
}

export function accountManageTypeLabel(account: Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase'>, lang: 'zh' | 'en'): string {
  if (account.watchOnly) return lang === 'en' ? 'Watch-only' : '观察账户';
  if (account.hasBackupPhrase) return lang === 'en' ? 'Mnemonic' : '助记词';
  return lang === 'en' ? 'Private key' : '私钥';
}

/** Sum known USD totals. Null when every account is unpriced. */
export function sumKnownUsd(amounts: Array<number | null | undefined>): number | null {
  let sum = 0;
  let any = false;
  for (const n of amounts) {
    if (n != null && Number.isFinite(n)) {
      sum += n;
      any = true;
    }
  }
  return any ? sum : null;
}

/**
 * After a local remove, keep the current selection when it still exists;
 * otherwise pick the first remaining account. Empty wallet → null.
 * Matches getState(): selected id, else the first account on this network.
 */
export function selectedAccountAfterRemove(accountIds: readonly string[], selectedId: string | null, removedId: string): string | null {
  const left = accountIds.filter((id) => id !== removedId);
  if (selectedId && selectedId !== removedId && left.includes(selectedId)) return selectedId;
  return left[0] ?? null;
}

export interface AccountKeyRow {
  role: AccountKeyRole;
  pub: string | null;
  hasPrivateKey: boolean;
}

/** Public keys the wallet stored, and whether the matching private key is present. */
export function accountKeyRows(account: Pick<AccountMeta, 'watchOnly' | 'pubs' | 'hasOwnerKey'>): AccountKeyRow[] {
  return ACCOUNT_KEY_ROLES.map((role) => {
    const pub = account.pubs.find((p) => p.role === role)?.pub ?? null;
    const hasPrivateKey = !account.watchOnly && (role === 'owner' ? !!account.hasOwnerKey || !!pub : !!pub);
    return { role, pub, hasPrivateKey };
  });
}

export function parseAccountExportArg(arg: string | undefined): { accountId: string; kind: AccountKeyRole | 'phrase' } | null {
  if (!arg) return null;
  const sep = arg.lastIndexOf('|');
  if (sep <= 0) return null;
  const accountId = arg.slice(0, sep);
  const kind = arg.slice(sep + 1);
  if (!/^1\.2\.\d+$/.test(accountId)) return null;
  if (kind === 'phrase' || kind === 'owner' || kind === 'active' || kind === 'memo') return { accountId, kind };
  return null;
}

export function isAccountId(id: string | undefined): id is string {
  return !!id && /^1\.2\.\d+$/.test(id);
}
