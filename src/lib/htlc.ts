/**
 * HTLC preimage hashes. Variant indexes match htlc_hash in the protocol:
 * 0 ripemd160, 2 sha256, 3 hash160 = ripemd160(sha256(preimage)).
 * The preimage itself is never part of htlc_create.
 */
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from './bytes';
import { biError } from './amount';

export type HtlcAlgo = 'ripemd160' | 'sha256' | 'hash160';

export const HTLC_ALGOS: { id: HtlcAlgo; variant: 0 | 2 | 3; bytes: number; zh: string; en: string }[] = [
  { id: 'sha256', variant: 2, bytes: 32, zh: 'SHA256', en: 'SHA256' },
  { id: 'ripemd160', variant: 0, bytes: 20, zh: 'RIPEMD160', en: 'RIPEMD160' },
  { id: 'hash160', variant: 3, bytes: 20, zh: 'HASH160', en: 'HASH160' },
];

export function htlcAlgo(id: string): (typeof HTLC_ALGOS)[number] {
  const a = HTLC_ALGOS.find((x) => x.id === id);
  if (!a) throw biError('不支持的哈希算法', 'Unsupported hash algorithm');
  return a;
}

export function hashPreimage(algo: HtlcAlgo, preimage: Uint8Array): string {
  const a = htlcAlgo(algo);
  let out: Uint8Array;
  if (a.id === 'sha256') out = sha256(preimage);
  else if (a.id === 'ripemd160') out = ripemd160(preimage);
  else out = ripemd160(sha256(preimage));
  if (out.length !== a.bytes) throw new Error('哈希长度异常');
  return bytesToHex(out);
}

/** Local random preimage. Callers must show it; htlc_create only carries the hash. */
export function generatePreimage(size: number): Uint8Array {
  if (!Number.isInteger(size) || size < 1 || size > 65535) throw biError('原像长度必须是 1–65535', 'Preimage length must be 1–65535');
  const b = new Uint8Array(size);
  crypto.getRandomValues(b);
  return b;
}

export function parsePreimageHex(hex: string): Uint8Array {
  const t = hex.trim().toLowerCase();
  if (!t || t.length % 2 !== 0) throw biError('原像必须是偶数位十六进制', 'Preimage must be an even-length hex string');
  return hexToBytes(t);
}

export interface HtlcCreateParts {
  preimageHex: string | null;
  preimageHash: [number, string];
  preimageSize: number;
}

/**
 * Build the hash fields for htlc_create.
 * `preimage` set: hash it locally and return the hex so the UI can display it.
 * `hashHex` set: the user already has the preimage elsewhere; nothing secret is returned.
 */
export function prepareHtlcHash(opts: {
  algo: HtlcAlgo;
  preimage?: Uint8Array | null;
  hashHex?: string | null;
  preimageSize?: number | null;
}): HtlcCreateParts {
  const a = htlcAlgo(opts.algo);
  if (opts.preimage && opts.preimage.length) {
    const size = opts.preimage.length;
    if (size > 65535) throw biError('原像过长', 'Preimage is too long');
    return { preimageHex: bytesToHex(opts.preimage), preimageHash: [a.variant, hashPreimage(a.id, opts.preimage)], preimageSize: size };
  }
  const hex = String(opts.hashHex ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(hex) || hex.length !== a.bytes * 2) {
    throw biError(`请填写 ${a.bytes} 字节的哈希`, `Enter a ${a.bytes}-byte hash`);
  }
  const size = Number(opts.preimageSize);
  if (!Number.isInteger(size) || size < 1 || size > 65535) throw biError('原像长度必须是 1–65535', 'Preimage length must be 1–65535');
  return { preimageHex: null, preimageHash: [a.variant, hex], preimageSize: size };
}

/** Redeem check: the preimage's hash and length must match the HTLC. */
export function preimageMatches(algo: HtlcAlgo, preimage: Uint8Array, expectedHashHex: string, expectedSize: number): boolean {
  if (preimage.length !== expectedSize) return false;
  return hashPreimage(algo, preimage) === expectedHashHex.trim().toLowerCase();
}

export function algoFromVariant(variant: number): HtlcAlgo | null {
  return HTLC_ALGOS.find((a) => a.variant === variant)?.id ?? null;
}
