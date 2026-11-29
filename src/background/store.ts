import type { AccountMeta } from '../lib/messages';
import type { NetworkId } from '../lib/networks';
import type { PendingTx } from '../lib/pending';
import type { VaultBlob } from '../lib/vault';
import { base64ToBytes, bytesToBase64 } from '../lib/bytes';
import { normalizeSettings, Settings } from '../lib/settings';

export interface Meta {
  network: NetworkId;
  accounts: AccountMeta[];
  selected: Partial<Record<NetworkId, string>>;
  autoLockMinutes: number;
}

/** origin -> network -> permitted account ids */
export type Permissions = Record<string, Partial<Record<NetworkId, string[]>>>;

const DEFAULT_META: Meta = { network: 'mainnet', accounts: [], selected: {}, autoLockMinutes: 15 };

export async function getVaultBlob(): Promise<VaultBlob | null> {
  const r = await chrome.storage.local.get('vault');
  return (r.vault as VaultBlob) ?? null;
}
export async function setVaultBlob(v: VaultBlob) {
  await chrome.storage.local.set({ vault: v });
}

export async function getMeta(): Promise<Meta> {
  const r = await chrome.storage.local.get('meta');
  return { ...DEFAULT_META, ...((r.meta as Meta) ?? {}) };
}
export async function setMeta(m: Meta) {
  await chrome.storage.local.set({ meta: m });
}

export async function getPermissions(): Promise<Permissions> {
  const r = await chrome.storage.local.get('permissions');
  return (r.permissions as Permissions) ?? {};
}
export async function setPermissions(p: Permissions) {
  await chrome.storage.local.set({ permissions: p });
}

/**
 * Session key: ONLY the PBKDF2-derived vault key is kept in chrome.storage.session
 * (in-memory, cleared on browser restart, not exposed to content scripts).
 * The password is never stored.
 */
export async function setSessionKey(key: Uint8Array) {
  await chrome.storage.session.set({ vaultKey: bytesToBase64(key), unlockedAt: Date.now() });
}
export async function getSessionKey(): Promise<Uint8Array | null> {
  const r = await chrome.storage.session.get('vaultKey');
  return typeof r.vaultKey === 'string' ? base64ToBytes(r.vaultKey) : null;
}
export async function clearSessionKey() {
  await chrome.storage.session.remove(['vaultKey', 'unlockedAt']);
}

export async function getContacts(): Promise<import('../lib/messages').Contact[]> {
  const r = await chrome.storage.local.get('contacts');
  return Array.isArray(r.contacts) ? r.contacts : [];
}
export async function setContacts(c: import('../lib/messages').Contact[]) {
  await chrome.storage.local.set({ contacts: c });
}

/** Node list / ES endpoint / preferences (non-secret). */
export async function getSettings(): Promise<Settings> {
  const r = await chrome.storage.local.get('settings');
  return normalizeSettings(r.settings);
}
export async function setSettings(s: Settings) {
  await chrome.storage.local.set({ settings: s });
}

export async function getPendingTxs(): Promise<PendingTx[]> {
  const r = await chrome.storage.local.get('pendingTxs');
  return Array.isArray(r.pendingTxs) ? r.pendingTxs : [];
}
export async function setPendingTxs(list: PendingTx[]) {
  await chrome.storage.local.set({ pendingTxs: list });
}
