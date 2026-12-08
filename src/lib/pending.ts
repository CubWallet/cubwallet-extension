import type { NetworkId } from './networks';
import type { HistoryEntry } from './messages';

export type PendingStatus = 'pending' | 'completed' | 'failed';

export interface PendingTx {
  txid: string;
  network: NetworkId;
  accountId: string;
  brief: string;
  status: PendingStatus;
  createdAt: number;
  updatedAt: number;
  error?: string;
  blockNum?: number;
}

export function pendingToHistory(p: PendingTx, lang: 'zh' | 'en' = 'zh'): HistoryEntry {
  const label = p.status === 'pending'
    ? (lang === 'en' ? 'Pending' : '处理中')
    : p.status === 'failed'
      ? (lang === 'en' ? 'Failed' : '失败')
      : (lang === 'en' ? 'Completed' : '已完成');
  return {
    id: `pending:${p.txid}`,
    time: new Date(p.createdAt).toISOString(),
    block_num: p.blockNum ?? 0,
    trx_id: p.txid,
    opId: -1,
    name: 'broadcast',
    label,
    summary: p.error ? `${p.brief} — ${p.error}` : p.brief,
    summaryEn: p.error ? `${p.brief} — ${p.error}` : p.brief,
    brief: p.brief,
    risk: 'normal',
    status: p.status,
  };
}

/** Chain times come without a zone ("2026-11-30T12:00:00") and are UTC. */
export function historyTimeMs(t: string | undefined): number | null {
  if (!t) return null;
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(t) ? t : t + 'Z');
  return Number.isFinite(ms) ? ms : null;
}

function opInstance(id: string): number {
  const m = /^1\.11\.(\d+)$/.exec(id);
  return m ? Number(m[1]) : -1;
}

/**
 * Strictly newest first by time (block time; local pending rows use createdAt).
 * Ties: operation_history instance desc, then trx_in_block desc, then op_in_trx desc.
 * A row without a time is estimated from a dated row's block number (3 s blocks); with
 * no reference at all it keeps its instance order among undated rows, after dated ones.
 */
export function sortHistoryNewestFirst(items: HistoryEntry[]): HistoryEntry[] {
  const ref = items.find((i) => historyTimeMs(i.time) != null && i.block_num > 0);
  const key = (i: HistoryEntry): number => {
    const t = historyTimeMs(i.time);
    if (t != null) return t;
    if (ref && i.block_num > 0) return historyTimeMs(ref.time)! + (i.block_num - ref.block_num) * 3000;
    return Number.NEGATIVE_INFINITY;
  };
  return items
    .map((i, idx) => ({ i, idx, k: key(i) }))
    .sort((a, b) => {
      if (a.k !== b.k) return b.k - a.k;
      const ia = opInstance(a.i.id), ib = opInstance(b.i.id);
      if (ia !== ib) return ib - ia;
      const ta = a.i.trx_in_block ?? 0, tb = b.i.trx_in_block ?? 0;
      if (ta !== tb) return tb - ta;
      const oa = a.i.op_in_trx ?? 0, ob = b.i.op_in_trx ?? 0;
      if (oa !== ob) return ob - oa;
      return a.idx - b.idx;
    })
    .map((x) => x.i);
}

/** Merge local pending/completed rows into history by time; drop a completed local row once history already has the tx. */
export function mergePendingHistory(items: HistoryEntry[], pending: PendingTx[], network: NetworkId, accountId: string, lang: 'zh' | 'en' = 'zh'): HistoryEntry[] {
  const mine = pending.filter((p) => p.network === network && p.accountId === accountId);
  const have = new Set(items.map((i) => i.trx_id).filter(Boolean) as string[]);
  const locals = mine
    .filter((p) => p.status === 'pending' || p.status === 'failed' || !have.has(p.txid))
    .map((p) => pendingToHistory(p, lang));
  const rest = items.filter((i) => !locals.some((l) => l.trx_id && l.trx_id === i.trx_id));
  return sortHistoryNewestFirst([...locals, ...rest]);
}
