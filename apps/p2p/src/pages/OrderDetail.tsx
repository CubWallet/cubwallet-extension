import React, { useEffect, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { escrowControl, escrowInOps, extraRefunds, merchantBondOp, paidOp, proposalDeadline, releaseProposal, remainSecs, type AuthorityView } from '../lib/flow';
import { fiatWords, formatRemain, STATUS_LABEL, userOrderStatus } from '../lib/labels';
import { useReloadClock } from '../lib/refresh';
import { cnyLimit, formatUsdAmount } from '../lib/listing';
import { orderWasTaken, type OrderView } from '../lib/machine';
import { loadHeadBlock, loadOrdersFor, ordersFromSnapshot } from '../lib/orders';
import { loadAccounts, loadSnapshot, type Snapshot } from '../lib/reader';
import { CancelControls, PayInfoPanel, ProposalButtons, RefundControl, guardEnding } from './OrderTools';
import { disputeOp, escalateOp, nopayClaimOp, nopayRefundProposal } from '../lib/later';
import { chatKeyPeer, chatKeyRecords, deadlineBlock, earliestPartyKey } from '../lib/payinfo';
import { CUSTOM_OP_ID } from '../lib/protocol';
import { encodeEventData } from '../lib/storage';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { displayAccountName } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel, AccountNameList } from '../components/AccountLabel';

export function OrderDetail({ id }: { id: string }) {
  const t = useT();
  const wallet = useWallet();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [error, setError] = useState<string | null>(null);
  const [refNo, setRefNo] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [fraud, setFraud] = useState(false);
  const [head, setHead] = useState<{ block: number; time: number } | null>(null);
  const [statement, setStatement] = useState('');
  const [registrar, setRegistrar] = useState<string | null>(null);
  const [archive, setArchive] = useState<string | null>(null);
  const [escrowAuth, setEscrowAuth] = useState<{ owner?: AuthorityView | null; active?: AuthorityView | null } | null>(null);
  const [taken, setTaken] = useState(false);
  const [tick, bump] = useReloadClock();

  useEffect(() => {
    const timer = setInterval(() => setNow((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    const who = wallet.account?.id;
    if (!who) { setOrder(null); setLoaded(true); return; }
    setLoaded(false);
    loadSnapshot(p2pConfig).then(async (snap) => {
      const resolved = resolveConfig(p2pConfig, snap.published);
      const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
      if (alive) { setSnap(snap); setNow(clock); setRegistrar(resolved.registrar); setArchive(resolved.archiveConflict ? null : resolved.archive); }
      const ctx = { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits };
      const loaded = snap.customOps.length ? { orders: await ordersFromSnapshot(snap, ctx), partyGap: false } : await loadOrdersFor([who], ctx);
      const found = loaded.orders.find((item) => item.id === id && (item.parties.user === who || item.parties.merchant === who)) ?? null;
      if (alive && !found && loaded.partyGap) setError(t('对方账户的记录没读全，这次不能确认有没有这笔订单。', 'The other account’s records could not be read, so this order could not be confirmed.'));
      else if (alive && found) setError(null);
      if (alive) {
        setOrder(found);
        setTaken(!found && orderWasTaken(snap.customOps, ctx, id));
      }
      if (found && snap.node) {
        const account = (await loadAccounts(snap.node, [found.order.escrow]).catch(() => null))?.get(found.order.escrow);
        if (alive) setEscrowAuth(account ? { owner: account.owner as AuthorityView, active: account.active as AuthorityView } : null);
      }
    }).catch((e: Error) => { if (alive) setError(e.message); }).finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [id, wallet.account, tick]);

  useEffect(() => {
    const api = p2pConfig.apiUrls[0];
    if (!api) return;
    loadHeadBlock(api).then(setHead).catch(() => setHead(null));
  }, []);

  const me = wallet.account?.id;
  const buyer = order?.parties.fiatPayer === me;
  const coinSeller = order?.parties.coinSeller === me;
  const merchant = order?.parties.merchant === me;
  useResolveAccountNames(order ? [order.parties.fiatPayer, order.parties.coinSeller, order.parties.merchant, order.parties.user, order.order.arbiter, order.order.backup_arbiter, order.order.escrow, ...extraRefunds(order, registrar).map((row) => row.to)] : []);

  async function send(ops: [string, Record<string, unknown>][]) {
    setMessage(null);
    try { await wallet.sign(ops); setMessage(t('已提交给钱包。', 'Sent to the wallet.')); bump(); }
    catch (e) { setMessage((e as Error).message); }
  }

  return (
    <section className="page" data-testid="order-detail">
      <p><a href="#/orders">{t('订单', 'Orders')}</a></p>
      <h1>{t('订单详情', 'Order')}</h1>
      {!me ? <p className="muted">{t('请先连接钱包。', 'Connect the wallet first.')}</p> : null}
      {error ? <p className="hint warn-t">{error}</p> : null}
      {me && !loaded && !error ? <p className="muted">{t('正在读取订单…', 'Reading the order…')}</p> : null}
      {order ? (
        <div className="detail" data-testid="order-detail-body">
          <p className="muted">{order.id}</p>
          <div className="confirm-grid">
            <span>{t('状态', 'Status')}</span><b>{(() => { const custom = userOrderStatus(order, me ?? null, { ...escrowAuth, registrar }); return custom ? t(custom[0], custom[1]) : t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1]); })()}</b>
            <span>{t('价格', 'Price')}</span><b>￥ {order.order.price}</b>
            <span>{t('数量', 'Amount')}</span><b>{formatUsdAmount(order.order.amount.amount)} USD</b>
            <span>{t(fiatWords(me, order.parties.fiatPayer, order.parties.coinSeller)[0], fiatWords(me, order.parties.fiatPayer, order.parties.coinSeller)[1])}</span><b>{cnyLimit(order.order.amount.amount, order.order.price) ?? order.order.fiat_amount} CNY</b>
            <span>{t('买家', 'Buyer')}</span><b><AccountLabel id={order.parties.fiatPayer} /></b>
            <span>{t('卖币方', 'Coin seller')}</span><b><AccountLabel id={order.parties.coinSeller} /></b>
            <span>{t('商家', 'Merchant')}</span><b><AccountLabel id={order.parties.merchant} href={`#/m/${order.parties.merchant}`} /></b>
            <span>{t('仲裁人', 'Arbiter')}</span><b><AccountNameList ids={[order.order.arbiter, order.order.backup_arbiter]} /></b>
            <span>{t('托管账户', 'Escrow')}</span><b><AccountLabel id={order.order.escrow} /></b>
          </div>
          <ul className="timers">
            <li>{t('接受', 'Accept')} {formatRemain(order.state === 'ordered' ? remainSecs(order.orderTime, order.acceptSecs, now) : null)}</li>
            <li>{t('转入', 'Transfer')} {formatRemain(order.state === 'accepted' ? remainSecs(order.acceptTime, order.transferSecs, now) : null)}</li>
            <li>{t('付款', 'Pay')} {formatRemain(order.state === 'locked' ? remainSecs(order.lockTime, order.paySecs, now) : null)}</li>
            <li>{t('放币', 'Release')} {formatRemain(order.state === 'paid' ? remainSecs(order.paidTime, order.releaseSecs, now) : null)}</li>
          </ul>
          {buyer && order.state === 'locked' ? (
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (/^[A-Za-z0-9_-]{1,64}$/.test(refNo)) void send([paidOp(me!, order.id, refNo, now)]); }}>
              <input value={refNo} placeholder={t('流水号', 'Payment reference')} onChange={(e) => setRefNo(e.target.value)} data-testid="paid-ref" />
              <button type="submit" className="trade-btn buy" data-testid="mark-paid">{t('我已付款', 'I have paid')}</button>
            </form>
          ) : null}
          {coinSeller && order.state === 'accepted' ? <button type="button" className="trade-btn sell" data-testid="escrow-in" onClick={() => void send(escrowInOps(me!, order.order.escrow, order.order.amount.amount, order.order.bond))}>{t('转入交易币和保证金', 'Transfer coins and bond')}</button> : null}
          {merchant && order.parties.side === 'buy' && order.state === 'accepted' ? <button type="button" className="ghost" data-testid="merchant-bond" onClick={() => void send([merchantBondOp(me!, order.order.escrow, order.order.bond)])}>{t('转入商家保证金', 'Transfer merchant bond')}</button> : null}
          {order.transferGap ? <p className="hint warn-t" data-testid="transfer-gap">{t('这笔订单的转账历史没有读全，保证金和放币状态可能不准。退回和收回不会用这份不完整的记录。', 'Transfer history for this order is incomplete, so bond and release figures may be wrong. Refunds are not calculated from this incomplete record.')}</p> : null}
          {me ? <ProposalButtons order={order} me={me} registrar={registrar} archive={archive} control={escrowControl(escrowAuth?.owner, escrowAuth?.active, registrar, archive)} onSign={send} /> : null}
          {coinSeller && order.state === 'paid' ? <button type="button" className="trade-btn sell" data-testid="release" onClick={() => void guardEnding(archive, order.order.escrow, releaseProposal(me!, order.order.escrow, order.parties.coinBuyer, order.parties.user, order.parties.merchant, order.order.amount.amount, order.order.bond, proposalDeadline(now), extraRefunds(order, registrar), archive), send, setMessage, t)}>{t('确认收款并创建放币提案', 'Confirm receipt and create release')}</button> : null}
          {extraRefunds(order, registrar).length ? <p className="muted small">{t('另有不属于双方的转入，会按原路退回：', 'Other incoming amounts will be returned:')} {extraRefunds(order, registrar).map((row) => `${row.amount} ${row.asset} → ${displayAccountName(row.to)}`).join('，')}</p> : null}
          {me && (order.state === 'accepted' || order.state === 'locked' || order.state === 'paid' || order.state === 'negotiating') ? (
            <form className="inline-form" data-testid="dispute-form" onSubmit={(e) => { e.preventDefault(); void send([disputeOp(me, order.id, fraud ? 'fraud' : 'need_arbiter', now)]); }}>
              {order.state === 'paid' ? <label><input type="checkbox" checked={fraud} onChange={(e) => setFraud(e.target.checked)} data-testid="fraud-flag" />{t('已点付款但未到账，记为欺诈', 'Marked paid but not received; record as fraud')}</label> : null}
              <button type="submit" className="ghost" data-testid="open-dispute">{t('申诉', 'Open a dispute')}</button>
            </form>
          ) : null}
          {coinSeller && order.lockTime != null && now > order.lockTime + order.paySecs && (order.state === 'nopay' || order.state === 'locked') ? (
            <div className="inline-form" data-testid="nopay-box">
              <button type="button" className="ghost" data-testid="nopay-claim" onClick={() => void send([nopayClaimOp(me!, order.id, order.parties.fiatPayer, head ? deadlineBlock(head.block, head.time, order.lockTime! + order.paySecs) : 1, now)])}>{t('未付款争议', 'Unpaid claim')}</button>
              <button type="button" className="ghost" data-testid="nopay-refund" onClick={() => void guardEnding(archive, order.order.escrow, nopayRefundProposal(me!, order, now, archive), send, setMessage, t)}>{t('全额退回', 'Full refund')}</button>
            </div>
          ) : null}
          {me && order.disputeTime != null ? (
            <form className="ad-form" data-testid="statement-form" onSubmit={(e) => { e.preventDefault(); void submitStatement(me, order, statement, snap?.customOps ?? [], wallet, now, send, setMessage); }}>
              <label>{t('陈述', 'Statement')}<textarea value={statement} onChange={(e) => setStatement(e.target.value)} data-testid="statement-text" /></label>
              <button type="submit" className="ghost">{t('加密提交陈述', 'Submit encrypted statement')}</button>
            </form>
          ) : null}
          {me && order.order.backup_arbiter && order.disputeTime != null && now > order.disputeTime + 86400 ? <button type="button" className="ghost" onClick={() => void send([escalateOp(me, order.id, order.order.arbiter, order.order.backup_arbiter!, now)])}>{t('转备用仲裁人', 'Escalate')}</button> : null}
          {me ? <CancelControls order={order} me={me} now={now} registrar={registrar} archive={archive} onSign={send} /> : null}
          {me ? <RefundControl order={order} me={me} now={now} registrar={registrar} archive={archive} control={escrowControl(escrowAuth?.owner, escrowAuth?.active, registrar, archive)} onSign={send} /> : null}
          <PayInfoPanel order={order} me={me ?? null} ops={snap?.customOps ?? []} onSign={send} />
          {message ? <p className="hint">{message}</p> : null}
        </div>
      ) : me && loaded && !error ? <p className="muted" data-testid="order-missing">{taken ? t('这个托管账户刚被另一笔订单用了。保证金会由登记账户按原路退回，可能需要一点时间。', 'Another order just took this escrow account. The registrar will return the bond the same way it arrived. That can take a while.') : t('没有找到这个订单。', 'This order was not found.')}</p> : null}
    </section>
  );
}

async function submitStatement(me: string, order: OrderView, text: string, ops: Parameters<typeof chatKeyRecords>[0], wallet: ReturnType<typeof useWallet>, now: number, send: (ops: [string, Record<string, unknown>][]) => Promise<void>, setMessage: (v: string | null) => void) {
  if (!text.trim()) return;
  const arbiter = order.order.arbiter;
  const role: 'buyer' | 'seller' = me === order.parties.coinBuyer ? 'buyer' : 'seller';
  const other = me === order.parties.user ? order.parties.merchant : order.parties.user;
  const hit = earliestPartyKey(chatKeyRecords(ops, order.id), me, other);
  if (!hit) { setMessage('还没有双方共用的订单聊天密钥，不能提交陈述。'); return; }
  try {
    const existing = await wallet.memo({ action: 'openChatKey', account: me, peer: chatKeyPeer(hit, me), purpose: `读取订单 ${order.id.slice(0, 10)} 已有的聊天密钥`, nonce: hit.nonce, cipher: hit.cipher });
    if (!existing.chatKey) return;
    const sealed = await wallet.memo({ action: 'encrypt', account: me, peer: arbiter, purpose: `订单 ${order.id.slice(0, 10)} 的陈述`, text: text.trim() });
    const shared = await wallet.memo({ action: 'encrypt', account: me, peer: arbiter, purpose: `把订单 ${order.id.slice(0, 10)} 已有的聊天密钥交给仲裁人`, text: existing.chatKey });
    if (!sealed.from || !sealed.to || !sealed.nonce || !sealed.cipher || !shared.from || !shared.to || !shared.nonce || !shared.cipher) return;
    const statement = { p: 'cwp2p' as const, v: 1 as const, t: 'statement' as const, o: order.id, to: arbiter, role, proof: '', refs: [] as string[], from_key: sealed.from, to_key: sealed.to, nonce: sealed.nonce, cipher: sealed.cipher, ts: now };
    const key = { p: 'cwp2p' as const, v: 1 as const, t: 'chat_key' as const, o: order.id, to: arbiter, from_key: shared.from, to_key: shared.to, nonce: shared.nonce, cipher: shared.cipher };
    await send([
      ['custom', { payer: me, required_auths: [me], id: CUSTOM_OP_ID, data: encodeEventData(statement) }],
      ['custom', { payer: me, required_auths: [me], id: CUSTOM_OP_ID, data: encodeEventData(key) }],
    ]);
  } catch (e) {
    setMessage((e as Error).message);
  }
}
