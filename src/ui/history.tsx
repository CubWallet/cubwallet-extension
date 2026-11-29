import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs, useExplorer } from './prefs';
import { CopyChip, Icon, Modal, fmtTime } from './kit';
import type { NetworkId } from '../lib/networks';
import type { HistoryEntry, HistoryResult } from '../lib/messages';

/** Activity tab: ES first (newest first, paged by operation id), node history API as fallback. */
export function ActivityList({ accountId, network }: { accountId: string; network: NetworkId }) {
  const t = useT();
  const { lang } = usePrefs();
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [meta, setMeta] = useState<{ source: string; esError?: string } | null>(null);
  const [detail, setDetail] = useState<HistoryEntry | null>(null);
  const { busy, error, run } = useAsync();
  const load = (before: number | null, reset: boolean) => run(async () => {
    const r = await send<HistoryResult>({ type: 'getHistory', accountId, before, limit: 15 });
    setItems((cur) => (reset ? r.items : [...cur, ...r.items.filter((x) => !cur.some((c) => c.id === x.id))]));
    setNext(r.next);
    setMeta({ source: r.source, esError: r.esError });
  });
  useEffect(() => { setItems([]); setNext(null); setMeta(null); void load(null, true); }, [accountId, network]);
  // group by local date
  let lastDay = '';
  return (
    <div className="activity" data-testid="history">
      <ErrorBox error={error} />
      {meta ? (
        <div className="small muted source-line" data-testid="history-source">
          {t('数据来源', 'Source')}:{meta.source === 'es' ? 'Elasticsearch' : t('节点 history API', 'node history API')}
          {meta.esError ? <span className="warn-t"> · {t('ES 不可用', 'ES unavailable')}:{meta.esError}</span> : null}
        </div>
      ) : null}
      {!busy && meta && items.length === 0 ? <div className="empty">{t('暂无活动', 'No activity yet')}</div> : null}
      <ul className="tx-list">
        {items.map((it) => {
          const day = it.time ? fmtTime(it.time, lang).split(/[ ,]/)[0] ?? '' : '';
          const header = day && day !== lastDay ? day : null;
          if (header) lastDay = day;
          return (
            <React.Fragment key={it.id}>
              {header ? <li className="day">{header}</li> : null}
              <li>
                <button type="button" className="tx-row" data-testid="history-item" data-op={it.name} data-id={it.id} onClick={() => setDetail(it)}>
                  <span className={`tx-icon ${it.direction ?? ''} risk-${it.risk}`}><Icon name={it.direction === 'in' ? 'receive' : it.direction === 'out' ? 'send' : 'history'} size={16} /></span>
                  <span className="tx-main">
                    <b>{it.label}</b>
                    <span className="tx-sum">{it.summary}</span>
                  </span>
                  <span className="tx-time small muted">{it.time ? fmtTime(it.time, lang).split(/[ ,]+/).slice(-1)[0] : `#${it.block_num}`}<br /><span className="mono">{it.id}</span></span>
                </button>
              </li>
            </React.Fragment>
          );
        })}
      </ul>
      {busy ? <div className="small muted center-text">{t('读取中…', 'Loading…')}</div> : null}
      {next !== null && !busy ? <button className="wide" data-testid="history-more" onClick={() => void load(next, false)}>{t('加载更多', 'Load more')}</button> : null}
      {detail && <TxDetail it={detail} network={network} onClose={() => setDetail(null)} />}
    </div>
  );
}

function TxDetail({ it, network, onClose }: { it: HistoryEntry; network: NetworkId; onClose: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(network);
  const txUrl = it.trx_id ? explorer('tx', it.trx_id) : null;
  const opUrl = explorer('op', it.id);
  const blockUrl = explorer('block', it.block_num);
  return (
    <Modal onClose={onClose} testid="tx-detail" title={it.label}>
      <div className="tx-detail">
        <div className="tx-sum big">{it.summary}</div>
        <dl className="kv-list">
          <dt>{t('时间', 'Time')}</dt><dd>{it.time ? `${fmtTime(it.time, lang)} (${t('本地时间', 'local')})` : '-'}</dd>
          <dt>{t('区块', 'Block')}</dt><dd>{blockUrl ? <a href={blockUrl} target="_blank" rel="noreferrer noopener" data-testid="tx-block-link">{it.block_num}</a> : it.block_num}</dd>
          <dt>{t('操作 ID', 'Operation id')}</dt><dd><CopyChip text={it.id} /></dd>
          <dt>{t('交易 ID', 'Transaction id')}</dt><dd>{it.trx_id ? <CopyChip text={it.trx_id} display={`${it.trx_id.slice(0, 10)}…${it.trx_id.slice(-6)}`} testid="tx-trxid" /> : t('(虚拟操作,无交易)', '(virtual op, no transaction)')}</dd>
          <dt>{t('类型', 'Type')}</dt><dd className="mono">{it.name} ({it.opId})</dd>
        </dl>
        <div className="row wrap">
          {txUrl ? <a className="btn" data-testid="tx-explorer" href={txUrl} target="_blank" rel="noreferrer noopener"><Icon name="external" size={14} /> {t('在区块浏览器查看交易', 'View transaction on explorer')}</a> : null}
          {opUrl ? <a className="btn" data-testid="tx-op-link" href={opUrl} target="_blank" rel="noreferrer noopener"><Icon name="external" size={14} /> {t('查看操作', 'View operation')}</a> : null}
          {!txUrl && !opUrl ? <span className="small muted">{t('该网络没有已配置的区块浏览器', 'No explorer configured for this network')}</span> : null}
        </div>
        <details>
          <summary>{t('原始数据', 'Raw data')}</summary>
          <pre className="raw" data-testid="tx-raw">{JSON.stringify({ op: it.op, result: it.result }, null, 2)}</pre>
        </details>
      </div>
    </Modal>
  );
}
