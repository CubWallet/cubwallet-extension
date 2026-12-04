import type { AccountMeta } from '../lib/messages';
import type { NetworkId } from '../lib/networks';
import type { PendingTx } from '../lib/pending';
import type { VaultBlob } from '../lib/vault';
import type { OwnerVaultRecord } from '../lib/owner-vault';
import type { PhraseVaultRecord } from '../lib/phrase-vault';
import { base64ToBytes, bytesToBase64, wipe } from '../lib/bytes';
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

export async function getOwnerVault(): Promise<OwnerVaultRecord | null> {
  const r = await chrome.storage.local.get('ownerVault');
  const rec = r.ownerVault as OwnerVaultRecord | undefined;
  if (!rec || !rec.blob || !Array.isArray(rec.index)) return null;
  return rec;
}
export async function setOwnerVault(rec: OwnerVaultRecord | null) {
  if (rec) await chrome.storage.local.set({ ownerVault: rec });
  else await chrome.storage.local.remove('ownerVault');
}

/** Saved 12-word backup phrases: separate encrypted blob, never decrypted on unlock. */
export async function getPhraseVault(): Promise<PhraseVaultRecord | null> {
  const r = await chrome.storage.local.get('phraseVault');
  const rec = r.phraseVault as PhraseVaultRecord | undefined;
  if (!rec || !rec.blob || !Array.isArray(rec.index)) return null;
  return rec;
}
export async function setPhraseVault(rec: PhraseVaultRecord | null) {
  if (rec) await chrome.storage.local.set({ phraseVault: rec });
  else await chrome.storage.local.remove('phraseVault');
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
 * Session key: the PBKDF2-derived *main* vault key.
 *
 * Default (persistUnlock = false): kept only in this service-worker's
 * memory. When the worker is recycled the wallet requires re-unlock.
 * Optional convenience mode writes the key to chrome.storage.session
 * (cleared on browser restart, never exposed to content scripts).
 * The password is never stored.
 */
let memoryKey: Uint8Array | null = null;

async function persistUnlockEnabled(): Promise<boolean> {
  try {
    const s = await getSettings();
    return !!s.preferences.persistUnlock;
  } catch {
    return false;
  }
}

export async function setSessionKey(key: Uint8Array) {
  if (memoryKey) wipe(memoryKey);
  memoryKey = new Uint8Array(key);
  if (await persistUnlockEnabled()) {
    await chrome.storage.session.set({ vaultKey: bytesToBase64(key), unlockedAt: Date.now() });
  } else {
    await chrome.storage.session.remove(['vaultKey', 'unlockedAt']);
  }
}
export async function getSessionKey(): Promise<Uint8Array | null> {
  if (memoryKey) return new Uint8Array(memoryKey);
  const persist = await persistUnlockEnabled();
  if (!persist) {
    await chrome.storage.session.remove(['vaultKey', 'unlockedAt']).catch(() => {});
    return null;
  }
  const r = await chrome.storage.session.get('vaultKey');
  return typeof r.vaultKey === 'string' ? base64ToBytes(r.vaultKey) : null;
}
export async function clearSessionKey() {
  if (memoryKey) { wipe(memoryKey); memoryKey = null; }
  await chrome.storage.session.remove(['vaultKey', 'unlockedAt']);
}

/** Re-apply the current persistUnlock setting to an already-unlocked session. */
export async function applySessionPersistence() {
  if (!memoryKey) {
    // If unlocking is only in session storage, pull it into memory first when enabling.
    const r = await chrome.storage.session.get('vaultKey');
    if (typeof r.vaultKey === 'string') memoryKey = base64ToBytes(r.vaultKey);
  }
  if (!memoryKey) return;
  await setSessionKey(memoryKey);
}

export async function getContacts(): Promise<import('../lib/messages').Contact[]> {
  const r = await chrome.storage.local.get('contacts');
  return Array.isArray(r.contacts) ? r.contacts : [];
}
export async function setContacts(c: import('../lib/messages').Contact[]) {
  await chrome.storage.local.set({ contacts: c });
}

export async function getRecentRecipients(): Promise<import('../lib/messages').RecentRecipient[]> {
  const r = await chrome.storage.local.get('recentRecipients');
  return Array.isArray(r.recentRecipients) ? r.recentRecipients : [];
}
export async function rememberRecipient(row: import('../lib/messages').RecentRecipient): Promise<import('../lib/messages').RecentRecipient[]> {
  const name = row.name.trim().toLowerCase();
  const next = [{ ...row, name, lastUsed: row.lastUsed || Date.now() }, ...(await getRecentRecipients()).filter((x) => x.name !== name)].slice(0, 10);
  await chrome.storage.local.set({ recentRecipients: next });
  return next;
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
