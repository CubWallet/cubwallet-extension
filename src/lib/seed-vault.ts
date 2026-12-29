/**
 * Wallet seed mnemonics live in their own AES-GCM blob, with a separate random salt
 * (PBKDF2-HMAC-SHA256, 600k+), like the owner-key and backup-phrase blobs.
 * A seed can derive every owner key, so unlock never decrypts this blob.
 * The public index stores only seed ids, fingerprints, word counts and account indexes.
 */
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import type { VaultBlob, VaultData } from './vault';
import { createVault, decryptVault, DEFAULT_ITERATIONS, deriveKeyBytes, encryptVault, unlockVault } from './vault';
import { base64ToBytes, wipe } from './bytes';
import { hdSeedFingerprint, normalizeBrainKey } from './brain-key';

export type SeedWordCount = 12 | 24;

export interface SeedAccountRef {
  accountIndex: number;
  id: string;
  name: string;
  chainId: string;
  hidden: boolean;
}

export interface SeedIndexEntry {
  seedId: string;
  fingerprint: string;
  wordCount: SeedWordCount;
  createdAt: number;
  accounts: SeedAccountRef[];
}

export interface SeedSecret {
  seedId: string;
  /** Canonical lowercase BIP39 English words separated by single spaces. */
  mnemonic: string;
  passphrase: '';
  wordCount: SeedWordCount;
}

export interface SeedData {
  seeds: SeedSecret[];
}

export interface SeedVaultRecord {
  blob: VaultBlob;
  index: SeedIndexEntry[];
}

const asVault = (d: SeedData) => d as unknown as VaultData;
const asSeeds = (d: VaultData): SeedData => {
  const seeds = (d as unknown as SeedData).seeds;
  return { seeds: Array.isArray(seeds) ? seeds : [] };
};

/** Accept only canonical 12-word or 24-word English BIP39 mnemonics. */
export function normalizeSeedMnemonic(input: string): { mnemonic: string; wordCount: SeedWordCount } | null {
  let normalized: string;
  try {
    normalized = normalizeBrainKey(input).toLowerCase();
  } catch {
    return null;
  }
  const words = normalized.split(' ');
  if (words.length !== 12 && words.length !== 24) return null;
  if (!words.every((w) => /^[a-z]+$/.test(w))) return null;
  if (!validateMnemonic(normalized, wordlist)) return null;
  return { mnemonic: normalized, wordCount: words.length };
}

export function seedFingerprintOf(mnemonic: string): string {
  return hdSeedFingerprint(mnemonic);
}

export function findSeedByFingerprint(index: SeedIndexEntry[] | undefined, fingerprint: string): SeedIndexEntry | undefined {
  return index?.find((s) => s.fingerprint === fingerprint);
}

export function findSeedSecret(data: SeedData, seedId: string): SeedSecret | null {
  return data.seeds.find((s) => s.seedId === seedId) ?? null;
}

export function upsertSeedSecret(data: SeedData, secret: SeedSecret): SeedData {
  return { seeds: [...data.seeds.filter((s) => s.seedId !== secret.seedId), { ...secret, passphrase: '' }] };
}

export function usedAccountIndexes(entry: SeedIndexEntry | undefined): Set<number> {
  return new Set((entry?.accounts ?? []).map((a) => a.accountIndex));
}

/** Smallest index that is neither registered nor hidden. Hidden indexes stay reserved. */
export function nextHdAccountIndex(entry: SeedIndexEntry | undefined): number {
  const used = usedAccountIndexes(entry);
  let i = 0;
  while (used.has(i)) i += 1;
  return i;
}

export function upsertSeedAccount(index: SeedIndexEntry[], seedId: string, ref: SeedAccountRef): SeedIndexEntry[] {
  return index.map((s) => {
    if (s.seedId !== seedId) return s;
    const rest = s.accounts.filter((a) => !(a.chainId === ref.chainId && (a.id === ref.id || a.accountIndex === ref.accountIndex)));
    return { ...s, accounts: [...rest, { ...ref }] };
  });
}

export function setSeedAccountHidden(index: SeedIndexEntry[], chainId: string, accountId: string, hidden: boolean): SeedIndexEntry[] {
  return index.map((s) => ({
    ...s,
    accounts: s.accounts.map((a) => (a.chainId === chainId && a.id === accountId ? { ...a, hidden } : a)),
  }));
}

export function publicSeedIndex(index: SeedIndexEntry[]): SeedIndexEntry[] {
  return index.map((s) => ({
    seedId: s.seedId,
    fingerprint: s.fingerprint,
    wordCount: s.wordCount,
    createdAt: s.createdAt,
    accounts: s.accounts.map((a) => ({ ...a })),
  }));
}

export async function createSeedRecord(password: string, data: SeedData, index: SeedIndexEntry[]): Promise<SeedVaultRecord> {
  const { blob, key } = await createVault(password, asVault(data));
  wipe(key);
  return { blob, index: publicSeedIndex(index) };
}

export async function unlockSeedRecord(password: string, rec: SeedVaultRecord): Promise<SeedData> {
  if (rec.blob.kdf.iterations < DEFAULT_ITERATIONS) throw new Error('KDF iterations too low');
  const { key, data } = await unlockVault(password, rec.blob);
  wipe(key);
  return asSeeds(data);
}

export async function writeSeedRecord(password: string, rec: SeedVaultRecord | null, data: SeedData, index: SeedIndexEntry[]): Promise<SeedVaultRecord> {
  if (!rec) return createSeedRecord(password, data, index);
  const key = await deriveKeyBytes(password, base64ToBytes(rec.blob.kdf.salt), rec.blob.kdf.iterations);
  try {
    await decryptVault(rec.blob, key);
    const blob = await encryptVault(asVault(data), key, rec.blob.kdf);
    return { blob, index: publicSeedIndex(index) };
  } finally {
    wipe(key);
  }
}

export async function rekeySeedRecord(oldPassword: string, newPassword: string, rec: SeedVaultRecord): Promise<SeedVaultRecord | null> {
  const data = await unlockSeedRecord(oldPassword, rec);
  return data.seeds.length ? createSeedRecord(newPassword, data, rec.index) : null;
}
