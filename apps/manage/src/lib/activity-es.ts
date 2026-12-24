/**
 * Look up transaction ids for manage-page activity rows from Elasticsearch.
 * Node history does not include trx_id; ES `block_data.trx_id` does.
 * Failures stay silent so the activity table still renders.
 */
import type { NetworkId } from '../../../../src/lib/networks';

export const ACTIVITY_ES_MAINNET = 'https://es.bitshares.dev';

export type FetchLike = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

const txidCache = new Map<string, string>();

export function activityEsIndex(network: NetworkId): string {
  return network === 'testnet' ? 'testnet-*' : 'bitshares-*';
}

export function activityEsSearchUrl(network: NetworkId, esBase = ACTIVITY_ES_MAINNET): string {
  return `${esBase.replace(/\/+$/, '')}/${activityEsIndex(network)}/_search?ignore_unavailable=true`;
}

export function operationIdNum(opId: string): number | null {
  const m = /^1\.11\.(\d+)$/.exec(String(opId ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function cacheKey(network: NetworkId, opId: string): string {
  return `${network}:${opId}`;
}

export function readCachedTxid(network: NetworkId, opId: string): string | undefined {
  return txidCache.get(cacheKey(network, opId));
}

export function writeCachedTxid(network: NetworkId, opId: string, txid: string): void {
  if (!opId || !txid) return;
  txidCache.set(cacheKey(network, opId), txid);
}

export function clearTxidCache(): void {
  txidCache.clear();
}

export function shortTxid(txid: string): string {
  const id = txid.trim();
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}…${id.slice(-6)}`;
}

export function activityTxidQuery(opIds: string[]): Record<string, unknown> {
  const nums = [...new Set(opIds.map(operationIdNum).filter((n): n is number => n != null))];
  const objectIds = [...new Set(opIds.filter((id) => /^1\.11\.\d+$/.test(id)))];
  const unique = Math.max(nums.length, objectIds.length, 1);
  return {
    // ES may store the same operation more than once; ask for extra hits so duplicates cannot hide later ids.
    size: Math.min(1000, unique * 5),
    track_total_hits: false,
    collapse: { field: 'operation_id_num' },
    query: {
      bool: {
        should: [
          ...(nums.length ? [{ terms: { operation_id_num: nums } }] : []),
          ...(objectIds.length ? [{ terms: { 'account_history.operation_id': objectIds } }] : []),
        ],
        minimum_should_match: 1,
      },
    },
    _source: ['operation_id_num', 'account_history.operation_id', 'block_data.trx_id'],
  };
}

function hitOpId(source: Record<string, unknown>): string | null {
  const num = Number(source.operation_id_num);
  if (Number.isSafeInteger(num) && num > 0) return `1.11.${num}`;
  const hist = source.account_history as { operation_id?: unknown } | undefined;
  const raw = String(hist?.operation_id ?? '').trim();
  return /^1\.11\.\d+$/.test(raw) ? raw : null;
}

function hitTxid(source: Record<string, unknown>): string | null {
  const block = source.block_data as { trx_id?: unknown } | undefined;
  const txid = String(block?.trx_id ?? '').trim().toLowerCase();
  return /^[0-9a-f]{40}$/.test(txid) ? txid : (txid || null);
}

export function parseActivityTxidHits(body: unknown): Record<string, string> {
  const hits = (body as { hits?: { hits?: Array<{ _source?: Record<string, unknown> }> } })?.hits?.hits ?? [];
  const out: Record<string, string> = {};
  for (const hit of hits) {
    const source = hit?._source ?? {};
    const opId = hitOpId(source);
    const txid = hitTxid(source);
    if (opId && txid) out[opId] = txid;
  }
  return out;
}

export async function lookupActivityTxids(opts: {
  network: NetworkId;
  opIds: string[];
  fetchFn?: FetchLike;
  timeoutMs?: number;
  esBase?: string;
}): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  const missing: string[] = [];
  for (const id of opts.opIds) {
    const cached = readCachedTxid(opts.network, id);
    if (cached) found[id] = cached;
    else if (operationIdNum(id) != null) missing.push(id);
  }
  if (!missing.length) return found;

  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchLike);
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = setTimeout(() => ctrl?.abort(), opts.timeoutMs ?? 8000);
  try {
    const res = await fetchFn(activityEsSearchUrl(opts.network, opts.esBase), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(activityTxidQuery(missing)),
      signal: ctrl?.signal,
    });
    if (!res.ok) return found;
    const mapped = parseActivityTxidHits(await res.json());
    for (const [opId, txid] of Object.entries(mapped)) {
      writeCachedTxid(opts.network, opId, txid);
      found[opId] = txid;
    }
    return found;
  } catch {
    return found;
  } finally {
    clearTimeout(timer);
  }
}

export function attachTxids<T extends { id: string; trxId?: string }>(rows: T[], txids: Record<string, string>): T[] {
  return rows.map((row) => {
    const txid = row.trxId || txids[row.id];
    return txid ? { ...row, trxId: txid } : row;
  });
}
