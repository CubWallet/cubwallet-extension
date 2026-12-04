/**
 * Backup phrases (the 12-word account password from backup.ts) live in their own AES-GCM blob,
 * with its own random salt (PBKDF2-HMAC-SHA256, 600k+), exactly like the owner-key blob.
 * The phrase derives the owner key, so it gets the same protection: the main vault decrypted on
 * unlock never contains it, and reading it back always needs the wallet password again.
 * Only the public index (which accounts have a saved phrase) is stored in clear.
 */
import type { VaultBlob, VaultData } from './vault';
import { createVault, decryptVault, DEFAULT_ITERATIONS, deriveKeyBytes, encryptVault, unlockVault } from './vault';
import { base64ToBytes, wipe } from './bytes';
import { isValidPhrase } from './backup';

export interface PhraseEntry {
  id: string;
  name: string;
  chainId: string;
  /** 12 lowercase BIP39 English words separated by single spaces */
  phrase: string;
}
export interface PhraseData {
  phrases: PhraseEntry[];
}
export interface PhraseVaultRecord {
  blob: VaultBlob;
  /** Public index only: which accounts have a phrase in the blob. */
  index: { id: string; chainId: string }[];
}

/** Normalize a candidate account password to the canonical 12-word form, or null if it is not one. */
export function normalizeBackupPhrase(password: string): string | null {
  if (typeof password !== 'string') return null;
  const words = password.trim().split(/\s+/);
  if (words.length !== 12) return null;
  const canon = words.map((w) => w.toLowerCase()).join(' ');
  // keys are derived from the exact string, so only keep it when it is already canonical
  if (canon !== password) return null;
  return isValidPhrase(words) ? canon : null;
}

export function phraseIndexOf(data: PhraseData): { id: string; chainId: string }[] {
  return data.phrases.map((p) => ({ id: p.id, chainId: p.chainId }));
}

export function hasPhraseIn(index: { id: string; chainId: string }[] | undefined, id: string, chainId: string): boolean {
  return !!index?.some((x) => x.id === id && x.chainId === chainId);
}

/** Add or replace the phrase for one account. */
export function upsertPhrase(data: PhraseData, entry: PhraseEntry): PhraseData {
  return { phrases: [...data.phrases.filter((p) => !(p.id === entry.id && p.chainId === entry.chainId)), { ...entry }] };
}

export function removePhraseFromData(data: PhraseData, id: string, chainId: string): PhraseData {
  return { phrases: data.phrases.filter((p) => !(p.id === id && p.chainId === chainId)) };
}

export function phraseFor(data: PhraseData, id: string, chainId: string): string | null {
  return data.phrases.find((p) => p.id === id && p.chainId === chainId)?.phrase ?? null;
}

// The vault helpers are typed for VaultData but only JSON-serialize; reuse them for the phrase payload.
const asVault = (d: PhraseData) => d as unknown as VaultData;
const asPhrases = (d: VaultData): PhraseData => {
  const p = (d as unknown as PhraseData).phrases;
  return { phrases: Array.isArray(p) ? p : [] };
};

export async function createPhraseRecord(password: string, data: PhraseData): Promise<PhraseVaultRecord> {
  const { blob, key } = await createVault(password, asVault(data));
  wipe(key);
  return { blob, index: phraseIndexOf(data) };
}

export async function unlockPhraseRecord(password: string, rec: PhraseVaultRecord): Promise<PhraseData> {
  if (rec.blob.kdf.iterations < DEFAULT_ITERATIONS) throw new Error('KDF iterations too low');
  const { key, data } = await unlockVault(password, rec.blob);
  wipe(key);
  return asPhrases(data);
}

/** Re-encrypt with the existing salt; verifies the password against the existing blob first. */
export async function writePhraseRecord(password: string, rec: PhraseVaultRecord | null, data: PhraseData): Promise<PhraseVaultRecord> {
  if (!rec) return createPhraseRecord(password, data);
  const key = await deriveKeyBytes(password, base64ToBytes(rec.blob.kdf.salt), rec.blob.kdf.iterations);
  try {
    await decryptVault(rec.blob, key); // throws '密码错误'
    const blob = await encryptVault(asVault(data), key, rec.blob.kdf);
    return { blob, index: phraseIndexOf(data) };
  } finally {
    wipe(key);
  }
}

/** Decrypt and keep only entries still listed in the public index (accounts removed since drop out). */
export async function readPhraseRecord(password: string, rec: PhraseVaultRecord): Promise<PhraseData> {
  const data = await unlockPhraseRecord(password, rec);
  return { phrases: data.phrases.filter((p) => hasPhraseIn(rec.index, p.id, p.chainId)) };
}

/** Wallet password change: decrypt with the old password, re-encrypt under a fresh salt with the new one. */
export async function rekeyPhraseRecord(oldPassword: string, newPassword: string, rec: PhraseVaultRecord): Promise<PhraseVaultRecord | null> {
  const data = await readPhraseRecord(oldPassword, rec);
  return data.phrases.length ? createPhraseRecord(newPassword, data) : null;
}
