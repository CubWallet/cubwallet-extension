import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { useMarket } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { chain } from '../lib/chain';
import { fetchActivity, assetIds, toRow, type ActivityFilter, type ActivityRow, type Amt } from '../lib/activity';
import { amountDecimals, fmtFixed, fmtPrice, priceDecimals } from '../lib/market';
import { href } from '../lib/router';
import { Icon, Panel, Tabs, explorer } from './ui';
import { formatTradeError } from '../lib/errors';
import { historyIcon } from '../../../../src/lib/history-icons';
import { PATHS } from '../../../../src/ui/icon-paths';
import type { HistoryItem } from '../../../../src/lib/history';

/** Same per-operation icon + tint as the wallet's History page. */
function OpIcon({ row }: { row: ActivityRow }) {
  const m = historyIcon({ name: row.name, direction: row.direction });
  return (
    <span className={`op-icon tint-${m.tint}`} data-testid="op-icon" data-icon={m.icon}>
      <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[m.icon] ?? PATHS.history ?? ''} /></svg>
    </span>
  );
}

const p2 = (x: number) => String(x).padStart(2, '0');
const fmtDate = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const fmtTime = (ms: number) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };

export function ActivityPanel() {
  const t = useT();
  const { lang } = useLang();
  const m = useMarket();
  const w = useWallet();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [source, setSource] = useState<'es' | 'node' | ''>('');
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const gen = useRef(0);
  const accountId = w.account?.id ?? '';

  const load = useCallback(async (before: number | null, reset: boolean) => {
    if (!accountId) return;
    const g = reset ? ++gen.current : gen.current;
    setLoading(true); setErr('');
    try {
      const page = await fetchActivity(accountId, filter, before);
      if (g !== gen.current) return;
      const ids = [...new Set(page.items.flatMap(assetIds))];
      if (ids.length) await m.loadAssets(ids);
      const acc = [...new Set(page.items.filter((x) => x.op[0] === 0).map((x) => (x.op[1].from === accountId ? x.op[1].to : x.op[1].from)))].filter((id) => !names.has(id));
      if (acc.length) {
        const objs = await chain.db<any[]>('get_objects', acc).catch(() => []);
        setNames((old) => { const n = new Map(old); objs.forEach((o) => o?.id && n.set(o.id, o.name)); return n; });
      }
      if (g !== gen.current) return;
      setItems((old) => (reset ? page.items : old.concat(page.items)));
      setNext(page.next); setSource(page.source);
    } catch (e) { if (g === gen.current) setErr(formatTradeError(e, t)); }
    finally { if (g === gen.current) setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, filter, m.loadAssets]);

  useEffect(() => { setItems([]); setNext(null); void load(null, true); }, [load]);

  const look = useCallback((id: string) => { const a = m.assets.get(id); return a ? { symbol: a.symbol, precision: a.precision } : undefined; }, [m.assets]);
  const open = useMemo(() => new Set(w.orders.map((o) => o.id)), [w.orders]);
  const rows = useMemo(() => items.map((it) => toRow(it, accountId, look, open)).filter((r): r is ActivityRow => !!r), [items, accountId, look, open]);
  const sym = (id?: string) => {
    if (!id) return '';
    const a = m.assets.get(id);
    if (a?.for_liquidity_pool) return t('流动池份额', 'pool shares');
    return a?.symbol ?? id;
  };
  const prec = (id?: string) => (id ? m.assets.get(id)?.precision ?? 5 : 5);
  // per-pair price decimals so a pair's prices line up
  const priceDec = useMemo(() => {
    const by = new Map<string, number[]>();
    for (const r of rows) if (r.price && r.token) { const k = `${r.token}/${r.quote}`; by.set(k, [...(by.get(k) ?? []), r.price]); }
    return new Map([...by].map(([k, v]) => [k, priceDecimals(v)]));
  }, [rows]);
  // one decimals count per asset across the list, so a column of the same asset lines up
  const amtDec = useMemo(() => {
    const by = new Map<string, number[]>();
    for (const r of rows) for (const a of [r.amount, r.total]) if (a) by.set(a.id, [...(by.get(a.id) ?? []), a.v]);
    return new Map([...by].map(([id, v]) => [id, amountDecimals(v, m.assets.get(id)?.precision ?? 5)]));
  }, [rows, m.assets]);
  const amt = (a?: Amt) => (a ? <>{fmtFixed(a.v, amtDec.get(a.id) ?? prec(a.id))} <span className="muted">{sym(a.id)}</span></> : <span className="muted">—</span>);

  const KIND: Record<string, [string, string]> = { swap: ['兑换', 'Swap'], fill: ['成交', 'Fill'], order: ['挂单', 'Limit order'], cancel: ['撤单', 'Cancel order'], transfer: ['转账', 'Transfer'] };
  const STATUS: Record<ActivityRow['status'], [string, string, string]> = {
    done: ['完成', 'Done', 'ok'], open: ['挂单中', 'Open', 'warn'], closed: ['已结束', 'Closed', ''], cancelled: ['已取消', 'Cancelled', ''],
    maker: ['挂单成交', 'Filled from your order', 'ok'], taker: ['主动成交', 'You took the order', 'ok'], fok: ['全部成交，否则取消', 'Fill all or cancel', ''],
  };
  const kindLabel = (r: ActivityRow) => r.kind === 'transfer' ? (r.direction === 'in' ? t('收款', 'Received') : r.direction === 'self' ? t('自转', 'Self transfer') : t('转出', 'Sent')) : t(...KIND[r.kind]!);

  return (
    <Panel title={<span>{t('交易记录', 'Activity')} {source ? <span className="src-tag" data-testid="activity-source" title={source === 'es' ? ES_TITLE : ''}>{source === 'es' ? t('历史', 'History') : t('节点', 'Node')}</span> : null}</span>} testid="activity"
      right={<a className="link small" href={explorer('account', w.account?.name ?? accountId)} target="_blank" rel="noreferrer" data-testid="activity-all">{t('在区块浏览器查看全部', 'View all in the explorer')} <Icon name="external" size={12} /></a>}>
      <Tabs value={filter} onChange={setFilter} testid="activity-filter" items={[
        { id: 'all', label: t('全部', 'All') }, { id: 'swaps', label: t('兑换', 'Swaps') }, { id: 'fills', label: t('成交', 'Fills') },
        { id: 'orders', label: t('挂单/撤单', 'Orders') }, { id: 'transfers', label: t('转账', 'Transfers') },
      ]} />
      <div className="tbl-wrap">
        <table className="tbl activity" data-testid="activity-table">
          <thead><tr>
            <th>{t('时间', 'Time')}</th><th>{t('类型', 'Type')}</th><th>{t('交易对', 'Pair')}</th><th>{t('方向', 'Side')}</th>
            <th className="r">{t('数量', 'Amount')}</th><th className="r">{t('价格', 'Price')}</th><th className="r">{t('成交额', 'Total')}</th><th className="r">{t('网络手续费', 'Network fee')}</th><th>{t('状态', 'Status')}</th><th />
          </tr></thead>
          <tbody>{rows.map((r) => {
            const pairSym = r.token ? `${sym(r.token)}/${sym(r.quote)}` : '';
            const st = STATUS[r.status];
            return (
              <tr key={r.id} data-testid="activity-row" data-kind={r.kind}>
                <td className="num nowrap">{r.time ? <><div>{fmtDate(r.time)}</div><div className="muted small">{fmtTime(r.time)}</div></> : <span className="muted">#{r.block_num}</span>}</td>
                <td><div className="op-cell"><OpIcon row={r} /><div><div>{kindLabel(r)}</div>{r.orderId ? <div className="muted small num">{r.orderId}</div> : r.counterparty ? <div className="muted small">{names.get(r.counterparty) ?? r.counterparty}</div> : null}</div></div></td>
                <td>{r.token ? <a href={href({ page: 'token', symbol: m.assets.get(r.token)?.symbol ?? r.token, quote: m.assets.get(r.quote ?? '')?.symbol ?? r.quote })} className="pair-link">{pairSym}</a> : r.amount ? <span>{sym(r.amount.id)}</span> : <span className="muted">—</span>}</td>
                <td>{r.side ? <span className={r.side === 'buy' ? 'up' : 'down'}>{r.side === 'buy' ? t('买入', 'Buy') : t('卖出', 'Sell')}</span> : r.direction ? <span className={r.direction === 'in' ? 'up' : r.direction === 'out' ? 'down' : 'muted'}>{r.direction === 'in' ? t('转入', 'In') : r.direction === 'out' ? t('转出', 'Out') : t('自转', 'Self')}</span> : <span className="muted">—</span>}</td>
                <td className="r num">{amt(r.amount)}</td>
                <td className="r num">{r.price ? <>{fmtFixed(r.price, priceDec.get(`${r.token}/${r.quote}`) ?? 6)} <span className="muted small">{sym(r.quote)}</span></> : <span className="muted">—</span>}</td>
                <td className="r num">{r.total ? amt(r.total) : <span className="muted">—</span>}</td>
                <td className="r num muted">{r.fee && r.fee.v > 0 ? <>{fmtPrice(r.fee.v)} {sym(r.fee.id)}</> : '—'}</td>
                <td><span className={`status ${st[2]}`}>{lang === 'zh' ? st[0] : st[1]}</span></td>
                <td className="r"><a className="icon-link" href={r.trx_id ? explorer('tx', r.trx_id) : explorer('object', r.id)} target="_blank" rel="noreferrer" title={r.trx_id ?? r.id} data-testid="activity-explorer"><Icon name="external" size={13} /></a></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      {!loading && !rows.length && !err ? <div className="empty-state muted small">{t('没有相关记录', 'No activity')}</div> : null}
      {err ? <div className="empty-state small down">{err}</div> : null}
      <div className="activity-foot">
        {loading ? <span className="muted small">{t('加载中…', 'Loading…')}</span> : next != null ? <button className="small-btn" onClick={() => void load(next, false)} data-testid="activity-more">{t('加载更多', 'Load more')}</button> : rows.length ? <span className="muted small">{t('没有更多了', 'No more')}</span> : null}
      </div>
    </Panel>
  );
}
const ES_TITLE = 'es.bitshares.dev';
