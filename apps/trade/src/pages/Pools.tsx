import React, { useEffect, useMemo, useState } from 'react';
import { useT } from '../lib/i18n';
import { useMarket } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { href, type Route } from '../lib/router';
import { hydratePools, loadHeldPoolViews } from '../lib/pool-chain';
import {
  amountText, displayPair, poolHref, poolIsEmpty, poolTitle, redeemableAmounts, sharePercent, tvlBtsOf,
  type PoolView,
} from '../lib/pool-display';
import { fmtUsd } from '../lib/market';
import { ConnectButton } from '../components/Header';
import { Icon, Panel, Tabs, TokenIcon } from '../components/ui';
import { PoolDetail } from './PoolDetail';
import { PoolCreate } from './PoolCreate';

type Tab = 'all' | 'positions' | 'create';

export function PoolsPage({ route }: { route: Route }) {
  const t = useT();
  const tab: Tab = route.page === 'pools' ? (route.tab ?? 'all') : 'all';
  if (route.page === 'pool') return <PoolDetail left={route.left} right={route.right} fee={route.fee} index={route.index} />;
  return (
    <div className="page pools-page" data-testid="pools-page">
      <div className="page-head">
        <div>
          <h1>{t('流动池', 'Pools')}</h1>
          <p className="muted">{t('查看原生流动池、管理仓位，或创建新池子。', 'Browse native pools, manage positions, or create a pool.')}</p>
        </div>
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

function priceLookup(m: ReturnType<typeof useMarket>) {
  return (id: string, symbol: string) => {
    if (id === '1.3.0' || symbol === 'BTS') return 1;
    const tok = m.tokens.find((x) => x.id === id || x.symbol === symbol);
    if (tok?.priceBts != null) return tok.priceBts;
    return null;
  };
}

function AllPools() {
  const t = useT();
  const m = useMarket();
  const [rows, setRows] = useState<PoolView[]>([]);
  const [q, setQ] = useState('');
  const [hideEmpty, setHideEmpty] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    const known = new Map([...m.assets.values()].map((a) => [a.id, { id: a.id, symbol: a.symbol, precision: a.precision }]));
    void hydratePools(m.pools, known).then((list) => { if (alive) { setRows(list); setErr(''); } }, () => { if (alive) setErr(t('暂时无法读取流动池。', 'Could not load pools right now.')); });
    return () => { alive = false; };
    // `t` is recreated every render; listing it here would reload pools forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.pools, m.assets]);

  const shown = useMemo(() => {
    const s = q.trim().toUpperCase();
    const price = priceLookup(m);
    return rows
      .filter((r) => !hideEmpty || !poolIsEmpty(r.pool))
      .filter((r) => !s || r.assetA.symbol.includes(s) || r.assetB.symbol.includes(s) || poolTitle(r.assetA, r.assetB, r.pool.taker_fee_percent).toUpperCase().includes(s))
      .map((r) => ({ ...r, tvl: tvlBtsOf(r.pool, r.assetA, r.assetB, price) }))
      .sort((a, b) => (b.tvl ?? -1) - (a.tvl ?? -1));
  }, [rows, q, hideEmpty, m]);

  const indexOf = (row: PoolView) => {
    const same = shown.filter((x) => poolTitle(x.assetA, x.assetB, x.pool.taker_fee_percent) === poolTitle(row.assetA, row.assetB, row.pool.taker_fee_percent));
    return same.findIndex((x) => x.pool.id === row.pool.id) + 1;
  };

  return (
    <Panel testid="pool-all">
      <div className="pool-toolbar">
        <label className="filter"><Icon name="search" size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('搜索交易对', 'Search pair')} data-testid="pool-search" /></label>
        <label className="muted small pool-hide"><input type="checkbox" checked={hideEmpty} onChange={() => setHideEmpty((v) => !v)} data-testid="pool-hide-empty" />{t('隐藏空池', 'Hide empty pools')}</label>
      </div>
      {err ? <div className="err-box small">{err}</div> : null}
      {!m.ready && !rows.length ? <p className="muted">{t('正在加载流动池…', 'Loading pools…')}</p> : null}
      {shown.length ? (
        <table className="tbl" data-testid="pool-list">
          <thead>
            <tr>
              <th>{t('流动池', 'Pool')}</th>
              <th className="r">{t('储备', 'Reserves')}</th>
              <th className="r">TVL</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const [left, right] = displayPair(r.assetA, r.assetB);
              const title = poolTitle(r.assetA, r.assetB, r.pool.taker_fee_percent);
              const tvlUsd = r.tvl != null && m.btsUsd ? r.tvl * m.btsUsd : null;
              return (
                <tr key={r.pool.id} className="clickable" data-testid="pool-list-row" onClick={() => { location.hash = poolHref(r.assetA, r.assetB, r.pool.taker_fee_percent, indexOf(r)); }}>
                  <td>
                    <div className="tok">
                      <span className="pool-icons"><TokenIcon id={left.id} symbol={left.symbol} size={26} /><TokenIcon id={right.id} symbol={right.symbol} size={26} /></span>
                      <b data-testid="pool-title">{title}</b>
                    </div>
                  </td>
                  <td className="r muted small">{amountText(BigInt(r.pool.balance_a), r.assetA.precision)} {r.assetA.symbol}<br />{amountText(BigInt(r.pool.balance_b), r.assetB.precision)} {r.assetB.symbol}</td>
                  <td className="r">{tvlUsd != null ? fmtUsd(tvlUsd) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : m.ready ? <div className="empty-state"><Icon name="info" size={28} /><p>{t('没有符合条件的流动池。', 'No pools match these filters.')}</p></div> : null}
    </Panel>
  );
}

function MyPositions() {
  const t = useT();
  const w = useWallet();
  const m = useMarket();
  const [rows, setRows] = useState<Array<PoolView & { shares: bigint }>>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!w.account) {
      setRows((cur) => (cur.length ? [] : cur));
      return;
    }
    let alive = true;
    setBusy(true);
    void loadHeldPoolViews(w.balances).then((list) => { if (alive) { setRows(list); setErr(''); } }, () => { if (alive) setErr(t('暂时无法读取仓位。', 'Could not load positions right now.')); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
    // `t` is recreated every render; listing it here would retrigger this effect forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.account, w.balances]);

  if (!w.account) {
    return (
      <div className="hero-empty panel" data-testid="pool-positions-connect">
        <h2>{t('连接钱包查看仓位', 'Connect your wallet to see positions')}</h2>
        <ConnectButton big />
      </div>
    );
  }

  return (
    <Panel testid="pool-positions">
      {err ? <div className="err-box small">{err}</div> : null}
      {busy && !rows.length ? <p className="muted">{t('正在读取仓位…', 'Loading positions…')}</p> : null}
      {!busy && !rows.length ? <div className="empty-state"><p>{t('当前账户还没有流动池仓位。', 'This account has no pool positions yet.')}</p><a className="btn" href="#/pools">{t('查看全部池子', 'Browse pools')}</a></div> : null}
      {rows.length ? (
        <div className="pool-pos-list" data-testid="pool-positions-list">
          {rows.map((r) => {
            const [left, right] = displayPair(r.assetA, r.assetB);
            const redeem = redeemableAmounts(r.pool, r.shares, r.shareSupply);
            const pct = sharePercent(r.shares, r.shareSupply);
            const title = poolTitle(r.assetA, r.assetB, r.pool.taker_fee_percent);
            return (
              <a key={r.pool.id} className="pool-pos" href={poolHref(r.assetA, r.assetB, r.pool.taker_fee_percent)} data-testid="pool-position-row">
                <span className="pool-icons"><TokenIcon id={left.id} symbol={left.symbol} size={26} /><TokenIcon id={right.id} symbol={right.symbol} size={26} /></span>
                <span className="grow">
                  <b data-testid="pool-title">{title}</b>
                  <div className="muted small" data-testid="pool-share-line">{t('份额', 'Shares')} {amountText(r.shares, r.sharePrecision)} · {pct}</div>
                  <div className="muted small">{t('可兑回', 'Redeemable')} {amountText(redeem.a, r.assetA.precision)} {r.assetA.symbol} + {amountText(redeem.b, r.assetB.precision)} {r.assetB.symbol}</div>
                </span>
                <span className="small-btn">{t('注资 / 撤资', 'Deposit / withdraw')}</span>
              </a>
            );
          })}
        </div>
      ) : null}
    </Panel>
  );
}

