import React, { useEffect, useState } from 'react';
import { p2pConfig } from '../lib/config';
import {
  approveProposal, bondRefundProposal, cancelProposal, escrowAuthorityIssue, proposalDeadline, proposalKind, remainSecs, settleOfferOp,
  type AuthorityView,
} from '../lib/flow';
import { formatRemain } from '../lib/labels';
import type { OrderView } from '../lib/machine';
import { loadEscrowProposals, type EscrowProposal } from '../lib/orders';
import { MEMO_UNAVAILABLE, paymentMessages, type PaymentMessage } from '../lib/payinfo';
import type { ChainOp } from '../lib/events';
import { useT } from '../lib/i18n';

const AUTH: Record<string, [string, string]> = {
  missing: ['还没有读到托管账户权限，暂时不能接受。', 'Escrow authority is not loaded yet, so this order cannot be accepted.'],
  keys: ['托管账户权限里还有钥匙，还不是最终的账户多签，暂时不能接受。', 'Escrow still has key authorities, so it cannot be accepted.'],
  threshold: ['托管账户阈值不是 3，暂时不能接受。', 'Escrow threshold is not 3, so it cannot be accepted.'],
  platform: ['平台账户还在托管权限里，暂时不能接受。', 'The platform is still on the escrow authority, so it cannot be accepted.'],
  buyer: ['买家权重不是 2，暂时不能接受。', 'The buyer weight is not 2, so it cannot be accepted.'],
  seller: ['卖家权重不是 2，暂时不能接受。', 'The seller weight is not 2, so it cannot be accepted.'],
  arbiter: ['所选仲裁人权重不是 1，暂时不能接受。', 'The chosen arbiter weight is not 1, so it cannot be accepted.'],
  backup: ['备用仲裁人权重不是 1，暂时不能接受。', 'The backup arbiter weight is not 1, so it cannot be accepted.'],
  extra: ['托管账户成员和订单不一致，暂时不能接受。', 'Escrow members do not match the order, so it cannot be accepted.'],
};

export function authorityIssue(order: OrderView, owner: unknown, active: unknown, platform: string | null): string | null {
  const expect = {
    buyer: order.parties.coinBuyer,
    seller: order.parties.coinSeller,
    arbiter: order.order.arbiter,
    ...(order.order.backup_arbiter ? { backup: order.order.backup_arbiter } : {}),
    platform,
  };
  return escrowAuthorityIssue(owner as AuthorityView | undefined, expect) ?? escrowAuthorityIssue(active as AuthorityView | undefined, expect);
}

export function AuthorityNote({ code }: { code: string | null }) {
  const t = useT();
  if (!code) return null;
  const pair = AUTH[code] ?? [code, code];
  return <p className="hint warn-t" data-testid="authority-issue">{t(pair[0], pair[1])}</p>;
}

export function useProposals(escrow: string | null): EscrowProposal[] {
  const [rows, setRows] = useState<EscrowProposal[]>([]);
  useEffect(() => {
    const api = p2pConfig.apiUrls[0];
    if (!api || !escrow) { setRows([]); return; }
    let alive = true;
    loadEscrowProposals(api, escrow).then((found) => { if (alive) setRows(found); }).catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [escrow]);
  return rows;
}

export function ProposalButtons({ order, me, onSign }: { order: OrderView; me: string; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const proposals = useProposals(order.order.escrow);
  const matched = proposals.flatMap((item) => {
    const kind = proposalKind(item.transfers, order);
    return kind ? [{ ...item, kind }] : [];
  });
  if (!matched.length) return null;
  const party = me === order.parties.user || me === order.parties.merchant || me === order.order.arbiter || me === order.order.backup_arbiter;
  return (
    <div className="stack" data-testid="proposals">
      {matched.map((item) => {
        const label = item.kind === 'release' ? t('放币提案', 'Release') : item.kind === 'cancel' ? t('协商取消提案', 'Cancel') : t('退回保证金提案', 'Bond refund');
        const can = party && !item.approved.includes(me) && (item.kind === 'release' ? me === order.parties.coinBuyer || me === order.parties.coinSeller : true);
        return (
          <div key={item.id} className="inline-form">
            <span>{label} {item.id}</span>
            {can ? <button type="button" className="trade-btn buy" data-testid={`approve-${item.kind}`} onClick={() => void onSign([approveProposal(me, item.id)])}>{t('批准', 'Approve')}</button> : <span className="muted small">{item.approved.length ? t('已有批准', 'Approved') : t('等待批准', 'Waiting')}</span>}
          </div>
        );
      })}
      {matched.some((item) => item.kind === 'bond_refund') ? <p className="muted small">{t('退回用户保证金需要第二个签名。用户权重是 2，还要仲裁人、备用仲裁人或商家再批准，才达到阈值 3。', 'Returning the user bond needs a second signature. The user has weight 2, so an arbiter, the backup, or the merchant must also approve to reach 3.')}</p> : null}
    </div>
  );
}

export function CancelControls({ order, me, now, onSign }: { order: OrderView; me: string; now: number; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const proposals = useProposals(order.order.escrow);
  const cancel = proposals.find((item) => proposalKind(item.transfers, order) === 'cancel');
  const open = order.state === 'accepted' || order.state === 'locked' || order.state === 'paid' || order.state === 'negotiating';
  const mine = me === order.parties.user || me === order.parties.merchant;
  if (!open || !mine) return null;
  return (
    <div className="stack" data-testid="cancel-box">
      <p className="muted small">{t('协商取消：交易币退回卖币方，双方各自拿回自己的 500 BTS。协商时限 2 小时，从协商记录上链起算。这一步只做全额退回，不分配补偿。', 'Negotiated cancel returns the coins and both 500 BTS bonds. The 2 hour window starts when the offer is recorded. This step only does a full return.')}</p>
      {order.settleStarted != null ? <p data-testid="settle-left">{t('协商剩余', 'Time left')} {formatRemain(remainSecs(order.settleStarted, order.settleSecs, now))}</p> : null}
      <div className="inline-form">
        {!cancel ? <button type="button" className="ghost" data-testid="propose-cancel" onClick={() => void onSign([cancelProposal(me, order, now)])}>{t('提出取消', 'Propose cancel')}</button> : null}
        {cancel ? <button type="button" className="ghost" data-testid="record-cancel" onClick={() => void onSign([settleOfferOp(me, order, cancel.id, now)])}>{t('写入协商记录', 'Record the offer')}</button> : null}
      </div>
    </div>
  );
}

export function RefundControl({ order, me, now, onSign }: { order: OrderView; me: string; now: number; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  if (order.state !== 'expired' || me !== order.parties.user) return null;
  if (BigInt(order.userBondOut || '0') >= BigInt(order.order.bond)) return <p className="muted small">{t('用户保证金已经退回。', 'The user bond is already back.')}</p>;
  return (
    <div className="stack" data-testid="refund-box">
      <p className="muted small">{t('商家没有接受，订单已过期。退回 500 BTS 要由你发起提案，再由仲裁人、备用仲裁人或商家批准。链上不会自动退回。', 'The merchant did not accept and the order expired. You propose the refund, then an arbiter, the backup, or the merchant must approve. The chain does not refund it alone.')}</p>
      <button type="button" className="ghost" data-testid="propose-refund" onClick={() => void onSign([bondRefundProposal(me, order.order.escrow, order.order.bond, now)])}>{t('申请退回保证金', 'Propose bond refund')}</button>
    </div>
  );
}

export function PayInfoPanel({ order, me, ops }: { order: OrderView; me: string | null; ops: readonly ChainOp[] }) {
  const t = useT();
  const messages = paymentMessages(ops, order.id);
  const payee = me != null && me === order.parties.coinSeller;
  const established = order.state === 'accepted' || order.state === 'locked' || order.state === 'paid' || order.state === 'negotiating';
  const [text, setText] = useState('');
  return (
    <section data-testid="pay-info">
      <h2>{t('收款信息', 'Payment details')}</h2>
      {messages.length === 0 ? <p className="muted small">{t('还没有加密收款信息。', 'No encrypted payment details yet.')}</p> : messages.map((item) => <MessageLine key={`${item.time}-${item.nonce}`} item={item} />)}
      {payee && established ? (
        <form className="ad-form" onSubmit={(e) => { e.preventDefault(); setText(text); }}>
          <label>{t('收款账号', 'Payment account')}<textarea value={text} onChange={(e) => setText(e.target.value)} data-testid="pay-info-text" placeholder={t('支付宝、微信或银行卡', 'Alipay, WeChat, or bank')} /></label>
          <p className="hint warn-t" data-testid="memo-unavailable">{MEMO_UNAVAILABLE}</p>
          <button type="button" className="trade-btn buy" disabled data-testid="send-pay-info">{t('加密发送', 'Encrypt and send')}</button>
        </form>
      ) : null}
    </section>
  );
}

function MessageLine({ item }: { item: PaymentMessage }) {
  const t = useT();
  return <p className="muted small" data-testid="pay-info-cipher">{t('加密消息', 'Encrypted')} · {item.payer} · {item.cipher.slice(0, 12)}…</p>;
}

export { proposalDeadline };
