/**
 * Account-management helpers. Grouping uses only fields already stored on
 * AccountMeta: watch-only, a saved backup phrase, or other local private keys.
 * Brain-key imports that never saved a phrase cannot be told apart from WIF
 * imports, so they stay in the private-key group.
 */
import type { AccountMeta } from './messages';

export type AccountManageGroupId = 'hd' | 'phrase' | 'keys' | 'watch';

export const ACCOUNT_MANAGE_GROUP_ORDER: AccountManageGroupId[] = ['hd', 'phrase', 'keys', 'watch'];

export const ACCOUNT_KEY_ROLES = ['owner', 'active', 'memo'] as const;
export type AccountKeyRole = (typeof ACCOUNT_KEY_ROLES)[number];

export const ACCOUNT_EXPORT_HIDE_MS = 30_000;

export function accountManageGroupId(account: Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase' | 'origin'>): AccountManageGroupId {
  if (account.origin?.kind === 'hd') return 'hd';
  if (account.watchOnly || account.origin?.kind === 'watch') return 'watch';
  if (account.hasBackupPhrase || account.origin?.kind === 'phrase') return 'phrase';
  return 'keys';
}

export function hdAccountIndexLabel(account: Pick<AccountMeta, 'origin'>): string | null {
  if (account.origin?.kind !== 'hd') return null;
  return `#${account.origin.accountIndex}`;
}

export function seedGroupLabel(fingerprint: string, lang: 'zh' | 'en'): string {
  const short = fingerprint.slice(0, 4).toUpperCase();
  return lang === 'en' ? `Seed ${short}` : `种子 ${short}`;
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

export function groupManagedAccounts<T extends Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase' | 'origin'>>(accounts: readonly T[]): { id: AccountManageGroupId; accounts: T[] }[] {
  const buckets: Record<AccountManageGroupId, T[]> = { hd: [], phrase: [], keys: [], watch: [] };
  for (const account of accounts) buckets[accountManageGroupId(account)].push(account);
  return ACCOUNT_MANAGE_GROUP_ORDER
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({ id, accounts: buckets[id] }));
}

export function accountManageGroupTitle(id: AccountManageGroupId, lang: 'zh' | 'en'): string {
  if (id === 'hd') return lang === 'en' ? 'Seed accounts' : '种子账户';
  if (id === 'phrase') return lang === 'en' ? 'Account backup phrase' : '账户备份短语';
  if (id === 'watch') return lang === 'en' ? 'Watch-only' : '观察账户';
  return lang === 'en' ? 'Private-key accounts' : '私钥账户';
}

export function accountManageTypeLabel(account: Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase' | 'origin'>, lang: 'zh' | 'en'): string {
  if (account.origin?.kind === 'hd') {
    const short = account.origin.fingerprint.slice(0, 4).toUpperCase();
    return lang === 'en' ? `Seed ${short} · account #${account.origin.accountIndex}` : `种子 ${short} · 账户 #${account.origin.accountIndex}`;
  }
  if (account.watchOnly) return lang === 'en' ? 'Watch-only' : '观察账户';
  if (account.hasBackupPhrase) return lang === 'en' ? 'Backup phrase' : '备份短语';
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

export type AccountManageFilter = 'all' | AccountManageGroupId;
export type AccountManageSortKey = 'default' | 'name' | 'assets' | 'type';
export type AccountManageSortDir = 'asc' | 'desc';

export const ACCOUNT_MANAGE_ROUTES = new Set(['account-manage', 'account-detail', 'account-export', 'account-add']);

export function isAccountManageRoute(name: string): boolean {
  return ACCOUNT_MANAGE_ROUTES.has(name);
}

export function isAccountManageUrl(url: string, homeBase: string): boolean {
  if (!url.startsWith(homeBase)) return false;
  const hash = url.slice(homeBase.length);
  return /^#\/account-(manage|detail|export|add)(?:\/|$)/.test(hash);
}

export function accountManageGroupCounts(accounts: readonly Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase' | 'origin'>[]): Record<AccountManageFilter, number> {
  const counts: Record<AccountManageFilter, number> = { all: accounts.length, hd: 0, phrase: 0, keys: 0, watch: 0 };
  for (const account of accounts) counts[accountManageGroupId(account)] += 1;
  return counts;
}

export function filterManagedAccountsByGroup<T extends Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase' | 'origin'>>(accounts: readonly T[], filter: AccountManageFilter): T[] {
  if (filter === 'all') return [...accounts];
  return accounts.filter((a) => accountManageGroupId(a) === filter);
}

export function importedKeyRoles(account: Pick<AccountMeta, 'watchOnly' | 'pubs' | 'hasOwnerKey'>): AccountKeyRole[] {
  return accountKeyRows(account).filter((row) => row.hasPrivateKey).map((row) => row.role);
}

function typeRank(account: Pick<AccountMeta, 'watchOnly' | 'hasBackupPhrase' | 'origin'>): number {
  const id = accountManageGroupId(account);
  return id === 'hd' ? 0 : id === 'phrase' ? 1 : id === 'keys' ? 2 : 3;
}

function nameKey(account: Pick<AccountMeta, 'name' | 'label'>): string {
  return (account.label?.trim() || account.name).toLowerCase();
}

/** Default order is the wallet list order. Name, assets, and type apply only when chosen.
 * Unpriced accounts stay last when sorting by assets. */
export function sortManagedAccounts<T extends Pick<AccountMeta, 'id' | 'name' | 'label' | 'watchOnly' | 'hasBackupPhrase' | 'origin'>>(
  accounts: readonly T[],
  amounts: Record<string, number | null | undefined>,
  key: AccountManageSortKey = 'default',
  dir: AccountManageSortDir = 'desc',
): T[] {
  if (key === 'default') return [...accounts];
  const sign = dir === 'asc' ? 1 : -1;
  return [...accounts].sort((a, b) => {
    if (key === 'assets') {
      const av = amounts[a.id];
      const bv = amounts[b.id];
      const aOk = av != null && Number.isFinite(av);
      const bOk = bv != null && Number.isFinite(bv);
      if (aOk && bOk && av !== bv) return (av! - bv!) * sign;
      if (aOk !== bOk) return aOk ? -1 : 1;
    } else if (key === 'type') {
      const d = typeRank(a) - typeRank(b);
      if (d) return d * sign;
    } else {
      const d = nameKey(a).localeCompare(nameKey(b), 'zh');
      if (d) return d * sign;
    }
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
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
