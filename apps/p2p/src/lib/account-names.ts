/**
 * 把链上账户号 1.2.x 解析成账户名，只用于页面展示。
 * 协议读写、签名、路由和过滤仍然只用账户号。
 *
 * 查询走节点 database.get_accounts，按批去重。结果放在内存里，并写入轻量本地缓存，
 * 刷新时先显示已缓存的名字，避免再挡首屏。查询失败时继续显示原来的账户号。
 */
import { p2pConfig } from './config';
import { browserCacheStore, type EsCacheStore } from './escache';
import { ACCOUNT_RE } from './protocol';
import { nodeCall, type FetchLike } from './reader';

export const ACCOUNT_NAME_CACHE_VERSION = 1;
export const ACCOUNT_NAME_BATCH = 100;
export const ACCOUNT_NAME_CACHE_KEY = `cwp2p.account-names.v${ACCOUNT_NAME_CACHE_VERSION}`;

export interface ResolveAccountNamesOptions {
  apiUrl?: string;
  fetchFn?: FetchLike;
  /** 传入则使用这份缓存；`null` 表示不读写持久化缓存。省略时在浏览器默认 fetch 下使用 localStorage。 */
  store?: EsCacheStore | null;
}

const memory = new Map<string, string>();
const failed = new Set<string>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const queued = new Set<string>();

let hydrated = false;
let pumping: Promise<void> | null = null;
let activeStore: EsCacheStore | null | undefined;
let activeFetch: FetchLike = fetch;
let activeApi = p2pConfig.apiUrls[0] ?? '';

export function isAccountId(value: string | null | undefined): value is string {
  return typeof value === 'string' && ACCOUNT_RE.test(value);
}

export function uniqueAccountIds(ids: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!isAccountId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function peekAccountName(id: string | null | undefined): string | null {
  if (!isAccountId(id)) return null;
  hydrate();
  return memory.get(id) ?? null;
}

/** 已解析则返回账户名，否则返回原来的账户号。空值返回空字符串。 */
export function displayAccountName(id: string | null | undefined): string {
  if (!id) return '';
  return peekAccountName(id) || id;
}

export function replaceAccountIds(text: string): string {
  return text.replace(/1\.2\.(?:0|[1-9]\d*)/g, (id) => displayAccountName(id));
}

export function rememberAccountName(id: string, name: string): void {
  if (!isAccountId(id)) return;
  const trimmed = name.trim();
  if (!trimmed || trimmed === id) return;
  hydrate();
  if (memory.get(id) === trimmed) return;
  memory.set(id, trimmed);
  failed.delete(id);
  schedulePersist();
  notify();
}

export function rememberAccountNames(rows: Iterable<readonly [string, string] | { id: string; name: string }>): void {
  let changed = false;
  hydrate();
  for (const row of rows) {
    const id = Array.isArray(row) ? row[0] : (row as { id: string; name: string }).id;
    const name = Array.isArray(row) ? row[1] : (row as { id: string; name: string }).name;
    if (!isAccountId(id)) continue;
    const trimmed = name.trim();
    if (!trimmed || trimmed === id || memory.get(id) === trimmed) continue;
    memory.set(id, trimmed);
    failed.delete(id);
    changed = true;
  }
  if (!changed) return;
  schedulePersist();
  notify();
}

export function subscribeAccountNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function requestAccountNames(ids: readonly (string | null | undefined)[], options: ResolveAccountNamesOptions = {}): void {
  applyOptions(options);
  hydrate();
  for (const id of uniqueAccountIds(ids)) {
    if (memory.has(id) || failed.has(id) || inflight.has(id)) continue;
    queued.add(id);
  }
  startPump();
}

export async function resolveAccountNames(ids: readonly (string | null | undefined)[], options: ResolveAccountNamesOptions = {}): Promise<Map<string, string>> {
  applyOptions(options);
  hydrate();
  const wanted = uniqueAccountIds(ids);
  requestAccountNames(wanted, options);
  while (pumping) await pumping;
  const out = new Map<string, string>();
  for (const id of wanted) {
    const name = memory.get(id);
    if (name) out.set(id, name);
  }
  return out;
}

export function readAccountNameCache(store: EsCacheStore | null | undefined): Record<string, string> {
  if (!store) return {};
  let raw: string | null;
  try { raw = store.getItem(ACCOUNT_NAME_CACHE_KEY); } catch { return {}; }
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; names?: unknown };
    if (parsed.v !== ACCOUNT_NAME_CACHE_VERSION || !parsed.names || typeof parsed.names !== 'object') return {};
    const names: Record<string, string> = {};
    for (const [id, name] of Object.entries(parsed.names as Record<string, unknown>)) {
      if (!isAccountId(id) || typeof name !== 'string') continue;
      const trimmed = name.trim();
      if (!trimmed || trimmed === id) continue;
      names[id] = trimmed;
    }
    return names;
  } catch {
    try { store.removeItem?.(ACCOUNT_NAME_CACHE_KEY); } catch { /* 清不掉就下次再当损坏处理 */ }
    return {};
  }
}

export function writeAccountNameCache(store: EsCacheStore | null | undefined, names: ReadonlyMap<string, string> | Record<string, string>): void {
  if (!store) return;
  const entries = names instanceof Map ? [...names.entries()] : Object.entries(names);
  const payload: Record<string, string> = {};
  for (const [id, name] of entries) {
    if (!isAccountId(id) || !name || name === id) continue;
    payload[id] = name;
  }
  try {
    store.setItem(ACCOUNT_NAME_CACHE_KEY, JSON.stringify({ v: ACCOUNT_NAME_CACHE_VERSION, names: payload }));
  } catch {
    try { store.removeItem?.(ACCOUNT_NAME_CACHE_KEY); } catch { /* 配额满时丢掉缓存，下次再查节点 */ }
  }
}

/** 测试用：清空内存、失败记录和进行中的请求。 */
export function resetAccountNameCache(options: { store?: EsCacheStore | null; hydrate?: boolean } = {}): void {
  memory.clear();
  failed.clear();
  inflight.clear();
  queued.clear();
  pumping = null;
  hydrated = options.hydrate === true ? false : true;
  activeStore = options.store;
  if (options.hydrate) hydrate();
}

function startPump(): void {
  if (!queued.size || pumping) return;
  pumping = Promise.resolve().then(pump).catch(() => undefined).finally(() => {
    pumping = null;
    if (queued.size) startPump();
  });
}

async function pump(): Promise<void> {
  while (queued.size) {
    const batch = [...queued];
    queued.clear();
    const job = fetchMissing(batch).catch(() => undefined);
    for (const id of batch) inflight.set(id, job);
    try { await job; } finally {
      for (const id of batch) inflight.delete(id);
    }
  }
}

async function fetchMissing(ids: readonly string[]): Promise<void> {
  const api = activeApi;
  if (!api) {
    for (const id of ids) failed.add(id);
    return;
  }
  let changed = false;
  for (let i = 0; i < ids.length; i += ACCOUNT_NAME_BATCH) {
    const batch = ids.slice(i, i + ACCOUNT_NAME_BATCH);
    try {
      const rows = await nodeCall(api, 'database', 'get_accounts', [batch], activeFetch) as ({ id?: string; name?: string } | null)[] | null;
      const found = new Set<string>();
      for (let index = 0; index < batch.length; index++) {
        const id = batch[index]!;
        const row = Array.isArray(rows) ? rows[index] : null;
        const name = typeof row?.name === 'string' ? row.name.trim() : '';
        if (!name || name === id) {
          failed.add(id);
          continue;
        }
        if (memory.get(id) !== name) {
          memory.set(id, name);
          changed = true;
        }
        failed.delete(id);
        found.add(id);
      }
      for (const id of batch) if (!found.has(id) && !memory.has(id)) failed.add(id);
    } catch {
      // 整批失败时不记失败，页面继续显示账户号，下次还可以再查。
    }
  }
  if (!changed) return;
  schedulePersist();
  notify();
}

function applyOptions(options: ResolveAccountNamesOptions): void {
  if (options.apiUrl) activeApi = options.apiUrl;
  if (options.fetchFn) activeFetch = options.fetchFn;
  if (options.store !== undefined) activeStore = options.store;
  else if (activeStore === undefined) activeStore = defaultStore(options.fetchFn ?? activeFetch);
}

function defaultStore(fetchFn: FetchLike): EsCacheStore | null {
  return fetchFn === fetch ? browserCacheStore() : null;
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  if (activeStore === undefined) activeStore = defaultStore(activeFetch);
  const cached = readAccountNameCache(activeStore);
  for (const [id, name] of Object.entries(cached)) {
    if (!memory.has(id)) memory.set(id, name);
  }
}

function schedulePersist(): void {
  if (activeStore === undefined) activeStore = defaultStore(activeFetch);
  writeAccountNameCache(activeStore, memory);
}

function notify(): void {
  for (const listener of listeners) listener();
}
