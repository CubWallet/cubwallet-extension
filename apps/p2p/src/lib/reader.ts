/**
 * 只读数据层。主数据源是 ES（https://es.bitshares.dev），公共 API 节点作备用。
 *
 * 广告、参数、仲裁人名单和仲裁规则的当前内容以节点 custom_operations.get_storage_info
 * 为准，和 account_storage 的当前索引一致。按月重放 ES 只用来给这些记录补区块时间，
 * 以及读取订单事件。account_history 被节点裁剪时，存储索引里的当前值仍然在。
 *
 * 订单号优先用交易 ID。ES 命中的 block_data.trx_id 会传下去。节点历史对象本身没有
 * trx_id，读取订单事件时用 get_transaction 算出同一个 ID。
 */
import { p2pConfig, type P2pConfig, type PublishedConfig } from './config';
import {
  browserCacheStore, incrementalMinId, maxOperationId, mergeCachedOps, pruneOpsBefore, readEsCache, writeEsCache,
  type EsCacheStore,
} from './escache';
import type { ChainOp } from './events';
import {
  CATALOG, PROTOCOL, TRX_RE, decodeRecord, orderIdFromLoc, type AdRecord, type ArbiterListRecord, type ArbRulesRecord, type P2pRecord,
} from './protocol';
import { rememberAccountNames } from './account-names';
import { decodeCustomData } from './storage';
import { transactionIdOfNodeTransaction } from './trx';

export interface ListedAd {
  account: string;
  key: string;
  ref: string;
  updated: number;
  ad: AdRecord;
}

export interface Snapshot {
  source: 'es' | 'node';
  esError?: string;
  ads: ListedAd[];
  published: PublishedConfig;
  delistAt: Record<string, number>;
  /** ES 扫到的 JSON 事件。订单号用其中的 trxId。 */
  customOps: ChainOp[];
  headTime: number | null;
  node: string | null;
  /** 节点广告已经返回，ES 还在补更新时间和订单事件。 */
  esPending?: boolean;
}

export interface LoadSnapshotOptions {
  onPartial?: (snap: Snapshot) => void;
  /** 传入则使用这份缓存；`null` 表示禁用。省略时仅在浏览器默认 fetch 下启用 localStorage。 */
  cache?: EsCacheStore | null;
}

export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;
}

/**
 * 全局扫描 custom_operation。只按 operation_type: 35 过滤。
 * 主网近几个月这类操作只有几十条，ES 内部耗时很短。cwp2p 协议头在前端解码后过滤，
 * 不再用前导通配符扫 operation_history.op。增量刷新时再加上 operation_id_num 下限。
 */
export function esCustomOpQuery(searchAfter?: unknown[], minOperationId?: number): Record<string, unknown> {
  const filter: Record<string, unknown>[] = [{ term: { operation_type: 35 } }];
  if (minOperationId != null && minOperationId > 0) filter.push({ range: { operation_id_num: { gte: minOperationId } } });
  const body: Record<string, unknown> = {
    size: 100,
    track_total_hits: false,
    timeout: '8s',
    sort: [{ operation_id_num: 'asc' }],
    query: { bool: { filter } },
    _source: ['operation_id_num', 'operation_history.op', 'operation_history.trx_in_block', 'operation_history.op_in_trx', 'operation_history.is_virtual', 'operation_history.virtual_op', 'block_data'],
  };
  if (searchAfter) body.search_after = searchAfter;
  return body;
}

/** 多月索引一次查完。ignore_unavailable 让尚未建好的月份索引直接跳过，而不是整次 404。 */
export function esSearchUrl(esUrl: string, indexes: readonly string[], ignoreUnavailable = true): string {
  const path = `${esUrl.replace(/\/+$/, '')}/${indexes.join(',')}/_search`;
  return ignoreUnavailable ? `${path}?ignore_unavailable=true` : path;
}

export function monthIndexes(now: Date, count: number): string[] {
  const out: string[] = [];
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  for (let i = 0; i < count; i++) {
    const month = String(cursor.getUTCMonth() + 1).padStart(2, '0');
    out.push(`bitshares-${cursor.getUTCFullYear()}-${month}`);
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  return out;
}

export function chainTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function lookbackStart(indexes: readonly string[]): number | null {
  const oldest = indexes[indexes.length - 1];
  const match = /^bitshares-(\d{4})-(\d{2})$/.exec(oldest ?? '');
  if (!match) return null;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1) / 1000);
}

/** JSON 事件看 p=cwp2p；存储记录看 catalog 是否属于 cwp2p。其它 custom_operation 丢掉。 */
export function isCwp2pRaw(op: Pick<RawOp, 'dataHex'>): boolean {
  const decoded = decodeCustomData(op.dataHex);
  if (decoded.kind === 'json') {
    return !!decoded.value && typeof decoded.value === 'object' && (decoded.value as { p?: unknown }).p === PROTOCOL;
  }
  if (decoded.kind === 'storage') return decoded.map.catalog === PROTOCOL || decoded.map.catalog.startsWith(`${PROTOCOL}.`);
  return false;
}

export async function loadSnapshot(config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date(), options: LoadSnapshotOptions = {}): Promise<Snapshot> {
  const indexes = monthIndexes(now, config.esLookbackMonths);
  const cache = options.cache === undefined ? (fetchFn === fetch ? browserCacheStore() : null) : options.cache;
  const esTask = readEsCached(config, indexes, fetchFn, cache).then(
    (ops) => ({ ok: true as const, ops }),
    (error: unknown) => ({ ok: false as const, error: (error as Error).message || String(error) }),
  );
  const nodeTask = readNode(config.apiUrls, fetchFn).then(
    (node) => ({ ok: true as const, node }),
    (error: unknown) => ({ ok: false as const, error: (error as Error).message || String(error) }),
  );
  const headTask = readHead(config.apiUrls, fetchFn).catch(() => ({ headTime: null, node: null }));

  const nodeResult = await nodeTask;
  if (nodeResult.ok) {
    options.onPartial?.(nodeSnapshot(nodeResult.node, null));
  }

  const [esResult, head] = await Promise.all([esTask, headTask]);
  let esError: string | undefined;
  let replay: ReturnType<typeof applyOps> | null = null;
  let customOps: ChainOp[] = [];
  if (esResult.ok) {
    replay = applyOps(esResult.ops);
    customOps = chainOpsFromRaw(esResult.ops);
  } else {
    esError = esResult.error;
  }

  if (nodeResult.ok) {
    const node = nodeResult.node;
    const base = {
      ads: replay ? overlayUpdated(node.ads, replay.ads) : node.ads,
      published: node.published,
      delistAt: replay?.delistAt ?? {},
      customOps,
      headTime: node.headTime ?? head.headTime,
      node: node.node ?? head.node,
    };
    // 当前目录来自 account_storage。ES 失败时来源记为节点；ES 成功时仍用存储里的当前记录，避免只扫最近几个月把旧广告丢掉。
    return esError && !replay ? { source: 'node', esError, ...base } : { source: 'es', esError, ...base };
  }
  const storageError = nodeResult.error;
  if (replay) throw new Error(`当前广告存储读取失败：${storageError}`);
  throw new Error(`${esError}；${storageError}`);
}

function nodeSnapshot(node: Pick<Snapshot, 'ads' | 'published' | 'delistAt' | 'headTime' | 'node'>, esError: string | null): Snapshot {
  return {
    source: 'node',
    ...(esError ? { esError } : {}),
    ads: node.ads,
    published: node.published,
    delistAt: {},
    customOps: [],
    headTime: node.headTime,
    node: node.node,
    esPending: true,
  };
}

export interface RawOp {
  payer: string;
  requiredAuths: string[];
  dataHex: string;
  blockTime: number;
  blockNum: number;
  trxInBlock: number;
  opInTrx: number;
  /** ES 的 operation_id_num。增量缓存用它判断已经扫到哪里。 */
  operationId?: number;
  /** 下单事件所在交易的 ID。没有时订单号退回 b区块.序号。 */
  trxId?: string;
  /**
   * 没有交易 ID 的原因。
   * absent：ES 文档没有 block_data.trx_id（当前主网 custom_operation 索引里这个字段都有）。
   * virtual：虚拟操作不是用户提交的交易，节点历史也不附带 trx_id，并且取不到触发它的那笔交易。
   */
  trxMissing?: 'absent' | 'virtual';
}

export function chainOpFromRaw(raw: RawOp): ChainOp {
  const decoded = decodeCustomData(raw.dataHex);
  return {
    blockNum: raw.blockNum,
    trxInBlock: raw.trxInBlock,
    opInTrx: raw.opInTrx,
    blockTime: raw.blockTime,
    trxId: raw.trxId,
    trxMissing: raw.trxId ? undefined : raw.trxMissing,
    op: {
      type: 'custom',
      payer: raw.payer,
      requiredAuths: raw.requiredAuths,
      data: decoded.kind === 'json' ? decoded.value : raw.dataHex,
    },
  };
}

export function chainOpsFromRaw(ops: readonly RawOp[]): ChainOp[] {
  return ops.filter((op) => isCwp2pRaw(op) && decodeCustomData(op.dataHex).kind === 'json').map(chainOpFromRaw);
}

/** 订单号。有交易 ID 时用交易 ID。 */
export function orderIdOf(op: Pick<RawOp, 'trxId' | 'blockNum' | 'trxInBlock'>): string {
  return orderIdFromLoc(op);
}

export function applyOps(ops: readonly RawOp[]): Pick<Snapshot, 'ads' | 'published' | 'delistAt'> {
  const slots = new Map<string, { account: string; key: string; catalog: string; value: unknown; updated: number }>();
  const published: PublishedConfig = { params: [], arbiters: [], rules: [] };
  const delistAt: Record<string, number> = {};
  const sorted = [...ops].sort((a, b) => a.blockNum - b.blockNum || a.trxInBlock - b.trxInBlock || a.opInTrx - b.opInTrx || a.blockTime - b.blockTime);
  for (const op of sorted) {
    const decoded = decodeCustomData(op.dataHex);
    if (decoded.kind === 'storage') {
      for (const entry of decoded.map.entries) {
        const id = `${op.payer}/${decoded.map.catalog}/${entry.key}`;
        if (decoded.map.remove || entry.value == null) { slots.delete(id); continue; }
        let value: unknown;
        try { value = JSON.parse(entry.value); } catch { continue; }
        slots.set(id, { account: op.payer, key: entry.key, catalog: decoded.map.catalog, value, updated: op.blockTime });
      }
      continue;
    }
    if (decoded.kind !== 'json') continue;
    const record = decodeRecord(decoded.value);
    if (!record.ok) continue;
    notePublished(published, record.record, op);
    if (record.record.t === 'delist_all' && op.payer === record.record.merchant) {
      delistAt[record.record.merchant] = Math.max(delistAt[record.record.merchant] ?? 0, op.blockTime);
    }
  }
  for (const slot of slots.values()) noteSlot(published, slot.account, slot.catalog, slot.value, slot.updated, delistAt);
  const ads: ListedAd[] = [];
  for (const slot of slots.values()) {
    if (slot.catalog !== CATALOG.ad) continue;
    const decoded = decodeRecord(slot.value);
    if (!decoded.ok || decoded.record.t !== 'ad' || decoded.record.status !== 'open') continue;
    if ((delistAt[slot.account] ?? -1) >= slot.updated) continue;
    ads.push({ account: slot.account, key: slot.key, ref: `${slot.account}/${slot.key}`, updated: slot.updated, ad: decoded.record });
  }
  ads.sort((a, b) => a.updated - b.updated || (a.ref < b.ref ? -1 : 1));
  return { ads, published, delistAt };
}

function notePublished(published: PublishedConfig, record: P2pRecord, op: RawOp) {
  if (record.t === 'params') published.params.push({ payer: op.payer, record, at: op.blockTime });
  if (record.t === 'arbiter_list') published.arbiters.push({ payer: op.payer, ids: record.arbiters, at: op.blockTime });
  if (record.t === 'arb_rules') published.rules.push({ payer: op.payer, record, at: op.blockTime });
}

function noteSlot(published: PublishedConfig, payer: string, catalog: string, value: unknown, _updated: number, _delist: Record<string, number>) {
  const decoded = decodeRecord(value);
  if (!decoded.ok) return;
  if (catalog === CATALOG.params && decoded.record.t === 'params') published.params.push({ payer, record: decoded.record, at: _updated });
  if (catalog === CATALOG.arbiters && decoded.record.t === 'arbiter_list') published.arbiters.push({ payer, ids: (decoded.record as ArbiterListRecord).arbiters, at: _updated });
  if (catalog === CATALOG.rules && decoded.record.t === 'arb_rules') published.rules.push({ payer, record: decoded.record as ArbRulesRecord, at: _updated });
}

async function readEsCached(config: P2pConfig, indexes: string[], fetchFn: FetchLike, cache: EsCacheStore | null): Promise<RawOp[]> {
  const cached = readEsCache(cache, config.esUrl, config.esLookbackMonths, indexes);
  const minId = cached && cached.lastId > 0 ? incrementalMinId(cached.lastId) : 0;
  let scanned: RawOp[];
  try {
    scanned = await readEs(config.esUrl, indexes, fetchFn, minId > 0 ? minId : undefined);
  } catch (error) {
    if (minId > 0) scanned = await readEs(config.esUrl, indexes, fetchFn);
    else throw error;
  }
  const start = lookbackStart(indexes);
  const merged = pruneOpsBefore(
    minId > 0 && cached ? mergeCachedOps(cached.ops, scanned, minId) : scanned,
    start,
  ) as RawOp[];
  const lastId = maxOperationId(scanned, cached?.lastId ?? 0);
  const kept = merged.filter(isCwp2pRaw);
  writeEsCache(cache, {
    v: 1,
    esUrl: config.esUrl,
    lookbackMonths: config.esLookbackMonths,
    indexes,
    lastId: lastId || maxOperationId(kept),
    ops: kept,
  });
  return kept;
}

export async function readEs(esUrl: string, indexes: string[], fetchFn: FetchLike, minOperationId?: number): Promise<RawOp[]> {
  try {
    return await readEsFromUrl(esSearchUrl(esUrl, indexes, true), fetchFn, minOperationId, indexes.length === 1);
  } catch (error) {
    if (indexes.length <= 1) {
      if (isMissingIndex(error)) return [];
      throw error;
    }
    const parts = await Promise.all(indexes.map(async (index) => {
      try {
        return await readEsFromUrl(esSearchUrl(esUrl, [index], true), fetchFn, minOperationId, true);
      } catch (inner) {
        if (isMissingIndex(inner)) return [] as RawOp[];
        return readEsFromUrl(esSearchUrl(esUrl, [index], false), fetchFn, minOperationId, true);
      }
    }));
    return parts.flat();
  }
}

async function readEsFromUrl(url: string, fetchFn: FetchLike, minOperationId: number | undefined, missingOk: boolean): Promise<RawOp[]> {
  const ops: RawOp[] = [];
  let searchAfter: unknown[] | undefined;
  for (let page = 0; page < 10; page++) {
    const body = esCustomOpQuery(searchAfter, minOperationId);
    const res = await fetchFn(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (res.status === 404 && missingOk) return ops;
    if (!res.ok) throw new Error(`ES HTTP ${res.status}`);
    const json = await res.json() as { timed_out?: boolean; hits?: { hits?: { sort?: unknown[]; _source?: EsSource }[] } };
    if (json.timed_out) throw new Error('ES 查询超时');
    const hits = json.hits?.hits ?? [];
    for (const hit of hits) {
      const parsed = parseEsHit(hit._source);
      if (!parsed) continue;
      if (!parsed.operationId && Array.isArray(hit.sort) && typeof hit.sort[0] === 'number') parsed.operationId = hit.sort[0];
      ops.push(parsed);
    }
    if (hits.length < 100) break;
    searchAfter = hits[hits.length - 1]?.sort;
    if (!searchAfter) break;
  }
  return ops;
}

function isMissingIndex(error: unknown): boolean {
  return error instanceof Error && /ES HTTP 404/.test(error.message);
}

interface EsSource {
  operation_id_num?: number;
  operation_history?: { op?: unknown; trx_in_block?: number; op_in_trx?: number; is_virtual?: boolean; virtual_op?: number };
  block_data?: { block_num?: number; block_time?: string; trx_id?: string };
}

export function parseEsHit(source: EsSource | undefined): RawOp | null {
  if (!source) return null;
  const opText = source.operation_history?.op;
  const op = typeof opText === 'string' ? JSON.parse(opText) as unknown : opText;
  if (!Array.isArray(op) || op[0] !== 35 || !op[1] || typeof op[1] !== 'object') return null;
  const data = op[1] as { payer?: string; required_auths?: string[]; data?: string };
  if (typeof data.payer !== 'string' || typeof data.data !== 'string') return null;
  const blockTime = chainTime(source.block_data?.block_time) ?? 0;
  const trxId = normalizeTrxId(source.block_data?.trx_id);
  const virtual = source.operation_history?.is_virtual === true || (source.operation_history?.virtual_op ?? 0) !== 0;
  const operationId = Number(source.operation_id_num);
  return {
    payer: data.payer,
    requiredAuths: Array.isArray(data.required_auths) ? data.required_auths.filter((id) => typeof id === 'string') : [],
    dataHex: data.data,
    blockTime,
    blockNum: Number(source.block_data?.block_num ?? 0),
    trxInBlock: Number(source.operation_history?.trx_in_block ?? 0),
    opInTrx: Number(source.operation_history?.op_in_trx ?? 0),
    ...(Number.isSafeInteger(operationId) && operationId > 0 ? { operationId } : {}),
    ...(trxId ? { trxId } : { trxMissing: virtual ? 'virtual' as const : 'absent' as const }),
  };
}

function normalizeTrxId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = value.toLowerCase();
  return TRX_RE.test(id) ? id : undefined;
}

async function readNode(urls: readonly string[], fetchFn: FetchLike): Promise<Pick<Snapshot, 'ads' | 'published' | 'delistAt' | 'headTime' | 'node'>> {
  let last = '没有可用的公共节点';
  for (const url of urls) {
    try {
      const call = (api: string, method: string, params: unknown[]) => nodeCall(url, api, method, params, fetchFn);
      const [ads, params, arbiters, rules, head] = await Promise.all([
        listCatalog(call, CATALOG.ad),
        listCatalog(call, CATALOG.params),
        listCatalog(call, CATALOG.arbiters),
        listCatalog(call, CATALOG.rules),
        call('database', 'get_dynamic_global_properties', []).catch(() => null),
      ]);
      const published: PublishedConfig = { params: [], arbiters: [], rules: [] };
      const listed: ListedAd[] = [];
      for (const row of ads) {
        const decoded = decodeRecord(row.value);
        if (!decoded.ok || decoded.record.t !== 'ad' || decoded.record.status !== 'open') continue;
        listed.push({ account: row.account, key: row.key, ref: `${row.account}/${row.key}`, updated: 0, ad: decoded.record });
      }
      for (const row of [...params, ...arbiters, ...rules]) {
        const decoded = decodeRecord(row.value);
        if (!decoded.ok) continue;
        if (decoded.record.t === 'params') published.params.push({ payer: row.account, record: decoded.record, at: 0 });
        if (decoded.record.t === 'arbiter_list') published.arbiters.push({ payer: row.account, ids: decoded.record.arbiters, at: 0 });
        if (decoded.record.t === 'arb_rules') published.rules.push({ payer: row.account, record: decoded.record, at: 0 });
      }
      return { ads: listed, published, delistAt: {}, headTime: chainTime((head as { time?: string } | null)?.time), node: url };
    } catch (e) {
      last = (e as Error).message;
    }
  }
  throw new Error(last);
}

interface StorageRow { id: string; account: string; catalog: string; key: string; value: unknown }

/**
 * account_storage 的当前索引，不是 account_history。
 * 节点按账户裁剪操作历史时，这里的广告和已发布记录仍然保留。
 */
async function listCatalog(call: (api: string, method: string, params: unknown[]) => Promise<unknown>, catalog: string): Promise<StorageRow[]> {
  const out: StorageRow[] = [];
  let start: string | null = null;
  for (let page = 0; page < 20; page++) {
    const rows = await call('custom_operations', 'get_storage_info', [null, catalog, null, 100, start]) as StorageRow[];
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) {
      if (!row || row.id === start) continue;
      out.push(row);
    }
    if (rows.length < 100) break;
    start = nextId(rows[rows.length - 1]!.id);
  }
  return out;
}

function overlayUpdated(storageAds: ListedAd[], replayed: ListedAd[]): ListedAd[] {
  const times = new Map(replayed.map((ad) => [ad.ref, ad.updated]));
  return storageAds.map((ad) => {
    const updated = times.get(ad.ref);
    return updated ? { ...ad, updated } : ad;
  });
}

export interface NodeHistoryItem {
  block_num: number;
  trx_in_block: number;
  op_in_trx: number;
  block_time?: string;
  virtual_op?: number;
  is_virtual?: boolean;
  op: [number, { payer?: string; required_auths?: string[]; data?: string }];
}

export type NodeCaller = (api: string, method: string, params: unknown[]) => Promise<unknown>;

/**
 * 把节点 account_history 里的 custom_operation 变成带交易 ID 的链上操作。
 * 历史对象没有 trx_id。非虚拟操作用 get_transaction(block_num, trx_in_block) 计算。
 * 虚拟操作不是用户提交的交易；取不到触发交易时订单号只能退回 b区块.序号。
 * 下单事件是用户发出的 custom_operation，不是虚拟操作。
 * 节点裁剪 account_history 只会让这里少看到旧操作，不会改变 get_storage_info 里的当前广告。
 */
export async function customOpsFromNodeHistory(items: readonly NodeHistoryItem[], call: NodeCaller): Promise<ChainOp[]> {
  const out: ChainOp[] = [];
  for (const item of items) {
    if (item.op?.[0] !== 35 || typeof item.op[1]?.data !== 'string' || typeof item.op[1]?.payer !== 'string') continue;
    if (!isCwp2pRaw({ dataHex: item.op[1].data })) continue;
    const resolved = await trxIdForHistoryItem(item, call);
    const raw: RawOp = {
      payer: item.op[1].payer,
      requiredAuths: Array.isArray(item.op[1].required_auths) ? item.op[1].required_auths.filter((id) => typeof id === 'string') : [],
      dataHex: item.op[1].data,
      blockTime: chainTime(item.block_time) ?? 0,
      blockNum: item.block_num,
      trxInBlock: item.trx_in_block,
      opInTrx: item.op_in_trx,
      ...(resolved.trxId ? { trxId: resolved.trxId } : { trxMissing: resolved.missing }),
    };
    out.push(chainOpFromRaw(raw));
  }
  return out;
}

async function trxIdForHistoryItem(item: NodeHistoryItem, call: NodeCaller): Promise<{ trxId?: string; missing: 'absent' | 'virtual' }> {
  try {
    const tx = await call('database', 'get_transaction', [item.block_num, item.trx_in_block]);
    if (!tx || typeof tx !== 'object') throw new Error('没有交易');
    return { trxId: await transactionIdOfNodeTransaction(tx as Record<string, unknown>), missing: 'absent' };
  } catch {
    const virtual = item.is_virtual === true || (item.virtual_op ?? 0) !== 0;
    return { missing: virtual ? 'virtual' : 'absent' };
  }
}

function nextId(id: string): string {
  const parts = id.split('.');
  return `${parts[0]}.${parts[1]}.${BigInt(parts[2] ?? '0') + 1n}`;
}

async function readHead(urls: readonly string[], fetchFn: FetchLike): Promise<{ headTime: number | null; node: string | null }> {
  for (const url of urls) {
    try {
      const head = await nodeCall(url, 'database', 'get_dynamic_global_properties', [], fetchFn) as { time?: string };
      return { headTime: chainTime(head?.time), node: url };
    } catch { /* 换下一个节点 */ }
  }
  return { headTime: null, node: null };
}

export function apiWebSocketUrl(httpUrl: string): string {
  if (/^wss?:\/\//.test(httpUrl)) return httpUrl;
  const url = new URL(httpUrl);
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  if (url.pathname === '/' || url.pathname === '') url.pathname = '/ws';
  return url.toString();
}

/** 浏览器里走 WebSocket。公共节点的 HTTP 接口不返回跨域头，页面直接 fetch 会被拦住。测试注入的 fetch 仍走 HTTP。 */
export async function nodeCall(url: string, api: string, method: string, params: unknown[], fetchFn: FetchLike): Promise<unknown> {
  if (fetchFn === fetch && typeof WebSocket === 'function') {
    try { return await wsCall(url, api, method, params); } catch { /* 再试 HTTP */ }
  }
  return rpc(url, api, method, params, fetchFn);
}

const sockets = new Map<string, Promise<WebSocket>>();

function wsCall(url: string, api: string, method: string, params: unknown[], timeoutMs = 15000): Promise<unknown> {
  return openSocket(apiWebSocketUrl(url)).then((ws) => new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1_000_000_000);
    const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error(`${method}: 超时`)); }, timeoutMs);
    const onMessage = (ev: MessageEvent) => {
      let body: { id?: number; error?: { message?: string }; result?: unknown };
      try { body = JSON.parse(String(ev.data)) as typeof body; } catch { return; }
      if (body.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      if (body.error) reject(new Error(body.error.message ?? '节点返回错误'));
      else resolve(body.result);
    };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method: 'call', params: [api, method, params] }));
  }));
}

function openSocket(url: string): Promise<WebSocket> {
  const existing = sockets.get(url);
  if (existing) return existing;
  const opening = new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => { ws.close(); reject(new Error(`无法连接 ${url}`)); }, 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(ws); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`无法连接 ${url}`)); });
    ws.addEventListener('close', () => { if (sockets.get(url) === opening) sockets.delete(url); });
  });
  sockets.set(url, opening);
  opening.catch(() => { if (sockets.get(url) === opening) sockets.delete(url); });
  return opening;
}

export async function rpc(url: string, api: string, method: string, params: unknown[], fetchFn: FetchLike, timeoutMs = 15000): Promise<unknown> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: [api, method, params] }),
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`节点 HTTP ${res.status}`);
    const body = await res.json() as { error?: { message?: string }; result?: unknown };
    if (body.error) throw new Error(body.error.message ?? '节点返回错误');
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadAccounts(url: string, ids: string[], fetchFn: FetchLike = fetch): Promise<Map<string, { name: string; owner: unknown; active: unknown; balances: { asset_id: string; amount: string }[] }>> {
  const out = new Map<string, { name: string; owner: unknown; active: unknown; balances: { asset_id: string; amount: string }[] }>();
  if (!ids.length) return out;
  const rows: [string, { account?: { name?: string; owner?: unknown; active?: unknown }; balances?: { asset_type?: string; balance?: string | number }[] }][] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const part = await nodeCall(url, 'database', 'get_full_accounts', [ids.slice(i, i + 100), false], fetchFn) as typeof rows;
    rows.push(...(part ?? []));
  }
  for (const row of rows ?? []) {
    const full = row?.[1];
    if (!full?.account) continue;
    out.set(row[0], {
      name: full.account.name ?? row[0],
      owner: full.account.owner,
      active: full.account.active,
      balances: (full.balances ?? []).map((b) => ({ asset_id: String(b.asset_type), amount: String(b.balance ?? '0') })),
    });
  }
  if (out.size) rememberAccountNames([...out.entries()].map(([id, row]) => ({ id, name: row.name })));
  return out;
}
