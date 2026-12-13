/**
 * Which accounts a site sees, and in which order (MetaMask model):
 *  - a site only ever sees accounts the user granted to that origin on the current network;
 *  - the wallet's current (active) account comes first when it is granted, so
 *    `accounts[0]` is always "the account the user is using";
 *  - if the active account is not granted, the site keeps its granted accounts in the stored order
 *    (most recently used granted account first, see promoteAccount) and does NOT learn about the active one.
 * Pure functions, no extension APIs, so they are unit-tested.
 */
import type { NetworkId } from './networks';

export type Permissions = Record<string, Partial<Record<NetworkId, string[]>>>;
export interface AccountRef { id: string; name: string; network: string }
export type SiteAccess = 'connected' | 'other' | 'none';

export function orderedPermitted(
  accounts: AccountRef[], grantedIds: readonly string[] | undefined, network: string, selectedId?: string | null,
): { id: string; name: string }[] {
  const byId = new Map(accounts.filter((a) => a.network === network).map((a) => [a.id, a]));
  const seen = new Set<string>();
  const out: { id: string; name: string }[] = [];
  for (const id of grantedIds ?? []) {
    const a = byId.get(id);
    if (!a || seen.has(id)) continue;
    seen.add(id);
    // Chain account name only. A local "Account N" label must never be returned to a dApp.
    out.push({ id: a.id, name: a.name });
  }
  const i = selectedId ? out.findIndex((a) => a.id === selectedId) : -1;
  if (i > 0) out.unshift(out.splice(i, 1)[0]!);
  return out;
}

/** 'connected': the active account is granted; 'other': only other accounts are granted; 'none': nothing granted. */
export function siteAccess(perms: Permissions, origin: string | null | undefined, network: NetworkId, selectedId: string | null | undefined, existing?: readonly string[]): SiteAccess {
  if (!origin) return 'none';
  let ids = perms[origin]?.[network] ?? [];
  if (existing) ids = ids.filter((id) => existing.includes(id));
  if (!ids.length) return 'none';
  return selectedId && ids.includes(selectedId) ? 'connected' : 'other';
}

/** Grant one more account to an origin (new grants go last; the active account is put first on read anyway). */
export function grantAccount(perms: Permissions, origin: string, network: NetworkId, id: string): Permissions {
  const cur = perms[origin]?.[network] ?? [];
  if (cur.includes(id)) return perms;
  return { ...perms, [origin]: { ...(perms[origin] ?? {}), [network]: [...cur, id] } };
}

/**
 * The wallet switched to `id`: for every site that was granted it on `network`, remember it as the most
 * recently active granted account by moving it to the front of that site's list. Sites that were not
 * granted `id` are untouched, so they keep seeing the last granted account the user used (MetaMask).
 * Returns the same object when nothing changed.
 */
export function promoteAccount(perms: Permissions, network: NetworkId, id: string): Permissions {
  let out = perms;
  for (const [origin, entry] of Object.entries(perms)) {
    const list = entry[network];
    if (!list || list[0] === id || !list.includes(id)) continue;
    if (out === perms) out = { ...perms };
    out[origin] = { ...entry, [network]: [id, ...list.filter((x) => x !== id)] };
  }
  return out;
}

/** Remove one account from an origin; drops empty networks and empty origins. */
export function revokeAccount(perms: Permissions, origin: string, network: NetworkId, id: string): Permissions {
  const entry = perms[origin];
  if (!entry?.[network]?.includes(id)) return perms;
  const left = entry[network]!.filter((x) => x !== id);
  const nextEntry = { ...entry };
  if (left.length) nextEntry[network] = left;
  else delete nextEntry[network];
  const next = { ...perms };
  if (Object.keys(nextEntry).length) next[origin] = nextEntry;
  else delete next[origin];
  return next;
}

/** Account list for the connect window: the active account first (and pre-selected by the UI). */
export function connectCandidates<T extends { id: string }>(accounts: T[], selectedId?: string | null): T[] {
  const i = selectedId ? accounts.findIndex((a) => a.id === selectedId) : -1;
  if (i <= 0) return accounts;
  const copy = accounts.slice();
  copy.unshift(copy.splice(i, 1)[0]!);
  return copy;
}

export const accountsSig = (list: { id: string }[]) => list.map((a) => a.id).join(',');
