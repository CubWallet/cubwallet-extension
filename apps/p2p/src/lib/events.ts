/**
 * 链上事件校验。
 *
 * 签名账户取手续费支付账户与 required_auths 的并集。主网上大量 custom_operation
 * 把 required_auths 留空，只由 payer 签名；如果只看 required_auths，这些事件会被全部丢掉。
 * 并集里每一个账户都必须是该事件允许的角色，多出来的账户视为冒充，整条忽略。
 *
 * 时限用区块时间，不用本机时间。同一条链上操作只计一次。
 */
import {
  ACCOUNT_RE, BTS_ASSET, COMMITTEE_ACCOUNT, USD_ASSET,
  adAccount, adHash, deriveParties, signersOf,
  type AdRecord, type Limits, type OrderRecord, type Parties, type P2pRecord, type SplitLine,
} from './protocol';

/** 这些结束状态表示保证金已经按结果处理完，托管账户不再被这笔订单占用。 */
export const BOND_SETTLED_STATES = ['done', 'settled', 'ruled', 'nopay_dispute', 'nopay_refund'] as const;

export type OrderState =
  | 'unfunded' | 'ordered' | 'accepted' | 'locked' | 'paid' | 'negotiating'
  | 'done' | 'settled' | 'ruled' | 'expired' | 'nopay' | 'nopay_claim' | 'nopay_dispute' | 'nopay_refund';

export interface ChainCustom {
  type: 'custom';
  payer: string;
  requiredAuths: string[];
  data: unknown;
}
export interface ChainTransfer {
  type: 'transfer';
  from: string;
  to: string;
  amount: string;
  asset: string;
}
export interface ChainOp {
  blockNum: number;
  trxInBlock: number;
  opInTrx: number;
  blockTime: number;
  trxId?: string;
  /** 没有交易 ID 时的原因。absent：来源没给；virtual：虚拟操作，不是用户提交的交易。 */
  trxMissing?: 'absent' | 'virtual';
  op: ChainCustom | ChainTransfer;
}

export interface OrderLive {
  id: string;
  parties: Parties;
  order: OrderRecord;
  state: OrderState;
  terminal: boolean;
  orderTime: number;
  acceptTime: number | null;
  lockTime: number | null;
  paidTime: number | null;
  disputeTime: number | null;
  resolvedTime: number | null;
  resolvedWinner: 'buyer' | 'seller' | null;
  resolvedReason: string | null;
  usdTo: 'buyer' | 'seller' | null;
  rulingArbiter: string | null;
  settleFeeFrom: 'buyer' | 'seller' | null;
  settleFeeAmount: string | null;
  escalated: boolean;
  offerOpen: boolean;
  offerBy: string | null;
  settleStarted: number | null;
  statements: { buyer: boolean; seller: boolean };
  bond: bigint;
  paid: boolean;
  disputeOpen: boolean;
  acceptSecs: number;
  transferSecs: number;
  paySecs: number;
  releaseSecs: number;
  settleSecs: number;
  statementSecs: number;
  arbSecs: number;
  offerProposal: string | null;
  blockNum: number;
  trxInBlock: number;
  opInTrx: number;
  /** 订单第一次变成终态时的链上位置。这之后的转入是迟到转入。 */
  ended?: { blockNum: number; trxInBlock: number; opInTrx: number };
  /** 按时间过期时的截止时刻。这之后的转入是迟到转入。 */
  endedTime?: number;
}

export type ClassifyResult = { ok: true; record: P2pRecord } | { ok: false; reason: string };

export function opKey(op: ChainOp): string {
  return `${op.blockNum}:${op.trxInBlock}:${op.opInTrx}`;
}

export function later(a: ChainOp, b: ChainOp): number {
  return a.blockNum - b.blockNum || a.trxInBlock - b.trxInBlock || a.opInTrx - b.opInTrx;
}

/** 事件是否晚于起始时间加时限。等于截止时间仍然有效。 */
export function isLate(blockTime: number, start: number, secs: number): boolean {
  return blockTime > start + secs;
}

export function allowedOrderSigners(record: P2pRecord, live: OrderLive): string[] | null {
  const { parties } = live;
  const buyer = parties.coinBuyer;
  const seller = parties.coinSeller;
  const both = [buyer, seller];
  switch (record.t) {
    case 'accept':
    case 'decline':
      return [parties.merchant];
    case 'escrow_in':
      return [parties.coinSeller];
    case 'paid':
      return [parties.fiatPayer];
    case 'nopay_claim':
    case 'nopay_refund':
      return [parties.coinSeller];
    case 'settle_offer':
    case 'settle_reject':
    case 'dispute':
    case 'dispute_escalate':
    case 'msg':
      return both;
    case 'statement':
      return [record.role === 'buyer' ? buyer : seller];
    case 'chat_key':
      return both;
    case 'bond':
      return [record.role === 'user' ? parties.user : parties.merchant];
    case 'resolved':
    case 'ruling_split':
      if (live.escalated && live.order.backup_arbiter) return [live.order.arbiter, live.order.backup_arbiter];
      return [live.order.arbiter];
    default:
      return null;
  }
}

export function classifyOrderEvent(op: ChainOp, record: P2pRecord, live: OrderLive | null, seen: Set<string>): ClassifyResult {
  if (!Number.isSafeInteger(op.blockTime) || op.blockTime < 0) return { ok: false, reason: 'bad_time' };
  const key = opKey(op);
  if (seen.has(key)) return { ok: false, reason: 'duplicate' };
  if (op.op.type !== 'custom') return { ok: false, reason: 'not_custom' };
  const signers = signersOf(op.op.payer, op.op.requiredAuths);
  if (signers.some((id) => !ACCOUNT_RE.test(id))) return { ok: false, reason: 'bad_signer' };

  if (record.t === 'cancel') return { ok: false, reason: 'retired' };
  if (!live) {
    if (record.t === 'order') return classifyNewOrder(signers);
    return { ok: false, reason: 'unknown_order' };
  }
  if ('o' in record && record.o !== live.id) return { ok: false, reason: 'unknown_order' };
  if (live.terminal) return { ok: false, reason: 'after_terminal' };

  const allowed = allowedOrderSigners(record, live);
  if (!allowed) return { ok: false, reason: 'wrong_type' };
  if (!signers.length || signers.some((id) => !allowed.includes(id))) return { ok: false, reason: 'bad_signer' };

  const stateReason = stateAllows(record, live, op.blockTime, signers);
  if (stateReason) return { ok: false, reason: stateReason };
  return { ok: true, record };
}

function classifyNewOrder(signers: string[]): ClassifyResult {
  if (signers.length !== 1) return { ok: false, reason: 'bad_signer' };
  return { ok: false, reason: 'use_create' };
}

function stateAllows(record: P2pRecord, live: OrderLive, time: number, signers: string[]): string | null {
  const late = (start: number | null, secs: number) => start == null || isLate(time, start, secs);
  switch (record.t) {
    case 'accept':
    case 'decline':
      if (live.state !== 'ordered') return 'wrong_state';
      if (record.t === 'accept' && record.escrow !== live.order.escrow) return 'escrow_mismatch';
      if (late(live.orderTime, live.acceptSecs)) return 'late';
      return null;
    case 'escrow_in':
      if (live.state !== 'accepted' && live.state !== 'locked') return 'wrong_state';
      if (record.escrow !== live.order.escrow) return 'escrow_mismatch';
      if (live.acceptTime == null || isLate(time, live.acceptTime, live.transferSecs)) return 'late';
      return null;
    case 'paid':
      if (live.state !== 'locked') return 'wrong_state';
      if (live.lockTime == null || isLate(time, live.lockTime, live.paySecs)) return 'late';
      return null;
    case 'settle_offer':
      if (live.state !== 'accepted' && live.state !== 'locked' && live.state !== 'paid' && live.state !== 'negotiating') return 'wrong_state';
      if (live.settleStarted != null && isLate(time, live.settleStarted, live.settleSecs)) return 'late';
      return null;
    case 'settle_reject':
      if (live.state !== 'negotiating' || !live.offerOpen) return 'wrong_state';
      if (live.offerBy && signers.includes(live.offerBy) && signers.length === 1) return 'bad_signer';
      if (record.proposal !== live.offerProposal) return 'wrong_state';
      if (live.settleStarted != null && isLate(time, live.settleStarted, live.settleSecs)) return 'late';
      return null;
    case 'nopay_claim':
    case 'nopay_refund':
      if (live.paid || live.paidTime != null) return 'wrong_state';
      if (live.lockTime == null) return 'wrong_state';
      if (!isLate(time, live.lockTime, live.paySecs)) return 'wrong_state';
      if (live.state !== 'locked' && live.state !== 'nopay' && live.state !== 'negotiating') return 'wrong_state';
      if (record.t === 'nopay_claim' && record.payer !== live.parties.fiatPayer) return 'bad_signer';
      if (record.t === 'nopay_refund' && record.payer !== live.parties.fiatPayer) return 'bad_signer';
      return null;
    case 'dispute':
      if (live.disputeOpen) return 'wrong_state';
      if (live.state === 'ordered' || live.state === 'unfunded' || live.state === 'expired') return 'wrong_state';
      if (live.state === 'negotiating') {
        const rejectedOrLate = !live.offerOpen || (live.settleStarted != null && isLate(time, live.settleStarted, live.settleSecs));
        if (!rejectedOrLate) return 'wrong_state';
      }
      return null;
    case 'dispute_escalate':
      if (!live.disputeOpen || live.disputeTime == null) return 'wrong_state';
      if (!live.order.backup_arbiter || record.to_arbiter !== live.order.backup_arbiter) return 'wrong_state';
      if (record.from_arbiter !== live.order.arbiter) return 'wrong_state';
      if (!isLate(time, live.disputeTime, live.arbSecs)) return 'early';
      return null;
    case 'statement': {
      if (!live.disputeOpen || live.disputeTime == null) return 'wrong_state';
      if (isLate(time, live.disputeTime, live.statementSecs)) return 'late';
      const role = record.role;
      if (live.statements[role]) return 'duplicate';
      const expect = role === 'buyer' ? live.parties.coinBuyer : live.parties.coinSeller;
      if (!signers.includes(expect)) return 'bad_signer';
      if (record.to !== (live.escalated && live.order.backup_arbiter ? live.order.backup_arbiter : live.order.arbiter) && record.to !== live.order.arbiter) {
        return 'wrong_state';
      }
      return null;
    }
    case 'resolved':
    case 'ruling_split':
      if (!live.disputeOpen) return 'wrong_state';
      if (live.order.backup_arbiter && signers.includes(live.order.backup_arbiter) && live.order.backup_arbiter !== live.order.arbiter) {
        if (!live.escalated || live.disputeTime == null || !isLate(time, live.disputeTime, live.arbSecs)) return 'early';
      }
      if (record.t === 'resolved' && record.by !== signers[0]) return 'bad_signer';
      if (!live.escalated && signers.some((id) => id !== live.order.arbiter)) return 'bad_signer';
      if (live.escalated && live.order.backup_arbiter && signers.some((id) => id !== live.order.arbiter && id !== live.order.backup_arbiter)) return 'bad_signer';
      if (record.t === 'ruling_split' && !rulingMatchesBond(record.split, live.bond)) return 'bad_split';
      if (record.t === 'resolved' && record.winner !== 'buyer' && record.winner !== 'seller') return 'wrong_state';
      return null;
    case 'bond':
      if (record.asset !== BTS_ASSET) return 'wrong_state';
      return null;
    case 'chat_key':
      if (live.disputeOpen && record.to !== live.order.arbiter && record.to !== live.order.backup_arbiter) return 'wrong_state';
      if (!live.disputeOpen && record.to !== counterparty(live, signers[0]!)) return 'wrong_state';
      return null;
    case 'msg':
      if (live.disputeOpen) return 'wrong_state';
      return null;
    default:
      return 'wrong_type';
  }
}

function counterparty(live: OrderLive, signer: string): string | null {
  if (signer === live.parties.user) return live.parties.merchant;
  if (signer === live.parties.merchant) return live.parties.user;
  return null;
}

export function rulingMatchesBond(split: SplitLine[], bond: bigint): boolean {
  if (bond <= 0n || bond % 10n !== 0n) return false;
  const want: Record<string, bigint> = {
    bond_return: bond,
    loser_to_winner: bond / 2n,
    loser_to_arbiter: bond / 10n,
    loser_to_foundation: (bond * 2n) / 5n,
  };
  const got = new Map<string, bigint>();
  for (const line of split) {
    if (line.asset !== BTS_ASSET) return false;
    got.set(line.kind, (got.get(line.kind) ?? 0n) + BigInt(line.amount));
  }
  for (const [kind, amount] of Object.entries(want)) {
    if (got.get(kind) !== amount) return false;
  }
  return true;
}

export function windowsFor(ad: AdRecord | undefined, limits: Limits) {
  return {
    acceptSecs: ad?.accept_secs ?? limits.acceptSecs,
    transferSecs: ad?.transfer_secs ?? limits.transferSecs,
    paySecs: ad?.pay_secs ?? limits.paySecs,
    releaseSecs: limits.releaseSecs,
    settleSecs: limits.settleSecs,
    statementSecs: limits.statementSecs,
    arbSecs: ad?.arb_secs ?? limits.arbSecs,
  };
}

export function orderMatchesAd(order: OrderRecord, ad: AdRecord, parties: Parties): string | null {
  if (adHash(ad) !== order.ad_hash) return 'ad_mismatch';
  if (ad.price !== order.price || ad.asset !== order.amount.asset_id || ad.fiat !== order.fiat) return 'ad_mismatch';
  if (!ad.pay.includes(order.pay_method)) return 'ad_mismatch';
  const qty = BigInt(order.amount.amount);
  if (qty < BigInt(ad.min) || qty > BigInt(ad.max)) return 'ad_mismatch';
  if (order.bond !== ad.bond.amount || order.bond_asset !== ad.bond.asset) return 'ad_mismatch';
  if (order.arb_rules_ver !== ad.arb_rules_ver || order.arb_rules_hash !== ad.arb_rules_hash) return 'ad_mismatch';
  const choice = ad.arbiters.find((item) => item.arbiter === order.arbiter);
  if (!choice) return 'ad_mismatch';
  const backup = choice.backup_arbiter;
  if ((backup ?? undefined) !== (order.backup_arbiter ?? undefined)) return 'ad_mismatch';
  if (order.arbiter === parties.user || order.arbiter === parties.merchant) return 'bad_signer';
  if (order.backup_arbiter && (order.backup_arbiter === parties.user || order.backup_arbiter === parties.merchant)) return 'bad_signer';
  if (parties.side === 'sell' && ad.side !== 'sell') return 'ad_mismatch';
  if (parties.side === 'buy' && ad.side !== 'buy') return 'ad_mismatch';
  if (adAccount(order.ad) !== parties.merchant) return 'ad_mismatch';
  return null;
}

/** 全局记录只认平台账户，评级只认评级发布账户。登记账户没有任何全局记录权限。 */
export function globalSignerOk(record: P2pRecord, signers: string[], platform: string | null, ratingPublisher: string | null, archive: string | null = null): boolean {
  if (archive && signers.length > 0 && signers.every((signer) => signer === archive)) return false;
  const only = (id: string | null) => !!id && signers.length > 0 && signers.every((s) => s === id);
  switch (record.t) {
    case 'deposit':
    case 'delist_all':
    case 'deposit_refund_request':
    case 'deposit_refund':
      return only(record.merchant);
    case 'deposit_slash':
      return only(platform);
    case 'arbiter_rating':
      return only(ratingPublisher);
    case 'params':
    case 'arb_rules':
    case 'arbiter_list':
      return only(platform);
    default:
      return false;
  }
}

export function committeeOk(record: P2pRecord): boolean {
  return record.t !== 'deposit' || record.committee === COMMITTEE_ACCOUNT;
}

export { USD_ASSET, deriveParties };
