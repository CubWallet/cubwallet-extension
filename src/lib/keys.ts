import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { base58 } from '@scure/base';
import { biError } from './amount';
import { concatBytes, equalBytes, utf8 } from './bytes';

export type KeyRole = 'owner' | 'active' | 'memo';

export function privateKeyToWif(priv: Uint8Array): string {
  if (priv.length !== 32) throw new Error('private key must be 32 bytes');
  const payload = concatBytes(new Uint8Array([0x80]), priv);
  const checksum = sha256(sha256(payload)).slice(0, 4);
  return base58.encode(concatBytes(payload, checksum));
}

export function wifToPrivateKey(wif: string): Uint8Array {
  let raw: Uint8Array;
  try {
    raw = base58.decode(wif.trim());
  } catch {
    throw biError('WIF 格式无效', 'Invalid WIF');
  }
  if (raw.length !== 37 || raw[0] !== 0x80) throw biError('WIF 格式无效(长度或版本错误)', 'Invalid WIF (length or version)');
  const payload = raw.slice(0, 33);
  const checksum = raw.slice(33);
  if (!equalBytes(sha256(sha256(payload)).slice(0, 4), checksum)) throw biError('WIF 校验和错误', 'WIF checksum does not match');
  const priv = payload.slice(1);
  if (!secp256k1.utils.isValidSecretKey(priv)) throw biError('无效私钥', 'Invalid private key');
  return priv;
}

export function publicKeyFromPrivate(priv: Uint8Array): Uint8Array {
  return secp256k1.getPublicKey(priv, true);
}

export function publicKeyToString(pub: Uint8Array, prefix = 'BTS'): string {
  if (pub.length !== 33) throw new Error('public key must be 33 bytes (compressed)');
  const checksum = ripemd160(pub).slice(0, 4);
  return prefix + base58.encode(concatBytes(pub, checksum));
}

/** Graphene's default key: 33 zero bytes. Used on-chain as "no memo / no signing key". */
export const NULL_PUBLIC_KEY_BODY = '1111111111111111111111111111111114T1Anm';

export function isNullPublicKey(s: string): boolean {
  const m = /^([A-Z]{2,8})([1-9A-HJ-NP-Za-km-z]+)$/.exec(String(s ?? '').trim());
  return !!m && m[2] === NULL_PUBLIC_KEY_BODY;
}

export function parsePublicKey(s: string): { prefix: string; bytes: Uint8Array } {
  return parsePublicKeyBytes(s, false);
}

/** Same as parsePublicKey, but accepts the all-zero Graphene null key used as a memo key. */
export function parsePublicKeyAllowNull(s: string): { prefix: string; bytes: Uint8Array } {
  return parsePublicKeyBytes(s, true);
}

function parsePublicKeyBytes(s: string, allowNull: boolean): { prefix: string; bytes: Uint8Array } {
  // Null key body is 39 chars because leading zero bytes encode as '1'. Normal keys are longer.
  const m = /^([A-Z]{2,8})([1-9A-HJ-NP-Za-km-z]{39,60})$/.exec(s);
  if (!m) throw new Error(`invalid public key: ${s}`);
  const prefix = m[1] as string;
  const raw = base58.decode(m[2] as string);
  if (raw.length !== 37) throw new Error('invalid public key length');
  const pub = raw.slice(0, 33);
  if (!equalBytes(ripemd160(pub).slice(0, 4), raw.slice(33))) throw new Error('invalid public key checksum');
  const zero = pub.every((b) => b === 0);
  if (zero) {
    if (!allowNull) throw new Error('invalid public key: null key');
    return { prefix, bytes: pub };
  }
  // throws if not on curve
  secp256k1.Point.fromBytes(pub);
  return { prefix, bytes: pub };
}

/** BitShares reference-wallet "cloud login" derivation: sha256(accountName + role + password). */
export function privateKeyFromSeed(seed: string): Uint8Array {
  const k = sha256(utf8(seed));
  if (!secp256k1.utils.isValidSecretKey(k)) throw new Error('derived key out of range');
  return k;
}

export function deriveAccountKeys(accountName: string, password: string): Record<KeyRole, Uint8Array> {
  return {
    owner: privateKeyFromSeed(accountName + 'owner' + password),
    active: privateKeyFromSeed(accountName + 'active' + password),
    memo: privateKeyFromSeed(accountName + 'memo' + password),
  };
}

export function randomPrivateKey(): Uint8Array {
  return secp256k1.utils.randomSecretKey();
}
