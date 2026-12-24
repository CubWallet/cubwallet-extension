/**
 * On-chain custom_operations storage: pack/unpack, list, and build store/remove ops.
 * Encoding matches the custom_operations plugin used by grid-v3.
 */
import { chain } from './chain';
import { GRID_CATALOG } from './grid-v3';
import { FEE } from './wallet';

const TEXT = new TextEncoder();
const TEXT_DEC = new TextDecoder('utf-8', { fatal: true });
const STORAGE_PAGE = 100;
const STORAGE_MAX_PAGES = 20;
const HISTORY_PAGE = 100;
const HISTORY_MAX_PAGES = 40;

export interface StorageEntry { key: string; value: string | null }
export interface StorageMap { remove: boolean; catalog: string; entries: StorageEntry[] }

export interface StorageRecord {
  id: string;
  catalog: string;
  key: string;
  value: string;
  json: unknown;
  updated?: string;
  size: number;
  grid: boolean;
}

class Writer {
  private parts: number[] = [];
  bool(v: boolean) { this.parts.push(v ? 1 : 0); }
  varint(v: number) {
    let x = v >>> 0;
    while (x >= 0x80) { this.parts.push((x & 0x7f) | 0x80); x >>>= 7; }
    this.parts.push(x);
  }
  str(s: string) {
    const b = TEXT.encode(s);
    this.varint(b.length);
    for (const x of b) this.parts.push(x);
  }
  finish() { return Uint8Array.from(this.parts); }
}

class Reader {
  private o = 0;
  constructor(private readonly b: Uint8Array) {}
  get done() { return this.o >= this.b.length; }
  u8() {
    if (this.o >= this.b.length) throw new Error('存储数据不完整');
    return this.b[this.o++]!;
  }
  bool() { return this.u8() !== 0; }
  varint() {
    let n = 0;
    let shift = 0;
    for (;;) {
      const b = this.u8();
      n |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return n >>> 0;
      shift += 7;
      if (shift > 28) throw new Error('存储变体过长');
    }
  }
  str() {
    const n = this.varint();
    if (this.o + n > this.b.length) throw new Error('存储字符串不完整');
    const slice = this.b.slice(this.o, this.o + n);
    this.o += n;
    return TEXT_DEC.decode(slice);
  }
}

export function packStorage(map: StorageMap): Uint8Array {
  if (!map.catalog || map.catalog.length > 200) throw new Error('catalog 长度必须在 1 到 200');
  const w = new Writer();
  w.varint(0);
  w.bool(map.remove);
  w.str(map.catalog);
  w.varint(map.entries.length);
  for (const entry of map.entries) {
    if (!entry.key || entry.key.length > 200) throw new Error('key 长度必须在 1 到 200');
    w.str(entry.key);
    w.bool(entry.value != null);
    if (entry.value != null) w.str(entry.value);
  }
  return w.finish();
}

export function unpackStorage(bytes: Uint8Array): StorageMap {
  const r = new Reader(bytes);
  if (r.varint() !== 0) throw new Error('不认识的存储变体');
  const remove = r.bool();
  const catalog = r.str();
  const n = r.varint();
  const entries: StorageEntry[] = [];
  for (let i = 0; i < n; i++) {
    const key = r.str();
    const present = r.bool();
    entries.push({ key, value: present ? r.str() : null });
  }
  if (!r.done) throw new Error('存储数据有尾部字节');
  return { remove, catalog, entries };
}

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2) throw new Error('十六进制长度无效');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function encodeStorageData(catalog: string, key: string, value: string | null, remove = false): string {
  if (value != null) JSON.parse(value);
  return bytesToHex(packStorage({ remove, catalog, entries: [{ key, value: remove ? null : value }] }));
}

export function decodeStorageData(hex: string): StorageMap | null {
  try { return unpackStorage(hexToBytes(hex)); } catch { return null; }
}

export function parseStoredJson(value: unknown): { text: string; json: unknown } {
  if (value == null) return { text: '', json: null };
  if (typeof value === 'string') {
    try { return { text: value, json: JSON.parse(value) }; } catch { return { text: value, json: value }; }
  }
  const text = JSON.stringify(value, null, 2);
  return { text, json: value };
}

export function buildStorageStore(accountId: string, catalog: string, key: string, jsonText: string): [string, Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户无效');
  JSON.parse(jsonText);
  return ['custom', {
    fee: FEE, payer: accountId, required_auths: [], id: 0,
    data: encodeStorageData(catalog, key, jsonText, false),
  }];
}

export function buildStorageRemove(accountId: string, catalog: string, keys: string[]): [string, Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户无效');
  if (!keys.length) throw new Error('请选择要删除的记录');
  return ['custom', {
    fee: FEE, payer: accountId, required_auths: [], id: 0,
    data: bytesToHex(packStorage({ remove: true, catalog, entries: keys.map((key) => ({ key, value: null })) })),
  }];
}

export function groupByCatalog(rows: StorageRecord[]): Array<{ catalog: string; grid: boolean; rows: StorageRecord[] }> {
  const map = new Map<string, StorageRecord[]>();
  for (const row of rows) {
    const list = map.get(row.catalog) ?? [];
    list.push(row);
    map.set(row.catalog, list);
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([catalog, list]) => ({
    catalog, grid: catalog === GRID_CATALOG, rows: list,
  }));
}

function asRecord(row: { id?: string; catalog?: string; key?: string; value?: unknown; last_update?: string; updated?: string }): StorageRecord | null {
  const catalog = String(row.catalog ?? '');
  const key = String(row.key ?? '');
  if (!catalog || !key) return null;
  const parsed = parseStoredJson(row.value);
  return {
    id: String(row.id ?? `${catalog}:${key}`),
    catalog,
    key,
    value: parsed.text,
    json: parsed.json,
    updated: row.last_update || row.updated,
    size: TEXT.encode(parsed.text).length,
    grid: catalog === GRID_CATALOG,
  };
}

function nextObjectId(id: string): string {
  const parts = id.split('.');
  return `${parts[0]}.${parts[1]}.${BigInt(parts[2] ?? '0') + 1n}`;
}

export async function loadAccountStorage(accountId: string): Promise<{ rows: StorageRecord[]; source: 'plugin' | 'history' }> {
  const found = new Map<string, StorageRecord>();
  try {
    let start: string | null = null;
    for (let page = 0; page < STORAGE_MAX_PAGES; page++) {
      const rows = await chain.call<Array<{ id?: string; catalog?: string; key?: string; value?: unknown; last_update?: string }>>(
        'custom_operations', 'get_storage_info', [accountId, null, null, STORAGE_PAGE, start],
      );
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const row of rows) {
        if (start && row.id === start) continue;
        const rec = asRecord(row);
        if (rec) found.set(`${rec.catalog}\0${rec.key}`, rec);
      }
      if (rows.length < STORAGE_PAGE) break;
      const last = rows[rows.length - 1]?.id;
      if (!last || last === start) break;
      start = nextObjectId(last);
    }
    if (found.size) return { rows: [...found.values()], source: 'plugin' };
  } catch { /* plugin may be absent */ }

  const live = new Map<string, StorageRecord>();
  try {
    let start = '1.11.0';
    const events: Array<{ remove: boolean; catalog: string; key: string; value: string | null }> = [];
    for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
      const history = await chain.call<Array<{ id?: string; op?: [number, Record<string, unknown>]; block_num?: number }>>(
        'history', 'get_account_history', [accountId, '1.11.0', HISTORY_PAGE, start],
      );
      if (!Array.isArray(history) || history.length === 0) break;
      for (const item of history) {
        if (item?.op?.[0] !== 35) continue;
        const decoded = decodeStorageData(String(item.op[1]?.data ?? ''));
        if (!decoded) continue;
        for (const entry of decoded.entries) {
          events.push({ remove: decoded.remove, catalog: decoded.catalog, key: entry.key, value: entry.value });
        }
      }
      if (history.length < HISTORY_PAGE) break;
      const oldest = history[history.length - 1]?.id;
      const n = Number(String(oldest ?? '').split('.')[2]);
      if (!Number.isInteger(n) || n <= 1) break;
      start = `1.11.${n - 1}`;
    }
    for (const event of events.reverse()) {
      const id = `${event.catalog}\0${event.key}`;
      if (event.remove || event.value == null) live.delete(id);
      else {
        const rec = asRecord({ catalog: event.catalog, key: event.key, value: event.value });
        if (rec) live.set(id, rec);
      }
    }
  } catch { /* listing stays empty */ }
  return { rows: [...live.values()], source: 'history' };
}

export { GRID_CATALOG };
