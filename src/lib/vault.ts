/**
 * Encrypted vault: PBKDF2-HMAC-SHA256 (>=600k) -> 256-bit key -> AES-256-GCM.
 * KDF parameters are stored alongside the ciphertext so they can be upgraded later.
 */
import { base64ToBytes, buf, bytesToBase64, fromUtf8, utf8, wipe } from './bytes';

export const DEFAULT_ITERATIONS = 600_000;

export interface VaultBlob {
  version: 1;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  ciphertext: string;
}

export interface VaultKey {
  role: 'owner' | 'active' | 'memo';
  /** hex private key */
  priv: string;
  pub: string;
}

export interface VaultAccount {
  id: string;
  name: string;
  chainId: string;
  keys: VaultKey[];
}

export interface VaultData {
  accounts: VaultAccount[];
}

export async function deriveKeyBytes(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  if (iterations < 100_000) throw new Error('KDF iterations too low');
  const pw = buf(utf8(password.normalize('NFKC')));
  const base = await crypto.subtle.importKey('raw', pw, 'PBKDF2', false, ['deriveBits']);
  wipe(pw);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations }, base, 256);
  return new Uint8Array(bits);
}

async function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', buf(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptVault(data: VaultData, keyBytes: Uint8Array, kdf: VaultBlob['kdf']): Promise<VaultBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = buf(utf8(JSON.stringify(data)));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyBytes), pt));
  wipe(pt);
  return { version: 1, kdf, cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) }, ciphertext: bytesToBase64(ct) };
}

export async function decryptVault(blob: VaultBlob, keyBytes: Uint8Array): Promise<VaultData> {
  if (blob.version !== 1 || blob.cipher.name !== 'AES-GCM') throw new Error('unsupported vault version');
  let pt: Uint8Array;
  try {
    pt = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(base64ToBytes(blob.cipher.iv)) }, await aesKey(keyBytes), buf(base64ToBytes(blob.ciphertext))),
    );
  } catch {
    throw new Error('密码错误');
  }
  const data = JSON.parse(fromUtf8(pt)) as VaultData;
  wipe(pt);
  return data;
}

export function newKdfParams(iterations = DEFAULT_ITERATIONS): VaultBlob['kdf'] {
  return { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: bytesToBase64(crypto.getRandomValues(new Uint8Array(32))) };
}

export async function createVault(password: string, data: VaultData, iterations = DEFAULT_ITERATIONS) {
  const kdf = newKdfParams(iterations);
  const key = await deriveKeyBytes(password, base64ToBytes(kdf.salt), kdf.iterations);
  const blob = await encryptVault(data, key, kdf);
  return { blob, key };
}

export async function unlockVault(password: string, blob: VaultBlob) {
  const key = await deriveKeyBytes(password, base64ToBytes(blob.kdf.salt), blob.kdf.iterations);
  const data = await decryptVault(blob, key); // throws on wrong password
  return { key, data };
}
