import { sortHistoryNewestFirst } from '../lib/pending';
import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs, useExplorer } from './prefs';
import { CopyChip, Icon, Modal, fmtRelative, fmtTime } from './kit';
import type { NetworkId } from '../lib/networks';
import type { WalletState } from '../lib/messages';
import type { Nav } from './nav';
import type { HistoryEntry, HistoryResult } from '../lib/messages';
import { historyIcon } from '../lib/history-icons';
import { filterHistory, HISTORY_GROUPS, historySummary, historyToCsv, historyToJson, type HistoryFilter } from '../lib/history-export';

/** Round tinted badge with the operation's icon (shared by the list and the detail header). */
export function TxIcon({ it, size = 16 }: { it: HistoryEntry; size?: number }) {
  const m = historyIcon(it);
  return <span className={`tx-icon tint-${m.tint} risk-${it.risk}`} data-testid="tx-icon" data-icon={m.icon} data-cat={m.category}><Icon name={m.icon} size={size} /></span>;
}

/** Activity tab: ES first (newest first, paged by operation id), node history API as fallback. */
export function ActivityList({ accountId, network, focusId }: { accountId: string; network: NetworkId; focusId?: string }) {
  const t = useT();
  const { lang } = usePrefs();
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [meta, setMeta] = useState<{ source: string; esError?: string } | null>(null);
  const [detail, setDetail] = useState<HistoryEntry | null>(null);
  const [filter, setFilter] = useState<HistoryFilter>({ group: '', asset: '', direction: '', from: '', to: '' });
  const { busy, error, run } = useAsync();
  const load = (before: number | null, reset: boolean) => run(async () => {
    const r = await send<HistoryResult>({ type: 'getHistory', accountId, before, limit: 15 });
    setItems((cur) => sortHistoryNewestFirst(reset ? r.items : [...cur, ...r.items.filter((x) => !cur.some((c) => c.id === x.id))]));
    setNext(r.next);
    setMeta({ source: r.source, esError: r.esError });
  });
  useEffect(() => { setItems([]); setNext(null); setMeta(null); void load(null, true); }, [accountId, network]);
  const focusPages = useRef(0);
  const seeking = useRef(false);
  useEffect(() => { focusPages.current = 0; }, [accountId, focusId]);
  // A route with no operation id is the history list. Drop a detail left open by an earlier entry.
  useEffect(() => {
    if (!focusId) setDetail(null);
  }, [focusId]);
  useEffect(() => {
    const closeBareList = (hash: string | undefined) => {
      if (hash === '#/history' || hash === '#/history/') setDetail(null);
    };
    const onHash = () => closeBareList(location.hash);
    const onMsg = (msg: unknown) => {
      if (!msg || typeof msg !== 'object') return;
      const m = msg as { type?: string; hash?: string };
      if (m.type === 'cw:navigate') closeBareList(m.hash);
    };
    window.addEventListener('hashchange', onHash);
    const messages = (globalThis as { chrome?: { runtime?: { onMessage?: { addListener: (fn: (m: unknown) => void) => void; removeListener: (fn: (m: unknown) => void) => void } } } }).chrome?.runtime?.onMessage;
    messages?.addListener(onMsg);
    return () => {
      window.removeEventListener('hashchange', onHash);
      messages?.removeListener(onMsg);
    };
  }, []);
  useEffect(() => {
    if (!focusId) return;
    const hit = items.find((it) => it.id === focusId);
    if (hit) {
      setDetail((cur) => (cur?.id === hit.id ? cur : hit));
      const row = document.querySelector(`[data-id="${focusId}"]`);
      if (row && 'scrollIntoView' in row) row.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (seeking.current || busy || next == null || focusPages.current >= 4) return;
    seeking.current = true;
    focusPages.current += 1;
    void load(next, false).finally(() => { seeking.current = false; });
  }, [focusId, items, next, busy]);
  const shown = filterHistory(items, filter);
  const download = (filename: string, mime: string, text: string) => {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="activity" data-testid="history" data-source={meta?.source ?? ''} data-es-error={meta?.esError ?? ''}>
      <div className="history-filters" data-testid="history-filters">
        <label className="field"><span className="field-label">{t('类型', 'Type')}</span>
          <select data-testid="history-filter-group" value={filter.group ?? ''} onChange={(e) => setFilter({ ...filter, group: e.target.value })}>
            <option value="">{t('全部', 'All')}</option>
            {HISTORY_GROUPS.map((g) => <option key={g.id} value={g.id}>{t(g.zh, g.en)}</option>)}
          </select></label>
        <label className="field"><span className="field-label">{t('资产', 'Asset')}</span>
          <input data-testid="history-filter-asset" value={filter.asset ?? ''} onChange={(e) => setFilter({ ...filter, asset: e.target.value.trim() })} placeholder="BTS" spellCheck={false} /></label>
        <label className="field"><span className="field-label">{t('方向', 'Direction')}</span>
          <select data-testid="history-filter-dir" value={filter.direction ?? ''} onChange={(e) => setFilter({ ...filter, direction: e.target.value as HistoryFilter['direction'] })}>
            <option value="">{t('全部', 'All')}</option>
            <option value="in">{t('转入', 'In')}</option>
            <option value="out">{t('转出', 'Out')}</option>
          </select></label>
        <label className="field"><span className="field-label">{t('从', 'From')}</span>
          <input data-testid="history-filter-from" type="date" value={filter.from ?? ''} onChange={(e) => setFilter({ ...filter, from: e.target.value })} /></label>
        <label className="field"><span className="field-label">{t('到', 'To')}</span>
          <input data-testid="history-filter-to" type="date" value={filter.to ?? ''} onChange={(e) => setFilter({ ...filter, to: e.target.value })} /></label>
      </div>
      <div className="row wrap">
        <button type="button" className="small-btn" data-testid="history-csv" disabled={!shown.length} onClick={() => download(`history-${accountId}.csv`, 'text/csv;charset=utf-8', historyToCsv(shown))}>{t('导出 CSV', 'Export CSV')}</button>
        <button type="button" className="small-btn" data-testid="history-json" disabled={!shown.length} onClick={() => download(`history-${accountId}.json`, 'application/json', historyToJson(shown))}>{t('导出 JSON', 'Export JSON')}</button>
      </div>
      <ErrorBox error={error} />
      {!busy && meta && items.length === 0 ? <div className="empty">{t('暂无活动', 'No activity yet')}</div> : null}
      {!busy && items.length > 0 && shown.length === 0 ? <div className="empty">{t('没有符合筛选的记录', 'Nothing matches these filters')}</div> : null}
      <ul className="tx-list">
        {shown.map((it) => (
          <li key={it.id}>
            <button type="button" className={`tx-row compact${focusId === it.id ? ' is-focus' : ''}`} data-testid="history-item" data-op={it.name} data-id={it.id} onClick={() => setDetail(it)}>
              <TxIcon it={it} />
              <span className="tx-brief">{(lang === 'en' ? (it.briefEn || it.labelEn) : (it.brief || it.label)) || it.name}{it.memo ? <span className="tx-memo" data-testid="history-memo">{it.memo}</span> : null}</span>
              {it.status ? <span className={`tx-status status-${it.status}`} data-testid="tx-status" data-status={it.status}>{it.status === 'pending' ? t('处理中', 'Pending') : it.status === 'failed' ? t('失败', 'Failed') : t('已完成', 'Completed')}</span> : null}
              <span className="tx-time small muted">{it.time ? fmtRelative(it.time, lang) : it.block_num ? `#${it.block_num}` : ''}</span>
            </button>
          </li>
        ))}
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
    <Modal onClose={onClose} testid="tx-detail" title={<span className="tx-detail-title"><TxIcon it={it} /><span>{lang === 'en' ? (it.labelEn || it.briefEn || it.name) : it.label}</span></span>}>
      <div className="tx-detail">
        <div className="tx-sum big" data-testid="tx-summary">{historySummary(it, lang)}</div>
        <dl className="kv-list">
          <dt>{t('时间', 'Time')}</dt><dd>{it.time ? fmtTime(it.time, lang) : '-'}</dd>
          <dt>{t('区块', 'Block')}</dt><dd>{blockUrl ? <a href={blockUrl} target="_blank" rel="noreferrer noopener" data-testid="tx-block-link">{it.block_num}</a> : it.block_num}</dd>
          <dt>{t('操作 ID', 'Operation id')}</dt><dd><CopyChip text={it.id} /></dd>
          <dt>{t('交易 ID', 'Transaction id')}</dt><dd>{it.trx_id ? <CopyChip text={it.trx_id} display={`${it.trx_id.slice(0, 10)}…${it.trx_id.slice(-6)}`} testid="tx-trxid" /> : t('(虚拟操作,无交易)', '(virtual op, no transaction)')}</dd>
          <dt>{t('类型', 'Type')}</dt><dd className="mono">{it.name} ({it.opId})</dd>
          {it.amountsText ? <><dt>{t('数量', 'Amounts')}</dt><dd>{it.amountsText}</dd></> : null}
          {it.counterparty ? <><dt>{t('对方', 'Counterparty')}</dt><dd>{it.counterparty}</dd></> : null}
          {it.feeText ? <><dt>{t('手续费', 'Fee')}</dt><dd>{it.feeText}</dd></> : null}
          {it.memo ? <><dt>{t('备注', 'Memo')}</dt><dd data-testid="history-detail-memo">{it.memo}</dd></> : null}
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

export function HistoryScreen({ state, nav, focusId }: { state: WalletState; nav: Nav; focusId?: string }) {
  const t = useT();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  if (!account) {
    return (
      <div className="home empty-home" data-testid="history-empty">
        <div className="hero-card">
          <h2>{t('还没有账户', 'No account yet')}</h2>
          <p className="muted">{t('添加账户后即可查看链上历史记录。', 'Add an account to view on-chain history.')}</p>
          <button className="primary big" onClick={() => nav.go('add-account')}>{t('添加账户', 'Add account')}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="history-page" data-testid="history-page">
      <div className="screen-body">
        <h2 className="defi-title">{t('历史记录', 'History')}</h2>
        <ActivityList accountId={account.id} network={state.network} focusId={focusId} />
      </div>
    </div>
  );
}
