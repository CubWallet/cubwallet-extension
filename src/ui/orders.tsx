import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { AssetIcon, PageHeader, TxSuccess } from './kit';
import { amountFromPrice, formatAmount, parseAmount } from '../lib/amount';
import type { AssetRef, BalanceView, OpenOrderView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';

function utcPlusDays(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 19);
}

export function OrdersScreen({ state, accountId, watchOnly, onBack, embedded }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void; embedded?: boolean }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const load = useAsync();
  const [orders, setOrders] = useState<OpenOrderView[]>([]);
  const [sellQ, setSellQ] = useState('BTS');
  const [recvQ, setRecvQ] = useState('CNY');
  const [sellAst, setSellAst] = useState<AssetRef | null>(null);
  const [recvAst, setRecvAst] = useState<AssetRef | null>(null);
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [days, setDays] = useState('28');
  const [fok, setFok] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [balances, setBalances] = useState<BalanceView[]>([]);
  useEffect(() => { void send<BalanceView[]>({ type: 'getBalances', accountId }).then(setBalances, () => {}); }, [accountId]);
  const reload = () => load.run(async () => { setOrders(await send<OpenOrderView[]>({ type: 'getOpenOrders', accountId })); });
  useEffect(() => { void reload(); void resolve('BTS', setSellAst); void resolve('CNY', setRecvAst); }, [accountId]);
  const resolve = async (q: string, set: (a: AssetRef | null) => void) => {
    const rows = await send<AssetRef[]>({ type: 'searchAssets', query: q });
    set(rows[0] ?? null);
  };

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('挂单已提交', 'Order submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { flow.setStep('form'); void reload(); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认挂单', 'Confirm order')} preview={flow.preview} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} />;
  }

  const place = () => {
    if (!sellAst || !recvAst || !amount || !price) return;
    const sellAmt = parseAmount(amount, sellAst.precision);
    const recvAmt = amountFromPrice(sellAmt, sellAst.precision, recvAst.precision, price);
    if (recvAmt <= 0n) throw new Error(t('买入数量必须大于 0', 'Amount to receive must be greater than 0'));
    const d = Math.max(1, Math.min(365, Number(days) || 28));
    void flow.runPreview([['limit_order_create', {
      fee: { amount: 0, asset_id: '1.3.0' }, seller: accountId,
      amount_to_sell: { amount: sellAmt.toString(), asset_id: sellAst.id },
      min_to_receive: { amount: recvAmt.toString(), asset_id: recvAst.id },
      expiration: utcPlusDays(d),
      fill_or_kill: fok,
      extensions: [],
    }]]);
  };
  const cancel = (id: string) => void flow.runPreview([['limit_order_cancel', {
    fee: { amount: 0, asset_id: '1.3.0' }, fee_paying_account: accountId, order: id, extensions: [],
  }]]);

  const sellBal = sellAst ? balances.find((b) => b.asset_id === sellAst.id) : undefined;
  let recvEst = '';
  try {
    if (sellAst && recvAst && amount && price) recvEst = formatAmount(amountFromPrice(parseAmount(amount, sellAst.precision), sellAst.precision, recvAst.precision, price).toString(), recvAst.precision);
  } catch { recvEst = ''; }
  const go = () => { setFormError(null); try { place(); } catch (e) { setFormError((e as Error).message); } };
  return (
    <div className="screen" data-testid="defi-orders">
      {embedded ? null : <PageHeader title={t('限价挂单', 'Limit orders')} onBack={onBack} />}
      <div className="screen-body">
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
              <input className="swap-amount" data-testid="order-price" value={price} onChange={(e) => setPrice(e.target.value.trim())} inputMode="decimal" placeholder="0" />
              <span className="unit-pill">{recvAst?.symbol ?? '—'}</span>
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
            {['1', '7', '28'].map((d) => <button type="button" key={d} className={`word-chip${days === d ? ' on' : ''}`} data-testid={`order-days-${d}`} onClick={() => setDays(d)}>{t(`${d} 天`, `${d} d`)}</button>)}
            <input className="slip-input" data-testid="order-days" value={['1', '7', '28'].includes(days) ? '' : days} onChange={(e) => setDays(e.target.value.trim() || '28')} inputMode="numeric" placeholder={t('自定义天数', 'Custom days')} />
          </div>
        </div>
        <label className="check-line"><input type="checkbox" data-testid="order-fok" checked={fok} onChange={(e) => setFok(e.target.checked)} /> {t('全部成交或取消 (fill_or_kill)', 'Fill or kill')}</label>
        {watchOnly ? <div className="warn">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
        <ErrorBox error={formError || flow.previewRun.error} />
        <div className="row">
          <button type="button" onClick={() => { setAmount(''); setPrice(''); setFormError(null); }}>{t('重置', 'Reset')}</button>
          <button type="button" className="primary" data-testid="order-continue" disabled={watchOnly || flow.previewRun.busy || !sellAst || !recvAst || !amount || !price} onClick={go}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('挂单', 'Place order')}</button>
        </div>
        <div className="section-head"><h3 className="defi-sub">{t('我的挂单', 'My open orders')}</h3>{orders.length ? <span className="small muted">{orders.length}</span> : null}</div>
        <ErrorBox error={load.error} />
        {orders.length === 0 ? <div className="empty-card small muted" data-testid="orders-empty">{t('没有未成交的挂单。', 'No open orders.')}</div> : (
          <ul className="card-list" data-testid="orders-list">
            {orders.map((o) => (
              <li key={o.id} data-testid="order-row">
                <div className="grow left">
                  <b>{t('卖出', 'Sell')} {formatAmount(o.forSale, o.sellAsset.precision)} {o.sellAsset.symbol}</b>
                  <span className="menu-sub">{t('至少买入', 'Min receive')} {formatAmount(o.minReceive, o.receiveAsset.precision)} {o.receiveAsset.symbol} · {o.priceText}</span>
                  <span className="menu-sub">{t('过期', 'Expires')} {o.expiration} · {o.id}</span>
                </div>
                <button type="button" className="small-btn" data-testid="order-cancel" disabled={watchOnly} onClick={() => cancel(o.id)}>{t('撤单', 'Cancel')}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AssetInput({ value, onChange, onCommit, ast, testid }: { value: string; onChange: (v: string) => void; onCommit: () => void; ast: AssetRef | null; testid: string }) {
  return (
    <label className="asset-pick asset-input" title={ast ? `${ast.symbol} ${ast.id}` : undefined}>
      {ast ? <AssetIcon symbol={ast.symbol} id={ast.id} size={20} /> : null}
      <input data-testid={testid} value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} onBlur={onCommit} onKeyDown={(e) => { if (e.key === 'Enter') onCommit(); }} spellCheck={false} />
    </label>
  );
}
