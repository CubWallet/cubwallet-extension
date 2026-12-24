/**
 * Historical multi-sig proposals from Elasticsearch, with node history as fallback.
 * Failures stay silent so the open-proposal list still loads.
 */
import type { NetworkId } from '../../../../src/lib/networks';
import type { Operation } from '../../../../src/lib/ops';
import { fetchNodeHistory, type NodeCall } from '../../../../src/lib/history';
import { ACTIVITY_ES_MAINNET, activityEsSearchUrl, type FetchLike } from './activity-es';
import { chain } from './chain';
import {
  parseHistoryOp, parseMaybeJson, proposalIdFromOp, proposalIdFromResult, proposedOpsFromCreate,
} from './proposal-status';

export const PROPOSAL_HISTORY_PAGE = 50;
export const PROPOSAL_HISTORY_PAGES = 3;
export const PROPOSAL_OP_TYPES = [22, 23, 24];

export interface ProposalHistoryEvent {
  opId: string;
  op: Operation;
  result: unknown;
  time?: string;
  trxId?: string;
  proposalId: string | null;
}

export interface ClosedProposalHint {
  id: string;
  create?: ProposalHistoryEvent;
  deleted: boolean;
  lastUpdate?: ProposalHistoryEvent;
  expiration?: string;
  proposer?: string;
  innerOps: Operation[];
}

const nodeCall: NodeCall = (api, method, params) => chain.call(api, method, params);

export function proposalHistoryQuery(accountIds: string[], before?: number | null): Record<string, unknown> {
  const ids = [...new Set(accountIds.filter((id) => /^1\.2\.\d+$/.test(id)))];
  const filter: unknown[] = [
    ids.length === 1
      ? { term: { 'account_history.account.keyword': ids[0] } }
      : { terms: { 'account_history.account.keyword': ids } },
    { terms: { operation_type: PROPOSAL_OP_TYPES } },
  ];
  if (before != null) filter.push({ range: { operation_id_num: { lt: before } } });
  return {
    size: PROPOSAL_HISTORY_PAGE,
    track_total_hits: false,
    sort: [{ operation_id_num: 'desc' }],
    query: { bool: { filter } },
    _source: [
      'operation_id_num', 'operation_type', 'operation_history.op', 'operation_history.operation_result',
      'block_data.block_time', 'block_data.trx_id',
    ],
  };
}

export function parseProposalHistoryHits(body: unknown): ProposalHistoryEvent[] {
  const hits = (body as { hits?: { hits?: Array<{ _source?: Record<string, unknown> }> } })?.hits?.hits ?? [];
  const out: ProposalHistoryEvent[] = [];
  for (const hit of hits) {
    const source = hit?._source ?? {};
    const hist = source.operation_history as { op?: unknown; operation_result?: unknown } | undefined;
    const op = parseHistoryOp(hist?.op);
    if (!op || !PROPOSAL_OP_TYPES.includes(op[0])) continue;
    const num = Number(source.operation_id_num);
    const block = source.block_data as { block_time?: unknown; trx_id?: unknown } | undefined;
    const proposalId = op[0] === 22 ? proposalIdFromResult(hist?.operation_result) : proposalIdFromOp(op);
    out.push({
      opId: Number.isSafeInteger(num) && num > 0 ? `1.11.${num}` : '',
      op,
      result: parseMaybeJson(hist?.operation_result),
      time: block?.block_time ? String(block.block_time) : undefined,
      trxId: block?.trx_id ? String(block.trx_id) : undefined,
      proposalId,
    });
  }
  return out;
}

async function fetchEsPage(opts: {
  network: NetworkId;
  accountIds: string[];
  before?: number | null;
  fetchFn: FetchLike;
  timeoutMs: number;
}): Promise<ProposalHistoryEvent[]> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = setTimeout(() => ctrl?.abort(), opts.timeoutMs);
  try {
    const res = await opts.fetchFn(activityEsSearchUrl(opts.network, ACTIVITY_ES_MAINNET), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(proposalHistoryQuery(opts.accountIds, opts.before)),
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`ES HTTP ${res.status}`);
    return parseProposalHistoryHits(await res.json());
  } finally {
    clearTimeout(timer);
  }
}

async function loadEsProposalHistory(opts: {
  network: NetworkId;
  accountIds: string[];
  fetchFn?: FetchLike;
  timeoutMs?: number;
}): Promise<ProposalHistoryEvent[]> {
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchLike);
  const timeoutMs = opts.timeoutMs ?? 8000;
  const events: ProposalHistoryEvent[] = [];
  let before: number | null = null;
  for (let page = 0; page < PROPOSAL_HISTORY_PAGES; page++) {
    const rows = await fetchEsPage({ ...opts, before, fetchFn, timeoutMs });
    events.push(...rows);
    if (rows.length < PROPOSAL_HISTORY_PAGE) break;
    const last = Number(String(rows[rows.length - 1]?.opId ?? '').split('.')[2]);
    if (!Number.isSafeInteger(last) || last <= 1) break;
    before = last;
  }
  return events;
}

async function loadNodeProposalHistory(accountId: string): Promise<ProposalHistoryEvent[]> {
  const events: ProposalHistoryEvent[] = [];
  let before: number | null = null;
  for (let page = 0; page < PROPOSAL_HISTORY_PAGES; page++) {
    const chunk = await fetchNodeHistory(nodeCall, {
      accountId, limit: PROPOSAL_HISTORY_PAGE, before, opTypes: PROPOSAL_OP_TYPES,
    }, { timestamps: true });
    for (const item of chunk.items) {
      const op = parseHistoryOp(item.op);
      if (!op) continue;
      events.push({
        opId: item.id,
        op,
        result: item.result,
        time: item.time,
        trxId: item.trx_id,
        proposalId: op[0] === 22 ? proposalIdFromResult(item.result) : proposalIdFromOp(op),
      });
    }
    if (chunk.next == null) break;
    before = chunk.next;
  }
  return events;
}

export function groupClosedProposalHints(events: ProposalHistoryEvent[], openIds: Iterable<string>): ClosedProposalHint[] {
  const open = openIds instanceof Set ? openIds : new Set(openIds);
  const byId = new Map<string, ClosedProposalHint>();
  const ensure = (id: string): ClosedProposalHint => {
    const cur = byId.get(id);
    if (cur) return cur;
    const next: ClosedProposalHint = { id, deleted: false, innerOps: [] };
    byId.set(id, next);
    return next;
  };
  for (const event of events) {
    const id = event.proposalId;
    if (!id || open.has(id)) continue;
    const row = ensure(id);
    if (event.op[0] === 22) {
      row.create = event;
      row.expiration = String(event.op[1].expiration_time ?? row.expiration ?? '');
      row.proposer = String(event.op[1].fee_paying_account ?? row.proposer ?? '');
      row.innerOps = proposedOpsFromCreate(event.op);
    } else if (event.op[0] === 24) {
      row.deleted = true;
    } else if (event.op[0] === 23) {
      if (!row.lastUpdate || Number(event.opId.split('.')[2] ?? 0) > Number(row.lastUpdate.opId.split('.')[2] ?? 0)) {
        row.lastUpdate = event;
      }
    }
  }
  return [...byId.values()].sort((a, b) => Number(b.id.split('.')[2]) - Number(a.id.split('.')[2]));
}

export async function lookupTrxOps(opts: {
  network: NetworkId;
  trxId: string;
  fetchFn?: FetchLike;
  timeoutMs?: number;
}): Promise<Operation[]> {
  const trxId = opts.trxId.trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(trxId)) return [];
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchLike);
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = setTimeout(() => ctrl?.abort(), opts.timeoutMs ?? 8000);
  try {
    const res = await fetchFn(activityEsSearchUrl(opts.network, ACTIVITY_ES_MAINNET), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        size: 50,
        track_total_hits: false,
        query: { term: { 'block_data.trx_id': trxId } },
        _source: ['operation_history.op'],
      }),
      signal: ctrl?.signal,
    });
    if (!res.ok) return [];
    const hits = ((await res.json()) as { hits?: { hits?: Array<{ _source?: { operation_history?: { op?: unknown } } }> } })?.hits?.hits ?? [];
    return hits.map((hit) => parseHistoryOp(hit?._source?.operation_history?.op)).filter((op): op is Operation => !!op);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function loadProposalHistoryEvents(opts: {
  network: NetworkId;
  accountIds: string[];
  fetchFn?: FetchLike;
}): Promise<{ events: ProposalHistoryEvent[]; source: 'es' | 'node' | 'none' }> {
  if (opts.network === 'mainnet') {
    try {
      const events = await loadEsProposalHistory(opts);
      if (events.length) return { events, source: 'es' };
    } catch { /* fall through to node history */ }
  }
  const primary = opts.accountIds.find((id) => /^1\.2\.\d+$/.test(id));
  if (!primary) return { events: [], source: 'none' };
  try {
    const events = await loadNodeProposalHistory(primary);
    return { events, source: 'node' };
  } catch {
    return { events: [], source: 'none' };
  }
}
