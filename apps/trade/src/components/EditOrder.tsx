import React, { useState } from 'react';
import { useT } from '../lib/i18n';
import { humanPrice, previewLimitOrderUpdate, updateOrderOp } from '../lib/wallet';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import type { LimitOrder } from '../lib/wallet-ctx';

/** Change the price and/or amount of an open limit order (limit_order_update). */
export function EditOrder({
  order, accountId, precision, onSubmit,
}: {
  order: LimitOrder;
  accountId: string;
  precision: (assetId: string) => number;
  onSubmit: (op: ReturnType<typeof updateOrderOp>) => Promise<void>;
}) {
  const t = useT();
  const sellId = String(order.sell_price.base.asset_id);
  const recvId = String(order.sell_price.quote.asset_id);
  const sellPrec = precision(sellId);
  const recvPrec = precision(recvId);
  const initialPrice = (() => {
    try { return humanPrice(BigInt(order.sell_price.base.amount), BigInt(order.sell_price.quote.amount), sellPrec, recvPrec); }
    catch { return ''; }
  })();
  const [price, setPrice] = useState(initialPrice);
  const [amount, setAmount] = useState(() => formatAmount(order.for_sale, sellPrec).replace(/,/g, ''));
  const [err, setErr] = useState('');
  let preview = '';
  try {
    const next = parseAmount(amount, sellPrec);
    const p = previewLimitOrderUpdate({
      seller: accountId, orderId: order.id, sellAssetId: sellId, receiveAssetId: recvId,
      sellPrecision: sellPrec, receivePrecision: recvPrec,
      forSale: BigInt(order.for_sale), priceBase: BigInt(order.sell_price.base.amount), priceQuote: BigInt(order.sell_price.quote.amount),
      nextForSale: next, nextPrice: price,
    });
    const delta = p.delta === 0n ? t('数量不变', 'amount unchanged') : `${p.delta > 0n ? '+' : ''}${formatAmount(p.delta.toString(), sellPrec)}`;
    preview = `${t('价格', 'Price')} ${p.humanPrice} · ${t('数量变化', 'Amount change')} ${delta}`;
  } catch (e) {
    preview = (e as Error).message;
  }
  const save = async () => {
    setErr('');
    try {
      const op = updateOrderOp({
        seller: accountId, orderId: order.id, sellAssetId: sellId, receiveAssetId: recvId,
        sellPrecision: sellPrec, receivePrecision: recvPrec,
        forSale: BigInt(order.for_sale), priceBase: BigInt(order.sell_price.base.amount), priceQuote: BigInt(order.sell_price.quote.amount),
        nextForSale: parseAmount(amount, sellPrec), nextPrice: price === initialPrice ? null : price,
      });
      await onSubmit(op);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="order-edit" data-testid="trade-edit-order">
      <input data-testid="trade-edit-price" value={price} onChange={(e) => setPrice(e.target.value.trim())} inputMode="decimal" aria-label={t('新价格', 'New price')} />
      <input data-testid="trade-edit-amount" value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" aria-label={t('卖出数量', 'Amount for sale')} />
      <span className="muted small" data-testid="trade-edit-preview">{preview}</span>
      {err ? <span className="down small">{err}</span> : null}
      <button type="button" className="small-btn" data-testid="trade-edit-go" onClick={() => void save()}>{t('确认改单', 'Confirm update')}</button>
    </div>
  );
}
