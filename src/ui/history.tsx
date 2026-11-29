import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import type { HistoryEntry, HistoryResult } from '../lib/messages';

/** Account activity list (ES first, node fallback). Presentation is deliberately minimal (UI redesign pending). */
export function HistoryList({ accountId, network }: { accountId: string; network: string }) {
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [meta, setMeta] = useState<{ source: string; esError?: string } | null>(null);
  const { busy, error, run } = useAsync();
  const load = (before: number | null, reset: boolean) => run(async () => {
    const r = await send<HistoryResult>({ type: 'getHistory', accountId, before, limit: 10 });
    setItems((cur) => (reset ? r.items : [...cur, ...r.items]));
    setNext(r.next);
    setMeta({ source: r.source, esError: r.esError });
  });
  useEffect(() => { setItems([]); setNext(null); setMeta(null); void load(null, true); }, [accountId, network]);
  return (
    <div className="history" data-testid="history">
      <ErrorBox error={error} />
      {meta ? (
        <div className="muted small" data-testid="history-source">
          来源:{meta.source === 'es' ? 'Elasticsearch' : '节点 history API'}
          {meta.esError ? `(ES 不可用:${meta.esError})` : ''}
        </div>
      ) : null}
      {!busy && meta && items.length === 0 ? <div className="muted">暂无记录</div> : null}
      <ul className="list">
        {items.map((it) => (
          <li key={it.id} data-testid="history-item" data-op={it.name}>
            <span>
              <b>{it.label}</b>{it.direction === 'in' ? ' ↓收入' : it.direction === 'out' ? ' ↑支出' : ''}
              <br /><span className="small">{it.summary}</span>
              <br /><span className="muted small">{it.time ? `${it.time.replace('T', ' ')} UTC` : `区块 ${it.block_num}`} · {it.id}</span>
            </span>
          </li>
        ))}
      </ul>
      {busy ? <div className="muted small">读取中…</div> : null}
      {next !== null && !busy ? <button data-testid="history-more" onClick={() => void load(next, false)}>加载更多</button> : null}
    </div>
  );
}
