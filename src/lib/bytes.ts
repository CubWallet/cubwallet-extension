export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error('invalid hex');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= (a[i] as number) ^ (b[i] as number);
  return d === 0;
}

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export function fromUtf8(b: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(b);
}

/**
 * Best-effort zeroization of a byte array in place.
 * JavaScript cannot guarantee that no copies remain: strings are immutable and
 * cannot be wiped; the engine, JIT, and GC may retain copies of ArrayBuffers;
 * WIF / hex encodings should be avoided and dropped from scope quickly.
 */
export const ZEROIZATION_LIMITS =
  'Uint8Array.fill(0) only clears this view. JS strings are immutable and cannot be wiped. Engine/JIT/GC may keep copies. Never rely on this against a compromised runtime.';

export function wipe(b: Uint8Array | null | undefined): void {
  if (b) b.fill(0);
}

/** Wipe every entry of a map of byte arrays (e.g. pub -> priv during signing). */
export function wipeAll(values: Iterable<Uint8Array | null | undefined>): void {
  for (const v of values) wipe(v);
}

export function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

export function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Copy into a fresh ArrayBuffer-backed view (WebCrypto BufferSource typing). */
export function buf(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(b);
}
