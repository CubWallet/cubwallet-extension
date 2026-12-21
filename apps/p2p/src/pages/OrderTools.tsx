import React, { useEffect, useState } from 'react';
import { p2pConfig } from '../lib/config';
import {
  approveProposal, bondRefundProposal, compensationFromTransfers, endingCanApprove, endingReserveShort, escrowAuthorityIssue, extraRefunds, handoffOf, proposalAgrees, proposalCheck, proposalDeadline, proposalKind, remainSecs, settleOfferOp,
  type EscrowControl,
  type AuthorityView,
} from '../lib/flow';
import { compensatedSettle, feeSplit, settleRejectOp } from '../lib/later';
import { formatRemain } from '../lib/labels';
import { windowWords } from '../lib/listing';
import type { OrderView } from '../lib/machine';
import { loadEscrowProposals, loadOperationFee, type EscrowProposal } from '../lib/orders';
import { loadAccounts } from '../lib/reader';
import { BTS_ASSET } from '../lib/protocol';
import { MEMO_UNAVAILABLE, chatKeyPeer, chatKeyRecords, earliestPartyKey, openText, packBody, paymentMessages, rememberChatKey, rememberedChatKey, sealText, unpackBody, type PaymentMessage } from '../lib/payinfo';
import { encodeEventData } from '../lib/storage';
import { CUSTOM_OP_ID } from '../lib/protocol';
import { useWallet } from '../lib/wallet-ctx';
import type { ChainOp } from '../lib/events';
import { useT } from '../lib/i18n';
import { displayAccountName, replaceAccountIds } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

const AUTH: Record<string, [string, string]> = {
  missing: ['还没有读到托管账户权限，暂时不能接受。', 'Escrow authority is not loaded yet, so this order cannot be accepted.'],
  keys: ['托管账户权限里还有钥匙，还不是最终的账户多签，暂时不能接受。', 'Escrow still has key authorities, so it cannot be accepted.'],
  threshold: ['托管账户阈值不是 3，暂时不能接受。', 'Escrow threshold is not 3, so it cannot be accepted.'],
  registrar: ['登记账户还在托管权限里，暂时不能接受。', 'The registrar is still on the escrow authority, so it cannot be accepted.'],
  buyer: ['买家权重不是 2，暂时不能接受。', 'The buyer weight is not 2, so it cannot be accepted.'],
  seller: ['卖家权重不是 2，暂时不能接受。', 'The seller weight is not 2, so it cannot be accepted.'],
  arbiter: ['所选仲裁人权重不是 1，暂时不能接受。', 'The chosen arbiter weight is not 1, so it cannot be accepted.'],
  backup: ['备用仲裁人权重不是 1，暂时不能接受。', 'The backup arbiter weight is not 1, so it cannot be accepted.'],
  extra: ['托管账户成员和订单不一致，暂时不能接受。', 'Escrow members do not match the order, so it cannot be accepted.'],
  reserve: ['托管账户留下的 BTS 不够支付后续提案，暂时不能接受。', 'The escrow does not have enough BTS reserved for later proposals, so it cannot be accepted.'],
};

export function authorityIssue(order: OrderView, owner: unknown, active: unknown, registrar: string | null): string | null {
  const expect = {
    buyer: order.parties.coinBuyer,
    seller: order.parties.coinSeller,
    arbiter: order.order.arbiter,
    ...(order.order.backup_arbiter ? { backup: order.order.backup_arbiter } : {}),
    registrar,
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

export function ProposalButtons({ order, me, registrar = null, archive = null, control = 'unread', onSign }: { order: OrderView; me: string; registrar?: string | null; archive?: string | null; control?: EscrowControl; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const proposals = useProposals(order.order.escrow);
  const extras = extraRefunds(order, registrar);
  useResolveAccountNames([order.order.escrow, archive, ...extras.map((row) => row.to), ...proposals.flatMap((item) => item.transfers.flatMap((line) => [line.from, line.to]))]);
  const matched = proposals.flatMap((item) => {
    const kind = proposalKind(item.transfers, order, registrar);
    return kind ? [{ ...item, kind }] : [];
  });
  if (!matched.length) return null;
  const party = me === order.parties.user || me === order.parties.merchant || me === order.order.arbiter || me === order.order.backup_arbiter;
  return (
    <div className="stack" data-testid="proposals">
      {matched.map((item) => {
        const label = item.kind === 'release' ? t('放币提案', 'Release') : item.kind === 'cancel' ? t('协商取消提案', 'Cancel') : item.kind === 'ruling' ? t('裁决提案', 'Ruling') : t('退回保证金提案', 'Bond refund');
        const buyerSide = me === order.parties.user || me === order.parties.merchant;
        const can = !item.approved.includes(me) && (item.kind === 'ruling' ? buyerSide : party && (item.kind === 'release' ? me === order.parties.coinBuyer || me === order.parties.coinSeller : true));
        const hand = handoffOf(item.updates, order.order.escrow, archive, item.operations);
        const check = proposalCheck(order, item.kind, item.transfers, extras);
        const blocked = item.kind === 'ruling' ? check === 'mismatch' : !proposalAgrees(order, item.kind, item.transfers, extras);
        const registrarHolds = control === 'registrar';
        const controlFlag = registrarHolds ? true : control === 'assigned' ? false : null;
        const uncertain = controlFlag == null;
        const allow = can && !blocked && endingCanApprove(hand, controlFlag, item.kind);
        const uncertainText = control === 'unread'
          ? t('权限还没读到，先不批准。读到托管账户权限后再判断，避免仍由登记账户控制的账户被交给存档账户。', 'Escrow authority is not loaded yet, so this was not approved. It will be checked after the authority is read, so an account still controlled by the registrar is not handed to the archive.')
          : t('登记账户未配置，当前权限也看不出是否仍由登记账户控制，先不批准移交。', 'The registrar is not configured, and the current authority does not show whether the registrar still controls the escrow. The handoff was not approved.');
        return (
          <div key={item.id}>
            <div className="inline-form">
              <span>{label} {item.id}</span>
              {allow ? <button type="button" className="trade-btn buy" data-testid={`approve-${item.kind}`} onClick={() => void onSign([approveProposal(me, item.id)])}>{t('批准', 'Approve')}</button> : <span className="muted small">{item.approved.length && hand === 'ok' ? t('已有批准', 'Approved') : t('等待批准', 'Waiting')}</span>}
            </div>
            <ul className="muted small" data-testid="proposal-lines">{item.transfers.map((line, index) => <li key={`${item.id}-${index}`}><AccountLabel id={line.from} /> → <AccountLabel id={line.to} /> {line.amount} {line.asset}</li>)}</ul>
            {uncertain ? <p className="hint warn-t" data-testid="refund-approve-block">{uncertainText}</p> : null}
            {hand === 'ok' && !registrarHolds && !uncertain ? <p className="muted small" data-testid="handoff-line">{t('权限移交存档账户', 'Hand authority to the archive account')} <AccountLabel id={archive} /></p> : null}
            {hand === 'missing' && !registrarHolds && !uncertain ? <p className="hint warn-t" data-testid="handoff-missing">{t('这份提案没有回收托管账户，请对方重新发起。', 'This proposal does not reclaim the escrow account. Ask the other side to propose it again.')}</p> : null}
            {registrarHolds && hand !== 'missing' ? <p className="hint warn-t" data-testid="handoff-unassigned">{t('托管账户仍由登记账户控制，退回提案不能移交权限。', 'The escrow is still controlled by the registrar, so a refund proposal cannot hand the authority away.')}</p> : null}
            {hand === 'wrong' && !registrarHolds && !uncertain ? <p className="hint warn-t" data-testid="handoff-wrong">{t('权限不是交给存档账户单独控制，不能当作结算提案。', 'The authority change is not sole control by the archive account, so this is not a settlement proposal.')}</p> : null}
            {blocked ? <p className="hint warn-t" data-testid="proposal-mismatch">{t('和这笔订单预期的分配不一致。', 'This does not match the expected split for this order.')}</p> : null}
            {check === 'pending' ? <p className="muted small" data-testid="proposal-pending">{t('胜诉方和交易币去向还没有链上记录，这两项尚未核对。基金会收款已经按已确定的账户核对。', 'The winner and coin destination are not on chain yet, so those two are not checked. The foundation receipt is checked against the known account.')}</p> : null}
            {check === 'unconfigured' ? <p className="hint warn-t" data-testid="proposal-unconfigured">{t('基金会账户尚未配置，基金会收款无法核对。胜诉方和交易币去向还没有链上记录，这两项尚未核对。', 'The foundation account is not configured, so its receipt cannot be checked. The winner and coin destination are not on chain yet, so those two are not checked.')}</p> : null}
            {check === 'no_foundation' ? <p className="muted small" data-testid="proposal-no-foundation">{t('胜诉方和交易币去向已按链上记录核对。基金会账户尚未配置，基金会收款无法核对。', 'The winner and coin destination match the on-chain record. The foundation account is not configured, so its receipt cannot be checked.')}</p> : null}
          </div>
        );
      })}
      {matched.some((item) => item.kind === 'bond_refund') ? <p className="muted small">{t('退回用户保证金需要第二个签名。用户权重是 2，还要仲裁人、备用仲裁人或商家再批准，才达到阈值 3。', 'Returning the user bond needs a second signature. The user has weight 2, so an arbiter, the backup, or the merchant must also approve to reach 3.')}</p> : null}
    </div>
  );
}

export async function guardEnding(archive: string | null, escrow: string, op: [string, Record<string, unknown>], onSign: (ops: [string, Record<string, unknown>][]) => Promise<void>, setNote: (note: string | null) => void, t: (zh: string, en: string) => string, requireHandoff = true) {
  if (requireHandoff && !archive) { setNote(t('存档账户还没配置，不能构造结束提案。不会改用登记账户或平台账户。', 'The archive account is not configured, so an ending proposal cannot be built. The registrar and platform accounts are not used instead.')); return; }
  const block = await endingBlock(escrow, op);
  if (block === 'unknown') { setNote(t('读不到链上费用或余额，先不要提交结束提案。', 'The chain fee or balance could not be read, so the ending proposal was not submitted.')); return; }
  if (block === 'short') { setNote(t('托管账户留下的 BTS 不够支付转账和把权限交给存档账户，暂时不能提交。', 'The escrow does not have enough BTS left to pay the transfers and hand authority to the archive account.')); return; }
  setNote(null);
  await onSign([op]);
}

export async function endingBlock(escrow: string, op: [string, Record<string, unknown>]): Promise<'short' | 'unknown' | null> {
  const api = p2pConfig.apiUrls[0];
  if (!api) return 'unknown';
  const [transferFee, updateFee, accounts] = await Promise.all([
    loadOperationFee(api, 0).catch(() => null),
    loadOperationFee(api, 6).catch(() => null),
    loadAccounts(api, [escrow]).catch(() => null),
  ]);
  const ops = (op[1] as { proposed_ops?: [string, Record<string, unknown>][] }).proposed_ops ?? [];
  const hasUpdate = ops.some((item) => item[0] === 'account_update');
  if (!transferFee || !accounts || (hasUpdate && !updateFee)) return 'unknown';
  const transfers = ops.filter((item) => item[0] === 'transfer');
  let btsOut = 0n;
  for (const item of transfers) {
    const amount = item[1].amount as { amount?: string; asset_id?: string } | undefined;
    if (amount?.asset_id === BTS_ASSET && amount.amount) btsOut += BigInt(amount.amount);
  }
  const balance = accounts.get(escrow)?.balances.find((row) => row.asset_id === BTS_ASSET)?.amount ?? '0';
  return endingReserveShort(balance, btsOut.toString(), transfers.length, transferFee, hasUpdate ? updateFee! : '0') ? 'short' : null;
}

export function CancelControls({ order, me, now, registrar = null, archive = null, onSign }: { order: OrderView; me: string; now: number; registrar?: string | null; archive?: string | null; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const proposals = useProposals(order.order.escrow);
  const cancel = proposals.find((item) => proposalKind(item.transfers, order, registrar) === 'cancel');
  const derived = cancel ? compensationFromTransfers(order, cancel.transfers, registrar) : null;
  const [feeFrom, setFeeFrom] = useState<'none' | 'buyer' | 'seller'>('none');
  const [fee, setFee] = useState('0');
  const [note, setNote] = useState<string | null>(null);
  useResolveAccountNames([order.parties.coinBuyer, order.parties.coinSeller, order.order.escrow]);
  const open = order.state === 'accepted' || order.state === 'locked' || order.state === 'paid' || order.state === 'negotiating';
  const mine = me === order.parties.user || me === order.parties.merchant;
  if (!open || !mine) return null;
  const payer = feeFrom === 'none' ? null : feeFrom;
  return (
    <form className="ad-form" data-testid="settle-form" onSubmit={(e) => { e.preventDefault(); void guardEnding(archive, order.order.escrow, compensatedSettle(me, order, payer, fee, now, extraRefunds(order, registrar), archive), onSign, setNote, t); }}>
      <h2>{t('协商结算', 'Settlement')}</h2>
      <p className="muted small">{t(`可以全额退回，也可以约定一方用保证金补偿对方。协商时限 ${windowWords(order.settleSecs)[0]}，从协商记录上链起算。`, `You can return everything, or agree that one side compensates the other from the bond. The negotiation window is ${windowWords(order.settleSecs)[1]}, starting when the offer is recorded.`)}</p>
      {order.settleStarted != null ? <p data-testid="settle-left">{t('协商剩余', 'Time left')} {formatRemain(remainSecs(order.settleStarted, order.settleSecs, now))}</p> : null}
      <label>{t('补偿', 'Compensation')}
        <select value={feeFrom} onChange={(e) => setFeeFrom(e.target.value as 'none' | 'buyer' | 'seller')} data-testid="settle-fee-from">
          <option value="none">{t('全额退回', 'Full return')}</option>
          <option value="buyer">{t('买家补偿卖家', 'Buyer pays the seller')}</option>
          <option value="seller">{t('卖家补偿买家', 'Seller pays the buyer')}</option>
        </select>
      </label>
      {feeFrom !== 'none' ? <label>{t('补偿 BTS 最小单位', 'Compensation in BTS units')}<input value={fee} onChange={(e) => setFee(e.target.value)} data-testid="settle-fee" /></label> : null}
      <ul className="muted small">{feeSplit(order, payer, fee).map((line, i) => <li key={i}>{line.kind} {line.amount} → {line.to === 'buyer' || line.to === 'seller' ? line.to : displayAccountName(line.to)}</li>)}</ul>
      <div className="inline-form">
        <button type="submit" className="ghost" data-testid="propose-cancel">{t('提出结算', 'Propose settlement')}</button>
        {cancel ? <button type="button" className="ghost" data-testid="record-cancel" onClick={() => { if (!derived) { setNote(t('从提案里读不出补偿金额，先不要写入协商记录。', 'The compensation could not be read from the proposal, so the record was not written.')); return; } setNote(null); void onSign([settleOfferOp(me, order, cancel.id, now, derived.feeFrom, derived.feeAmount)]); }}>{t('写入协商记录', 'Record the offer')}</button> : null}
        {note ? <p className="hint warn-t" data-testid="record-note">{note}</p> : null}
        {cancel && order.offerBy && order.offerBy !== me ? <button type="button" className="ghost" data-testid="reject-settle" onClick={() => void onSign([settleRejectOp(me, order.id, cancel.id, now)])}>{t('拒绝', 'Reject')}</button> : null}
      </div>
    </form>
  );
}

export function RefundControl({ order, me, now, registrar = null, archive = null, control = 'unread', onSign }: { order: OrderView; me: string; now: number; registrar?: string | null; archive?: string | null; control?: EscrowControl; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const [note, setNote] = useState<string | null>(null);
  if (order.state !== 'expired' || me !== order.parties.user) return null;
  if (BigInt(order.userBondOut || '0') >= BigInt(order.order.bond)) return <p className="muted small">{t('用户保证金已经退回。', 'The user bond is already back.')}</p>;
  const uncertain = control !== 'registrar' && control !== 'assigned';
  const reason = control === 'unread'
    ? t('权限还没读到，先不提交。读到托管账户权限后再判断，避免仍由登记账户控制的账户被交给存档账户。', 'Escrow authority is not loaded yet, so this was not submitted. It will be checked after the authority is read, so an account still controlled by the registrar is not handed to the archive.')
    : t('登记账户未配置，当前权限也看不出是否仍由登记账户控制，先不提交移交。', 'The registrar is not configured, and the current authority does not show whether the registrar still controls the escrow. The handoff was not submitted.');
  const withHandoff = control !== 'registrar';
  return (
    <div className="stack" data-testid="refund-box">
      <p className="muted small">{t('商家没有接受，订单已过期。退回 500 BTS 要由你发起提案，再由仲裁人、备用仲裁人或商家批准。链上不会自动退回。', 'The merchant did not accept and the order expired. You propose the refund, then an arbiter, the backup, or the merchant must approve. The chain does not refund it alone.')}</p>
      <button type="button" className="ghost" data-testid="propose-refund" disabled={uncertain} onClick={() => { if (uncertain) return; void guardEnding(withHandoff ? archive : null, order.order.escrow, bondRefundProposal(me, order.order.escrow, order.order.bond, now, extraRefunds(order, registrar), withHandoff ? archive : null), onSign, setNote, t, withHandoff); }}>{t('申请退回保证金', 'Propose bond refund')}</button>
      {uncertain ? <p className="hint warn-t" data-testid="refund-block">{reason}</p> : null}
      {note ? <p className="hint warn-t">{note}</p> : null}
    </div>
  );
}

export function PayInfoPanel({ order, me, ops, onSign, seed }: { order: OrderView; me: string | null; ops: readonly ChainOp[]; onSign?: (ops: [string, Record<string, unknown>][]) => Promise<void>; seed?: Record<string, { kind: 'pay' | 'chat'; text: string }> }) {
  const t = useT();
  const wallet = useWallet();
  const messages = paymentMessages(ops, order.id);
  const keys = chatKeyRecords(ops, order.id);
  const counterparty = me === order.parties.user ? order.parties.merchant : order.parties.user;
  const payee = me != null && me === order.parties.coinSeller;
  useResolveAccountNames([me, counterparty, order.parties.fiatPayer, ...messages.map((item) => item.payer)]);
  const established = order.state === 'accepted' || order.state === 'locked' || order.state === 'paid' || order.state === 'negotiating';
  const [text, setText] = useState('');
  const [opened, setOpened] = useState<Record<string, { kind: 'pay' | 'chat'; text: string }>>(seed ?? {});
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unsupported = note === MEMO_UNAVAILABLE;

  async function withMemo<T>(run: () => Promise<T>): Promise<T | null> {
    try { return await run(); }
    catch (e) {
      const message = (e as Error).message || '';
      setNote(message.includes('不支持的方法') ? MEMO_UNAVAILABLE : message);
      return null;
    }
  }

  async function ensureKey(peer: string): Promise<Uint8Array | null> {
    if (!me) return null;
    const hit = earliestPartyKey(keys, me, counterparty);
    if (hit) {
      const openedKey = await withMemo(() => wallet.memo({ action: 'openChatKey', account: me, peer: chatKeyPeer(hit, me), purpose: `解开订单 ${order.id.slice(0, 10)} 已有的聊天密钥`, nonce: hit.nonce, cipher: hit.cipher }));
      if (!openedKey?.chatKey) return null;
      rememberChatKey(order.id, openedKey.chatKey);
      return rememberedChatKey(order.id) ?? null;
    }
    const have = rememberedChatKey(order.id);
    if (have) return have;
    const sealed = await withMemo(() => wallet.memo({ action: 'sealChatKey', account: me, peer, purpose: `订单 ${order.id.slice(0, 10)} 的聊天密钥` }));
    if (!sealed?.chatKey || !sealed.from_key || !sealed.to_key || !sealed.nonce || !sealed.cipher) return null;
    rememberChatKey(order.id, sealed.chatKey);
    const record = { p: 'cwp2p', v: 1, t: 'chat_key', o: order.id, to: peer, from_key: sealed.from_key, to_key: sealed.to_key, nonce: sealed.nonce, cipher: sealed.cipher };
    await onSign?.([['custom', { payer: me, required_auths: [me], id: CUSTOM_OP_ID, data: encodeEventData(record as never) }]]);
    return rememberedChatKey(order.id) ?? null;
  }

  async function decryptAll() {
    const key = await ensureKey(counterparty);
    if (!key) return;
    const next: Record<string, { kind: 'pay' | 'chat'; text: string }> = {};
    for (const item of messages) {
      const body = await openText(key, item.nonce, item.cipher).catch(() => null);
      if (body) next[item.nonce] = unpackBody(body);
    }
    setOpened(next);
  }

  return (
    <section data-testid="pay-info">
      <h2>{t('收款信息', 'Payment details')}</h2>
      {messages.filter((item) => !opened[item.nonce] || opened[item.nonce]?.kind === 'pay').length === 0 ? <p className="muted small">{t('还没有加密收款信息。', 'No encrypted payment details yet.')}</p> : messages.filter((item) => !opened[item.nonce] || opened[item.nonce]?.kind === 'pay').map((item) => <MessageLine key={`${item.time}-${item.nonce}`} item={item} text={opened[item.nonce]?.kind === 'pay' ? opened[item.nonce]?.text : null} />)}
      {me && messages.length > 0 ? <p className="muted small" data-testid="decrypt-hint">{t('收到的内容在解密前只显示「加密」。点「解密」后，钱包会再确认一次，然后显示明文。', 'Received text stays encrypted until you click Decrypt. The wallet asks you to confirm, then the text is shown.')}</p> : null}
      {me && messages.length > 0 ? <button type="button" className="ghost" data-testid="open-pay-info" disabled={busy || unsupported} onClick={() => void (async () => { setBusy(true); await decryptAll(); setBusy(false); })()}>{t('解密', 'Decrypt')}</button> : null}
      {payee && established ? (
        <form className="ad-form" onSubmit={(e) => { e.preventDefault(); void (async () => {
          if (!text.trim() || !me) return;
          setBusy(true);
          setNote(null);
          const key = await ensureKey(order.parties.fiatPayer);
          if (key) {
            const sealed = await sealText(key, packBody('pay', text.trim()));
            const record = { p: 'cwp2p', v: 1, t: 'msg', o: order.id, nonce: sealed.nonce, cipher: sealed.cipher };
            await onSign?.([['custom', { payer: me, required_auths: [me], id: CUSTOM_OP_ID, data: encodeEventData(record as never) }]]);
            setText('');
          }
          setBusy(false);
        })(); }}>
          <label>{t('收款账号', 'Payment account')}<textarea value={text} onChange={(e) => setText(e.target.value)} data-testid="pay-info-text" placeholder={t('支付宝、微信或银行卡', 'Alipay, WeChat, or bank')} /></label>
          {note ? <p className="hint warn-t" data-testid="memo-unavailable">{note}</p> : null}
          <button type="submit" className="trade-btn buy" disabled={busy || unsupported || !text.trim()} data-testid="send-pay-info">{t('加密发送', 'Encrypt and send')}</button>
        </form>
      ) : null}
      <ChatBox order={order} me={me} ops={ops} onSign={onSign} opened={opened} ensureKey={ensureKey} />
    </section>
  );
}

function ChatBox({ order, me, ops, onSign, opened, ensureKey }: { order: OrderView; me: string | null; ops: readonly ChainOp[]; onSign?: (ops: [string, Record<string, unknown>][]) => Promise<void>; opened: Record<string, { kind: 'pay' | 'chat'; text: string }>; ensureKey: (peer: string) => Promise<Uint8Array | null> }) {
  const t = useT();
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const open = me && (me === order.parties.user || me === order.parties.merchant) && !order.terminal;
  const chat = paymentMessages(ops, order.id).filter((item) => !opened[item.nonce] || opened[item.nonce]?.kind === 'chat');
  if (!open && chat.length === 0) return null;
  const peer = me === order.parties.user ? order.parties.merchant : order.parties.user;
  return (
    <div data-testid="order-chat">
      <h2>{t('订单消息', 'Order messages')}</h2>
      {chat.map((item) => <p key={item.nonce} className="muted small" data-testid="chat-line"><AccountLabel id={item.payer} />: {opened[item.nonce]?.kind === 'chat' ? opened[item.nonce]?.text : t('加密消息', 'Encrypted')}</p>)}
      {open ? <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void (async () => {
        if (!text.trim() || !me) return;
        try {
          const key = await ensureKey(peer);
          if (!key) return;
          const msg = await sealText(key, packBody('chat', text.trim()));
          const record = { p: 'cwp2p', v: 1, t: 'msg', o: order.id, nonce: msg.nonce, cipher: msg.cipher };
          await onSign?.([['custom', { payer: me, required_auths: [me], id: CUSTOM_OP_ID, data: encodeEventData(record as never) }]]);
          setText('');
        } catch (err) {
          const message = (err as Error).message || '';
          setNote(message.includes('不支持的方法') ? MEMO_UNAVAILABLE : message);
        }
      })(); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('发给对方', 'Message')} data-testid="chat-text" />
        <button type="submit" className="ghost" disabled={!text.trim()} data-testid="chat-send">{t('发送', 'Send')}</button>
      </form> : null}
      {note ? <p className="hint warn-t">{note}</p> : null}
    </div>
  );
}

function MessageLine({ item, text }: { item: PaymentMessage; text?: string | null }) {
  const t = useT();
  return <p className="muted small" data-testid="pay-info-cipher"><AccountLabel id={item.payer} />: {text || `${t('加密收款信息', 'Encrypted payment details')} ${item.cipher.slice(0, 8)}…`}</p>;
}

export { proposalDeadline };
