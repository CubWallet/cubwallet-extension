/**
 * custom_operation.data 的两种编码：
 * - 广告、参数、仲裁人名单、仲裁规则、评级：custom_plugin_operation，即变体号 0 加上 account_storage_map
 *   （remove、catalog、flat_map<string, optional<string>>）。值是规范 JSON 字符串。
 * - 订单状态事件：data 里直接放 UTF-8 JSON，不经过 account_storage，避免被覆盖或删除。
 *
 * 打包格式与主网上的 custom_operations 插件一致（变体号 + bool + 字符串 + 可选字符串）。
 */
import { canonicalString, decodeRecord, encodeRecord, type P2pRecord } from './protocol';

const TEXT = new TextEncoder();
const TEXT_DEC = new TextDecoder('utf-8', { fatal: true });

export interface StorageEntry { key: string; value: string | null }
export interface StorageMap { remove: boolean; catalog: string; entries: StorageEntry[] }

export type DecodedData =
  | { kind: 'json'; text: string; value: unknown }
  | { kind: 'storage'; map: StorageMap }
  | { kind: 'unknown'; reason: string };

export function encodeEventData(record: P2pRecord): string {
  return bytesToHex(TEXT.encode(encodeRecord(record)));
}

export function encodeStorageData(catalog: string, values: Record<string, string | null>, remove = false): string {
  if (catalog.length < 1 || catalog.length > 200) throw new Error('catalog 长度必须在 1 到 200');
  const entries = Object.entries(values).map(([key, value]) => {
    if (key.length < 1 || key.length > 200) throw new Error('key 长度必须在 1 到 200');
    if (value != null) {
      try { JSON.parse(value); } catch { throw new Error('存储的值必须是合法 JSON'); }
    }
    return { key, value };
  });
  entries.sort((a, b) => cmpBytes(TEXT.encode(a.key), TEXT.encode(b.key)));
  return bytesToHex(packStorage({ remove, catalog, entries }));
}

export function encodeStorageRecord(catalog: string, key: string, record: P2pRecord, remove = false): string {
  return encodeStorageData(catalog, { [key]: remove ? null : encodeRecord(record) }, remove);
}

export function decodeCustomData(hex: string): DecodedData {
  let bytes: Uint8Array;
  try { bytes = hexToBytes(hex); } catch (e) { return { kind: 'unknown', reason: (e as Error).message }; }
  if (bytes.length === 0) return { kind: 'unknown', reason: '空数据' };
  try {
    const text = TEXT_DEC.decode(bytes);
    if (text.startsWith('{') || text.startsWith('[')) {
      return { kind: 'json', text, value: JSON.parse(text) as unknown };
    }
  } catch { /* 不是 UTF-8 JSON，再尝试存储打包 */ }
  try {
    return { kind: 'storage', map: unpackStorage(bytes) };
  } catch (e) {
    return { kind: 'unknown', reason: (e as Error).message };
  }
}

export function storageRecords(map: StorageMap): { key: string; record: P2pRecord }[] {
  const out: { key: string; record: P2pRecord }[] = [];
  if (map.remove) return out;
  for (const entry of map.entries) {
    if (entry.value == null) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(entry.value); } catch { continue; }
    const decoded = decodeRecord(parsed);
    if (decoded.ok) out.push({ key: entry.key, record: decoded.record });
  }
  return out;
}

function packStorage(map: StorageMap): Uint8Array {
  const w = new Writer();
  w.varint(0);
  w.bool(map.remove);
  w.str(map.catalog);
  w.varint(map.entries.length);
  let prev: Uint8Array | null = null;
  for (const entry of map.entries) {
    const keyBytes = TEXT.encode(entry.key);
    if (prev && cmpBytes(prev, keyBytes) >= 0) throw new Error('存储键必须按字节序严格递增');
    prev = keyBytes;
    w.str(entry.key);
    w.bool(entry.value != null);
    if (entry.value != null) w.str(entry.value);
  }
  return w.finish();
}

function unpackStorage(bytes: Uint8Array): StorageMap {
  const r = new Reader(bytes);
  const tag = r.varint();
  if (tag !== 0) throw new Error('不认识的存储变体');
  const remove = r.bool();
  const catalog = r.str();
  if (catalog.length > 200) throw new Error('catalog 过长');
  const n = r.varint();
  if (n > 1000) throw new Error('键太多');
  const entries: StorageEntry[] = [];
  let prev: Uint8Array | null = null;
  for (let i = 0; i < n; i++) {
    const key = r.str();
    const keyBytes = TEXT.encode(key);
    if (prev && cmpBytes(prev, keyBytes) >= 0) throw new Error('存储键没有排序');
    prev = keyBytes;
    const present = r.bool();
    const value = present ? r.str() : null;
    entries.push({ key, value });
  }
  if (!r.done) throw new Error('存储数据有尾部字节');
  return { remove, catalog, entries };
}

class Writer {
  private parts: number[] = [];
  bool(v: boolean) { this.parts.push(v ? 1 : 0); }
  varint(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error('变长整数超出范围');
    let x = v >>> 0;
    while (x >= 0x80) { this.parts.push((x & 0x7f) | 0x80); x >>>= 7; }
    this.parts.push(x);
  }
  str(s: string) {
    const b = TEXT.encode(s);
    this.varint(b.length);
    for (const x of b) this.parts.push(x);
  }
  finish(): Uint8Array { return Uint8Array.from(this.parts); }
}

class Reader {
  private o = 0;
  constructor(private readonly b: Uint8Array) {}
  get done() { return this.o >= this.b.length; }
  u8(): number {
    if (this.o >= this.b.length) throw new Error('数据意外结束');
    return this.b[this.o++]!;
  }
  bool(): boolean {
    const b = this.u8();
    if (b > 1) throw new Error('布尔值无效');
    return b === 1;
  }
  varint(): number {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.u8();
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
    }
    throw new Error('变长整数过长');
  }
  str(): string {
    const n = this.varint();
    if (n > 500_000) throw new Error('字符串过长');
    if (this.o + n > this.b.length) throw new Error('数据意外结束');
    const slice = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return TEXT_DEC.decode(slice);
  }
}

function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

function hexToBytes(hex: string): Uint8Array {
  const s = hex.trim().toLowerCase();
  if (s.length % 2 !== 0 || !/^[0-9a-f]*$/.test(s)) throw new Error('十六进制无效');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function jsonText(record: P2pRecord): string {
  return canonicalString(record);
}
