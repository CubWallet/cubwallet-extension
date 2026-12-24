import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CapsuleTabs, EmptyState } from '../components/ui';
import {
  ACTIVITY_FILTERS, activityCsv, downloadText, explorerBlockUrl, explorerTxUrl, filterActivity,
  loadActivityPage, mergeActivityRefresh, type ActivityKind, type ActivityRow,
} from '../lib/activity';
import { groupActivityByDate, groupActivityByTx, summarizeActivityGroup } from '../lib/activity-group';
import { attachTxids, lookupActivityTxids, shortTxid } from '../lib/activity-es';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';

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

  const fillTxids = (pageRows: ActivityRow[]) => {
    const missing = pageRows.filter((row) => !row.trxId).map((row) => row.id);
    if (!missing.length) return;
    void lookupActivityTxids({ network: s.network, opIds: missing }).then((txids) => {
      if (!Object.keys(txids).length) return;
      setRows((cur) => attachTxids(cur, txids));
    });
  };

  const reload = (before: number | null, append: boolean) => {
    if (!s.viewed) { setRows([]); setNext(null); return; }
    setBusy(true); setErr(null);
    void loadActivityPage(s.viewed.id, before).then((page) => {
      setRows((cur) => append ? [...cur, ...page.rows] : page.rows);
      setNext(page.next);
      fillTxids(page.rows);
    }, (e) => setErr((e as Error).message)).finally(() => setBusy(false));
  };

  useEffect(() => {
    const accountChanged = viewedRef.current !== (s.viewed?.id ?? '');
    viewedRef.current = s.viewed?.id ?? '';
    if (accountChanged) pagedRef.current = false;
    if (!s.viewed) { setRows([]); setNext(null); return; }
    if (pagedRef.current && !accountChanged) {
      void loadActivityPage(s.viewed.id, null).then((page) => {
        setRows((cur) => mergeActivityRefresh(cur, page.rows));
        fillTxids(page.rows);
      }, (e) => setErr((e as Error).message));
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

  return (
    <div className="stack" data-testid="page-activity">
      <section className="card stack">
        <div className="page-head">
          <div>
            <h2>{t('交易记录', 'Activity')}</h2>
            <p className="muted">{t('读取当前账户的链上操作历史。同一笔交易的多条操作会合并显示，并按本地日期分组。', 'Loads this account’s on-chain history. Operations from the same transaction are grouped, then split by local date.')}</p>
          </div>
          <button type="button" className="ghost" data-testid="activity-csv" disabled={!shown.length} onClick={() => downloadText(`cubwallet-activity-${s.viewed?.name ?? 'account'}.csv`, activityCsv(shown, zh))}>
            {t('导出 CSV', 'Export CSV')}
          </button>
        </div>
        <CapsuleTabs value={kind} onChange={setKind} items={ACTIVITY_FILTERS.map((f) => [f.id, t(f.zh, f.en)])} testid="activity-filters" />
        {err ? <div className="banner bad">{err}</div> : null}
        {busy && !rows.length ? <p className="muted">{t('正在读取交易记录…', 'Loading activity…')}</p> : null}
        {!busy && shown.length === 0 ? <EmptyState text={t('没有符合筛选的记录', 'No matching records')} /> : (
          <div className="activity-groups" data-testid="activity-table">
            {dated.map((day) => (
              <section key={day.dateKey} className="activity-day" data-testid="activity-day">
                <h3 className="activity-day-label">{zh ? day.labelZh : day.labelEn}</h3>
                <div className="gov-table-wrap">
                  <table className="gov-table">
                    <thead>
                      <tr>
                        <th>{t('时间', 'Time')}</th>
                        <th>{t('类型', 'Type')}</th>
                        <th>{t('摘要', 'Summary')}</th>
                        <th>{t('区块', 'Block')}</th>
                        <th>{t('交易 ID', 'Txid')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {day.groups.map((group) => {
                        const summary = summarizeActivityGroup(group, zh);
                        const open = openTx === group.key;
                        const blockUrl = explorerBlockUrl(s.network, group.blockNum);
                        const txUrl = explorerTxUrl(s.network, group.trxId);
                        const multi = group.rows.length > 1;
                        return (
                          <React.Fragment key={group.key}>
                            <tr
                              className={`activity-main ${multi ? 'multi' : ''} ${open ? 'on' : ''}`}
                              data-testid="activity-row"
                              onClick={() => { if (multi) setOpenTx((cur) => (cur === group.key ? '' : group.key)); }}
                            >
                              <td>{group.localTime}</td>
                              <td>{summary.type}{multi ? <span className="share-pill">{group.rows.length}</span> : null}</td>
                              <td>
                                {summary.summary}
                                {multi ? <div className="small muted">{open ? t('点击收起明细', 'Click to collapse') : t('点击展开逐条明细', 'Click to expand details')}</div> : null}
                                {!multi && group.rows[0]?.memo.present ? <div className="small muted">{group.rows[0].memo.encrypted ? t('含加密备注', 'Encrypted memo') : `${t('明文备注', 'Plain memo')}: ${group.rows[0].memo.text}`}</div> : null}
                              </td>
                              <td>
                                {blockUrl ? <a href={blockUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{group.blockNum}</a> : <span>{group.blockNum}{s.network === 'testnet' ? ` · ${t('测试网', 'testnet')}` : ''}</span>}
                              </td>
                              <td>
                                {group.trxId ? (
                                  <span className="activity-txid" data-testid="activity-txid">
                                    {txUrl ? <a href={txUrl} target="_blank" rel="noreferrer" title={group.trxId} onClick={(e) => e.stopPropagation()}>{shortTxid(group.trxId)}</a> : <span title={group.trxId}>{shortTxid(group.trxId)}</span>}
                                    <button type="button" className="ghost" data-testid="activity-txid-copy" onClick={(e) => { e.stopPropagation(); copyTxid(group.trxId!); }}>{copied === group.trxId ? t('已复制', 'Copied') : t('复制', 'Copy')}</button>
                                  </span>
                                ) : <span className="muted">—</span>}
                              </td>
                            </tr>
                            {open ? group.rows.map((row) => (
                              <tr key={row.id} className="activity-detail" data-testid="activity-detail-row">
                                <td></td>
                                <td>{zh ? row.typeLabelZh : row.typeLabelEn}</td>
                                <td>
                                  {zh ? row.summaryZh : row.summaryEn}
                                  {row.memo.present ? <div className="small muted">{row.memo.encrypted ? t('含加密备注', 'Encrypted memo') : `${t('明文备注', 'Plain memo')}: ${row.memo.text}`}</div> : null}
                                </td>
                                <td className="muted">{row.id}</td>
                                <td></td>
                              </tr>
                            )) : null}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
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
