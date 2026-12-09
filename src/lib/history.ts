/**
 * Account history: Elasticsearch (bitshares-core elasticsearch plugin indices `bitshares-*`)
 * first, node `history.get_account_history` as fallback. Read-only, anonymous.
 *
 * Paging cursor = operation_history instance number (1.11.N): items are newest first and the
 * next page holds ops with N < cursor. The same cursor works for both sources.
 */
export interface HistoryItem {
  /** 1.11.N */
  id: string;
  /** account_history sequence (ES only) */
  sequence?: number;
  block_num: number;
  /** UTC, no zone suffix, e.g. 2026-11-28T12:27:21 (node source: from block header) */
  time?: string;
  trx_id?: string;
  trx_in_block: number;
  op_in_trx: number;
  op: [number, Record<string, any>];
  result?: unknown;
}
export interface HistoryPage {
  items: HistoryItem[];
  /** pass as `before` for the next (older) page; null = no more */
  next: number | null;
  source: 'es' | 'node';
  /** set when ES was tried and failed (then source = 'node') */
  esError?: string;
}
export interface HistoryQuery {
  accountId: string;
  limit?: number;
  /** only ops with instance < before */
  before?: number | null;
  /** only these operation types (ES: server-side `operation_type` filter; node: filtered after fetching a page) */
  opTypes?: number[];
}

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;
export type NodeCall = (api: 'database' | 'history', method: string, params: unknown[]) => Promise<any>;

const ACCOUNT_RE = /^1\.2\.\d+$/;
const MAX_LIMIT = 100;
const instance = (id: string) => Number(String(id).split('.')[2]);

function parseMaybeJson(v: unknown): any {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

export function esQuery(q: HistoryQuery) {
  const filter: unknown[] = [{ term: { 'account_history.account.keyword': q.accountId } }];
  if (q.before != null) filter.push({ range: { operation_id_num: { lt: q.before } } });
  if (q.opTypes?.length) filter.push({ terms: { operation_type: q.opTypes.filter((n) => Number.isInteger(n) && n >= 0) } });
  return {
    size: Math.min(MAX_LIMIT, Math.max(1, q.limit ?? 20)),
    track_total_hits: false,
    sort: [{ operation_id_num: 'desc' }],
    query: { bool: { filter } },
    _source: ['account_history.sequence', 'operation_id_num', 'operation_history.op', 'operation_history.operation_result',
      'operation_history.trx_in_block', 'operation_history.op_in_trx', 'block_data'],
  };
}

export function parseEsHit(h: any): HistoryItem {
  const s = h?._source ?? {};
  const oh = s.operation_history ?? {};
  const op = parseMaybeJson(oh.op);
  const num = Number(s.operation_id_num);
  if (!Array.isArray(op) || typeof op[0] !== 'number' || !Number.isSafeInteger(num)) throw new Error('ES 返回的数据格式无法识别');
  return {
    id: `1.11.${num}`,
    sequence: s.account_history?.sequence,
    block_num: Number(s.block_data?.block_num),
    time: s.block_data?.block_time,
    trx_id: s.block_data?.trx_id,
    trx_in_block: Number(oh.trx_in_block ?? 0),
    op_in_trx: Number(oh.op_in_trx ?? 0),
    op: op as [number, Record<string, any>],
    result: parseMaybeJson(oh.operation_result),
  };
}

export async function fetchEsHistory(esUrl: string, q: HistoryQuery, fetchFn: FetchFn = fetch as unknown as FetchFn, timeoutMs = 8000): Promise<HistoryPage> {
  if (!ACCOUNT_RE.test(q.accountId)) throw new Error('账户 ID 格式不正确');
  const limit = Math.min(MAX_LIMIT, Math.max(1, q.limit ?? 20));
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${esUrl.replace(/\/+$/, '')}/bitshares-*/_search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(esQuery({ ...q, limit })),
      signal: ctrl?.signal,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403) throw new Error(`ES 拒绝匿名访问 (HTTP ${res.status})`);
      throw new Error(`ES HTTP ${res.status} ${t.slice(0, 120)}`);
    }
    const body = await res.json();
    if (body?.timed_out) throw new Error('ES 查询超时');
    const hits: any[] = body?.hits?.hits ?? [];
    const items = hits.map(parseEsHit);
    return { items, next: items.length === limit ? instance(items[items.length - 1]!.id) : null, source: 'es' };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('ES 请求超时');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchNodeHistory(call: NodeCall, q: HistoryQuery, opts?: { timestamps?: boolean }): Promise<HistoryPage> {
  if (!ACCOUNT_RE.test(q.accountId)) throw new Error('账户 ID 格式不正确');
  const limit = Math.min(MAX_LIMIT, Math.max(1, q.limit ?? 20));
  if (q.before != null && q.before <= 0) return { items: [], next: null, source: 'node' };
  // get_account_history(account, stop, limit, start): newest first, from `start` (1.11.0 = most recent) down to `stop` (exclusive)
  const start = q.before != null ? `1.11.${q.before - 1}` : '1.11.0';
  const rawAll: any[] = await call('history', 'get_account_history', [q.accountId, '1.11.0', limit, start]);
  const lastRaw = rawAll[rawAll.length - 1];
  const raw = q.opTypes?.length ? rawAll.filter((o) => q.opTypes!.includes(Number(o?.op?.[0]))) : rawAll;
  const time = new Map<number, string | undefined>();
  if (opts?.timestamps !== false && raw.length) {
    const blocks = [...new Set(raw.map((o) => Number(o.block_num)))];
    const headers = await Promise.all(blocks.map((b) => call('database', 'get_block_header', [b]).catch(() => null)));
    blocks.forEach((b, i) => time.set(b, headers[i]?.timestamp as string | undefined));
  }
  const items: HistoryItem[] = raw.map((o) => ({
    id: o.id,
    block_num: Number(o.block_num),
    time: time.get(Number(o.block_num)),
    trx_in_block: Number(o.trx_in_block ?? 0),
    op_in_trx: Number(o.op_in_trx ?? 0),
    op: o.op,
    result: o.result,
  }));
  // cursor from the unfiltered page, so a filtered page can be short (even empty) and still have more behind it
  return { items, next: rawAll.length === limit && lastRaw && instance(lastRaw.id) > 0 ? instance(lastRaw.id) : null, source: 'node' };
}

/** ES first (if configured), node fallback. */
export async function fetchHistory(opts: { esUrl: string; call: NodeCall; fetchFn?: FetchFn; esTimeoutMs?: number; timestamps?: boolean }, q: HistoryQuery): Promise<HistoryPage> {
  let esError: string | undefined;
  if (opts.esUrl) {
    try {
      return await fetchEsHistory(opts.esUrl, q, opts.fetchFn, opts.esTimeoutMs);
    } catch (e) {
      esError = (e as Error).message || String(e);
    }
  }
  const page = await fetchNodeHistory(opts.call, q, { timestamps: opts.timestamps !== false });
  return esError ? { ...page, esError } : page;
}

/** Quick ES reachability check for the settings screen. */
export async function probeEs(esUrl: string, fetchFn: FetchFn = fetch as unknown as FetchFn): Promise<{ ok: boolean; latencyMs?: number; latest?: string; error?: string }> {
  const t0 = Date.now();
  try {
    const res = await fetchFn(`${esUrl.replace(/\/+$/, '')}/bitshares-*/_search`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      // restrict to the last day so ES can skip all older monthly indices (an unfiltered sort takes ~20 s)
      body: JSON.stringify({ size: 1, track_total_hits: false, sort: [{ operation_id_num: 'desc' }], query: { range: { 'block_data.block_time': { gte: 'now-1d' } } }, _source: ['block_data.block_time'] }),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const b = await res.json();
    return { ok: true, latencyMs: Date.now() - t0, latest: b?.hits?.hits?.[0]?._source?.block_data?.block_time };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
