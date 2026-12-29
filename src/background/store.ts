import type { AccountMeta } from '../lib/messages';
import type { NetworkId } from '../lib/networks';
import type { PendingTx } from '../lib/pending';
import type { VaultBlob } from '../lib/vault';
import type { OwnerVaultRecord } from '../lib/owner-vault';
import type { PhraseVaultRecord } from '../lib/phrase-vault';
import type { SeedVaultRecord } from '../lib/seed-vault';
import { base64ToBytes, bytesToBase64, wipe } from '../lib/bytes';
import { normalizeSettings, Settings } from '../lib/settings';
import { withStorageWriteLock } from './storage-lock';

export { withStorageWriteLock };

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

/** Wallet seed mnemonics: separate encrypted blob, never decrypted on unlock. */
export async function getSeedVault(): Promise<SeedVaultRecord | null> {
  const r = await chrome.storage.local.get('seedVault');
  const rec = r.seedVault as SeedVaultRecord | undefined;
  if (!rec || !rec.blob || !Array.isArray(rec.index)) return null;
  return rec;
}
export async function setSeedVault(rec: SeedVaultRecord | null) {
  if (rec) await chrome.storage.local.set({ seedVault: rec });
  else await chrome.storage.local.remove('seedVault');
}

export async function getMeta(): Promise<Meta> {
  const r = await chrome.storage.local.get('meta');
  return { ...DEFAULT_META, ...((r.meta as Meta) ?? {}) };
}
export async function setMeta(m: Meta) {
  await chrome.storage.local.set({ meta: m });
}
/**
 * Re-read meta, apply `mutator`, then write. Serialized with other vault/meta writes.
 * Callers that already hold `withStorageWriteLock` must use getMeta/setMeta instead.
 */
export async function mutateMeta(mutator: (meta: Meta) => void | Promise<void>): Promise<Meta> {
  return withStorageWriteLock(async () => {
    const meta = await getMeta();
    await mutator(meta);
    await setMeta(meta);
    return meta;
  });
}

export async function getPermissions(): Promise<Permissions> {
  const r = await chrome.storage.local.get('permissions');
  return (r.permissions as Permissions) ?? {};
}
export async function setPermissions(p: Permissions) {
  await chrome.storage.local.set({ permissions: p });
}

/**
 * Session key: the PBKDF2-derived *main* vault key, plus the auto-lock deadline.
 *
 * Both live in chrome.storage.session: memory-only (never written to disk), cleared when the browser
 * quits, and kept at TRUSTED_CONTEXTS so content scripts can't read it. Unlike a variable in the
 * service worker, it survives the worker being recycled (MV3 stops an idle worker after ~30 s), so the
 * wallet stays unlocked for the configured idle period instead of re-locking within seconds.
 * The deadline is an absolute timestamp: whoever reads the key first checks it, so a missed alarm
 * (sleeping laptop, restarted worker) can never leave the wallet unlocked past it.
 * The password itself is never stored.
 */
export const SESSION_KEY = 'vaultKey';
export const SESSION_DEADLINE = 'lockDeadline';
const MAX_LOCK_MINUTES = 240;

/** Absolute lock time for an idle period starting now (minutes clamped to the allowed 1~240). */
export function lockDeadlineFor(minutes: number, now = Date.now()): number {
  const m = Number.isFinite(minutes) ? Math.min(Math.max(minutes, 1), MAX_LOCK_MINUTES) : 15;
  return now + m * 60_000;
}

interface SessionRec { key: Uint8Array; deadline: number }

async function readSession(): Promise<SessionRec | null> {
  const r = await chrome.storage.session.get([SESSION_KEY, SESSION_DEADLINE]);
  const k = r[SESSION_KEY], d = r[SESSION_DEADLINE];
  if (typeof k !== 'string' || typeof d !== 'number') return null; // no key, or a record without a deadline = locked
  const now = Date.now();
  // expired, or the system clock was moved back far enough that the deadline is implausible
  if (!(d > now) || d > now + (MAX_LOCK_MINUTES + 1) * 60_000) return null;
  return { key: base64ToBytes(k), deadline: d };
}

export async function setSessionKey(key: Uint8Array, deadline: number) {
  await chrome.storage.session.set({ [SESSION_KEY]: bytesToBase64(key), [SESSION_DEADLINE]: deadline });
}
/** The unlocked key, or null when locked or the deadline has passed (an expired record is wiped on the spot). */
export async function getSessionKey(): Promise<Uint8Array | null> {
  const rec = await readSession();
  if (!rec) {
    await chrome.storage.session.remove([SESSION_KEY, SESSION_DEADLINE]).catch(() => {});
    return null;
  }
  return rec.key;
}
/** Pending lock time, or null when locked / expired. */
export async function getSessionDeadline(): Promise<number | null> {
  const rec = await readSession();
  if (!rec) return null;
  wipe(rec.key);
  return rec.deadline;
}
/** Move the deadline of a still-unlocked session; false (and no change) when it is locked or expired. */
export async function extendSessionDeadline(deadline: number): Promise<boolean> {
  const rec = await readSession();
  if (!rec) return false;
  wipe(rec.key);
  await chrome.storage.session.set({ [SESSION_DEADLINE]: deadline });
  return true;
}
export async function clearSessionKey() {
  await chrome.storage.session.remove([SESSION_KEY, SESSION_DEADLINE]);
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

/** Public cleanup jobs for key updates. No private keys. Optional phrase ciphertext uses the wallet password. */
export interface PendingRekey {
  txid: string;
  network: NetworkId;
  accountId: string;
  accountName: string;
  keep: { owner: string; active: string; memo: string };
  /** Encrypted replacement backup phrase, or null when the old phrase should be dropped after confirmation. */
  phraseRecord: PhraseVaultRecord | null;
  dropOldPhrase: boolean;
  createdAt: number;
}

export async function getPendingRekeys(): Promise<PendingRekey[]> {
  const r = await chrome.storage.local.get('pendingRekeys');
  return Array.isArray(r.pendingRekeys) ? r.pendingRekeys : [];
}
export async function setPendingRekeys(list: PendingRekey[]) {
  await chrome.storage.local.set({ pendingRekeys: list });
}
