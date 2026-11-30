import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { PageHeader, TxSuccess } from './kit';
import { amountFromPrice, formatAmount, parseAmount } from '../lib/amount';
import type { AssetRef, OpenOrderView, WalletState } from '../lib/messages';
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

  return (
    <div className="screen" data-testid="defi-orders">
      {embedded ? null : <PageHeader title={t('限价挂单', 'Limit orders')} onBack={onBack} />}
      <div className={embedded ? undefined : 'screen-body'}>
        <h3 className="defi-sub">{t('我的挂单', 'My open orders')}</h3>
        <ErrorBox error={load.error} />
        {orders.length === 0 ? <p className="small muted" data-testid="orders-empty">{t('没有未成交的挂单。', 'No open orders.')}</p> : (
          <ul className="list" data-testid="orders-list">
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
        <h3 className="defi-sub">{t('创建挂单', 'Place an order')}</h3>
        <label className="field"><span className="field-label">{t('卖出资产', 'Asset to sell')}</span>
          <input data-testid="order-sell-asset" value={sellQ} onChange={(e) => setSellQ(e.target.value)} onBlur={() => void resolve(sellQ, setSellAst)} />
          {sellAst ? <span className="hint">{sellAst.symbol} {sellAst.id}</span> : null}
        </label>
        <label className="field"><span className="field-label">{t('买入资产', 'Asset to receive')}</span>
          <input data-testid="order-recv-asset" value={recvQ} onChange={(e) => setRecvQ(e.target.value)} onBlur={() => void resolve(recvQ, setRecvAst)} />
          {recvAst ? <span className="hint">{recvAst.symbol} {recvAst.id}</span> : null}
        </label>
        <label className="field"><span className="field-label">{t('卖出数量', 'Amount to sell')}</span>
          <input data-testid="order-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label className="field"><span className="field-label">{t('价格(每 1 卖出资产可收)', 'Price (received per 1 sold)')}</span>
          <input data-testid="order-price" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" />
          {sellAst && recvAst ? <span className="hint">{recvAst.symbol} / {sellAst.symbol}</span> : null}
        </label>
        <label className="field"><span className="field-label">{t('有效天数', 'Expires in (days)')}</span>
          <input data-testid="order-days" value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" />
        </label>
        <label className="ack"><input type="checkbox" data-testid="order-fok" checked={fok} onChange={(e) => setFok(e.target.checked)} /> {t('全部成交或取消 (fill_or_kill)', 'Fill or kill')}</label>
        {watchOnly ? <p className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</p> : null}
        <ErrorBox error={formError || flow.previewRun.error} />
        <button className="primary big" data-testid="order-continue" disabled={watchOnly || flow.previewRun.busy || !sellAst || !recvAst || !amount || !price} onClick={() => { setFormError(null); try { place(); } catch (e) { setFormError((e as Error).message); } }}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}
