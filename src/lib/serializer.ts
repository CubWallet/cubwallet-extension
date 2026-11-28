/**
 * Minimal, strict Graphene/BitShares binary serializer + deserializer.
 * Wire format mirrors bitsharesjs (validated in test/serializer.test.ts).
 * Decoding is strict: trailing bytes, non-empty extensions we do not model,
 * and unknown operation ids are rejected.
 */
import { bytesToHex, concatBytes, hexToBytes } from './bytes';
import { parsePublicKey, publicKeyToString } from './keys';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha512 } from '@noble/hashes/sha2.js';

export class Writer {
  private parts: Uint8Array[] = [];
  u8(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xff) throw new Error(`uint8 out of range: ${v}`);
    this.parts.push(new Uint8Array([v]));
  }
  u16(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new Error(`uint16 out of range: ${v}`);
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, true);
    this.parts.push(b);
  }
  u32(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`uint32 out of range: ${v}`);
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    this.parts.push(b);
  }
  u64(v: bigint) {
    if (v < 0n || v > 0xffffffffffffffffn) throw new Error(`uint64 out of range: ${v}`);
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, v, true);
    this.parts.push(b);
  }
  i64(v: bigint) {
    if (v < -(2n ** 63n) || v >= 2n ** 63n) throw new Error(`int64 out of range: ${v}`);
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, v, true);
    this.parts.push(b);
  }
  varint32(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`varint32 out of range: ${v}`);
    const out: number[] = [];
    let x = v >>> 0;
    while (x >= 0x80) {
      out.push((x & 0x7f) | 0x80);
      x >>>= 7;
    }
    out.push(x);
    this.parts.push(new Uint8Array(out));
  }
  raw(b: Uint8Array) {
    this.parts.push(b);
  }
  finish(): Uint8Array {
    return concatBytes(...this.parts);
  }
}

export class Reader {
  private o = 0;
  constructor(private readonly b: Uint8Array, readonly prefix = 'BTS') {}
  private need(n: number) {
    if (this.o + n > this.b.length) throw new Error('unexpected end of data');
  }
  u8(): number {
    this.need(1);
    return this.b[this.o++] as number;
  }
  u16(): number {
    this.need(2);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.o, 2).getUint16(0, true);
    this.o += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.o, 4).getUint32(0, true);
    this.o += 4;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.o, 8).getBigUint64(0, true);
    this.o += 8;
    return v;
  }
  i64(): bigint {
    this.need(8);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.o, 8).getBigInt64(0, true);
    this.o += 8;
    return v;
  }
  varint32(): number {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.u8();
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) {
        if (result > 0xffffffff) throw new Error('varint32 overflow');
        return result;
      }
      shift += 7;
    }
    throw new Error('varint32 too long');
  }
  raw(n: number): Uint8Array {
    this.need(n);
    const v = this.b.slice(this.o, this.o + n);
    this.o += n;
    return v;
  }
  get remaining() {
    return this.b.length - this.o;
  }
  assertDone() {
    if (this.remaining !== 0) throw new Error(`${this.remaining} trailing bytes`);
  }
}

export interface T<V = unknown> {
  name: string;
  write(w: Writer, v: V): void;
  read(r: Reader): V;
}

const MAX_LEN = 10_000;

function toBig(v: unknown, what: string): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error(`${what}: unsafe integer ${v}; pass as string`);
    return BigInt(v);
  }
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return BigInt(v);
  throw new Error(`${what}: invalid integer ${String(v)}`);
}

export const uint8: T<number> = { name: 'uint8', write: (w, v) => w.u8(v), read: (r) => r.u8() };
export const uint16: T<number> = { name: 'uint16', write: (w, v) => w.u16(v), read: (r) => r.u16() };
export const uint32: T<number> = { name: 'uint32', write: (w, v) => w.u32(v), read: (r) => r.u32() };
export const int64: T<string | number> = {
  name: 'int64',
  write: (w, v) => w.i64(toBig(v, 'int64')),
  read: (r) => r.i64().toString(),
};
export const uint64: T<string | number> = {
  name: 'uint64',
  write: (w, v) => w.u64(toBig(v, 'uint64')),
  read: (r) => r.u64().toString(),
};
export const bool: T<boolean> = {
  name: 'bool',
  write: (w, v) => {
    if (typeof v !== 'boolean') throw new Error('bool expected');
    w.u8(v ? 1 : 0);
  },
  read: (r) => {
    const b = r.u8();
    if (b > 1) throw new Error('invalid bool');
    return b === 1;
  },
};
export const string: T<string> = {
  name: 'string',
  write: (w, v) => {
    if (typeof v !== 'string') throw new Error('string expected');
    const b = new TextEncoder().encode(v);
    w.varint32(b.length);
    w.raw(b);
  },
  read: (r) => {
    const n = r.varint32();
    if (n > 1_000_000) throw new Error('string too long');
    return new TextDecoder('utf-8', { fatal: true }).decode(r.raw(n));
  },
};
/** Variable-length bytes, hex encoded in JSON. */
export const varbytes: T<string> = {
  name: 'bytes',
  write: (w, v) => {
    const b = hexToBytes(v);
    w.varint32(b.length);
    w.raw(b);
  },
  read: (r) => {
    const n = r.varint32();
    if (n > 1_000_000) throw new Error('bytes too long');
    return bytesToHex(r.raw(n));
  },
};
export function fixedBytes(len: number): T<string> {
  return {
    name: `bytes(${len})`,
    write: (w, v) => {
      const b = hexToBytes(v);
      if (b.length !== len) throw new Error(`expected ${len} bytes`);
      w.raw(b);
    },
    read: (r) => bytesToHex(r.raw(len)),
  };
}

/** time_point_sec <-> "YYYY-MM-DDTHH:MM:SS" (UTC, no Z, as graphene JSON). */
export const timePointSec: T<string> = {
  name: 'time_point_sec',
  write: (w, v) => {
    const ms = Date.parse(/Z$|[+-]\d\d:\d\d$/.test(v) ? v : v + 'Z');
    if (Number.isNaN(ms)) throw new Error(`invalid time ${v}`);
    w.u32(Math.floor(ms / 1000));
  },
  read: (r) => new Date(r.u32() * 1000).toISOString().slice(0, 19),
};

const SPACE_TYPE: Record<string, [number, number]> = {
  account: [1, 2],
  asset: [1, 3],
  limit_order: [1, 7],
  vesting_balance: [1, 13],
  liquidity_pool: [1, 19],
};

export function protocolId(kind: keyof typeof SPACE_TYPE): T<string> {
  const [space, type] = SPACE_TYPE[kind] as [number, number];
  const re = new RegExp(`^${space}\\.${type}\\.(\\d+)$`);
  return {
    name: `protocol_id_type(${kind})`,
    write: (w, v) => {
      const m = re.exec(String(v));
      if (!m) throw new Error(`invalid ${kind} id: ${v}`);
      w.varint32(Number(m[1]));
    },
    read: (r) => `${space}.${type}.${r.varint32()}`,
  };
}

export const publicKey: T<string> = {
  name: 'public_key',
  write: (w, v) => w.raw(parsePublicKey(v).bytes),
  read: (r) => publicKeyToString(r.raw(33), r.prefix),
};

export function optional<V>(t: T<V>): T<V | undefined> {
  return {
    name: `optional(${t.name})`,
    write: (w, v) => {
      if (v === undefined || v === null) return w.u8(0);
      w.u8(1);
      t.write(w, v as V);
    },
    read: (r) => {
      const f = r.u8();
      if (f === 0) return undefined;
      if (f !== 1) throw new Error('invalid optional flag');
      return t.read(r);
    },
  };
}

export function array<V>(t: T<V>): T<V[]> {
  return {
    name: `array(${t.name})`,
    write: (w, v) => {
      if (!Array.isArray(v)) throw new Error(`${t.name}[] expected`);
      w.varint32(v.length);
      for (const x of v) t.write(w, x);
    },
    read: (r) => {
      const n = r.varint32();
      if (n > MAX_LEN) throw new Error('array too long');
      const out: V[] = [];
      for (let i = 0; i < n; i++) out.push(t.read(r));
      return out;
    },
  };
}

function serializeOne<V>(t: T<V>, v: V): Uint8Array {
  const w = new Writer();
  t.write(w, v);
  return w.finish();
}

function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

/**
 * Sorted set / map. Graphene flat_set/flat_map are serialized in sorted order; the
 * node re-serializes JSON in that order to compute the signing digest, so we sort by
 * the canonical key order and reject duplicates. `keyOrder` maps a key to bytes that
 * sort like the C++ operator< (ids: numeric instance; pubkeys: ripemd160(sha512(key)); vote ids:
 * the packed uint32 content). On decode we require input to already be sorted.
 */
export function set<V>(t: T<V>, keyOrder: (v: V) => Uint8Array | number): T<V[]> {
  const cmp = (a: V, b: V) => {
    const ka = keyOrder(a), kb = keyOrder(b);
    return typeof ka === 'number' && typeof kb === 'number' ? ka - kb : cmpBytes(ka as Uint8Array, kb as Uint8Array);
  };
  return {
    name: `set(${t.name})`,
    write: (w, v) => {
      const sorted = [...v].sort(cmp);
      for (let i = 1; i < sorted.length; i++) if (cmp(sorted[i - 1] as V, sorted[i] as V) === 0) throw new Error('duplicate in set');
      w.varint32(sorted.length);
      for (const x of sorted) t.write(w, x);
    },
    read: (r) => {
      const out = array(t).read(r);
      for (let i = 1; i < out.length; i++) if (cmp(out[i - 1] as V, out[i] as V) >= 0) throw new Error('set not sorted/unique');
      return out;
    },
  };
}

export function map<K, V>(k: T<K>, val: T<V>, keyOrder: (v: K) => Uint8Array | number): T<[K, V][]> {
  const pair: T<[K, V]> = {
    name: `pair(${k.name},${val.name})`,
    write: (w, [a, b]) => {
      k.write(w, a);
      val.write(w, b);
    },
    read: (r) => [k.read(r), val.read(r)],
  };
  return set(pair, (p) => keyOrder(p[0]));
}

/** future_extensions: we only accept the empty set. */
export const emptyExtensions: T<unknown[]> = {
  name: 'extensions',
  write: (w, v) => {
    if (v !== undefined && (!Array.isArray(v) || v.length > 0)) throw new Error('non-empty extensions are not supported');
    w.varint32(0);
  },
  read: (r) => {
    if (r.varint32() !== 0) throw new Error('non-empty extensions are not supported');
    return [];
  },
};

/** graphene `extension<T>` struct: count, then (index, value) for present fields. */
export function extension(fields: [string, T<any>][]): T<Record<string, unknown> | undefined> {
  return {
    name: 'extension',
    write: (w, v) => {
      const present = fields.map(([n, t], i) => [i, n, t] as const).filter(([, n]) => v && (v as any)[n] !== undefined && (v as any)[n] !== null);
      if (v) for (const key of Object.keys(v)) if (!fields.some(([n]) => n === key)) throw new Error(`unknown extension field ${key}`);
      w.varint32(present.length);
      for (const [i, n, t] of present) {
        w.varint32(i);
        t.write(w, (v as any)[n]);
      }
    },
    read: (r) => {
      const count = r.varint32();
      if (count === 0) return {};
      if (count > fields.length) throw new Error('too many extension fields');
      const o: Record<string, unknown> = {};
      let last = -1;
      for (let c = 0; c < count; c++) {
        const i = r.varint32();
        if (i >= fields.length || i <= last) throw new Error('bad extension index');
        last = i;
        const [n, t] = fields[i] as [string, T<any>];
        o[n] = t.read(r);
      }
      return o;
    },
  };
}

export function struct<V extends Record<string, unknown>>(name: string, fields: [string, T<any>][]): T<V> {
  return {
    name,
    write: (w, v) => {
      if (!v || typeof v !== 'object') throw new Error(`${name}: object expected`);
      for (const key of Object.keys(v)) {
        if (!fields.some(([n]) => n === key)) throw new Error(`${name}: unknown field "${key}"`);
      }
      for (const [n, t] of fields) {
        try {
          t.write(w, (v as any)[n]);
        } catch (e) {
          throw new Error(`${name}.${n}: ${(e as Error).message}`);
        }
      }
    },
    read: (r) => {
      const o: Record<string, unknown> = {};
      for (const [n, t] of fields) {
        const val = t.read(r);
        if (val !== undefined) o[n] = val;
      }
      return o as V;
    },
  };
}

export const idInstance = (id: string) => Number(id.split('.')[2]);
/**
 * graphene orders public_key_type by its "blockchain address" ripemd160(sha512(pubkey)),
 * not by raw key bytes. Verified against the node's C++ serializer (get_transaction_hex)
 * and bitsharesjs; see test/node-hex.live.ts.
 */
export const pubOrder = (k: string) => ripemd160(sha512(parsePublicKey(k).bytes));

export const voteId: T<string> = {
  name: 'vote_id',
  write: (w, v) => {
    const m = /^(\d+):(\d+)$/.exec(v);
    if (!m) throw new Error(`invalid vote_id ${v}`);
    const type = Number(m[1]), id = Number(m[2]);
    if (type > 0xff || id > 0xffffff) throw new Error('vote_id out of range');
    w.u32(((id << 8) | type) >>> 0);
  },
  read: (r) => {
    const x = r.u32();
    return `${x & 0xff}:${x >>> 8}`;
  },
};
export const voteOrder = (v: string) => {
  const w = new Writer();
  voteId.write(w, v);
  const b = w.finish();
  return new DataView(b.buffer).getUint32(0, true);
};

/** address_auths is deprecated; only the empty map is supported. */
export const emptyAddressAuths: T<unknown[]> = {
  name: 'address_auths',
  write: (w, v) => {
    if (v !== undefined && (!Array.isArray(v) || v.length > 0)) throw new Error('address_auths not supported');
    w.varint32(0);
  },
  read: (r) => {
    if (r.varint32() !== 0) throw new Error('address_auths not supported');
    return [];
  },
};

export { serializeOne };
