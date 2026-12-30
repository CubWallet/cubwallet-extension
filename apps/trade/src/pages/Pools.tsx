import React, { useEffect, useMemo, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { useMarket } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { href, type Route } from '../lib/router';
import { cachedPoolViews, hydratePools, invalidateHydratedPools, loadHeldPoolViews, peekHydratedPools } from '../lib/pool-chain';
import { poolListPhase, poolPositionsPhase } from '../lib/pool-load';
import {
  amountText, displayPair, poolHref, poolIsEmpty, poolListWithdrawalQuery, poolMatchesRoute, poolTitle, poolWithdrawalFeeTag, redeemableAmounts, sharePercent, sortPoolsForRoute,
  type PoolView,
} from '../lib/pool-display';
import { formatPoolApr, poolMarketMetrics, priceBtsLookup, sumKnown, type PoolMarketMetrics } from '../lib/pool-metrics';
import { poolRiskText } from '../../../../src/lib/pool-verify';
import { fmtUsd } from '../lib/market';
import { ConnectButton } from '../components/Header';
import { Icon, Panel, Skeleton, Tabs, TokenIcon } from '../components/ui';
import { PoolDetail } from './PoolDetail';
import { PoolCreate } from './PoolCreate';

type Tab = 'all' | 'positions' | 'create';
type SortKey = 'tvl' | 'volume' | 'fees' | 'apr';

const PAGE_SIZE = 20;

export function PoolsPage({ route }: { route: Route }) {
  const t = useT();
  const tab: Tab = route.page === 'pools' ? (route.tab ?? 'all') : 'all';
  if (route.page === 'pool') return <PoolDetail left={route.left} right={route.right} fee={route.fee} wd={route.wd} index={route.index} created={route.created} />;
  return (
    <div className="page pools-page" data-testid="pools-page">
      <div className="page-head pool-page-head">
        <div>
          <h1>{t('流动池', 'Pools')}</h1>
          <p className="muted">{t('查看已核实的原生流动池、管理仓位，或创建新池子。', 'Browse verified native pools, manage positions, or create a pool.')}</p>
        </div>
        {tab !== 'create' ? <a className="connect" href="#/pools/create">{t('创建池子', 'Create pool')}</a> : null}
      </div>
      <Tabs
        value={tab}
        onChange={(next) => { location.hash = href({ page: 'pools', tab: next }); }}
        testid="pool-tabs"
        items={[
          { id: 'all', label: t('全部池子', 'All pools') },
          { id: 'positions', label: t('我的仓位', 'My positions') },
          { id: 'create', label: t('创建池子', 'Create pool') },
        ]}
      />
      {tab === 'all' ? <AllPools /> : tab === 'positions' ? <MyPositions /> : <PoolCreate />}
    </div>
  );
}

function routeIndex(row: PoolView, rows: PoolView[]): number {
  const [left, right] = displayPair(row.assetA, row.assetB);
  const wd = poolListWithdrawalQuery(row.pool.withdrawal_fee_percent) ?? null;
  const same = sortPoolsForRoute(rows.filter((x) => poolMatchesRoute(x, left.symbol, right.symbol, row.pool.taker_fee_percent, wd)));
  return Math.max(1, same.findIndex((x) => x.pool.id === row.pool.id) + 1);
}

function poolLink(row: PoolView, rows: PoolView[]): string {
  return poolHref(row.assetA, row.assetB, row.pool.taker_fee_percent, routeIndex(row, rows), poolListWithdrawalQuery(row.pool.withdrawal_fee_percent));
}

function metricOf(row: PoolView, m: ReturnType<typeof useMarket>): PoolMarketMetrics {
  return poolMarketMetrics(row.pool, row.assetA, row.assetB, m.btsUsd, priceBtsLookup(m.tokens));
}

function sortValue(metrics: PoolMarketMetrics, key: SortKey): number | null {
  if (key === 'tvl') return metrics.tvlUsd;
  if (key === 'volume') return metrics.volumeUsd;
  if (key === 'fees') return metrics.feesUsd;
  return metrics.apr;
}

function AllPools() {
  const t = useT();
  const { lang } = useLang();
  const m = useMarket();
  const [rows, setRows] = useState<PoolView[]>(() => (m.pools.length ? peekHydratedPools(m.pools) : null) ?? cachedPoolViews());
  const [hydrateDone, setHydrateDone] = useState(() => m.ready && (!m.pools.length || peekHydratedPools(m.pools) != null));
  const [q, setQ] = useState('');
  const [hideEmpty, setHideEmpty] = useState(true);
  const [showUnverified, setShowUnverified] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('tvl');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [err, setErr] = useState('');
  const [hydrateTick, setHydrateTick] = useState(0);

  useEffect(() => {
    let alive = true;
    const known = new Map([...m.assets.values()].map((a) => [a.id, { id: a.id, symbol: a.symbol, precision: a.precision }]));
    if (!m.pools.length) {
      if (m.ready) {
        setRows([]);
        setHydrateDone(true);
        setErr('');
      }
      return () => { alive = false; };
    }
    const cached = peekHydratedPools(m.pools);
    if (cached) {
      setRows(cached);
      if (m.ready) {
        setHydrateDone(true);
        setErr('');
      }
    } else if (m.ready) {
      setHydrateDone(false);
    }
    if (!m.ready) return () => { alive = false; };
    void hydratePools(m.pools, known).then((list) => {
      if (!alive) return;
      setRows(list);
      setHydrateDone(true);
      setErr('');
    }, () => {
      if (!alive) return;
      setErr(t('暂时无法读取流动池。', 'Could not load pools right now.'));
      setHydrateDone(true);
    });
    return () => { alive = false; };
    // `t` is recreated every render; listing it here would reload pools forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.pools, m.assets, m.ready, hydrateTick]);

  useEffect(() => { setPage(1); }, [q, hideEmpty, showUnverified, sortKey, sortDir]);

  const shown = useMemo(() => {
    const s = q.trim().toUpperCase();
    const filtered = rows
      .filter((r) => showUnverified || r.verify.verified)
      .filter((r) => !hideEmpty || !poolIsEmpty(r.pool))
      .filter((r) => !s || r.assetA.symbol.includes(s) || r.assetB.symbol.includes(s) || poolTitle(r.assetA, r.assetB, r.pool.taker_fee_percent).toUpperCase().includes(s))
      .map((r) => ({ row: r, metrics: metricOf(r, m) }));
    const sign = sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      const av = sortValue(a.metrics, sortKey);
      const bv = sortValue(b.metrics, sortKey);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (av === bv) return 0;
      return av > bv ? sign : -sign;
    });
    return filtered;
  }, [rows, q, hideEmpty, showUnverified, sortKey, sortDir, m]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const pageRows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const totals = useMemo(() => {
    const verified = rows.filter((r) => r.verify.verified && (!hideEmpty || !poolIsEmpty(r.pool)));
    const metrics = verified.map((r) => metricOf(r, m));
    return {
      count: verified.length,
      tvl: sumKnown(metrics.map((x) => x.tvlUsd)),
      volume: sumKnown(metrics.map((x) => x.volumeUsd)),
      fees: sumKnown(metrics.map((x) => x.feesUsd)),
    };
  }, [rows, hideEmpty, m]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else { setSortKey(key); setSortDir('desc'); }
  };

  return (
    <>
      <div className="pool-stats" data-testid="pool-stats">
        <div className="pool-stat"><span className="muted small">{t('已核实池子', 'Verified pools')}</span><b>{m.ready || rows.length ? totals.count : '—'}</b></div>
        <div className="pool-stat"><span className="muted small">TVL</span><b>{fmtUsd(totals.tvl)}</b></div>
        <div className="pool-stat"><span className="muted small">{t('24h 成交量', 'Volume (24H)')}</span><b>{fmtUsd(totals.volume)}</b></div>
        <div className="pool-stat"><span className="muted small">{t('24h 手续费', 'Fees (24H)')}</span><b>{fmtUsd(totals.fees)}</b></div>
      </div>
      <Panel testid="pool-all">
        <div className="pool-toolbar">
          <label className="filter"><Icon name="search" size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('搜索交易对', 'Search pair')} data-testid="pool-search" /></label>
          <label className="muted small pool-hide"><input type="checkbox" checked={hideEmpty} onChange={() => setHideEmpty((v) => !v)} data-testid="pool-hide-empty" />{t('隐藏空池', 'Hide empty pools')}</label>
          <label className="muted small pool-hide"><input type="checkbox" checked={showUnverified} onChange={() => setShowUnverified((v) => !v)} data-testid="pool-show-unverified" />{t('显示未核实池子', 'Show unverified pools')}</label>
        </div>
        {err ? (
          <div className="err-box small" data-testid="pool-list-error">
            {err}{' '}
            <button type="button" className="link" data-testid="pool-list-retry" onClick={() => { invalidateHydratedPools(); setErr(''); setHydrateDone(false); setHydrateTick((n) => n + 1); m.refresh(); }}>{t('重试', 'Retry')}</button>
          </div>
        ) : null}
        {poolListPhase({ hasRows: rows.length > 0, marketReady: m.ready, marketError: !!m.error, hydrateDone, hydrateError: !!err }) === 'loading' ? (
          <div className="pool-skel-list" data-testid="pool-list-skeleton" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="pool-skel-row">
                <Skeleton w={36} h={36} />
                <div className="grow">
                  <Skeleton w="42%" h={14} />
                  <div className="pool-skel-gap"><Skeleton w="28%" h={10} /></div>
                </div>
                <Skeleton w={72} h={14} />
              </div>
            ))}
          </div>
        ) : null}
        {pageRows.length ? (
          <>
            <table className="tbl pool-table" data-testid="pool-list">
              <thead>
                <tr>
                  <th>{t('流动池', 'Pool')}</th>
                  <th className="r sortable" onClick={() => toggleSort('tvl')}>TVL</th>
                  <th className="r sortable" onClick={() => toggleSort('volume')}>{t('成交量(24H)', 'Volume (24H)')}</th>
                  <th className="r sortable" onClick={() => toggleSort('fees')}>{t('手续费(24H)', 'Fees (24H)')}</th>
                  <th className="r sortable" onClick={() => toggleSort('apr')}>APR</th>
                  <th className="r">{t('注资', 'Add')}</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map(({ row: r, metrics }) => {
                  const [left, right] = displayPair(r.assetA, r.assetB);
                  const title = poolTitle(r.assetA, r.assetB, r.pool.taker_fee_percent);
                  const wdTag = poolWithdrawalFeeTag(r.pool.withdrawal_fee_percent, lang === 'en' ? 'en' : 'zh');
                  const to = poolLink(r, rows);
                  return (
                    <tr key={r.pool.id} className="clickable" data-testid="pool-list-row" onClick={() => { location.hash = to; }}>
                      <td>
                        <div className="tok">
                          <span className="pool-icons"><TokenIcon id={left.id} symbol={left.symbol} size={28} /><TokenIcon id={right.id} symbol={right.symbol} size={28} /></span>
                          <span>
                            <b data-testid="pool-title">{left.symbol} / {right.symbol}</b>
                            <div className="pool-tags">
                              <span className="pool-fee-tag">{title.split(' · ')[1]}</span>
                              {wdTag ? <span className="pool-wd-tag" data-testid="pool-withdrawal-tag">{wdTag}</span> : null}
                              {r.verify.verified ? <span className="pool-ok-tag">{t('已核实', 'Verified')}</span> : <span className="pool-risk-tag" data-testid="pool-unverified-tag">{t('未核实', 'Unverified')}</span>}
                            </div>
                          </span>
                        </div>
                      </td>
                      <td className="r">{fmtUsd(metrics.tvlUsd)}</td>
                      <td className="r">{fmtUsd(metrics.volumeUsd)}</td>
                      <td className="r">{fmtUsd(metrics.feesUsd)}</td>
                      <td className="r pool-apr">{formatPoolApr(metrics.apr)}</td>
                      <td className="r"><a className="pool-add" href={to} onClick={(e) => e.stopPropagation()} aria-label={t('注资', 'Add liquidity')}>+</a></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="pool-cards" data-testid="pool-list-cards">
              {pageRows.map(({ row: r, metrics }) => {
                const [left, right] = displayPair(r.assetA, r.assetB);
                const wdTag = poolWithdrawalFeeTag(r.pool.withdrawal_fee_percent, lang === 'en' ? 'en' : 'zh');
                const to = poolLink(r, rows);
                return (
                  <a key={r.pool.id} className="pool-card" href={to} data-testid="pool-list-card">
                    <div className="tok">
                      <span className="pool-icons"><TokenIcon id={left.id} symbol={left.symbol} size={28} /><TokenIcon id={right.id} symbol={right.symbol} size={28} /></span>
                      <span>
                        <b>{left.symbol} / {right.symbol}</b>
                        <div className="pool-tags">
                          <span className="pool-fee-tag">{poolTitle(r.assetA, r.assetB, r.pool.taker_fee_percent).split(' · ')[1]}</span>
                          {wdTag ? <span className="pool-wd-tag" data-testid="pool-withdrawal-tag">{wdTag}</span> : null}
                          {r.verify.verified ? <span className="pool-ok-tag">{t('已核实', 'Verified')}</span> : <span className="pool-risk-tag">{t('未核实', 'Unverified')}</span>}
                        </div>
                      </span>
                    </div>
                    <div className="pool-card-metrics">
                      <span><i>TVL</i>{fmtUsd(metrics.tvlUsd)}</span>
                      <span><i>{t('成交量', 'Volume')}</i>{fmtUsd(metrics.volumeUsd)}</span>
                      <span><i>{t('手续费', 'Fees')}</i>{fmtUsd(metrics.feesUsd)}</span>
                      <span><i>APR</i>{formatPoolApr(metrics.apr)}</span>
                    </div>
                  </a>
                );
              })}
            </div>
            {pages > 1 ? (
              <div className="pool-pager" data-testid="pool-pager">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t('上一页', 'Previous')}</button>
                <span className="muted small">{page} / {pages}</span>
                <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t('下一页', 'Next')}</button>
              </div>
            ) : null}
          </>
        ) : m.ready && hydrateDone && !err && !pageRows.length ? (
          <div className="empty-state">
            <Icon name="info" size={28} />
            <p>{showUnverified ? t('没有符合条件的流动池。', 'No pools match these filters.') : t('当前没有已核实的流动池。可打开「显示未核实池子」查看其他池子。', 'There are no verified pools right now. Turn on “Show unverified pools” to see the others.')}</p>
          </div>
        ) : null}
      </Panel>
    </>
  );
}

function MyPositions() {
  const t = useT();
  const { lang } = useLang();
  const w = useWallet();
  const m = useMarket();
  const [rows, setRows] = useState<Array<PoolView & { shares: bigint }>>([]);
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState('');
  const [loadTick, setLoadTick] = useState(0);
  const [justCreated, setJustCreated] = useState(() => {
    try { return sessionStorage.getItem('lp-just-created') === '1'; } catch { return false; }
  });

  useEffect(() => {
    if (!w.account) {
      setRows((cur) => (cur.length ? [] : cur));
      setLoaded(false);
      setBusy(false);
      return;
    }
    let alive = true;
    setBusy(true);
    void loadHeldPoolViews(w.balances).then((list) => { if (alive) { setRows(list); setErr(''); setLoaded(true); } }, () => { if (alive) { setErr(t('暂时无法读取仓位。', 'Could not load positions right now.')); setLoaded(true); } }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
    // `t` is recreated every render; listing it here would retrigger this effect forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.account, w.balances, loadTick]);

  useEffect(() => {
    if (!justCreated) return;
    m.refresh();
    void w.refresh();
    const started = Date.now();
    const timer = setInterval(() => {
      m.refresh();
      void w.refresh();
      if (Date.now() - started > 45_000) {
        clearInterval(timer);
        try { sessionStorage.removeItem('lp-just-created'); } catch { /* ignore */ }
        setJustCreated(false);
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [justCreated]);

  useEffect(() => {
    if (justCreated && rows.length) {
      try { sessionStorage.removeItem('lp-just-created'); } catch { /* ignore */ }
      setJustCreated(false);
    }
  }, [justCreated, rows.length]);

  if (!w.account) {
    return (
      <div className="hero-empty panel" data-testid="pool-positions-connect">
        <h2>{t('连接钱包查看仓位', 'Connect your wallet to see positions')}</h2>
        <ConnectButton big />
      </div>
    );
  }

  const total = sumKnown(rows.map((r) => {
    const redeem = redeemableAmounts(r.pool, r.shares, r.shareSupply);
    const metrics = poolMarketMetrics(r.pool, r.assetA, r.assetB, m.btsUsd, priceBtsLookup(m.tokens));
    if (metrics.tvlUsd == null || r.shareSupply <= 0n) return null;
    const share = Number(r.shares) / Number(r.shareSupply);
    return Number.isFinite(share) ? metrics.tvlUsd * share : null;
  }));

  return (
    <>
      <div className="pool-stats" data-testid="pool-position-stats">
        <div className="pool-stat"><span className="muted small">{t('仓位数量', 'Positions')}</span><b>{rows.length}</b></div>
        <div className="pool-stat"><span className="muted small">{t('仓位估值', 'Position value')}</span><b>{fmtUsd(total)}</b></div>
      </div>
      <Panel testid="pool-positions">
        {err ? (
          <div className="err-box small" data-testid="pool-positions-error">
            {err}{' '}
            <button type="button" className="link" data-testid="pool-positions-retry" onClick={() => { setErr(''); setLoaded(false); setBusy(true); setLoadTick((n) => n + 1); }}>{t('重试', 'Retry')}</button>
          </div>
        ) : null}
        {poolPositionsPhase({ hasAccount: true, hasRows: rows.length > 0, loaded: loaded && !busy, error: !!err, justCreated }) === 'loading' ? (
          <div className="pool-skel-list" data-testid="pool-positions-skeleton" aria-busy="true">
            {[0, 1].map((i) => (
              <div key={i} className="pool-skel-row">
                <Skeleton w={36} h={36} />
                <div className="grow">
                  <Skeleton w="50%" h={14} />
                  <div className="pool-skel-gap"><Skeleton w="36%" h={10} /></div>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {poolPositionsPhase({ hasAccount: true, hasRows: rows.length > 0, loaded: loaded && !busy, error: !!err, justCreated }) === 'syncing' ? <div className="empty-state" data-testid="pool-positions-syncing"><p>{t('刚创建，数据同步中', 'Just created. Data is syncing.')}</p></div> : null}
        {poolPositionsPhase({ hasAccount: true, hasRows: rows.length > 0, loaded: loaded && !busy, error: !!err, justCreated }) === 'empty' ? <div className="empty-state"><p>{t('当前账户还没有流动池仓位。', 'This account has no pool positions yet.')}</p><a className="btn" href="#/pools">{t('查看全部池子', 'Browse pools')}</a></div> : null}
        {rows.length ? (
          <div className="pool-pos-list" data-testid="pool-positions-list">
            {rows.map((r) => {
              const [left, right] = displayPair(r.assetA, r.assetB);
              const redeem = redeemableAmounts(r.pool, r.shares, r.shareSupply);
              const pct = sharePercent(r.shares, r.shareSupply);
              const title = poolTitle(r.assetA, r.assetB, r.pool.taker_fee_percent);
              const wdTag = poolWithdrawalFeeTag(r.pool.withdrawal_fee_percent, lang === 'en' ? 'en' : 'zh');
              return (
                <a key={r.pool.id} className="pool-pos" href={poolLink(r, rows)} data-testid="pool-position-row">
                  <span className="pool-icons"><TokenIcon id={left.id} symbol={left.symbol} size={28} /><TokenIcon id={right.id} symbol={right.symbol} size={28} /></span>
                  <span className="grow">
                    <b data-testid="pool-title">{title}</b>
                    <div className="pool-tags">
                      {wdTag ? <span className="pool-wd-tag" data-testid="pool-withdrawal-tag">{wdTag}</span> : null}
                      {r.verify.verified ? <span className="pool-ok-tag">{t('已核实', 'Verified')}</span> : <span className="pool-risk-tag" data-testid="pool-unverified-tag">{t('未核实', 'Unverified')}</span>}
                    </div>
                    <div className="muted small" data-testid="pool-share-line">{t('份额', 'Shares')} {amountText(r.shares, r.sharePrecision)} · {pct}</div>
                    <div className="muted small">{t('可兑回', 'Redeemable')} {amountText(redeem.a, r.assetA.precision)} {r.assetA.symbol} + {amountText(redeem.b, r.assetB.precision)} {r.assetB.symbol}</div>
                    {!r.verify.verified && r.verify.risks[0] ? <div className="warn-t small">{poolRiskText(r.verify.risks[0], lang === 'en' ? 'en' : 'zh')}</div> : null}
                  </span>
                  <span className="small-btn">{t('注资 / 撤资', 'Deposit / withdraw')}</span>
                </a>
              );
            })}
          </div>
        ) : null}
      </Panel>
    </>
  );
}
