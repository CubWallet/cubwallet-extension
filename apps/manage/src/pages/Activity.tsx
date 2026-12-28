import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CapsuleTabs, EmptyState, HelpTip } from '../components/ui';
import { PageSkeleton } from '../components/PageSkeleton';
import {
  ACTIVITY_FILTERS, activityCsv, downloadText, explorerBlockUrl, explorerTxUrl, filterActivity,
  activityPageScope, loadActivityPage, mergeActivityRefresh, type ActivityKind, type ActivityRow,
} from '../lib/activity';
import { nextGeneration, sameAsyncScope } from '../lib/async-guard';
import { groupActivityByDate, groupActivityByTx, timelineActivityGroup } from '../lib/activity-group';
import { attachTxids, lookupActivityTxids, shortTxid } from '../lib/activity-es';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';

const KIND_MARK: Record<ActivityKind, string> = {
  all: '·',
  transfer: '↔',
  trade: '⇄',
  pool: '◎',
  credit: '▣',
  proposal: '☰',
  governance: '⚑',
  other: '•',
};

export function ActivityPage() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const zh = lang !== 'en';
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [kind, setKind] = useState<ActivityKind>('all');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  const [openTx, setOpenTx] = useState<string>('');
  const pagedRef = useRef(false);
  const viewedRef = useRef('');
  const genRef = useRef(0);
  const liveRef = useRef({ viewedId: '', network: s.network, generation: 0 });
  liveRef.current = { viewedId: s.viewed?.id ?? '', network: s.network, generation: genRef.current };

  const fillTxids = (pageRows: ActivityRow[], viewedId: string, network: typeof s.network, generation: number) => {
    const missing = pageRows.filter((row) => !row.trxId).map((row) => row.id);
    if (!missing.length) return;
    void lookupActivityTxids({ network, opIds: missing }).then((txids) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      if (!Object.keys(txids).length) return;
      setRows((cur) => attachTxids(cur, txids));
    });
  };

  const reload = (before: number | null, append: boolean) => {
    if (!s.viewed) { setRows([]); setNext(null); return; }
    const generation = nextGeneration(genRef.current);
    genRef.current = generation;
    liveRef.current = { viewedId: s.viewed.id, network: s.network, generation };
    const viewedId = s.viewed.id;
    const network = s.network;
    setBusy(true); setErr(null);
    void loadActivityPage(viewedId, before).then((page) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setRows((cur) => append ? [...cur, ...page.rows] : page.rows);
      setNext(page.next);
      fillTxids(page.rows, viewedId, network, generation);
    }, (e) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setErr((e as Error).message);
    }).finally(() => {
      if (sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) setBusy(false);
    });
  };

  useEffect(() => {
    const scope = activityPageScope(s.viewed?.id ?? '', s.network);
    const accountChanged = viewedRef.current !== scope;
    viewedRef.current = scope;
    if (accountChanged) {
      pagedRef.current = false;
      setRows([]);
      setNext(null);
    }
    if (!s.viewed) { setRows([]); setNext(null); return; }
    if (pagedRef.current && !accountChanged) {
      const generation = nextGeneration(genRef.current);
      genRef.current = generation;
      liveRef.current = { viewedId: s.viewed.id, network: s.network, generation };
      const viewedId = s.viewed.id;
      const network = s.network;
      void loadActivityPage(viewedId, null).then((page) => {
        if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
        setRows((cur) => mergeActivityRefresh(cur, page.rows));
        fillTxids(page.rows, viewedId, network, generation);
      }, (e) => {
        if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
        setErr((e as Error).message);
      });
      return;
    }
    reload(null, false);
  }, [s.viewed?.id, s.network, s.refreshKey]);

  const shown = useMemo(() => filterActivity(rows, kind), [rows, kind]);
  const dated = useMemo(() => groupActivityByDate(groupActivityByTx(shown)), [shown]);

  const copyTxid = (txid: string) => {
    void navigator.clipboard.writeText(txid).then(() => {
      setCopied(txid);
      window.setTimeout(() => setCopied((cur) => (cur === txid ? '' : cur)), 1500);
    }).catch(() => {});
  };

  if (busy && !rows.length && !err) {
    return (
      <div className="stack" data-testid="page-activity">
        <PageSkeleton label={t('正在读取交易记录…', 'Loading activity…')} testid="activity-skeleton" />
      </div>
    );
  }

  return (
    <div className="stack" data-testid="page-activity">
      <section className="card stack">
        <div className="page-head">
          <div>
            <h2 className="page-title-row">{t('交易记录', 'Activity')}<HelpTip text={t('这里列出当前账户近期的链上操作，包括转账、成交、流动池、借贷、提案和治理。可按类型筛选，或导出 CSV。', 'This lists recent on-chain operations for the current account, including transfers, trades, pools, credit, proposals, and governance. Filter by type or export CSV.')} /></h2>
          </div>
          <button type="button" className="ghost" data-testid="activity-csv" disabled={!shown.length} onClick={() => downloadText(`cubwallet-activity-${s.viewed?.name ?? 'account'}.csv`, activityCsv(shown, zh))}>
            {t('导出 CSV', 'Export CSV')}
          </button>
        </div>
        <CapsuleTabs value={kind} onChange={setKind} items={ACTIVITY_FILTERS.map((f) => [f.id, t(f.zh, f.en)])} testid="activity-filters" />
        {err ? <div className="banner bad">{err}</div> : null}
        {!busy && shown.length === 0 ? <EmptyState text={t('没有符合筛选的记录', 'No matching records')} /> : (
          <div className="activity-groups activity-timeline" data-testid="activity-table">
            {dated.map((day) => (
              <section key={day.dateKey} className="activity-day" data-testid="activity-day">
                <h3 className="activity-day-label">{zh ? day.labelZh : day.labelEn}</h3>
                <div className="activity-timeline-list">
                  {day.groups.map((group) => {
                    const view = timelineActivityGroup(group, zh);
                    const open = openTx === group.key;
                    const blockUrl = explorerBlockUrl(s.network, group.blockNum);
                    const txUrl = explorerTxUrl(s.network, group.trxId);
                    const multi = group.rows.length > 1;
                    return (
                      <div key={group.key} className={`activity-item ${open ? 'on' : ''}`}>
                        <button
                          type="button"
                          className="activity-line"
                          data-testid="activity-row"
                          onClick={() => setOpenTx((cur) => (cur === group.key ? '' : group.key))}
                        >
                          <span className={`activity-icon kind-${view.iconKind}`} aria-hidden="true">{KIND_MARK[view.iconKind] ?? '•'}</span>
                          <span className="activity-line-main">
                            <span className="row-title">{view.type}{multi ? <span className="share-pill">{group.rows.length}</span> : null}</span>
                            {(view.counterparty || view.summary) && (view.counterparty || view.summary) !== view.type ? <span className="row-sub">{view.counterparty || view.summary}</span> : null}
                          </span>
                          <span className="activity-line-side">
                            {view.amount ? <span className={`activity-amt dir-${view.direction}`} data-testid="activity-amount">{view.amount}</span> : null}
                            <span className="row-sub">{group.localTime.slice(11) || group.localTime}</span>
                          </span>
                        </button>
                        {open ? (
                          <div className="activity-detail" data-testid="activity-detail-row">
                            {multi ? <div className="small muted">{view.summary}</div> : null}
                            {group.rows.map((row) => (
                              <div key={row.id} className="activity-detail-op">
                                {multi ? <div className="row-title">{zh ? row.typeLabelZh : row.typeLabelEn}</div> : null}
                                <div className="row-sub">{zh ? row.summaryZh : row.summaryEn}</div>
                                {row.memo.present ? <div className="small muted">{row.memo.encrypted ? t('含加密备注', 'Encrypted memo') : `${t('明文备注', 'Plain memo')}: ${row.memo.text}`}</div> : null}
                              </div>
                            ))}
                            <div className="activity-detail-meta">
                              <span>{t('区块', 'Block')} {blockUrl ? <a href={blockUrl} target="_blank" rel="noreferrer">{group.blockNum}</a> : <span>{group.blockNum}{s.network === 'testnet' ? ` · ${t('测试网', 'testnet')}` : ''}</span>}</span>
                              {group.trxId ? (
                                <span className="activity-txid" data-testid="activity-txid">
                                  {t('交易 ID', 'Txid')} {txUrl ? <a href={txUrl} target="_blank" rel="noreferrer" title={group.trxId}>{shortTxid(group.trxId)}</a> : <span title={group.trxId}>{shortTxid(group.trxId)}</span>}
                                  <button type="button" className="ghost" data-testid="activity-txid-copy" onClick={() => copyTxid(group.trxId!)}>{copied === group.trxId ? t('已复制', 'Copied') : t('复制', 'Copy')}</button>
                                </span>
                              ) : <span className="muted">{t('交易 ID', 'Txid')} —</span>}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
        {next != null ? (
          <div className="actions">
            <button type="button" className="ghost" data-testid="activity-more" disabled={busy} onClick={() => { pagedRef.current = true; reload(next, true); }}>{t('加载更多', 'Load more')}</button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
