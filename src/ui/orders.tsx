import React, { useEffect, useState } from 'react';
import { send, useAsync, useTxSettled, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { AssetIcon, PageHeader, TxSuccess } from './kit';
import { amountFromPrice, formatAmount, parseAmount, shownError } from '../lib/amount';
import type { AssetRef, BalanceView, OpenOrderView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { formatProposalExpiration } from '../lib/proposal-wrap';
import type { ConfirmVisual } from '../lib/confirm-visual';
import { displayPrice, formatOrderPrice, MarketMid } from '../lib/market-mid';
import { buildLimitOrderUpdate, humanPrice, knownAssetPrecision, previewLimitOrderUpdate } from '../lib/order-update';
import {
  buildLimitOrderCreate, isPermanentExpiration, limitOrderExpiration, parseGraphenePercent,
  takeProfitExpirationSeconds, takeProfitFromOnFill, takeProfitSummary, type TakeProfitMode,
} from '../lib/limit-order';
import { usePropose } from './propose';

const DAY_CHIPS = ['1', '7', '28'] as const;

export function OrdersScreen({ state, accountId, watchOnly, onBack, embedded, focusOrderId, allowCreate = true }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void; embedded?: boolean; focusOrderId?: string; allowCreate?: boolean }) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const [editId, setEditId] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editAmt, setEditAmt] = useState('');
  const load = useAsync();
  const [orders, setOrders] = useState<OpenOrderView[]>([]);
  const [ordersReady, setOrdersReady] = useState(false);
  const [litOrder, setLitOrder] = useState<string | undefined>(focusOrderId);
  useEffect(() => {
    if (!focusOrderId) { setLitOrder(undefined); return; }
    setLitOrder(focusOrderId);
    const timer = window.setTimeout(() => setLitOrder(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [focusOrderId]);
  const [sellQ, setSellQ] = useState('BTS');
  const [recvQ, setRecvQ] = useState('CNY');
  const [sellAst, setSellAst] = useState<AssetRef | null>(null);
  const [recvAst, setRecvAst] = useState<AssetRef | null>(null);
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('28');
  const [fok, setFok] = useState(false);
  const [tpMode, setTpMode] = useState<TakeProfitMode>('none');
  const [tpSpread, setTpSpread] = useState('1');
  const [tpSize, setTpSize] = useState('100');
  const [tpDays, setTpDays] = useState('28');
  const [formError, setFormError] = useState<string | null>(null);
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [mid, setMid] = useState<MarketMid | null>(null);
  const [midBusy, setMidBusy] = useState(false);
  const [priceAuto, setPriceAuto] = useState(true);
  const [confirmHead, setConfirmHead] = useState('');
  const [confirmVisual, setConfirmVisual] = useState<ConfirmVisual | undefined>();
  const [confirmDetails, setConfirmDetails] = useState<React.ReactNode>(null);
  const loadBalances = () => send<BalanceView[]>({ type: 'getBalances', accountId }).then(setBalances, () => {});
  useEffect(() => { void loadBalances(); }, [accountId]);
  useTxSettled(() => { void loadBalances(); void reload(); setTimeout(() => { void loadBalances(); void reload(); }, 3000); });
  const loadMid = (applyPrice: boolean) => {
    if (!sellAst || !recvAst || sellAst.id === recvAst.id) { setMid(null); return; }
    const pair = `${sellAst.id}/${recvAst.id}`;
    setMidBusy(true);
    void send<MarketMid>({ type: 'getMarketMid', sell: sellAst.id, receive: recvAst.id }).then((m) => {
      if (`${sellAst.id}/${recvAst.id}` !== pair) return;
      setMid(m);
      if (applyPrice && m.mid != null) { setPrice(formatOrderPrice(m.mid, recvAst.precision)); setPriceAuto(true); }
    }, () => setMid(null)).finally(() => setMidBusy(false));
  };
  // new market pair: fetch its mid price and prefill (unless the user typed a price for this pair)
  useEffect(() => { setPriceAuto(true); loadMid(true); }, [sellAst?.id, recvAst?.id]);
  const reload = () => load.run(async () => { setOrders(await send<OpenOrderView[]>({ type: 'getOpenOrders', accountId })); setOrdersReady(true); });
  useEffect(() => {
    if (!focusOrderId) return;
    const el = document.querySelector(`[data-order-id="${focusOrderId}"]`);
    if (el && 'scrollIntoView' in el) el.scrollIntoView({ block: 'nearest' });
  }, [focusOrderId, orders]);
  useEffect(() => { setOrdersReady(false); void reload(); void resolve('BTS', setSellAst); void resolve('CNY', setRecvAst); }, [accountId]);
  const resolve = async (q: string, set: (a: AssetRef | null) => void) => {
    const rows = await send<AssetRef[]>({ type: 'searchAssets', query: q });
    set(rows[0] ?? null);
  };

  const expirationLabel = (expiration: string) => (
    isPermanentExpiration(expiration) ? t('永久', 'Never') : formatProposalExpiration(expiration).local
  );

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('挂单已提交', 'Order submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { flow.setStep('form'); void reload(); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认挂单', 'Confirm order')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} headline={confirmHead} visual={confirmVisual} details={confirmDetails} />;
  }

  const place = async () => {
    if (!sellAst || !recvAst || !amount || !price) return;
    const sellAmt = parseAmount(amount, sellAst.precision);
    const recvAmt = amountFromPrice(sellAmt, sellAst.precision, recvAst.precision, price);
    if (recvAmt <= 0n) throw new Error(t('买入数量必须大于 0', 'Amount to receive must be greater than 0'));
    const expiration = days === 'forever' ? limitOrderExpiration('forever') : limitOrderExpiration(Number(days) || 28);
    const sellDisp = `${formatAmount(sellAmt.toString(), sellAst.precision)} ${sellAst.symbol}`;
    const recvDisp = `${formatAmount(recvAmt.toString(), recvAst.precision)} ${recvAst.symbol}`;
    let takeProfit = null as null | { mode: 'once' | 'loop'; spreadPercent: number; sizePercent: number; expirationSeconds: number };
    if (tpMode !== 'none') {
      takeProfit = {
        mode: tpMode,
        spreadPercent: parseGraphenePercent(tpSpread, t('止盈价差', 'Take-profit spread')),
        sizePercent: parseGraphenePercent(tpSize, t('止盈数量', 'Take-profit size')),
        expirationSeconds: tpDays === 'forever' ? takeProfitExpirationSeconds('forever') : takeProfitExpirationSeconds(Number(tpDays) || 28),
      };
    }
    const raw = [buildLimitOrderCreate({
      seller: accountId,
      sellAmount: sellAmt.toString(),
      sellAssetId: sellAst.id,
      receiveAmount: recvAmt.toString(),
      receiveAssetId: recvAst.id,
      expiration,
      fillOrKill: fok,
      takeProfit,
    })];
    const tp = takeProfit ? takeProfitFromOnFill((raw[0]![1] as { extensions?: { on_fill?: unknown } }).extensions?.on_fill) : null;
    const tpText = tp ? takeProfitSummary(tp, lang === 'en' ? 'en' : 'zh') : t('不设止盈', 'No take profit');
    setConfirmHead(t(`挂单卖出 ${sellDisp}，至少买入 ${recvDisp}`, `Place order: sell ${sellDisp}, receive at least ${recvDisp}`));
    setConfirmVisual({
      headlineZh: `挂单卖出 ${sellDisp}，至少买入 ${recvDisp}`,
      headlineEn: `Place order: sell ${sellDisp}, receive at least ${recvDisp}`,
      send: { assetId: sellAst.id, symbol: sellAst.symbol, display: sellDisp, precision: sellAst.precision, raw: sellAmt.toString() },
      receive: { assetId: recvAst.id, symbol: recvAst.symbol, display: recvDisp, precision: recvAst.precision, raw: recvAmt.toString() },
    });
    setConfirmDetails(
      <dl className="kv-list" data-testid="order-confirm-details">
        <dt>{t('有效期', 'Expires')}</dt><dd data-testid="order-confirm-expiration">{expirationLabel(expiration)}</dd>
        <dt>{t('止盈', 'Take profit')}</dt><dd data-testid="order-confirm-tp">{tpText}</dd>
      </dl>,
    );
    const packed = await propose.wrap(raw);
    void flow.runPreview(packed.operations, packed.signer);
  };
  const cancel = async (id: string) => {
    setConfirmHead(t('撤单', 'Cancel order'));
    setConfirmVisual({ headlineZh: '撤单', headlineEn: 'Cancel order' });
    setConfirmDetails(null);
    const packed = await propose.wrap([['limit_order_cancel', {
      fee: { amount: 0, asset_id: '1.3.0' }, fee_paying_account: accountId, order: id, extensions: [],
    }]]);
    void flow.runPreview(packed.operations, packed.signer);
  };
  const beginEdit = (o: OpenOrderView) => {
    setEditId(o.id);
    setEditAmt(formatAmount(o.forSale, o.sellAsset.precision).replace(/,/g, ''));
    try { setEditPrice(humanPrice(BigInt(o.priceBase), BigInt(o.priceQuote), o.sellAsset.precision, o.receiveAsset.precision)); }
    catch { setEditPrice(''); }
    setFormError(null);
  };
  const updateOrder = async (o: OpenOrderView) => {
    const nextForSale = parseAmount(editAmt, o.sellAsset.precision);
    const [name, data] = buildLimitOrderUpdate({
      seller: accountId, orderId: o.id,
      sellAssetId: o.sellAsset.id, receiveAssetId: o.receiveAsset.id,
      sellPrecision: o.sellAsset.precision, receivePrecision: o.receiveAsset.precision,
      forSale: BigInt(o.forSale), priceBase: BigInt(o.priceBase), priceQuote: BigInt(o.priceQuote),
      nextForSale, nextPrice: editPrice === humanPrice(BigInt(o.priceBase), BigInt(o.priceQuote), o.sellAsset.precision, o.receiveAsset.precision) ? null : editPrice,
    });
    const preview = previewLimitOrderUpdate({
      seller: accountId, orderId: o.id,
      sellAssetId: o.sellAsset.id, receiveAssetId: o.receiveAsset.id,
      sellPrecision: o.sellAsset.precision, receivePrecision: o.receiveAsset.precision,
      forSale: BigInt(o.forSale), priceBase: BigInt(o.priceBase), priceQuote: BigInt(o.priceQuote),
      nextForSale, nextPrice: editPrice,
    });
    setConfirmHead(t(`改单 ${o.id} · ${preview.humanPrice} ${o.receiveAsset.symbol}`, `Update ${o.id} · ${preview.humanPrice} ${o.receiveAsset.symbol}`));
    setConfirmVisual({
      headlineZh: `改单 ${o.id}`,
      headlineEn: `Update order ${o.id}`,
    });
    setConfirmDetails(null);
    const packed = await propose.wrap([[name, data]]);
    void flow.runPreview(packed.operations, packed.signer);
  };

  const sellBal = sellAst ? balances.find((b) => b.asset_id === sellAst.id) : undefined;
  let recvEst = '';
  try {
    if (sellAst && recvAst && amount && price) recvEst = formatAmount(amountFromPrice(parseAmount(amount, sellAst.precision), sellAst.precision, recvAst.precision, price).toString(), recvAst.precision);
  } catch { recvEst = ''; }
  const go = () => { setFormError(null); void place().catch((e) => setFormError(shownError(e, t))); };
  const resetForm = () => {
    setAmount(''); setFormError(null); setDays('28'); setFok(false);
    setTpMode('none'); setTpSpread('1'); setTpSize('100'); setTpDays('28');
    loadMid(true);
  };
  const title = allowCreate ? t('限价挂单', 'Limit orders') : t('我的挂单', 'My open orders');
  return (
    <div className="screen" data-testid="defi-orders">
      {embedded ? null : <PageHeader title={title} onBack={onBack} />}
      <div className="screen-body">
        {allowCreate ? (
          <>
            <div className="swap-box stack">
              <div className="swap-side">
                <div className="swap-side-head">
                  <span className="small muted">{t('卖出', 'You sell')}</span>
                  {sellBal ? <span className="small muted" data-testid="order-bal">{t('余额', 'Balance')} {formatAmount(sellBal.amount, sellBal.precision)} <button type="button" className="link" onClick={() => setAmount(formatAmount(sellBal.amount, sellBal.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button></span> : null}
                </div>
                <div className="swap-row">
                  <input className="swap-amount" data-testid="order-amount" value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" placeholder="0" />
                  <AssetInput testid="order-sell-asset" value={sellQ} onChange={setSellQ} onCommit={() => void resolve(sellQ, setSellAst)} ast={sellAst} />
                </div>
              </div>
              <div className="swap-side">
                <div className="swap-side-head">
                  <span className="small muted">{t('价格', 'Price')}{sellAst && recvAst ? ` · ${recvAst.symbol} / ${sellAst.symbol}` : ''}</span>
                  <span className="small muted">{t('每 1 卖出资产可收', 'received per 1 sold')}</span>
                </div>
                <div className="swap-row">
                  <input className="swap-amount" data-testid="order-price" value={price} onChange={(e) => { setPrice(e.target.value.trim()); setPriceAuto(false); }} inputMode="decimal" placeholder="0" />
                  <span className="unit-pill">{recvAst?.symbol ?? '—'}</span>
                </div>
                <div className="swap-side-foot order-mid" data-testid="order-mid">
                  <span className="small muted">
                    {mid?.mid != null ? (
                      <>
                        {mid.source === 'book' ? t('中间价', 'Mid') : mid.source === 'last' ? t('最新成交价', 'Last price') : t('流动池价格', 'Pool price')} <b data-testid="order-mid-value">{displayPrice(mid.mid)}</b>
                        <span className="mid-sides"> · {t('买一', 'Bid')} <span data-testid="order-bid">{displayPrice(mid.bid)}</span> / {t('卖一', 'Ask')} <span data-testid="order-ask">{displayPrice(mid.ask)}</span></span>
                      </>
                    ) : midBusy ? t('读取市场价格…', 'Loading market price…') : t('这个市场暂无价格', 'No market price')}
                  </span>
                  {mid?.mid != null ? <button type="button" className="link small" data-testid="order-mid-reset" disabled={priceAuto && price === formatOrderPrice(mid.mid, recvAst?.precision ?? 8)} onClick={() => loadMid(true)} title={t('重新读取并填入中间价', 'Reload and use the mid price')}>↺ {t('中间价', 'Mid')}</button> : null}
                </div>
              </div>
              <div className="swap-side">
                <div className="swap-side-head"><span className="small muted">{t('至少得到', 'You receive at least')}</span></div>
                <div className="swap-row">
                  <div className="swap-amount out" data-testid="order-receive">{recvEst || '0'}</div>
                  <AssetInput testid="order-recv-asset" value={recvQ} onChange={setRecvQ} onCommit={() => void resolve(recvQ, setRecvAst)} ast={recvAst} />
                </div>
              </div>
            </div>
            <div className="swap-slip">
              <span className="small muted">{t('有效期', 'Expires in')}</span>
              <div className="chips">
                {DAY_CHIPS.map((d) => <button type="button" key={d} className={`word-chip${days === d ? ' on' : ''}`} data-testid={`order-days-${d}`} onClick={() => setDays(d)}>{t(`${d} 天`, `${d} d`)}</button>)}
                <button type="button" className={`word-chip${days === 'forever' ? ' on' : ''}`} data-testid="order-days-forever" onClick={() => setDays('forever')}>{t('永久', 'Never')}</button>
                <input className="slip-input" data-testid="order-days" value={DAY_CHIPS.includes(days as typeof DAY_CHIPS[number]) || days === 'forever' ? '' : days} onChange={(e) => setDays(e.target.value.trim() || '28')} inputMode="numeric" placeholder={t('自定义天数', 'Custom days')} />
              </div>
            </div>
            <div className="swap-slip" data-testid="order-tp">
              <span className="small muted">{t('止盈', 'Take profit')}</span>
              <div className="chips">
                <button type="button" className={`word-chip${tpMode === 'none' ? ' on' : ''}`} data-testid="order-tp-none" onClick={() => setTpMode('none')}>{t('不设止盈', 'None')}</button>
                <button type="button" className={`word-chip${tpMode === 'once' ? ' on' : ''}`} data-testid="order-tp-once" onClick={() => setTpMode('once')}>{t('一次性止盈', 'One-time')}</button>
                <button type="button" className={`word-chip${tpMode === 'loop' ? ' on' : ''}`} data-testid="order-tp-loop" onClick={() => setTpMode('loop')}>{t('循环止盈', 'Repeating')}</button>
              </div>
              {tpMode !== 'none' ? (
                <div className="order-tp-fields" data-testid="order-tp-fields">
                  <label className="field grow"><span className="field-label">{t('价差 %', 'Spread %')}</span>
                    <input data-testid="order-tp-spread" value={tpSpread} onChange={(e) => setTpSpread(e.target.value.trim())} inputMode="decimal" /></label>
                  <label className="field grow"><span className="field-label">{t('数量 %', 'Size %')}</span>
                    <input data-testid="order-tp-size" value={tpSize} onChange={(e) => setTpSize(e.target.value.trim())} inputMode="decimal" /></label>
                  <div className="swap-slip">
                    <span className="small muted">{t('止盈单有效期', 'Take-profit expires in')}</span>
                    <div className="chips">
                      {DAY_CHIPS.map((d) => <button type="button" key={d} className={`word-chip${tpDays === d ? ' on' : ''}`} data-testid={`order-tp-days-${d}`} onClick={() => setTpDays(d)}>{t(`${d} 天`, `${d} d`)}</button>)}
                      <button type="button" className={`word-chip${tpDays === 'forever' ? ' on' : ''}`} data-testid="order-tp-days-forever" onClick={() => setTpDays('forever')}>{t('永久', 'Never')}</button>
                      <input className="slip-input" data-testid="order-tp-days" value={DAY_CHIPS.includes(tpDays as typeof DAY_CHIPS[number]) || tpDays === 'forever' ? '' : tpDays} onChange={(e) => setTpDays(e.target.value.trim() || '28')} inputMode="numeric" placeholder={t('自定义天数', 'Custom days')} />
                    </div>
                  </div>
                  <p className="small muted">{t('成交后按更好的价格挂出止盈单。循环止盈会在止盈成交后再次挂回原方向。1 表示 1%。', 'After a fill, a take-profit order is placed at a better price. Repeating take profit places the original side again after the take-profit fill. 1 means 1%.')}</p>
                </div>
              ) : null}
            </div>
            <label className="check-line"><input type="checkbox" data-testid="order-fok" checked={fok} onChange={(e) => setFok(e.target.checked)} /> {t('全部成交或取消 (fill_or_kill)', 'Fill or kill')}</label>
            {propose.bar}
            {watchOnly ? <div className="warn">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
            <ErrorBox error={formError || flow.previewRun.error} />
            <div className="row">
              <button type="button" onClick={resetForm}>{t('重置', 'Reset')}</button>
              <button type="button" className="primary" data-testid="order-continue" disabled={watchOnly || flow.previewRun.busy || !sellAst || !recvAst || !amount || !price} onClick={go}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('挂单', 'Place order')}</button>
            </div>
          </>
        ) : (
          <>
            <p className="small muted" data-testid="orders-manage-only">{t('新建限价挂单请到「兑换 → 挂单」。这里可以查看、改单和撤单。', 'Place new limit orders from Swap → Orders. You can still review, update and cancel open orders here.')}</p>
            {watchOnly ? <div className="warn">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
            <ErrorBox error={formError || flow.previewRun.error} />
          </>
        )}
        <div className="section-head"><h3 className="defi-sub">{t('我的挂单', 'My open orders')}</h3>{orders.length ? <span className="small muted">{orders.length}</span> : null}</div>
        <ErrorBox error={load.error} />
        {ordersReady && focusOrderId && !orders.some((o) => o.id === focusOrderId) ? <div className="empty-card small muted" data-testid="order-focus-missing">{t('这笔挂单已经不在未成交列表里。', 'This order is no longer open.')}</div> : null}
        {orders.length === 0 && !(ordersReady && focusOrderId) ? <div className="empty-card small muted" data-testid="orders-empty">{t('没有未成交的挂单。', 'No open orders.')}</div> : orders.length === 0 ? null : (
          <ul className="card-list" data-testid="orders-list">
            {orders.map((o) => (
              <li key={o.id} data-testid="order-row" data-order-id={o.id} className={[editId === o.id ? 'order-li' : '', o.id === litOrder ? 'order-focus' : ''].filter(Boolean).join(' ') || undefined}>
                <div className="grow left">
                  <b>{t('卖出', 'Sell')} {formatAmount(o.forSale, o.sellAsset.precision)} {o.sellAsset.symbol}</b>
                  <span className="menu-sub">{t('至少买入', 'Min receive')} {formatAmount(o.minReceive, o.receiveAsset.precision)} {o.receiveAsset.symbol} · {o.priceText}</span>
                  <span className="menu-sub">{t('过期', 'Expires')} {expirationLabel(o.expiration)} · {o.id}</span>
                  {o.takeProfit ? <span className="menu-sub" data-testid="order-tp-label">{takeProfitSummary(o.takeProfit, lang === 'en' ? 'en' : 'zh')}</span> : null}
                </div>
                <div className="row">
                  <button type="button" className="small-btn" data-testid="order-edit" disabled={watchOnly || !knownAssetPrecision(o.sellAsset.precision) || !knownAssetPrecision(o.receiveAsset.precision)} onClick={() => beginEdit(o)}>{t('改单', 'Update')}</button>
                  <button type="button" className="small-btn" data-testid="order-cancel" disabled={watchOnly} onClick={() => void cancel(o.id).catch((e) => setFormError(shownError(e, t)))}>{t('撤单', 'Cancel')}</button>
                </div>
                {editId === o.id ? (
                  <div className="order-edit" data-testid="order-edit-form">
                    <label className="field grow"><span className="field-label">{t('新价格', 'New price')} ({o.receiveAsset.symbol}/{o.sellAsset.symbol})</span>
                      <input data-testid="order-edit-price" value={editPrice} onChange={(e) => setEditPrice(e.target.value.trim())} inputMode="decimal" /></label>
                    <label className="field grow"><span className="field-label">{t('卖出数量', 'Amount for sale')}</span>
                      <input data-testid="order-edit-amount" value={editAmt} onChange={(e) => setEditAmt(e.target.value.trim())} inputMode="decimal" /></label>
                    <OrderEditPreview o={o} price={editPrice} amount={editAmt} />
                    <button type="button" className="primary small-btn" data-testid="order-edit-go" onClick={() => { setFormError(null); void updateOrder(o).catch((e) => setFormError(shownError(e, t))); }}>{t('预览改单', 'Preview update')}</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function OrderEditPreview({ o, price, amount }: { o: OpenOrderView; price: string; amount: string }) {
  const t = useT();
  let text = '';
  try {
    const next = parseAmount(amount, o.sellAsset.precision);
    const preview = previewLimitOrderUpdate({
      seller: '1.2.0', orderId: o.id, sellAssetId: o.sellAsset.id, receiveAssetId: o.receiveAsset.id,
      sellPrecision: o.sellAsset.precision, receivePrecision: o.receiveAsset.precision,
      forSale: BigInt(o.forSale), priceBase: BigInt(o.priceBase), priceQuote: BigInt(o.priceQuote),
      nextForSale: next, nextPrice: price,
    });
    const delta = preview.delta === 0n
      ? t('数量不变', 'Amount unchanged')
      : `${preview.delta > 0n ? '+' : ''}${formatAmount(preview.delta.toString(), o.sellAsset.precision)} ${o.sellAsset.symbol}`;
    text = `${t('价格', 'Price')} ${preview.humanPrice} ${o.receiveAsset.symbol}/${o.sellAsset.symbol} · ${t('数量变化', 'Amount change')} ${delta}`;
  } catch (e) {
    text = shownError(e, t);
  }
  return <p className="small muted" data-testid="order-edit-preview">{text}</p>;
}

function AssetInput({ value, onChange, onCommit, ast, testid }: { value: string; onChange: (v: string) => void; onCommit: () => void; ast: AssetRef | null; testid: string }) {
  return (
    <label className="asset-pick asset-input" title={ast ? `${ast.symbol} ${ast.id}` : undefined}>
      {ast ? <AssetIcon symbol={ast.symbol} id={ast.id} size={20} /> : null}
      <input data-testid={testid} value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} onBlur={onCommit} onKeyDown={(e) => { if (e.key === 'Enter') onCommit(); }} spellCheck={false} />
    </label>
  );
}
