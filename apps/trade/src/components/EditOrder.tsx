import React, { useEffect, useRef, useState } from 'react';
import { createSubmitLock } from '../lib/submit-lock';
import { useT } from '../lib/i18n';
import { humanPrice, previewLimitOrderUpdate, updateOrderOp } from '../lib/wallet';
import { knownAssetPrecision } from '../../../../src/lib/order-update';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { formatTradeError } from '../lib/errors';
import type { LimitOrder } from '../lib/wallet-ctx';

/** Change the price and/or amount of an open limit order (limit_order_update). */
export function EditOrder({
  order, accountId, precision, symbols, onSubmit,
}: {
  order: LimitOrder;
  accountId: string;
  precision: (assetId: string) => number | null;
  symbols?: (assetId: string) => string | undefined;
  onSubmit: (op: ReturnType<typeof updateOrderOp>) => Promise<void>;
}) {
  const t = useT();
  const sellId = String(order.sell_price.base.asset_id);
  const recvId = String(order.sell_price.quote.asset_id);
  const sellPrecRaw = precision(sellId);
  const recvPrecRaw = precision(recvId);
  const ready = knownAssetPrecision(sellPrecRaw) && knownAssetPrecision(recvPrecRaw);
  const sellPrec = sellPrecRaw ?? 0;
  const recvPrec = recvPrecRaw ?? 0;
  const sellSym = symbols?.(sellId) ?? sellId;
  const recvSym = symbols?.(recvId) ?? recvId;
  const initialPrice = ready ? (() => {
    try { return humanPrice(BigInt(order.sell_price.base.amount), BigInt(order.sell_price.quote.amount), sellPrec, recvPrec); }
    catch { return ''; }
  })() : '';
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  useEffect(() => {
    if (!ready) { setPrice(''); setAmount(''); return; }
    setAmount(formatAmount(order.for_sale, sellPrec).replace(/,/g, ''));
    setPrice(initialPrice);
  }, [ready, order.id, initialPrice, order.for_sale, sellPrec]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(createSubmitLock());
  let preview = '';
  if (ready && amount) try {
    const next = parseAmount(amount, sellPrec);
    const p = previewLimitOrderUpdate({
      seller: accountId, orderId: order.id, sellAssetId: sellId, receiveAssetId: recvId,
      sellPrecision: sellPrec, receivePrecision: recvPrec,
      forSale: BigInt(order.for_sale), priceBase: BigInt(order.sell_price.base.amount), priceQuote: BigInt(order.sell_price.quote.amount),
      nextForSale: next, nextPrice: price,
    });
    const delta = p.delta === 0n
      ? t('数量不变', 'Amount unchanged')
      : `${p.delta > 0n ? '+' : ''}${formatAmount(p.delta.toString(), sellPrec)} ${sellSym}`;
    preview = `${t('价格', 'Price')} ${p.humanPrice} ${recvSym}/${sellSym} · ${t('数量变化', 'Amount change')} ${delta}`;
  } catch (e) {
    preview = formatTradeError(e, t);
  }
  const save = async () => {
    if (!lock.current.tryAcquire()) return;
    setErr('');
    setBusy(true);
    try {
      const op = updateOrderOp({
        seller: accountId, orderId: order.id, sellAssetId: sellId, receiveAssetId: recvId,
        sellPrecision: sellPrec, receivePrecision: recvPrec,
        forSale: BigInt(order.for_sale), priceBase: BigInt(order.sell_price.base.amount), priceQuote: BigInt(order.sell_price.quote.amount),
        nextForSale: parseAmount(amount, sellPrec), nextPrice: price === initialPrice ? null : price,
      });
      await onSubmit(op);
    } catch (e) {
      setErr(formatTradeError(e, t));
    } finally {
      lock.current.release();
      setBusy(false);
    }
  };
  return (
    <div className="order-edit" data-testid="trade-edit-order">
      {!ready ? <span className="muted small" data-testid="trade-edit-wait">{t('正在读取资产精度，暂时不能改单。', 'Asset precision is still loading, so this order cannot be edited yet.')}</span> : null}
      <label className="field grow"><span className="field-label">{t('新价格', 'New price')} ({recvSym}/{sellSym})</span>
        <input data-testid="trade-edit-price" value={price} disabled={!ready || busy} onChange={(e) => setPrice(e.target.value.trim())} inputMode="decimal" /></label>
      <label className="field grow"><span className="field-label">{t('卖出数量', 'Amount for sale')}</span>
        <input data-testid="trade-edit-amount" value={amount} disabled={!ready || busy} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" /></label>
      <div className="chain-id-note muted small" data-testid="trade-edit-id">{t('链上编号', 'On-chain id')} <code>{order.id}</code></div>
      {ready ? <span className="muted small" data-testid="trade-edit-preview">{preview}</span> : null}
      {err ? <span className="down small">{err}</span> : null}
      <button type="button" className="small-btn" data-testid="trade-edit-go" disabled={!ready || busy} onClick={() => void save()}>{busy ? t('请在钱包中确认…', 'Confirm in wallet…') : t('确认改单', 'Confirm update')}</button>
    </div>
  );
}
