import React, { useEffect, useState } from 'react';
import { getOrder, listMessages, listOrders, ruleOrder } from '../lib/api';
import { p2pConfig } from '../lib/config';
import { formatUsdAmount } from '../lib/format';
import { normalizeStatus, statusLabel } from '../lib/labels';
import { refundTarget, releaseTarget, transferOp } from '../lib/transfer';
import type { ChatMessage, Order } from '../lib/types';
import { useReloadClock } from '../lib/refresh';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useSession } from '../lib/session-ctx';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function ArbiterPage() {
  const t = useT();
  const wallet = useWallet();
  const session = useSession();
  const me = wallet.account?.id ?? null;
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [tick, bump] = useReloadClock();
  const allowed = me === p2pConfig.arbiterAccount || wallet.account?.name === p2pConfig.arbiterName;

  useEffect(() => {
    let alive = true;
    if (!me || !session.session || !allowed) { setOrders([]); return; }
    listOrders().then((rows) => {
      if (!alive) return;
      setOrders(rows.filter((order) => ['disputed', 'ruling'].includes(normalizeStatus(order.status))));
    }).catch((e: Error) => { if (alive) setNote(e.message); });
    return () => { alive = false; };
  }, [me, session.session, allowed, tick]);

  useEffect(() => session.subscribe((event) => {
    if (event.type === 'dispute' || event.type === 'order') bump();
  }), [session, bump]);

  useResolveAccountNames([me, p2pConfig.arbiterAccount, ...orders.flatMap((order) => [order.buyer, order.seller, order.merchant, order.trade_account])]);

  async function open(order: Order) {
    setSelected(order);
    setMessages(await listMessages(order.id).catch(() => []));
    setSelected(await getOrder(order.id).catch(() => order));
  }

  async function rule(decision: 'release' | 'refund') {
    if (!selected || !me) return;
    setNote(null);
    try {
      const target = decision === 'release' ? releaseTarget(selected) : refundTarget(selected);
      const signed = selected.unsigned_tx
        ? await wallet.signOnly({ transaction: selected.unsigned_tx, signers: [me] })
        : await wallet.signOnly({ operations: [transferOp(target.from, target.to, target.amount, target.asset, target.memo)], signers: [me] });
      const proof = await session.proof('ruling', { orderId: selected.id, amount: selected.amount, extra: decision });
      const next = await ruleOrder(selected.id, decision, signed.signed_transaction, proof);
      setSelected(next);
      setNote(t('裁决部分签名已提交。平台节点核对后补签广播。', 'Partial ruling signature submitted. Platform nodes will verify, co-sign and broadcast.'));
      bump();
    } catch (e) { setNote((e as Error).message); }
  }

  return (
    <section className="page" data-testid="arbiter-page">
      <h1>{t('仲裁', 'Arbiter')}</h1>
      <p className="muted small">{t(`请使用单个仲裁账号 ${p2pConfig.arbiterName} 登录。`, `Log in with the single arbiter account ${p2pConfig.arbiterName}.`)}</p>
      {!me ? <p className="muted">{t('连接钱包后可以审理申诉。', 'Connect the wallet to review disputes.')}</p> : null}
      {me && !allowed ? <p className="hint warn-t" data-testid="arbiter-mismatch">{t('当前账户不是配置的仲裁账号。', 'The current account is not the configured arbiter.')}</p> : null}
      {me && allowed && !session.session ? <p className="muted">{t('请先登录订单服务。', 'Log in to the order service first.')}</p> : null}
      <table className="ads" data-testid="arbiter-queue">
        <thead><tr><th>{t('订单', 'Order')}</th><th>{t('状态', 'Status')}</th><th /></tr></thead>
        <tbody>
          {orders.length === 0 ? <tr><td colSpan={3} className="muted">{t('没有待处理的争议。', 'No open disputes.')}</td></tr> : null}
          {orders.map((order) => (
            <tr key={order.id}>
              <td><button type="button" className="ghost" onClick={() => void open(order)}>{order.id}</button></td>
              <td>{t(statusLabel(order.status)[0], statusLabel(order.status)[1])}</td>
              <td>{formatUsdAmount(order.amount)} USD</td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected ? (
        <section className="panel" data-testid="arbiter-detail">
          <h2>{selected.id}</h2>
          <p><AccountLabel id={selected.buyer} /> / <AccountLabel id={selected.seller} /> · {formatUsdAmount(selected.amount)} USD</p>
          <p className="muted">{selected.dispute?.reason ?? t('双方可在聊天中提交凭证。', 'Both sides can submit evidence in chat.')}</p>
          <ul className="chat-list" data-testid="arbiter-chat">
            {messages.map((item) => <li key={item.id}><AccountLabel id={item.from} />：{item.text}</li>)}
          </ul>
          <div className="inline-form">
            <button type="button" className="trade-btn buy" data-testid="rule-release" onClick={() => void rule('release')}>{t('签名放币给买家', 'Sign release to buyer')}</button>
            <button type="button" className="trade-btn sell" data-testid="rule-refund" onClick={() => void rule('refund')}>{t('签名退币', 'Sign refund')}</button>
          </div>
        </section>
      ) : null}
      {note ? <p className="hint">{note}</p> : null}
    </section>
  );
}
