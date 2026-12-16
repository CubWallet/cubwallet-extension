/**
 * 第二到第四阶段的操作构造：申诉、裁决、未付款、展示保证金退回和扣除、托管权限交接。
 * 只构造操作，不签名。不包含自动签名程序。
 */
import type { OrderView } from './machine';
import { BTS_ASSET, CUSTOM_OP_ID, USD_ASSET, type SplitLine } from './protocol';
import { encodeEventData } from './storage';
import { chainStamp, proposalDeadline, type FlowOp } from './flow';

const DAY = 24 * 60 * 60;

export function eventOp(payer: string, record: Parameters<typeof encodeEventData>[0]): FlowOp {
  return ['custom', { payer, required_auths: [payer], id: CUSTOM_OP_ID, data: encodeEventData(record) }];
}

export function disputeOp(who: string, orderId: string, reason: string, now: number): FlowOp {
  return eventOp(who, { p: 'cwp2p', v: 1, t: 'dispute', o: orderId, reason, ts: now });
}

export function settleRejectOp(who: string, orderId: string, proposal: string, now: number): FlowOp {
  return eventOp(who, { p: 'cwp2p', v: 1, t: 'settle_reject', o: orderId, proposal, reason: 'disagree', ts: now });
}

export function escalateOp(who: string, orderId: string, fromArbiter: string, toArbiter: string, now: number): FlowOp {
  return eventOp(who, { p: 'cwp2p', v: 1, t: 'dispute_escalate', o: orderId, from_arbiter: fromArbiter, to_arbiter: toArbiter, reason: 'arb_timeout', ts: now });
}

export function nopayClaimOp(seller: string, orderId: string, payer: string, deadlineBlock: number, now: number): FlowOp {
  return eventOp(seller, { p: 'cwp2p', v: 1, t: 'nopay_claim', o: orderId, payer, deadline_block: deadlineBlock, ts: now });
}

export function delistAllOp(merchant: string, deposit: string, now: number): FlowOp {
  return eventOp(merchant, { p: 'cwp2p', v: 1, t: 'delist_all', merchant, deposit_account: deposit, ts: now });
}

export function depositSlashOp(platform: string, merchant: string, deposit: string, amount: string, to: string, orderId: string, now: number): FlowOp {
  return eventOp(platform, { p: 'cwp2p', v: 1, t: 'deposit_slash', merchant, deposit_account: deposit, amount, asset: BTS_ASSET, to, reason: orderId || 'fraud', tx: '0'.repeat(40), ts: now });
}

/** 展示保证金 28 天定时退回。到期取下架时刻加 28 天，审查期略短于这段时间。 */
export function depositRefundProposal(merchant: string, deposit: string, amount: string, now: number): FlowOp {
  const end = now + 28 * DAY;
  return ['proposal_create', {
    fee_paying_account: merchant,
    expiration_time: chainStamp(end),
    proposed_ops: [['transfer', { from: deposit, to: merchant, amount: { amount, asset_id: BTS_ASSET }, extensions: [] }]],
    review_period_seconds: 28 * DAY - 3600,
    extensions: [],
  }];
}

export function compensatedSettle(proposer: string, order: OrderView, feeFrom: 'buyer' | 'seller' | null, feeAmount: string, now: number): FlowOp {
  const escrow = order.order.escrow;
  const bond = BigInt(order.order.bond);
  const fee = feeFrom && /^[1-9]\d*$/.test(feeAmount) ? BigInt(feeAmount) : 0n;
  const ops: FlowOp[] = [];
  if (BigInt(order.coinIn) > 0n) ops.push(xfer(escrow, order.parties.coinSeller, order.order.amount.amount, USD_ASSET));
  const buyerBond = bond;
  const sellerBond = bond;
  const buyerOut = feeFrom === 'buyer' ? buyerBond - fee : buyerBond;
  const sellerOut = feeFrom === 'seller' ? sellerBond - fee : sellerBond;
  if (buyerOut > 0n) ops.push(xfer(escrow, order.parties.coinBuyer, buyerOut.toString(), BTS_ASSET));
  if (sellerOut > 0n) ops.push(xfer(escrow, order.parties.coinSeller, sellerOut.toString(), BTS_ASSET));
  if (fee > 0n && feeFrom) ops.push(xfer(escrow, feeFrom === 'buyer' ? order.parties.coinSeller : order.parties.coinBuyer, fee.toString(), BTS_ASSET));
  return ['proposal_create', {
    fee_paying_account: proposer,
    expiration_time: chainStamp(proposalDeadline(now)),
    proposed_ops: ops.length ? ops : [xfer(escrow, order.parties.user, order.order.bond, BTS_ASSET)],
    extensions: [],
  }];
}

export function feeSplit(order: OrderView, feeFrom: 'buyer' | 'seller' | null, feeAmount: string): SplitLine[] {
  const lines: SplitLine[] = [{ to: 'buyer', amount: order.order.bond, asset: BTS_ASSET, kind: 'bond_return' }, { to: 'seller', amount: order.order.bond, asset: BTS_ASSET, kind: 'bond_return' }];
  if (BigInt(order.coinIn) > 0n) lines.push({ to: 'seller', amount: order.order.amount.amount, asset: USD_ASSET, kind: 'coin_return' });
  if (feeFrom && /^[1-9]\d*$/.test(feeAmount)) lines.push({ to: feeFrom === 'buyer' ? 'seller' : 'buyer', amount: feeAmount, asset: BTS_ASSET, kind: 'fee' });
  return lines;
}

/** 败诉方 500：250 给胜诉方，50 给仲裁人，200 给基金会。胜诉方拿回自己的 500。交易币退给卖币方。 */
export function rulingProposal(arbiter: string, order: OrderView, winner: 'buyer' | 'seller', foundation: string, now: number): FlowOp {
  const escrow = order.order.escrow;
  const bond = BigInt(order.order.bond);
  const winnerId = winner === 'buyer' ? order.parties.coinBuyer : order.parties.coinSeller;
  const loserId = winner === 'buyer' ? order.parties.coinSeller : order.parties.coinBuyer;
  const ops: FlowOp[] = [
    xfer(escrow, winnerId, bond.toString(), BTS_ASSET),
    xfer(escrow, winnerId, (bond / 2n).toString(), BTS_ASSET),
    xfer(escrow, arbiter, (bond / 10n).toString(), BTS_ASSET),
    xfer(escrow, foundation, ((bond * 2n) / 5n).toString(), BTS_ASSET),
  ];
  if (BigInt(order.coinIn) > 0n) ops.unshift(xfer(escrow, order.parties.coinSeller, order.order.amount.amount, USD_ASSET));
  return ['proposal_create', {
    fee_paying_account: arbiter,
    expiration_time: chainStamp(proposalDeadline(now)),
    proposed_ops: ops,
    extensions: [],
  }];
}

export function rulingSplit(arbiter: string, order: OrderView, winner: 'buyer' | 'seller', proposal: string, now: number): FlowOp {
  const bond = order.order.bond;
  const half = (BigInt(bond) / 2n).toString();
  const tenth = (BigInt(bond) / 10n).toString();
  const rest = ((BigInt(bond) * 2n) / 5n).toString();
  const loser = winner === 'buyer' ? 'seller' : 'buyer';
  const split: SplitLine[] = [
    { to: winner, amount: bond, asset: BTS_ASSET, kind: 'bond_return' },
    { to: winner, amount: half, asset: BTS_ASSET, kind: 'loser_to_winner' },
    { to: 'arbiter', amount: tenth, asset: BTS_ASSET, kind: 'loser_to_arbiter' },
    { to: 'foundation', amount: rest, asset: BTS_ASSET, kind: 'loser_to_foundation' },
  ];
  return eventOp(arbiter, { p: 'cwp2p', v: 1, t: 'ruling_split', o: order.id, proposal, winner, loser, split, ts: now });
}

export function assignEscrowOp(escrow: string, buyer: string, seller: string, arbiter: string, backup?: string): FlowOp {
  const account_auths: [string, number][] = [[buyer, 2], [seller, 2], [arbiter, 1]];
  if (backup) account_auths.push([backup, 1]);
  const auth = { weight_threshold: 3, account_auths, key_auths: [] as [string, number][], address_auths: [] as [string, number][] };
  return ['account_update', { account: escrow, owner: auth, active: auth, extensions: [] }];
}

function xfer(from: string, to: string, amount: string, asset: string): FlowOp {
  return ['transfer', { from, to, amount: { amount, asset_id: asset }, extensions: [] }];
}
