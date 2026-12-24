export const RECENT_ACCOUNTS_KEY = 'bts-manage-recent-accounts';
export const RECENT_ACCOUNTS_MAX = 8;
export const SAMPLE_ACCOUNTS = [{ name: 'abit', network: 'mainnet' as const }];

export type RecentAccount = {
  name: string;
  id: string;
  network: 'mainnet' | 'testnet';
  at: number;
};

export function parseRecentAccounts(raw: unknown): RecentAccount[] {
  if (!Array.isArray(raw)) return [];
  const out: RecentAccount[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Partial<RecentAccount>;
    const name = String(item.name ?? '').trim();
    const id = String(item.id ?? '').trim();
    const network = item.network === 'testnet' ? 'testnet' : item.network === 'mainnet' ? 'mainnet' : null;
    const at = Number(item.at);
    if (!name || !network || !Number.isFinite(at)) continue;
    out.push({ name, id, network, at });
  }
  return out.slice(0, RECENT_ACCOUNTS_MAX);
}

export function readRecentAccounts(storage: Pick<Storage, 'getItem'> | null = safeStorage()): RecentAccount[] {
  try {
    const raw = storage?.getItem(RECENT_ACCOUNTS_KEY);
    if (!raw) return [];
    return parseRecentAccounts(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function rememberRecentAccount(
  account: { name: string; id?: string; network: 'mainnet' | 'testnet' },
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
  now = Date.now(),
): RecentAccount[] {
  const name = account.name.trim();
  if (!name) return readRecentAccounts(storage);
  const next: RecentAccount[] = [
    { name, id: String(account.id ?? '').trim(), network: account.network, at: now },
    ...readRecentAccounts(storage).filter((row) => !(row.name === name && row.network === account.network)),
  ].slice(0, RECENT_ACCOUNTS_MAX);
  try { storage?.setItem(RECENT_ACCOUNTS_KEY, JSON.stringify(next)); } catch { /* ignore quota / private mode */ }
  return next;
}

export function recentAccountsForNetwork(network: 'mainnet' | 'testnet', rows = readRecentAccounts()): RecentAccount[] {
  return rows.filter((row) => row.network === network);
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
