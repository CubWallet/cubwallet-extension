/**
 * BitShares memo encryption, byte-compatible with bitsharesjs Aes.encrypt_with_checksum
 * (verified in test/memo.test.ts):
 *   S    = sha512( x-coordinate(ECDH(priv, pub)) as 32 bytes )
 *   seed = utf8(String(nonce)) || utf8(hex(S))
 *   h    = sha512(seed); key = h[0..32], iv = h[32..48]
 *   ct   = AES-256-CBC-PKCS7( sha256(msg)[0..4] || msg )
 * Note: CBC is unauthenticated; the 4-byte checksum only detects wrong keys.
 */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { buf, bytesToHex, concatBytes, equalBytes, utf8 } from './bytes';

export function sharedSecret(priv: Uint8Array, pub33: Uint8Array): Uint8Array {
  const point = secp256k1.getSharedSecret(priv, pub33, true); // 33 bytes compressed
  return sha512(point.slice(1));
}

async function aesKey(priv: Uint8Array, pub33: Uint8Array, nonce: string) {
  const S = sharedSecret(priv, pub33);
  const h = sha512(concatBytes(utf8(nonce), utf8(bytesToHex(S))));
  const key = await crypto.subtle.importKey('raw', buf(h.slice(0, 32)), { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);
  return { key, iv: buf(h.slice(32, 48)) };
}

export async function encryptMemo(priv: Uint8Array, toPub33: Uint8Array, nonce: string, message: string): Promise<Uint8Array> {
  const msg = utf8(message);
  const payload = concatBytes(sha256(msg).slice(0, 4), msg);
  const { key, iv } = await aesKey(priv, toPub33, nonce);
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, buf(payload)));
}

export async function decryptMemo(priv: Uint8Array, otherPub33: Uint8Array, nonce: string, ct: Uint8Array): Promise<string> {
  const { key, iv } = await aesKey(priv, otherPub33, nonce);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, buf(ct)));
  if (pt.length < 4) throw new Error('memo too short');
  const msg = pt.slice(4);
  if (!equalBytes(sha256(msg).slice(0, 4), pt.slice(0, 4))) throw new Error('memo checksum mismatch');
  return new TextDecoder().decode(msg);
}

/** Random uint64 nonce as decimal string. */
export function randomNonce(): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return new DataView(b.buffer).getBigUint64(0, true).toString();
}
