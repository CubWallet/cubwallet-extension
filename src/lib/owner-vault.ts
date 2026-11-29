/**
 * Owner private keys live in a separate AES-GCM blob with its own random
 * salt (PBKDF2-HMAC-SHA256, 600k+). The main vault is decrypted on unlock;
 * this blob is not. Signing with owner requires the wallet password again.
 */
import type { VaultAccount, VaultBlob, VaultData, VaultKey } from './vault';
import { createVault, decryptVault, DEFAULT_ITERATIONS, deriveKeyBytes, encryptVault, unlockVault } from './vault';
import { base64ToBytes, wipe } from './bytes';

export interface OwnerVaultRecord {
  blob: VaultBlob;
  /** Public index only: which accounts have an owner key in the blob. */
  index: { id: string; chainId: string }[];
}

export function extractOwnerKeys(data: VaultData): { main: VaultData; owner: VaultData; migrated: boolean } {
  const main: VaultAccount[] = [];
  const owner: VaultAccount[] = [];
  let migrated = false;
  for (const a of data.accounts) {
    const ownerKeys = a.keys.filter((k) => k.role === 'owner');
    const rest = a.keys.filter((k) => k.role !== 'owner');
    if (ownerKeys.length) migrated = true;
    main.push({ ...a, keys: rest });
    if (ownerKeys.length) owner.push({ ...a, keys: ownerKeys });
  }
  return { main: { accounts: main }, owner: { accounts: owner }, migrated };
}

export function ownerIndexOf(data: VaultData): { id: string; chainId: string }[] {
  return data.accounts.filter((a) => a.keys.some((k) => k.role === 'owner')).map((a) => ({ id: a.id, chainId: a.chainId }));
}

export function hasOwnerIn(data: VaultData, id: string, chainId: string): boolean {
  return data.accounts.some((a) => a.id === id && a.chainId === chainId && a.keys.some((k) => k.role === 'owner'));
}

/** Merge added owner keys into an existing owner vault (same account + role + pub is a no-op). */
export function mergeOwnerData(existing: VaultData, add: VaultData): VaultData {
  const accounts = existing.accounts.map((a) => ({ ...a, keys: [...a.keys] }));
  for (const a of add.accounts) {
    let dest = accounts.find((x) => x.id === a.id && x.chainId === a.chainId);
    if (!dest) {
      dest = { id: a.id, name: a.name, chainId: a.chainId, keys: [] };
      accounts.push(dest);
    } else if (a.name) dest.name = a.name;
    for (const k of a.keys) {
      if (k.role !== 'owner') continue;
      if (!dest.keys.some((x) => x.pub === k.pub && x.role === 'owner')) dest.keys.push({ ...k, role: 'owner' });
    }
  }
  return { accounts: accounts.filter((a) => a.keys.length > 0) };
}

export function removeOwnerFromData(data: VaultData, id: string, chainId: string): VaultData {
  return { accounts: data.accounts.filter((a) => !(a.id === id && a.chainId === chainId)) };
}

export function ownerKeysFor(data: VaultData, id: string, chainId: string): VaultKey[] {
  return data.accounts.find((a) => a.id === id && a.chainId === chainId)?.keys.filter((k) => k.role === 'owner') ?? [];
}

export async function createOwnerRecord(password: string, data: VaultData): Promise<OwnerVaultRecord> {
  const { blob, key } = await createVault(password, data);
  wipe(key);
  return { blob, index: ownerIndexOf(data) };
}

export async function unlockOwnerRecord(password: string, rec: OwnerVaultRecord): Promise<{ data: VaultData }> {
  if (rec.blob.kdf.iterations < DEFAULT_ITERATIONS) throw new Error('KDF iterations too low');
  const { key, data } = await unlockVault(password, rec.blob);
  wipe(key);
  return { data };
}

export async function writeOwnerRecord(password: string, rec: OwnerVaultRecord | null, data: VaultData): Promise<OwnerVaultRecord> {
  if (!data.accounts.length) return { blob: rec?.blob ?? (await createOwnerRecord(password, { accounts: [] })).blob, index: [] };
  if (rec) {
    const key = await deriveKeyBytes(password, base64ToBytes(rec.blob.kdf.salt), rec.blob.kdf.iterations);
    try {
      // verify password against the existing blob when it has ciphertext
      if (rec.blob.ciphertext) await decryptVault(rec.blob, key);
      const blob = await encryptVault(data, key, rec.blob.kdf);
      return { blob, index: ownerIndexOf(data) };
    } finally {
      wipe(key);
    }
  }
  return createOwnerRecord(password, data);
}

export function saltsDiffer(main: VaultBlob, owner: VaultBlob): boolean {
  return main.kdf.salt !== owner.kdf.salt || main.cipher.iv !== owner.cipher.iv;
}
