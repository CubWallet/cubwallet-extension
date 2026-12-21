/**
 * 浏览器本地缓存最近几个月的 cwp2p 自定义操作。
 * 键里带上 ES 地址和回看月数，避免换节点或换窗口后读到另一套数据。
 * 缓存损坏、版本不对或存储不可用时当作没有缓存，调用方改为全量拉取。
 */

export const ES_CACHE_VERSION = 1;
/** 增量拉取时往回多看一段 operation_id_num，避免刚上链或尚未不可逆的记录被漏掉。 */
export const ES_ID_LOOKBACK = 10_000;

export interface EsCacheStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface CachedRawOp {
  payer: string;
  requiredAuths: string[];
  dataHex: string;
  blockTime: number;
  blockNum: number;
  trxInBlock: number;
  opInTrx: number;
  trxId?: string;
  trxMissing?: 'absent' | 'virtual';
  operationId?: number;
}

export interface EsCacheBlob {
  v: number;
  esUrl: string;
  lookbackMonths: number;
  indexes: string[];
  lastId: number;
  ops: CachedRawOp[];
}

export function normalizeEsUrl(esUrl: string): string {
  return esUrl.replace(/\/+$/, '').toLowerCase();
}

export function esCacheKey(esUrl: string, lookbackMonths: number): string {
  return `cwp2p.es.v${ES_CACHE_VERSION}:${normalizeEsUrl(esUrl)}:${lookbackMonths}`;
}

export function browserCacheStore(): EsCacheStore | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const probe = '__cwp2p_es_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}

export function memoryCacheStore(seed?: Record<string, string>): EsCacheStore {
  const data = new Map<string, string>(Object.entries(seed ?? {}));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

export function readEsCache(store: EsCacheStore | null | undefined, esUrl: string, lookbackMonths: number, indexes: readonly string[]): EsCacheBlob | null {
  if (!store) return null;
  let raw: string | null;
  try { raw = store.getItem(esCacheKey(esUrl, lookbackMonths)); } catch { return null; }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<EsCacheBlob>;
    if (parsed.v !== ES_CACHE_VERSION) return null;
    if (normalizeEsUrl(String(parsed.esUrl ?? '')) !== normalizeEsUrl(esUrl)) return null;
    if (parsed.lookbackMonths !== lookbackMonths) return null;
    if (!Array.isArray(parsed.indexes) || !Array.isArray(parsed.ops)) return null;
    if (!Number.isSafeInteger(parsed.lastId) || (parsed.lastId ?? 0) < 0) return null;
    const ops = parsed.ops.filter(isCachedOp);
    if (ops.length !== parsed.ops.length) return null;
    if (needsFullRefetch(parsed.indexes, indexes)) return null;
    return {
      v: ES_CACHE_VERSION,
      esUrl: normalizeEsUrl(esUrl),
      lookbackMonths,
      indexes: parsed.indexes.filter((item) => typeof item === 'string'),
      lastId: parsed.lastId ?? 0,
      ops,
    };
  } catch {
    try { store.removeItem?.(esCacheKey(esUrl, lookbackMonths)); } catch { /* 清不掉就下次再当损坏处理 */ }
    return null;
  }
}

export function writeEsCache(store: EsCacheStore | null | undefined, blob: EsCacheBlob): void {
  if (!store) return;
  try {
    store.setItem(esCacheKey(blob.esUrl, blob.lookbackMonths), JSON.stringify({
      ...blob,
      v: ES_CACHE_VERSION,
      esUrl: normalizeEsUrl(blob.esUrl),
    }));
  } catch {
    try { store.removeItem?.(esCacheKey(blob.esUrl, blob.lookbackMonths)); } catch { /* 配额满时丢掉缓存，下次全量拉取 */ }
  }
}

/** 回看窗口往更早的月份扩了，旧缓存覆盖不到，必须全量重拉。窗口往近处收则可以裁剪后继续用。 */
export function needsFullRefetch(cachedIndexes: readonly string[], currentIndexes: readonly string[]): boolean {
  const cachedOldest = cachedIndexes[cachedIndexes.length - 1];
  const currentOldest = currentIndexes[currentIndexes.length - 1];
  if (!cachedOldest || !currentOldest) return true;
  return currentOldest < cachedOldest;
}

export function incrementalMinId(lastId: number, lookback = ES_ID_LOOKBACK): number {
  if (!Number.isSafeInteger(lastId) || lastId <= 0) return 0;
  return Math.max(0, lastId - lookback);
}

export function opCacheKey(op: CachedRawOp): string {
  if (op.operationId && op.operationId > 0) return `id:${op.operationId}`;
  return `loc:${op.blockNum}:${op.trxInBlock}:${op.opInTrx}:${op.payer}:${op.dataHex}`;
}

export function mergeCachedOps(cached: readonly CachedRawOp[], fresh: readonly CachedRawOp[], minId: number): CachedRawOp[] {
  const kept = minId > 0 ? cached.filter((op) => (op.operationId ?? 0) < minId) : [];
  const map = new Map<string, CachedRawOp>();
  for (const op of [...kept, ...fresh]) map.set(opCacheKey(op), op);
  return [...map.values()].sort((a, b) => (a.operationId ?? 0) - (b.operationId ?? 0) || a.blockNum - b.blockNum || a.trxInBlock - b.trxInBlock || a.opInTrx - b.opInTrx);
}

export function pruneOpsBefore(ops: readonly CachedRawOp[], startTime: number | null): CachedRawOp[] {
  if (startTime == null) return [...ops];
  return ops.filter((op) => op.blockTime <= 0 || op.blockTime >= startTime);
}

export function maxOperationId(ops: readonly CachedRawOp[], fallback = 0): number {
  let max = fallback;
  for (const op of ops) {
    if (op.operationId && op.operationId > max) max = op.operationId;
  }
  return max;
}

function isCachedOp(value: unknown): value is CachedRawOp {
  if (!value || typeof value !== 'object') return false;
  const op = value as CachedRawOp;
  return typeof op.payer === 'string'
    && Array.isArray(op.requiredAuths)
    && typeof op.dataHex === 'string'
    && typeof op.blockTime === 'number'
    && typeof op.blockNum === 'number'
    && typeof op.trxInBlock === 'number'
    && typeof op.opInTrx === 'number';
}
