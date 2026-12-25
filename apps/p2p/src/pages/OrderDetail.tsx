import React, { useEffect, useState } from 'react';
import { getOrder, listMessages, postOrderAction, releaseOrder, sendMessage } from '../lib/api';
import { formatUsdAmount } from '../lib/format';
import { confirmTimeoutHint, fiatWords, merchantShouldPayFiat, normalizeStatus, statusLabel } from '../lib/labels';
import { releaseTarget, transferOp } from '../lib/transfer';
import type { ChatMessage, Order } from '../lib/types';
import { useReloadClock } from '../lib/refresh';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useSession } from '../lib/session-ctx';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function OrderDetail({ id }: { id: string }) {
  const t = useT();
  const wallet = useWallet();
  const session = useSession();
  const [order, setOrder] = useState<Order | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [txid, setTxid] = useState('');
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [tick, bump] = useReloadClock();

  useEffect(() => {
    const timer = setInterval(() => setNow((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    if (!session.session) { setOrder(null); return; }
    getOrder(id).then((row) => { if (alive) { setOrder(row); setError(null); } }).catch((e: Error) => { if (alive) setError(e.message); });
    listMessages(id).then((rows) => { if (alive) setMessages(rows); }).catch(() => undefined);
    return () => { alive = false; };
  }, [id, session.session, tick]);

  useEffect(() => session.subscribe((event) => {
    if (event.type === 'order' && event.order.id === id) setOrder(event.order);
    if (event.type === 'message' && event.order_id === id) setMessages((rows) => rows.some((item) => item.id === event.message.id) ? rows : [...rows, event.message]);
    if (event.type === 'dispute' && event.order_id === id && event.order) setOrder(event.order);
  }), [session, id]);

  const me = wallet.account?.id ?? null;
  const status = order ? normalizeStatus(order.status) : null;
  useResolveAccountNames(order ? [order.buyer, order.seller, order.merchant, order.user, order.trade_account] : []);

  async function act(action: string, extra: Record<string, unknown> = {}) {
    if (!order) return;
    setNote(null);
    try {
      const proof = await session.proof(action, { orderId: order.id, amount: order.amount });
      const next = await postOrderAction(order.id, action, { proof, ...extra });
      setOrder(next);
      bump();
    } catch (e) { setNote((e as Error).message); }
  }

  async function markSold() {
    if (!order || !me) return;
    setNote(null);
    try {
      const sent = await wallet.sign([transferOp(me, order.trade_account, order.amount, order.asset, order.memo || order.id)]);
      const proof = await session.proof('paid', { orderId: order.id, amount: order.amount });
      const next = await postOrderAction(order.id, 'paid', { proof, txid: sent.txid || txid });
      setOrder(next);
      setNote(t('已提交链上转账。不可逆确认前请不要要求商家打款。', 'The transfer was submitted. Do not ask the merchant to pay until it is irreversible.'));
    } catch (e) { setNote((e as Error).message); }
  }

  async function release() {
    if (!order) return;
    setNote(null);
    try {
      const target = releaseTarget(order);
      const signed = order.unsigned_tx
        ? await wallet.signOnly({ transaction: order.unsigned_tx, signers: me ? [me] : undefined })
        : await wallet.signOnly({ operations: [transferOp(target.from, target.to, target.amount, target.asset, target.memo)], signers: me ? [me] : undefined });
      const proof = await session.proof('release', { orderId: order.id, amount: order.amount });
      const next = await releaseOrder(order.id, signed.signed_transaction, proof);
      setOrder(next);
      setNote(t('已提交部分签名。平台节点会核对后补签并广播，这一步不会由页面直接广播。', 'Partial signature submitted. Platform nodes will verify, co-sign and broadcast. This page does not broadcast the release.'));
    } catch (e) { setNote((e as Error).message); }
  }

  async function chat() {
    if (!draft.trim()) return;
    try {
      const row = await sendMessage(id, draft.trim());
      setMessages((rows) => [...rows, row]);
      setDraft('');
    } catch (e) { setNote((e as Error).message); }
  }

  return (
    <section className="page" data-testid="order-detail">
      <p><a href="#/orders">{t('订单', 'Orders')}</a></p>
      <h1>{t('订单详情', 'Order')}</h1>
      {!me ? <p className="muted">{t('请先连接钱包。', 'Connect the wallet first.')}</p> : null}
      {me && !session.session ? <p className="muted">{t('请先登录订单服务。', 'Log in to the order service first.')}</p> : null}
      {error ? <p className="hint warn-t">{error}</p> : null}
      {order ? (
        <div className="detail" data-testid="order-detail-body">
          <p className="muted">{order.id}</p>
          <div className="confirm-grid">
            <span>{t('状态', 'Status')}</span><b data-testid="order-status">{t(statusLabel(order.status)[0], statusLabel(order.status)[1])}</b>
            <span>{t('价格', 'Price')}</span><b>￥ {order.price}</b>
            <span>{t('数量', 'Amount')}</span><b>{formatUsdAmount(order.amount)} USD</b>
            <span>{t(fiatWords(me, order.buyer, order.seller)[0], fiatWords(me, order.buyer, order.seller)[1])}</span><b>{order.fiat_amount} CNY</b>
            <span>{t('买家', 'Buyer')}</span><b><AccountLabel id={order.buyer} /></b>
            <span>{t('卖家', 'Seller')}</span><b><AccountLabel id={order.seller} /></b>
            <span>{t('商家', 'Merchant')}</span><b><AccountLabel id={order.merchant} href={`#/m/${order.merchant}`} /></b>
            <span>{t('交易多签', 'Trade account')}</span><b><AccountLabel id={order.trade_account} /></b>
            <span>{t('订单备注', 'Memo')}</span><b data-testid="order-memo">{order.memo || order.id}</b>
          </div>

          {order.side === 'buy' && status === 'pending_pay' && me === order.buyer ? (
            <div className="panel" data-testid="buy-pay-panel">
              <h2>{t('商家收款方式', 'Merchant payment details')}</h2>
              {(order.payment ?? []).length ? (order.payment ?? []).map((item) => (
                <p key={`${item.type}-${item.account ?? item.detail}`}>{item.type} {item.name ?? ''} {item.account ?? item.detail ?? ''}</p>
              )) : <p className="muted">{t('商家尚未返回收款方式，请在下方聊天中确认。', 'Payment details are not available yet. Confirm them in the chat.')}</p>}
              <button type="button" className="trade-btn buy" data-testid="mark-paid" onClick={() => void act('paid')}>{t('我已付款', 'I have paid')}</button>
            </div>
          ) : null}

          {order.side === 'sell' && (status === 'pending_pay' || status === 'pending_chain') && me === order.seller ? (
            <div className="panel" data-testid="sell-transfer-panel">
              <h2>{t('转入商家固定交易多签', 'Transfer to the merchant trade account')}</h2>
              <p>{t('请向以下固定地址转入本单数量，备注必须填写订单号。', 'Send this order amount to the fixed address below. The memo must be the order id.')}</p>
              <p><AccountLabel id={order.trade_account} /> · memo {order.memo || order.id}</p>
              {status === 'pending_pay' ? <button type="button" className="trade-btn sell" data-testid="sell-transfer" onClick={() => void markSold()}>{t('用钱包转账', 'Transfer with wallet')}</button> : null}
              {status === 'pending_chain' || (order.chain && !order.chain.irreversible) ? (
                <p className="hint warn-t" data-testid="wait-irreversible">{t('等待链上不可逆块确认。确认完成前，商家不会收到打款通知，也不应打款。', 'Waiting for an irreversible block. The merchant is not notified to pay, and should not pay, before that.')}</p>
              ) : null}
            </div>
          ) : null}

          {order.side === 'sell' && status === 'pending_chain' ? (
            <p className="hint warn-t" data-testid="wait-irreversible-all">{t('等待链上不可逆块确认', 'Waiting for irreversible block confirmation')}</p>
          ) : null}

          {me === order.merchant && merchantShouldPayFiat(order) ? (
            <button type="button" className="trade-btn sell" data-testid="merchant-fiat-paid" onClick={() => void act('paid')}>{t('我已打法币', 'I have sent the fiat')}</button>
          ) : null}

          {me === order.merchant && order.side === 'sell' && status === 'pending_chain' ? (
            <p className="muted" data-testid="merchant-wait-irreversible">{t('入账尚未不可逆，现在不要打款。', 'The incoming transfer is not irreversible yet. Do not pay now.')}</p>
          ) : null}

          {me === order.seller && status === 'pending_confirm' ? (
            <div className="panel" data-testid="confirm-received-panel">
              <button type="button" className="trade-btn buy" data-testid="confirm-received" onClick={() => void act('confirm-received')}>{t('确认收款', 'Confirm receipt')}</button>
              <p className="muted small">{t('必须由卖家手动确认。超时不会自动完成，请转申诉交人工或仲裁。', 'The seller must confirm manually. Timeout never auto-completes the order; open a dispute for human or arbiter review.')}</p>
              {confirmTimeoutHint(order, now) ? <p className="hint warn-t" data-testid="confirm-timeout">{t('确认已超时。订单不会自动完成，请发起申诉。', 'Confirmation timed out. The order will not complete automatically. Please open a dispute.')}</p> : null}
            </div>
          ) : null}

          {me === order.merchant && status === 'pending_accept' ? (
            <div className="inline-form">
              <button type="button" className="trade-btn buy" data-testid="accept-order" onClick={() => void act('accept')}>{t('接单', 'Accept')}</button>
              <button type="button" className="ghost" data-testid="decline-order" onClick={() => void act('decline')}>{t('拒绝', 'Decline')}</button>
            </div>
          ) : null}

          {me === order.merchant && order.side === 'buy' && (status === 'paid' || status === 'releasing') ? (
            <button type="button" className="trade-btn sell" data-testid="release" onClick={() => void release()}>{t('确认收款并签名放币', 'Confirm receipt and sign release')}</button>
          ) : null}

          {status && !['completed', 'refunded', 'cancelled'].includes(status) ? (
            <div className="inline-form">
              {status === 'pending_pay' || status === 'pending_accept' ? <button type="button" className="ghost" data-testid="cancel-order" onClick={() => void act('cancel')}>{t('取消订单', 'Cancel')}</button> : null}
              <button type="button" className="ghost" data-testid="open-dispute" onClick={() => void act('dispute', { reason: 'need_arbiter' })}>{t('申诉', 'Open a dispute')}</button>
            </div>
          ) : null}

          <section className="panel chat" data-testid="order-chat">
            <h2>{t('订单聊天', 'Order chat')}</h2>
            <ul className="chat-list">
              {messages.map((item) => <li key={item.id}><AccountLabel id={item.from} />：{item.text}</li>)}
            </ul>
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void chat(); }}>
              <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t('输入消息或凭证说明', 'Message or evidence note')} data-testid="chat-input" />
              <button type="submit" className="ghost" data-testid="chat-send">{t('发送', 'Send')}</button>
            </form>
          </section>
          {note ? <p className="hint">{note}</p> : null}
        </div>
      ) : me && session.session && !error ? <p className="muted">{t('正在读取订单…', 'Reading the order…')}</p> : null}
    </section>
  );
}
