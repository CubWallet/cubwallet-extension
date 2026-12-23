import React, { useEffect, useState } from 'react';
import { formatAmount } from '../../../../src/lib/amount';
import { loadOverview, type OverviewData } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';

export function OverviewPage() {
  const t = useT();
  const s = useSession();
  const [data, setData] = useState<OverviewData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!s.viewed) return;
    let alive = true;
    setData(null); setErr(null);
    void loadOverview(s.viewed).then((d) => { if (alive) setData(d); }, (e) => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [s.viewed?.id, s.network, s.refreshKey]);

  if (err) return <div className="banner bad">{err}</div>;
  if (!data) return <div className="panel muted">{t('正在读取总览…', 'Loading overview…')}</div>;
  const core = data.balances.find((b) => b.id === '1.3.0');
  return (
    <div data-testid="page-overview">
      <div className="panel">
        <h2>{t('总览', 'Overview')} · {data.account.name}</h2>
        <p className="muted">{data.account.id} · {s.node || t('连接节点中', 'Connecting')}</p>
        <div className="grid">
          <div className="stat"><span className="muted">{t('核心资产余额', 'Core balance')}</span><b data-testid="overview-core">{core ? `${formatAmount(core.amount, core.precision)} ${core.symbol}` : '0'}</b></div>
          <div className="stat"><span className="muted">{t('智能币仓位', 'Smartcoin positions')}</span><b>{data.calls.length}</b></div>
          <div className="stat"><span className="muted">{t('流动池仓位', 'Pool positions')}</span><b>{data.pools.length}</b></div>
          <div className="stat"><span className="muted">{t('借贷仓位', 'Credit positions')}</span><b>{data.credit.length}</b></div>
          <div className="stat"><span className="muted">{t('挂单', 'Open orders')}</span><b>{data.orders.length}</b></div>
        </div>
      </div>
      <div className="panel">
        <h3>{t('余额', 'Balances')}</h3>
        <table data-testid="overview-balances"><thead><tr><th>{t('资产', 'Asset')}</th><th>{t('数量', 'Amount')}</th></tr></thead>
          <tbody>{data.balances.map((b) => <tr key={b.id}><td>{b.symbol}</td><td>{formatAmount(b.amount, b.precision)}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="panel">
        <h3>{t('智能币', 'Smartcoins')}</h3>
        {data.calls.length === 0 ? <p className="muted">{t('没有债仓', 'No debt positions')}</p> : data.calls.map((c) => (
          <div key={c.debt.id} className="row"><span>{c.debt.symbol}</span><span className="muted">{t('抵押率', 'Ratio')} {c.crText}</span>
            <button type="button" onClick={() => s.go('stablecoin', { asset: c.debt.id })}>{t('管理', 'Manage')}</button></div>
        ))}
      </div>
      <div className="panel">
        <h3>{t('流动池', 'Pools')}</h3>
        {data.pools.length === 0 ? <p className="muted">{t('没有流动池份额', 'No pool shares')}</p> : data.pools.map((p) => (
          <div key={p.poolId} className="row"><span>{p.assetA.symbol}/{p.assetB.symbol}</span><span className="muted">{formatAmount(p.shares, p.share.precision)} {p.share.symbol}</span>
            <button type="button" onClick={() => s.go('pools', { pool: p.poolId })}>{t('管理', 'Manage')}</button></div>
        ))}
      </div>
      <div className="panel">
        <h3>{t('借贷', 'Credit')}</h3>
        {data.credit.length === 0 ? <p className="muted">{t('没有借贷仓位。借贷操作将在第二期提供。', 'No credit positions. Credit actions come in a later version.')}</p> : data.credit.map((c) => <div key={c.id}>{c.kind} {c.id}</div>)}
      </div>
      <div className="panel">
        <h3>{t('挂单', 'Open orders')}</h3>
        {data.orders.length === 0 ? <p className="muted">{t('没有挂单', 'No open orders')}</p> : data.orders.map((o) => <div key={o.id}>{o.id} · {o.sellSymbol} → {o.receiveSymbol}</div>)}
      </div>
    </div>
  );
}
