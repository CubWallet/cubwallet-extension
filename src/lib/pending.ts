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
    brief: p.brief,
    risk: 'normal',
    status: p.status,
  };
}

/** Local pending/completed rows first; drop a completed local row once history already has the tx. */
export function mergePendingHistory(items: HistoryEntry[], pending: PendingTx[], network: NetworkId, accountId: string, lang: 'zh' | 'en' = 'zh'): HistoryEntry[] {
  const mine = pending.filter((p) => p.network === network && p.accountId === accountId);
  const have = new Set(items.map((i) => i.trx_id).filter(Boolean) as string[]);
  const locals = mine
    .filter((p) => p.status === 'pending' || p.status === 'failed' || !have.has(p.txid))
    .map((p) => pendingToHistory(p, lang));
  const rest = items.filter((i) => !locals.some((l) => l.trx_id && l.trx_id === i.trx_id));
  return [...locals, ...rest];
}
