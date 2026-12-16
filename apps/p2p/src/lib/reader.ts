/**
 * 只读数据层。主数据源是 ES（https://es.bitshares.dev），公共 API 节点作备用。
 * 广告当前状态优先从 ES 里的 custom_operation 重放；ES 不可用时改读节点的 account_storage。
 * 全局通配跨全部月份会超时，所以按月索引查询协议标记。
 */
import { p2pConfig, type P2pConfig, type PublishedConfig } from './config';
import {
  CATALOG, decodeRecord, type AdRecord, type ArbiterListRecord, type ArbRulesRecord, type P2pRecord,
} from './protocol';
import { decodeCustomData } from './storage';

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
  headTime: number | null;
  node: string | null;
}

export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;
}

const PROTOCOL_HEX = [...new TextEncoder().encode('cwp2p')].map((b) => b.toString(16).padStart(2, '0')).join('');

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

export async function loadSnapshot(config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date()): Promise<Snapshot> {
  const head = await readHead(config.apiUrls, fetchFn).catch(() => ({ headTime: null, node: null }));
  try {
    const ops = await readEs(config.esUrl, monthIndexes(now, config.esLookbackMonths), fetchFn);
    return { source: 'es', ...applyOps(ops), ...head };
  } catch (e) {
    const esError = (e as Error).message || String(e);
    try {
      const node = await readNode(config.apiUrls, fetchFn);
      return { source: 'node', esError, ...node, headTime: node.headTime ?? head.headTime, node: node.node ?? head.node };
    } catch (nodeError) {
      throw new Error(`${esError}；${(nodeError as Error).message}`);
    }
  }
}

interface RawOp {
  payer: string;
  requiredAuths: string[];
  dataHex: string;
  blockTime: number;
  blockNum: number;
  trxInBlock: number;
  opInTrx: number;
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

async function readEs(esUrl: string, indexes: string[], fetchFn: FetchLike): Promise<RawOp[]> {
  const ops: RawOp[] = [];
  for (const index of indexes) {
    let searchAfter: unknown[] | undefined;
    for (let page = 0; page < 10; page++) {
      const body: Record<string, unknown> = {
        size: 100,
        track_total_hits: false,
        timeout: '8s',
        sort: [{ operation_id_num: 'asc' }],
        query: { bool: { filter: [{ term: { operation_type: 35 } }, { wildcard: { 'operation_history.op.keyword': `*${PROTOCOL_HEX}*` } }] } },
        _source: ['operation_history.op', 'operation_history.trx_in_block', 'operation_history.op_in_trx', 'block_data'],
      };
      if (searchAfter) body.search_after = searchAfter;
      const res = await fetchFn(`${esUrl.replace(/\/+$/, '')}/${index}/_search`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      if (res.status === 404) break;
      if (!res.ok) throw new Error(`ES HTTP ${res.status}`);
      const json = await res.json() as { timed_out?: boolean; hits?: { hits?: { sort?: unknown[]; _source?: EsSource }[] } };
      if (json.timed_out) throw new Error('ES 查询超时');
      const hits = json.hits?.hits ?? [];
      for (const hit of hits) {
        const parsed = parseEsHit(hit._source);
        if (parsed) ops.push(parsed);
      }
      if (hits.length < 100) break;
      searchAfter = hits[hits.length - 1]?.sort;
      if (!searchAfter) break;
    }
  }
  return ops;
}

interface EsSource {
  operation_history?: { op?: unknown; trx_in_block?: number; op_in_trx?: number };
  block_data?: { block_num?: number; block_time?: string; trx_id?: string };
}

function parseEsHit(source: EsSource | undefined): RawOp | null {
  if (!source) return null;
  const opText = source.operation_history?.op;
  const op = typeof opText === 'string' ? JSON.parse(opText) as unknown : opText;
  if (!Array.isArray(op) || op[0] !== 35 || !op[1] || typeof op[1] !== 'object') return null;
  const data = op[1] as { payer?: string; required_auths?: string[]; data?: string };
  if (typeof data.payer !== 'string' || typeof data.data !== 'string') return null;
  const blockTime = chainTime(source.block_data?.block_time) ?? 0;
  return {
    payer: data.payer,
    requiredAuths: Array.isArray(data.required_auths) ? data.required_auths.filter((id) => typeof id === 'string') : [],
    dataHex: data.data,
    blockTime,
    blockNum: Number(source.block_data?.block_num ?? 0),
    trxInBlock: Number(source.operation_history?.trx_in_block ?? 0),
    opInTrx: Number(source.operation_history?.op_in_trx ?? 0),
  };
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
async function nodeCall(url: string, api: string, method: string, params: unknown[], fetchFn: FetchLike): Promise<unknown> {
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
  const rows = await nodeCall(url, 'database', 'get_full_accounts', [ids, false], fetchFn) as [string, { account?: { name?: string; owner?: unknown; active?: unknown }; balances?: { asset_type?: string; balance?: string | number }[] }][];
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
  return out;
}
