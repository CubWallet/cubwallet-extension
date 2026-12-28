import React, { useEffect, useMemo, useState } from 'react';
import { isLifetimeMember } from '../../../../src/lib/defi-ops';
import { assetManageTarget, listSametFunds, loadAccountObject, loadOverview, type OverviewData } from '../lib/data';
import { loadAccountTickets } from '../../../../src/background/extra-data';
import { manageChain } from '../lib/chain-client';
import { countOpenProposals } from '../lib/proposal-data';
import { formatMoney, loadFiatPrices, ticketFiatFromLocked, type PricedBalance } from '../lib/valuation';
import { applyAccountTotalShare, applyTicketShare, formatSharePct, overviewAssetHoldings, splitDustHoldings, type TicketSlice } from '../lib/holdings';
import { loadAllocation, splitZeroAllocation, type AllocationSlice } from '../lib/allocation';
import { formatDisplayAmount } from '../lib/display';
import { formatPoolShareAmounts, loadPoolShareValuations, type PoolShareValuation } from '../lib/pool-value';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { AccountAvatar, AssetIcon, CapsuleTabs, Donut, HelpTip, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { VestingBalancesCard } from '../components/VestingBalances';

const ALLOC_LABEL: Record<AllocationSlice['id'], [string, string]> = {
  available: ['可用余额', 'Available'],
  pools: ['流动池份额', 'Pool shares'],
  orders: ['挂单与网格锁定', 'Orders and grids'],
  smartcoin: ['智能币净抵押', 'Smartcoin net collateral'],
  vesting: ['锁仓余额', 'Vesting'],
  tickets: ['锁仓票', 'Tickets'],
};

const COLORS = ['#3d6bff', '#12b886', '#f59f00', '#f06595', '#845ef7', '#15aabf', '#868e96'];

export function OverviewPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText(t('升级终身会员', 'Upgrade to lifetime member'));
  const [data, setData] = useState<OverviewData | null>(null);
  const [priced, setPriced] = useState<Array<PricedBalance | TicketSlice>>([]);
  const [total, setTotal] = useState<number | null>(null);
  const currency = s.currency;
  const [tab, setTab] = useState<'assets' | 'positions'>('assets');
  const [err, setErr] = useState<string | null>(null);
  const [lockedBts, setLockedBts] = useState('0');
  const [ticketFiat, setTicketFiat] = useState<number | null>(null);
  const [flashCount, setFlashCount] = useState(0);
  const [proposalCount, setProposalCount] = useState(0);
  const [lifetime, setLifetime] = useState<boolean | null>(null);
  const [ltmBusy, setLtmBusy] = useState(false);
  const [ltmErr, setLtmErr] = useState<string | null>(null);
  const [alloc, setAlloc] = useState<AllocationSlice[]>([]);
  const [poolValues, setPoolValues] = useState<Record<string, PoolShareValuation>>({});
  const [overviewReady, setOverviewReady] = useState(false);
  const [showDust, setShowDust] = useState(false);
  const [showZeroAlloc, setShowZeroAlloc] = useState(false);
  const viewedKey = `${s.viewed?.id ?? ''}:${s.network}`;
  useEffect(() => {
    if (s.route.mode !== 'ltm' || !data) return;
    document.getElementById('overview-ltm')?.scrollIntoView({ block: 'start' });
  }, [s.route.mode, data]);
  useEffect(() => {
    setData(null); setLifetime(null); setAlloc([]); setPoolValues({});
    setOverviewReady(false); setPriced([]); setTotal(null); setTicketFiat(null); setLockedBts('0');
  }, [viewedKey]);
  useEffect(() => {
    if (!s.viewed) return;
    let alive = true;
    setErr(null); setLtmErr(null);
    void loadAccountObject(s.viewed.id).then((a) => {
      if (!alive) return;
      setLifetime(isLifetimeMember({ id: String(a.id), lifetime_referrer: String(a.lifetime_referrer ?? ''), membership_expiration_date: String(a.membership_expiration_date ?? '') }));
    }).catch(() => { if (alive) setLifetime(null); });
    void loadOverview(s.viewed).then(async (d) => {
      if (!alive) return;
      const tickets = await loadAccountTickets(manageChain, s.viewed!.id).catch(() => ({ tickets: [] as Array<{ amount: string }> }));
      const locked = tickets.tickets.reduce((sum, tk) => sum + BigInt(tk.amount || '0'), 0n);
      if (!alive) return;
      const v = await loadFiatPrices(d.balances, currency).catch(() => null);
      if (!alive) return;
      const rows = v?.rows ?? d.balances.map((b) => ({ ...b, units: Number(b.amount) / 10 ** b.precision, fiat: null, share: 0 }));
      const ticketFiatNow = await ticketFiatFromLocked(locked.toString(), currency).catch(() => null);
      if (!alive) return;
      const aligned = applyTicketShare(rows, ticketFiatNow, locked.toString(), t('锁仓票', 'Tickets'));
      const [funds, proposals] = await Promise.all([
        listSametFunds().catch(() => []),
        countOpenProposals(s.viewed!.id).catch(() => 0),
      ]);
      if (!alive) return;
      const allocation = await loadAllocation(s.viewed!.id, d, currency, ticketFiatNow).catch(() => null);
      if (!alive) return;
      const accountTotal = allocation?.total ?? aligned.total;
      const valuedPools = await loadPoolShareValuations(d.pools, currency).catch(() => [] as PoolShareValuation[]);
      if (!alive) return;
      setData(d);
      setLockedBts(locked.toString());
      setPriced(applyAccountTotalShare(aligned.rows, accountTotal));
      setTicketFiat(ticketFiatNow);
      setTotal(accountTotal);
      setFlashCount(funds.filter((f) => f.owner === s.viewed!.id).length);
      setProposalCount(typeof proposals === 'number' ? proposals : 0);
      setAlloc(allocation?.slices ?? []);
      setPoolValues(Object.fromEntries(valuedPools.map((row) => [row.poolId, row])));
      setOverviewReady(true);
    }, (e) => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [s.viewed?.id, s.network, s.refreshKey, currency]);

  const poolShareIds = useMemo(() => new Set((data?.pools ?? []).map((p) => p.share.id)), [data]);
  const assetRows = useMemo(() => overviewAssetHoldings(priced, poolShareIds), [priced, poolShareIds]);
  const dustSplit = useMemo(() => splitDustHoldings(assetRows), [assetRows]);
  const shownAssets = showDust ? assetRows : dustSplit.visible;
  const ticketRow = priced.find((r) => r.id === 'tickets') ?? null;
  const allocColors = ['#3d6bff', '#12b886', '#f59f00', '#f06595', '#845ef7', '#15aabf'];
  const allocSplit = useMemo(() => splitZeroAllocation(alloc, showZeroAlloc), [alloc, showZeroAlloc]);

  const slices = useMemo(() => {
    const valued = priced.filter((r) => (r.fiat ?? 0) > 0);
    valued.sort((a, b) => (b.fiat ?? 0) - (a.fiat ?? 0));
    const top = valued.slice(0, 5);
    const rest = valued.slice(5).reduce((s, r) => s + (r.fiat ?? 0), 0);
    const rows = top.map((r, i) => ({ label: r.symbol, value: r.fiat ?? 0, color: COLORS[i]! }));
    if (rest > 0) rows.push({ label: t('其他', 'Others'), value: rest, color: COLORS[6]! });
    const shown = rows.reduce((sum, row) => sum + row.value, 0);
    if (total != null && total > shown + 1e-8) {
      rows.push({ label: t('其他仓位', 'Other positions'), value: total - shown, color: '#adb5bd' });
    }
    return rows;
  }, [priced, t, ticketFiat, lockedBts, total]);

  if (err) return <div className="banner bad">{err}</div>;
  if (!overviewReady || !data) return <OverviewSkeleton label={t('正在读取总览…', 'Loading overview…')} />;
  const core = data.balances.find((b) => b.id === '1.3.0');
  return (
    <div className="stack" data-testid="page-overview">
      <section className="card hero">
        <div>
          <div className="hero-id">
            <AccountAvatar name={data.account.name} />
            <div>
              <div className="hero-name-row">
                <h1>{data.account.name}</h1>
                <div className="hero-ltm" data-testid="overview-ltm" id="overview-ltm">
                  {lifetime == null ? null : lifetime ? (
                    <>
                      <span className="ltm-badge ok" data-testid="ltm-already">{t('终身会员', 'Lifetime member')}</span>
                      <HelpTip text={gloss(t, 'ltmAlready')} testid="ltm-help" />
                    </>
                  ) : (
                    <>
                      <span className="ltm-badge">{t('普通会员', 'Basic member')}</span>
                      <HelpTip text={gloss(t, 'ltmUpgrade')} testid="ltm-help" />
                      <button
                        type="button"
                        className="ltm-upgrade"
                        data-testid="ltm-continue"
                        title={!s.canSign && s.signHint ? s.signHint : undefined}
                        disabled={!s.canSign || ltmBusy}
                        onClick={() => void (async () => {
                          if (!s.viewed) return;
                          setLtmBusy(true); setLtmErr(null);
                          try {
                            await s.sign([['account_upgrade', { fee: FEE, account_to_upgrade: s.viewed.id, upgrade_to_lifetime_member: true, extensions: [] }]]);
                          } catch (e) { setLtmErr((e as Error).message); }
                          finally { setLtmBusy(false); }
                        })()}
                      >{submitText}</button>
                    </>
                  )}
                </div>
              </div>
              <div className="muted">{t('公开账户', 'Public account')}</div>
              {lifetime === false ? <p className="small muted" data-testid="ltm-benefits">{gloss(t, 'ltmUpgrade')}</p> : null}
              {lifetime === true ? <p className="small muted" data-testid="ltm-benefits">{gloss(t, 'ltmAlready')}</p> : null}
              {ltmErr ? <div className="small bad" data-testid="ltm-error">{ltmErr}</div> : null}
            </div>
          </div>
          <div className="hero-value" data-testid="overview-total">{formatMoney(total, currency)}</div>
          <div className="muted" data-testid="overview-core">{core ? `${formatDisplayAmount(core.amount, core.precision)} ${core.symbol}` : '0'}</div>
        </div>
        <div className="alloc alloc-compact" data-testid="overview-donut">
          <Donut slices={slices} total={total} size={112} />
          <div className="legend">
            {slices.length === 0 ? <span className="muted">{t('暂无估值', 'No valuation yet')}</span> : slices.map((s) => (
              <div key={s.label} className="legend-row"><span className="dot" style={{ background: s.color }} /><span>{s.label}</span><b style={{ marginLeft: 'auto' }}>{formatSharePct(total ? s.value / total : 0)}</b></div>
            ))}
          </div>
        </div>
      </section>
      <section className="card" data-testid="overview-allocation">
        <div className="page-head">
          <h2>{t('资产分布', 'Asset allocation')}</h2>
          <span className="muted">{currency}</span>
        </div>
        <div className="alloc-stack" data-testid="overview-alloc-stack" aria-hidden="true">
          {alloc.map((row, i) => row.share > 0 ? <span key={row.id} style={{ width: `${Math.max(row.share * 100, 0.8)}%`, background: allocColors[i] ?? COLORS[i] }} /> : null)}
        </div>
        <div className="alloc-list" data-testid="overview-alloc-list">
          {allocSplit.visible.map((row) => {
            const color = allocColors[alloc.findIndex((item) => item.id === row.id)] ?? COLORS[0];
            return (
            <button key={row.id} type="button" className="alloc-line" data-testid={`overview-alloc-${row.id}`} onClick={() => {
              if (row.id === 'available') setTab('assets');
              else if (row.id === 'pools') s.go('pools', { mode: 'held' });
              else if (row.id === 'orders') s.go('orders');
              else if (row.id === 'smartcoin') s.go('stablecoin');
              else if (row.id === 'tickets') s.go('governance', { mode: 'tickets' });
              else if (row.id === 'vesting') document.getElementById('overview-vesting')?.scrollIntoView({ block: 'start' });
            }}>
              <span className="dot" style={{ background: color }} />
              <span className="row-title">{t(...ALLOC_LABEL[row.id])}</span>
              <span className="alloc-line-value">{formatMoney(row.fiat, currency)}</span>
              <span className="muted">{(row.share * 100).toFixed(1)}%</span>
            </button>
            );
          })}
        </div>
        {allocSplit.hidden.length > 0 || showZeroAlloc ? (
          <button type="button" className="ghost dust-toggle" data-testid="overview-alloc-zeros" onClick={() => setShowZeroAlloc((v) => !v)}>
            {showZeroAlloc ? t('隐藏零值分类', 'Hide empty categories') : t(`显示全部 · ${allocSplit.hidden.length} 项为零`, `Show all · ${allocSplit.hidden.length} empty`)}
          </button>
        ) : null}
      </section>
      <VestingBalancesCard />
      <section className="card">
        <div className="page-head">
          <h2 className="page-title-row">{t('持仓', 'Holdings')}<HelpTip text={t('占比按账户总资产估值计算，与环形图口径一致。资产页仅列出可用余额。', 'Shares use the account-wide valuation, matching the donut. The assets tab lists available balances only.')} /></h2>
          <CapsuleTabs value={tab} onChange={setTab} items={[['assets', t('资产', 'Assets')], ['positions', t('仓位', 'Positions')]]} />
        </div>
        <span className="sr-only" data-testid="overview-share-basis">{t('占比按账户总资产估值计算，与环形图口径一致。资产页仅列出可用余额。', 'Shares use the account-wide valuation, matching the donut. The assets tab lists available balances only.')}</span>
        {tab === 'assets' ? (
          <div className="asset-list" data-testid="overview-balances">
            {shownAssets.map((b) => (
              <button key={b.id} type="button" className="asset-row clickable" data-testid={`overview-asset-${b.symbol}`} onClick={() => {
                void assetManageTarget(b.id, data.account.id).then((target) => {
                  if (target.section === 'overview') return;
                  if (target.section === 'pools') s.go('pools', { pool: target.pool });
                  else s.go(target.section, { asset: target.asset });
                }).catch(() => {});
              }}>
                <AssetIcon symbol={b.symbol} />
                <div><div className="row-title">{b.symbol}</div></div>
                <div className="right"><div>{formatDisplayAmount(b.amount, b.precision)}</div><div className="row-sub" data-testid={`overview-share-${b.id}`}>{formatSharePct(b.share)}</div></div>
                <div className="right"><div>{formatMoney(b.fiat, currency)}</div></div>
              </button>
            ))}
            {dustSplit.dust.length > 0 ? (
              <button type="button" className="ghost dust-toggle" data-testid="overview-dust-toggle" onClick={() => setShowDust((v) => !v)}>
                {showDust ? t('收起小额资产', 'Hide small balances') : t(`显示 ${dustSplit.dust.length} 项小额资产`, `Show ${dustSplit.dust.length} small balances`)}
              </button>
            ) : null}
          </div>
        ) : (
          <div className="pos-list">
            <h3 className="page-title-row">{t('智能币', 'Smartcoins')}<HelpTip text={gloss(t, 'smartcoin')} /></h3>
            {data.calls.length === 0 ? <p className="muted">{t('没有债仓', 'No debt positions')}</p> : data.calls.map((c) => (
              <button key={c.debt.id} type="button" className="pos-row" onClick={() => s.go('stablecoin', { asset: c.debt.id })}>
                <AssetIcon symbol={c.debt.symbol} />
                <div><div className="row-title">{c.debt.symbol}</div><div className="row-sub">{t('抵押率', 'Ratio')} {c.crText} · MCR {(c.mcr / 10).toFixed(1)}%</div></div>
                <span className="ghost">{t('管理', 'Manage')}</span>
              </button>
            ))}
            <h3>{t('流动池', 'Pools')}</h3>
            {data.pools.length === 0 ? <p className="muted">{t('没有流动池份额', 'No pool shares')}</p> : data.pools.map((p) => {
              const valued = poolValues[p.poolId];
              return (
              <button key={p.poolId} type="button" className="pos-row" data-testid="overview-pool-row" onClick={() => s.go('pools', { pool: p.poolId })}>
                <AssetIcon symbol={p.assetA.symbol} />
                <div>
                  <div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}</div>
                  <div className="row-sub">{formatDisplayAmount(p.shares, p.share.precision)} {p.share.symbol}</div>
                  {valued ? <div className="row-sub" data-testid="overview-pool-underlying">{formatPoolShareAmounts(valued)} · {formatMoney(valued.fiat, currency)}{valued.estimatedFromOneSide ? ` · ${t('按 50/50 估算', 'Estimated 50/50')}` : ''}</div> : null}
                </div>
                <span className="ghost">{valued ? formatMoney(valued.fiat, currency) : t('管理', 'Manage')}</span>
              </button>
              );
            })}
            <h3 className="page-title-row">{t('锁仓票', 'Lock tickets')}<HelpTip text={gloss(t, 'lockTickets')} /></h3>
            {ticketRow || BigInt(lockedBts || '0') > 0n ? (
              <button type="button" className="pos-row" data-testid="overview-tickets" onClick={() => s.go('governance', { mode: 'tickets' })}>
                <AssetIcon symbol="BTS" />
                <div>
                  <div className="row-title">{t('锁仓票', 'Lock tickets')}</div>
                  <div className="row-sub">{formatDisplayAmount(lockedBts, 5)} BTS · {t('锁仓票中的 BTS', 'BTS locked in tickets')}</div>
                </div>
                <span className="ghost">{formatMoney(ticketFiat, currency)}</span>
              </button>
            ) : <p className="muted">{t('没有锁仓票', 'No lock tickets')}</p>}
            <h3 className="page-title-row">{t('借贷', 'Credit')}<HelpTip text={gloss(t, 'creditFee')} /></h3>
            {data.credit.length === 0 ? (
              <button type="button" className="pos-row" data-testid="overview-credit-open" onClick={() => s.go('credit', { mode: 'mine' })}>
                <AssetIcon symbol="BTS" />
                <div><div className="row-title">{t('借贷', 'Credit')}</div><div className="row-sub">{t('没有借贷仓位。可以查看我的报价和合约。', 'No credit positions. You can open my offers and deals.')}</div></div>
                <span className="ghost">{t('进入', 'Open')}</span>
              </button>
            ) : data.credit.map((c) => (
              <button key={c.id} type="button" className="pos-row" data-testid="overview-credit-row" onClick={() => s.go('credit', { mode: c.kind === 'offer' ? 'mine' : 'deals' })}>
                <AssetIcon symbol={c.symbol || 'BTS'} />
                <div><div className="row-title">{c.kind === 'offer' ? t('报价', 'Offer') : t('合约', 'Deal')} · {formatDisplayAmount(c.amount, c.precision)} {c.symbol}</div><div className="row-sub">{c.detail}</div></div>
                <span className="ghost">{t('管理', 'Manage')}</span>
              </button>
            ))}
            <h3 className="page-title-row">{t('我的闪电贷资金池', 'My flash-loan funds')}<HelpTip text={gloss(t, 'flashLoan')} /></h3>
            <button type="button" className="pos-row" data-testid="overview-flash" onClick={() => s.go('flash', { mode: 'mine' })}>
              <AssetIcon symbol="BTS" />
              <div><div className="row-title">{t('我的资金池', 'My funds')}</div><div className="row-sub">{flashCount} {t('个', '')}</div></div>
              <span className="ghost">{t('管理', 'Manage')}</span>
            </button>
            <h3 className="page-title-row">{t('待处理提案', 'Open proposals')}<HelpTip text={gloss(t, 'reviewPeriod')} /></h3>
            <button type="button" className="pos-row" data-testid="overview-proposals" onClick={() => s.go('proposals')}>
              <AssetIcon symbol="BTS" />
              <div><div className="row-title">{t('多签交易', 'Multi-sig')}</div><div className="row-sub">{proposalCount} {t('条待处理', 'open')}</div></div>
              <span className="ghost">{t('管理', 'Manage')}</span>
            </button>
            <h3 className="page-title-row">{t('挂单', 'Open orders')}<HelpTip text={gloss(t, 'limitOrder')} /></h3>
            {data.orders.length === 0 ? <p className="muted">{t('没有挂单', 'No open orders')}</p> : data.orders.map((o) => (
              <div key={o.id} className="pos-row"><AssetIcon symbol={o.sellSymbol} /><div><div className="row-title">{o.sellSymbol} → {o.receiveSymbol}</div><div className="row-sub">{formatDisplayAmount(o.sell, o.sellPrecision)} {o.sellSymbol}</div></div></div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function OverviewSkeleton({ label }: { label: string }) {
  return (
    <div className="stack" data-testid="overview-skeleton" aria-busy="true" aria-label={label}>
      <section className="card hero">
        <div>
          <div className="skel skel-title" />
          <div className="skel skel-value" />
          <div className="skel skel-line" />
        </div>
        <div className="alloc">
          <div className="skel skel-donut" />
          <div className="legend">
            <div className="skel skel-line" />
            <div className="skel skel-line" />
            <div className="skel skel-line" />
          </div>
        </div>
      </section>
      <section className="card">
        <div className="skel skel-title" />
        <div className="alloc-list">
          {Array.from({ length: 3 }, (_, i) => <div key={i} className="skel skel-row" />)}
        </div>
      </section>
      <section className="card">
        <div className="skel skel-title" />
        <div className="asset-list">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="skel skel-row" />)}
        </div>
      </section>
    </div>
  );
}
