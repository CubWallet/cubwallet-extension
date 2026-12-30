import React, { useEffect, useRef, useState } from 'react';
import { createSubmitLock } from '../lib/submit-lock';
import { useLang, useT } from '../lib/i18n';
import { useMarket } from '../lib/data';
import { useWallet, type LimitOrder } from '../lib/wallet-ctx';
import { usePortfolio, type Holding } from '../lib/portfolio';
import { lpTitleOf, lpWithdrawalTagOf } from '../lib/portfolio-lp';
import { fmtPrice, fmtUsd, fromChainTime } from '../lib/market';
import { href } from '../lib/router';
import { cancelOrderOp } from '../lib/wallet';
import { EditOrder } from '../components/EditOrder';
import { CancelOrdersDialog } from '../components/CancelOrdersDialog';
import { ConnectButton } from '../components/Header';
import { Icon, Panel, Pct, Skeleton, TokenIcon, Verified, explorer, useToast } from '../components/ui';
import { formatAmount } from '../../../../src/lib/amount';
import { formatTradeError } from '../lib/errors';
import { isPermanentExpiration } from '../../../../src/lib/limit-order';
import { ActivityPanel } from '../components/Activity';
import { TransferDialog } from '../components/TransferDialog';
import { ReceiveDialog } from '../components/ReceiveDialog';

function LpShareRow({ holding, total, onTransfer }: { holding: Holding; total: number; onTransfer: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const lp = holding.lp;
  const title = lp ? lpTitleOf(lp, lang === 'en' ? 'en' : 'zh') : holding.displayName;
  const wdTag = lp ? lpWithdrawalTagOf(lp, lang === 'en' ? 'en' : 'zh') : null;
  const loading = lp?.status === 'loading';
  const body = (
    <>
      <span className="pool-icons">
        {lp?.left && lp.right ? (
          <>
            <TokenIcon id={lp.left.id} symbol={lp.left.symbol} size={28} />
            <TokenIcon id={lp.right.id} symbol={lp.right.symbol} size={28} />
          </>
        ) : <Skeleton w={46} h={28} />}
      </span>
      <span className="grow">
        {loading ? <Skeleton w="62%" h={14} /> : <b data-testid="lp-holding-title">{title}</b>}
        <div className="pool-tags">
          <span className="pool-fee-tag">{t('LP', 'LP')}</span>
          {wdTag ? <span className="pool-wd-tag" data-testid="lp-withdrawal-tag">{wdTag}</span> : null}
          {lp?.status === 'ready' ? (lp.verified ? <span className="pool-ok-tag">{t('已核实', 'Verified')}</span> : <span className="pool-risk-tag" data-testid="lp-unverified-tag">{t('未核实', 'Unverified')}</span>) : null}
        </div>
        {loading ? (
          <div className="lp-skel-lines">
            <Skeleton w="48%" h={10} />
            <Skeleton w="70%" h={10} />
          </div>
        ) : lp?.status === 'missing' ? (
          <div className="muted small" data-testid="lp-holding-missing">{t('暂时无法读取这个流动池。', 'This pool could not be loaded.')}</div>
        ) : (
          <>
            <div className="muted small" data-testid="lp-share-line">{t('份额', 'Shares')} {lp?.shareText ?? '—'} · {lp?.sharePercent ?? '—'}</div>
            <div className="muted small" data-testid="lp-breakdown">{lp?.empty ? t('池子为空', 'Empty pool') : lp?.breakdown}</div>
            {lp?.redeemBreakdown ? <div className="muted small" data-testid="lp-redeem">{t('撤出后', 'After withdrawal')} {lp.redeemBreakdown}</div> : null}
          </>
        )}
      </span>
      <span className="lp-hold-value">
        <b>{loading ? '…' : fmtUsd(holding.usd)}</b>
        <span className="muted small">{total && holding.usd ? `${((holding.usd / total) * 100).toFixed(1)}%` : ''}</span>
      </span>
    </>
  );
  return (
    <div className="lp-hold" data-testid="lp-holding-row">
      {lp?.href ? <a className="lp-hold-main" href={lp.href}>{body}</a> : <div className="lp-hold-main">{body}</div>}
      <span className="row-actions">
        {lp?.href ? <a className="small-btn" href={lp.href}>{t('池子', 'Pool')}</a> : null}
        <button className="small-btn" onClick={onTransfer} data-testid="holding-transfer">{t('转账', 'Transfer')}</button>
      </span>
    </div>
  );
}

export function PortfolioPage() {
  const t = useT();
  const w = useWallet();
  const m = useMarket();
  const pf = usePortfolio();
  const toast = useToast();
  const [showSmall, setShowSmall] = useState(false);
  const [transfer, setTransfer] = useState<{ assetId?: string } | null>(null);
  const [receive, setReceive] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [cancelOrders, setCancelOrders] = useState<LimitOrder[] | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const cancelLock = useRef(createSubmitLock());
  const orderAssets = w.orders.flatMap((o) => [o.sell_price.base.asset_id, o.sell_price.quote.asset_id]).join(',');
  const orderKey = w.orders.map((o) => o.id).join(',');
  useEffect(() => { if (orderAssets) void m.loadAssets(orderAssets.split(',')); /* eslint-disable-next-line */ }, [orderAssets]);
  useEffect(() => {
    const live = new Set(orderKey ? orderKey.split(',') : []);
    setPicked((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) if (live.has(id)) next.add(id); else changed = true;
      return changed ? next : prev;
    });
  }, [orderKey]);

  if (!w.account) {
    return (
      <div className="page" data-testid="portfolio-page">
        <div className="hero-empty panel">
          <img src={`${import.meta.env.BASE_URL}logo.png`} width={72} height={72} alt="" />
          <h2>{t('连接钱包查看资产', 'Connect your wallet to see your portfolio')}</h2>
          <p className="muted">{t('余额、美元估值和挂单都直接从 BitShares 主网读取。网页只读取公开数据，签名在钱包中完成。', 'Balances, USD values and open orders are read straight from BitShares mainnet. This page only reads public data. Signing happens in the wallet.')}</p>
          <ConnectButton big />
        </div>
      </div>
    );
  }
  const cancel = async (id: string) => {
    if (!cancelLock.current.tryAcquire()) return;
    setCancelBusy(true);
    try { const r = await w.sign([cancelOrderOp(w.account!.id, id)]); toast({ kind: 'ok', text: t('取消挂单已提交', 'Cancel submitted'), link: explorer('tx', r.txid) }); }
    catch (e) { toast({ kind: 'err', text: formatTradeError(e, t) }); }
    finally { cancelLock.current.release(); setCancelBusy(false); }
  };
  const isSmall = (h: Holding) => h.id !== '1.3.0' && h.lp?.status !== 'loading' && !(h.usd != null && h.usd >= 0.01);
  const smallAssets = pf.assets.filter(isSmall);
  const smallLp = pf.lpHoldings.filter(isSmall);
  const smallCount = smallAssets.length + smallLp.length;
  const shownAssets = showSmall ? pf.assets : pf.assets.filter((h) => !isSmall(h));
  const shownLp = showSmall ? pf.lpHoldings : pf.lpHoldings.filter((h) => !isSmall(h));
  const sym = (id: string) => m.assets.get(id)?.symbol ?? id;
  const prec = (id: string): number | null => (m.assets.has(id) ? m.assets.get(id)!.precision : null);
  const look = (id: string) => { const a = m.assets.get(id); return a ? { symbol: a.symbol, precision: a.precision } : undefined; };
  const pickedOrders = w.orders.filter((o) => picked.has(o.id));
  const allOn = w.orders.length > 0 && w.orders.every((o) => picked.has(o.id));
  const toggle = (id: string) => setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="page" data-testid="portfolio-page">
      <div className="pf-head">
        <div className="panel pf-total">
          <div className="muted small">{w.account.name} · {w.account.id}</div>
          <div className="huge" data-testid="pf-total">{fmtUsd(pf.total)}</div>
          <div className="small"><Pct v={pf.total ? (pf.change24hUsd / (pf.total - pf.change24hUsd)) * 100 : null} /> <span className="muted">24h ({fmtUsd(pf.change24hUsd)})</span></div>
        </div>
        <div className="panel pf-stat"><span className="muted small">{t('资产种类', 'Assets')}</span><b>{pf.holdings.length}</b></div>
        <div className="panel pf-stat"><span className="muted small">{t('挂单', 'Open orders')}</span><b>{w.orders.length}</b><span className="muted small">{fmtUsd(pf.inOrders)}</span></div>
        <div className="panel pf-stat"><span className="muted small">BTS / USD</span><b>{fmtUsd(m.btsUsd)}</b></div>
        <div className="pf-actions">
          <button onClick={() => setReceive(true)} data-testid="pf-receive"><Icon name="receive" />{t('收款', 'Receive')}</button>
          <button onClick={() => setTransfer({})} disabled={!pf.holdings.length} data-testid="pf-transfer"><Icon name="send" />{t('转账', 'Transfer')}</button>
          <button onClick={() => void w.refresh()}><Icon name="refresh" />{t('刷新', 'Refresh')}</button>
          <button onClick={() => document.querySelector('[data-testid=activity]')?.scrollIntoView({ behavior: 'smooth' })} data-testid="history-link"><Icon name="clock" />{t('交易记录', 'Activity')}</button>
        </div>
      </div>
      <Panel title={t('持仓', 'Holdings')} testid="holdings">
        <div className="tbl-wrap"><table className="tbl" data-testid="holdings-table">
          <thead><tr><th>{t('资产', 'Asset')}</th><th className="r">{t('数量', 'Amount')}</th><th className="r">{t('价格', 'Price')}</th><th className="r">24h</th><th className="r">{t('价值', 'Value')}</th><th className="r">{t('占比', 'Share')}</th><th /></tr></thead>
          <tbody>{shownAssets.map((h) => (
            <tr key={h.id} data-testid="holding-row">
              <td><div className="tok"><TokenIcon id={h.id} symbol={h.symbol} size={26} /><div><b>{h.symbol}</b> {h.whitelisted ? <Verified title={t('已验证', 'Verified')} /> : null}<div className="muted small">{h.id}</div></div></div></td>
              <td className="r">{h.precisionKnown ? formatAmount(h.amount, h.precision) : '…'}</td>
              <td className="r">{h.priceBts != null && m.btsUsd ? fmtUsd(h.priceBts * m.btsUsd) : '—'}<div className="muted small">{h.id === '1.3.0' ? '' : h.priceBts != null ? `${fmtPrice(h.priceBts)} BTS` : ''}</div></td>
              <td className="r"><Pct v={h.change24h} /></td>
              <td className="r"><b>{fmtUsd(h.usd)}</b></td>
              <td className="r"><div className="share"><span style={{ width: `${pf.total ? Math.max(1, ((h.usd ?? 0) / pf.total) * 100) : 0}%` }} /></div><span className="muted small">{pf.total && h.usd ? `${((h.usd / pf.total) * 100).toFixed(1)}%` : ''}</span></td>
              <td className="r"><span className="row-actions"><a className="small-btn" href={href({ page: 'token', symbol: h.symbol })}>{t('交易', 'Trade')}</a><button className="small-btn" onClick={() => setTransfer({ assetId: h.id })} data-testid="holding-transfer">{t('转账', 'Transfer')}</button></span></td>
            </tr>
          ))}</tbody>
        </table></div>
        {!shownAssets.length && !pf.lpHoldings.length ? <div className="empty-state muted">{t('该账户没有余额', 'No balances')}</div> : null}
        {!shownAssets.length && pf.lpHoldings.length ? <div className="empty-state muted small">{t('没有普通资产余额', 'No ordinary asset balances')}</div> : null}
      </Panel>
      {pf.lpHoldings.length || pf.lpLoading ? (
        <Panel title={t('流动池份额', 'Pool shares')} testid="lp-holdings">
          {pf.lpLoading && !shownLp.length ? (
            <div className="pool-skel-list" data-testid="lp-holdings-skeleton" aria-busy="true">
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
          ) : (
            <div className="lp-hold-list" data-testid="lp-holdings-list">
              {shownLp.map((h) => <LpShareRow key={h.id} holding={h} total={pf.total} onTransfer={() => setTransfer({ assetId: h.id })} />)}
            </div>
          )}
        </Panel>
      ) : null}
      {smallCount ? <button className="link small show-small" onClick={() => setShowSmall((x) => !x)} data-testid="toggle-small">{showSmall ? t('隐藏小额和无报价资产', 'Hide small and unpriced balances') : t(`显示 ${smallCount} 个小额或无报价资产（低于 $0.01）`, `Show ${smallCount} small or unpriced balances (under $0.01)`)}</button> : null}
      <Panel title={t('挂单', 'Open orders')} testid="orders">
        {!w.orders.length ? <div className="empty-state muted small">{t('没有挂单', 'No open orders')}</div> : (
          <>
            <div className="order-toolbar" data-testid="orders-toolbar">
              {pickedOrders.length ? <button type="button" className="small-btn" onClick={() => setCancelOrders(pickedOrders)} data-testid="pf-cancel-selected">{t(`撤销所选（${pickedOrders.length}）`, `Cancel selected (${pickedOrders.length})`)}</button> : null}
              <button type="button" className="small-btn" onClick={() => setCancelOrders(w.orders)} data-testid="pf-cancel-all">{t('全撤', 'Cancel all')}</button>
            </div>
            <div className="tbl-wrap"><table className="tbl" data-testid="orders-table">
              <thead><tr>
                <th className="check"><input ref={(el) => { if (el) el.indeterminate = picked.size > 0 && !allOn; }} type="checkbox" className="order-check" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(w.orders.map((o) => o.id)))} aria-label={t('全选挂单', 'Select all orders')} data-testid="order-check-all" /></th>
                <th>{t('订单', 'Order')}</th><th>{t('卖出', 'Selling')}</th><th>{t('价格', 'Price')}</th><th>{t('过期', 'Expires')}</th><th />
              </tr></thead>
              <tbody>{w.orders.map((o) => {
                const b = o.sell_price.base, q = o.sell_price.quote;
                const bp = prec(b.asset_id), qp = prec(q.asset_id);
                const price = bp == null || qp == null ? NaN : (Number(q.amount) / 10 ** qp) / (Number(b.amount) / 10 ** bp);
                return (
                  <tr key={o.id}>
                    <td className="check"><input type="checkbox" className="order-check" checked={picked.has(o.id)} onChange={() => toggle(o.id)} aria-label={t('选择这笔挂单', 'Select this order')} data-testid="order-check" /></td>
                    <td className="muted">{o.id}</td>
                    <td>{prec(b.asset_id) == null ? '…' : formatAmount(o.for_sale, prec(b.asset_id)!)} {sym(b.asset_id)} → {sym(q.asset_id)}</td>
                    <td>{fmtPrice(price)} {sym(q.asset_id)}/{sym(b.asset_id)}</td>
                    <td className="muted">{isPermanentExpiration(o.expiration) ? t('永久', 'Never') : new Date(fromChainTime(o.expiration)).toLocaleString()}</td>
                    <td className="r">
                      <span className="row-actions">
                        <a className="small-btn" href={href({ page: 'token', symbol: sym(b.asset_id) === 'BTS' ? sym(q.asset_id) : sym(b.asset_id) })}>{t('市场', 'Market')}</a>
                        <button type="button" className="small-btn" onClick={() => setEditing(editing === o.id ? null : o.id)} data-testid="pf-edit">{t('改单', 'Update')}</button>
                        <button type="button" className="small-btn" disabled={cancelBusy} onClick={() => void cancel(o.id)} data-testid="pf-cancel">{t('取消', 'Cancel')}</button>
                      </span>
                      {editing === o.id ? <EditOrder order={o} accountId={w.account!.id} precision={prec} onSubmit={async (op) => { const r = await w.sign([op]); toast({ kind: 'ok', text: t('改单已提交', 'Update submitted'), link: explorer('tx', r.txid) }); setEditing(null); }} /> : null}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          </>
        )}
      </Panel>
      <ActivityPanel />
      {cancelOrders ? <CancelOrdersDialog accountId={w.account.id} orders={cancelOrders} look={look} onClose={() => setCancelOrders(null)} /> : null}
      {receive ? <ReceiveDialog account={w.account} onClose={() => setReceive(false)} /> : null}
      {transfer ? <TransferDialog holdings={pf.holdings} assetId={transfer.assetId} onClose={() => setTransfer(null)} /> : null}
      <p className="muted small">{t('价格：已验证资产来自订单簿和流动池；其他资产按最深流动池估算，可能不准确。流动池份额按池内两种资产的比例估值，不含撤资费。', 'Prices: verified assets come from order books and pools. Other assets are estimated from their deepest pool and may be inaccurate. Pool shares are valued from the two underlying assets, before any withdrawal fee.')}</p>
    </div>
  );
}
