/**
 * 第二到第四阶段的操作构造：申诉、裁决、未付款、展示保证金退回和扣除、托管权限交接。
 * 只构造操作，不签名。不包含自动签名程序。
 */
import type { OrderView } from './machine';
import { ACCOUNT_RE, BTS_ASSET, CATALOG, COMMITTEE_ACCOUNT, CUSTOM_OP_ID, DEFAULT_LIMITS, TRX_RE, USD_ASSET, type ArbiterListRecord, type ArbRulesRecord, type ParamsRecord, type SplitLine } from './protocol';
import { encodeEventData, encodeStorageData, encodeStorageRecord } from './storage';
import { ESCROW_CATALOG, chainStamp, handoffUpdate, proposalDeadline, type ExtraRefund, type FlowOp } from './flow';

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

export function depositSlashProposal(platform: string, deposit: string, to: string, amount: string, now: number): FlowOp {
  return ['proposal_create', {
    fee_paying_account: platform,
    expiration_time: chainStamp(proposalDeadline(now)),
    proposed_ops: [xfer(deposit, to, amount, BTS_ASSET)],
    extensions: [],
  }];
}

/** 扣除记录必须引用已经发生的转账。转账还没上链时不要写这条记录。 */
export function depositSlashOp(platform: string, merchant: string, deposit: string, amount: string, to: string, orderId: string, tx: string, now: number): FlowOp {
  if (!TRX_RE.test(tx) || /^0+$/.test(tx)) throw new Error('扣除记录要引用真实转账的 40 位交易 ID');
  return eventOp(platform, { p: 'cwp2p', v: 1, t: 'deposit_slash', merchant, deposit_account: deposit, amount, asset: BTS_ASSET, to, reason: orderId || 'fraud', tx, ts: now });
}

/** 委员会账户不能直接发交易。成员用自己的账户再套一层提案，里面替 1.2.0 批准原提案。审核期用链上默认下限。 */
export const COMMITTEE_REVIEW_SECS = 3600;

export function committeeWrap(member: string, targetProposal: string, now: number): FlowOp {
  const update: FlowOp = ['proposal_update', {
    fee_paying_account: COMMITTEE_ACCOUNT,
    proposal: targetProposal,
    active_approvals_to_add: [COMMITTEE_ACCOUNT],
    active_approvals_to_remove: [],
    owner_approvals_to_add: [],
    owner_approvals_to_remove: [],
    key_approvals_to_add: [],
    key_approvals_to_remove: [],
    extensions: [],
  }];
  return ['proposal_create', {
    fee_paying_account: member,
    expiration_time: chainStamp(proposalDeadline(now)),
    review_period_seconds: COMMITTEE_REVIEW_SECS,
    proposed_ops: [update],
    extensions: [],
  }];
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

export function compensatedSettle(proposer: string, order: OrderView, feeFrom: 'buyer' | 'seller' | null, feeAmount: string, now: number, extras: readonly ExtraRefund[] = [], archive: string | null = null): FlowOp {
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
  for (const extra of extras) ops.push(xfer(escrow, extra.to, extra.amount, extra.asset));
  const body = ops.length ? ops : [xfer(escrow, order.parties.user, order.order.bond, BTS_ASSET)];
  if (archive && ACCOUNT_RE.test(archive)) body.push(handoffUpdate(escrow, archive));
  return ['proposal_create', {
    fee_paying_account: proposer,
    expiration_time: chainStamp(proposalDeadline(now)),
    proposed_ops: body,
    extensions: [],
  }];
}

export function feeSplit(order: OrderView, feeFrom: 'buyer' | 'seller' | null, feeAmount: string): SplitLine[] {
  const lines: SplitLine[] = [{ to: 'buyer', amount: order.order.bond, asset: BTS_ASSET, kind: 'bond_return' }, { to: 'seller', amount: order.order.bond, asset: BTS_ASSET, kind: 'bond_return' }];
  if (BigInt(order.coinIn) > 0n) lines.push({ to: 'seller', amount: order.order.amount.amount, asset: USD_ASSET, kind: 'coin_return' });
  if (feeFrom && /^[1-9]\d*$/.test(feeAmount)) lines.push({ to: feeFrom === 'buyer' ? 'seller' : 'buyer', amount: feeAmount, asset: BTS_ASSET, kind: 'fee' });
  return lines;
}

/** 败诉方 500：250 给胜诉方，50 给实际签名的仲裁人，200 给基金会。胜诉方拿回自己的 500。交易币按 usdTo 给买币方或卖币方。链上费用从储备出，不从这 500 里扣。 */
export function rulingProposal(arbiter: string, order: OrderView, winner: 'buyer' | 'seller', foundation: string, now: number, usdTo: 'buyer' | 'seller' = 'seller', extras: readonly ExtraRefund[] = [], archive: string | null = null): FlowOp {
  const escrow = order.order.escrow;
  const bond = BigInt(order.order.bond);
  const winnerId = winner === 'buyer' ? order.parties.coinBuyer : order.parties.coinSeller;
  const ops: FlowOp[] = [
    xfer(escrow, winnerId, bond.toString(), BTS_ASSET),
    xfer(escrow, winnerId, (bond / 2n).toString(), BTS_ASSET),
    xfer(escrow, arbiter, (bond / 10n).toString(), BTS_ASSET),
    xfer(escrow, foundation, ((bond * 2n) / 5n).toString(), BTS_ASSET),
  ];
  if (BigInt(order.coinIn) > 0n) {
    const usdWho = usdTo === 'buyer' ? order.parties.coinBuyer : order.parties.coinSeller;
    ops.unshift(xfer(escrow, usdWho, order.order.amount.amount, USD_ASSET));
  }
  for (const extra of extras) ops.push(xfer(escrow, extra.to, extra.amount, extra.asset));
  if (archive && ACCOUNT_RE.test(archive)) ops.push(handoffUpdate(escrow, archive));
  return ['proposal_create', {
    fee_paying_account: arbiter,
    expiration_time: chainStamp(proposalDeadline(now)),
    proposed_ops: ops,
    extensions: [],
  }];
}

export function rulingSplit(arbiter: string, order: OrderView, winner: 'buyer' | 'seller', proposal: string, now: number, usdTo: 'buyer' | 'seller' | null = 'seller'): FlowOp {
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
  return eventOp(arbiter, { p: 'cwp2p', v: 1, t: 'ruling_split', o: order.id, proposal, winner, loser, usd_to: usdTo, split, ts: now });
}

export function resolvedOp(arbiter: string, orderId: string, winner: 'buyer' | 'seller', reason: string, now: number): FlowOp {
  return eventOp(arbiter, { p: 'cwp2p', v: 1, t: 'resolved', o: orderId, winner, by: arbiter, reason, ts: now });
}

export function nopayRefundProposal(seller: string, order: OrderView, now: number, archive: string | null = null): FlowOp {
  return compensatedSettle(seller, order, null, '0', now, [], archive);
}

export function nopayRefundEvent(seller: string, orderId: string, proposal: string, payer: string, now: number): FlowOp {
  return eventOp(seller, { p: 'cwp2p', v: 1, t: 'nopay_refund', o: orderId, proposal, payer, reason: 'nopay', ts: now });
}

export function isRulingTransfer(transfers: readonly { to: string; asset: string }[], arbiter: string, foundation: string): boolean {
  return transfers.some((item) => item.to === foundation && item.asset === BTS_ASSET) && transfers.some((item) => item.to === arbiter && item.asset === BTS_ASSET);
}

export function rulingLines(order: OrderView, winner: 'buyer' | 'seller', foundation: string, arbiter: string, usdTo: 'buyer' | 'seller' | null = 'seller'): string[] {
  const bond = BigInt(order.order.bond);
  const winnerId = winner === 'buyer' ? order.parties.coinBuyer : order.parties.coinSeller;
  const usdWho = usdTo === 'buyer' ? order.parties.coinBuyer : order.parties.coinSeller;
  const lines = BigInt(order.coinIn) > 0n ? [`${order.order.amount.amount} USD → ${usdWho}`] : [];
  return [
    ...lines,
    `${bond.toString()} BTS → ${winnerId}`,
    `${(bond / 2n).toString()} BTS → ${winnerId}`,
    `${(bond / 10n).toString()} BTS → ${arbiter}`,
    `${((bond * 2n) / 5n).toString()} BTS → ${foundation}`,
  ];
}

/** 分配交易的顺序：先转入链上费用和储备，再由托管账户支付账户更新，最后从托管池移除。登记账户签名。 */
export const ASSIGN_STEPS = ['transfer', 'account_update', 'custom'] as const;

export function assignEscrowTx(input: {
  registrar: string; escrow: string; buyer: string; seller: string; arbiter: string; backup?: string;
  accountUpdateFee: string; reserve: string;
}): FlowOp[] {
  const total = (BigInt(input.accountUpdateFee) + BigInt(input.reserve)).toString();
  return [
    ['transfer', { from: input.registrar, to: input.escrow, amount: { amount: total, asset_id: BTS_ASSET }, extensions: [] }],
    assignEscrowOp(input.escrow, input.buyer, input.seller, input.arbiter, input.backup),
    poolRemoveOp(input.registrar, [input.escrow]),
  ];
}

/** 未分配账户上的转入原路退回。先由登记账户补上转账的链上费用，再按净额退给原转出人。 */
export function refundUnassignedOps(registrar: string, escrow: string, rows: readonly ExtraRefund[], transferFee: string): FlowOp[] {
  const ops: FlowOp[] = [];
  if (rows.length && /^[1-9]\d*$/.test(transferFee)) {
    ops.push(['transfer', { from: registrar, to: escrow, amount: { amount: (BigInt(transferFee) * BigInt(rows.length)).toString(), asset_id: BTS_ASSET }, extensions: [] }]);
  }
  for (const row of rows) ops.push(['transfer', { from: escrow, to: row.to, amount: { amount: row.amount, asset_id: row.asset }, extensions: [] }]);
  return ops;
}

export const PUBLISH_KEY = 'current';

/** 重新发布时保留已有的基金会和平台账户。基金会为空时不发布。 */
export function paramsForPublish(current: ParamsRecord | null, input: { foundation: string; platform?: string; registrar?: string; rating?: string; archive?: string; reserve: string; now: number; signer?: string; clearRegistrar?: boolean; clearRating?: boolean; clearArchive?: boolean }): ParamsRecord | null {
  if (!ACCOUNT_RE.test(input.foundation)) return null;
  const reserve = /^[1-9]\d*$/.test(input.reserve) ? input.reserve : DEFAULT_RESERVE;
  const platform = input.platform && ACCOUNT_RE.test(input.platform) ? input.platform : current?.platform && ACCOUNT_RE.test(current.platform) ? current.platform : input.signer && ACCOUNT_RE.test(input.signer) ? input.signer : '';
  const registrar = input.clearRegistrar ? '' : input.registrar && ACCOUNT_RE.test(input.registrar) ? input.registrar : current?.registrar ?? '';
  const rating = input.clearRating ? '' : input.rating && ACCOUNT_RE.test(input.rating) ? input.rating : current?.rating_publisher ?? '';
  const archive = input.clearArchive ? '' : input.archive && ACCOUNT_RE.test(input.archive) ? input.archive : current?.archive ?? '';
  return {
    p: 'cwp2p', v: 1, t: 'params',
    accept_secs: current?.accept_secs ?? DEFAULT_LIMITS.acceptSecs,
    transfer_secs: current?.transfer_secs ?? DEFAULT_LIMITS.transferSecs,
    pay_secs: current?.pay_secs ?? DEFAULT_LIMITS.paySecs,
    release_secs: current?.release_secs ?? DEFAULT_LIMITS.releaseSecs,
    settle_secs: current?.settle_secs ?? DEFAULT_LIMITS.settleSecs,
    statement_secs: current?.statement_secs ?? DEFAULT_LIMITS.statementSecs,
    arb_secs: current?.arb_secs ?? DEFAULT_LIMITS.arbSecs,
    bond: current?.bond ?? '50000000',
    bond_asset: current?.bond_asset ?? BTS_ASSET,
    display_deposit: current?.display_deposit ?? '1000000000',
    display_deposit_asset: current?.display_deposit_asset ?? BTS_ASSET,
    display_refund_secs: current?.display_refund_secs ?? 2419200,
    max_order: current?.max_order ?? '50000000',
    max_order_asset: current?.max_order_asset ?? USD_ASSET,
    fiat: 'CNY',
    asset: current?.asset ?? USD_ASSET,
    pay: current?.pay?.length ? current.pay : ['alipay', 'wechat', 'bank'],
    ts: input.now,
    foundation: input.foundation,
    ...(platform ? { platform } : {}),
    ...(registrar ? { registrar } : {}),
    ...(rating ? { rating_publisher: rating } : {}),
    ...(archive ? { archive } : {}),
    escrow_reserve: reserve,
  };
}

const DEFAULT_RESERVE = '350000';

export function paramsPublishOp(platform: string, record: ParamsRecord): FlowOp {
  return storagePublish(platform, CATALOG.params, record);
}

export function arbiterListPublishOp(platform: string, record: ArbiterListRecord): FlowOp {
  return storagePublish(platform, CATALOG.arbiters, record);
}

export function rulesPublishOp(platform: string, record: ArbRulesRecord): FlowOp {
  return storagePublish(platform, CATALOG.rules, record);
}

function storagePublish(platform: string, catalog: string, record: ParamsRecord | ArbiterListRecord | ArbRulesRecord): FlowOp {
  return ['custom', { payer: platform, required_auths: [platform], id: CUSTOM_OP_ID, data: encodeStorageRecord(catalog, PUBLISH_KEY, record) }];
}

/** 登记账户才能给托管池签名。平台账户登录时只读。 */
export function escrowDeskCanSign(me: string | null, registrar: string | null): boolean {
  return !!me && !!registrar && me === registrar;
}

/** 去掉空白和重复。非法账户号直接拒绝。 */
export function poolAccountIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id) continue;
    if (!ACCOUNT_RE.test(id)) throw new Error(`账户号无效: ${id}`);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  if (!out.length) throw new Error('至少填写一个账户号');
  return out;
}

function poolStorageOp(registrar: string, ids: readonly string[], remove: boolean): FlowOp {
  if (!ACCOUNT_RE.test(registrar)) throw new Error('登记账户无效');
  const unique = poolAccountIds(ids);
  const values: Record<string, string | null> = {};
  for (const id of unique) values[id] = remove ? null : JSON.stringify(id);
  return ['custom', {
    payer: registrar,
    required_auths: [registrar],
    id: CUSTOM_OP_ID,
    data: encodeStorageData(ESCROW_CATALOG, values, remove),
  }];
}

/** 每个托管账户一条。键是账户号，值是 JSON.stringify(账户号)。 */
export function poolWriteOp(registrar: string, ids: readonly string[]): FlowOp {
  return poolStorageOp(registrar, ids, false);
}

/** 从登记账户名下的托管池删掉这些键。value 为空。 */
export function poolRemoveOp(registrar: string, ids: readonly string[]): FlowOp {
  return poolStorageOp(registrar, ids, true);
}

/** 登记账户签名创建托管账户。名字带数字。创建后 owner 和 active 只由登记账户持有，分配时再改成最终多签。 */
export function escrowCreateOp(registrar: string, name: string, memoKey: string): FlowOp {
  const auth = { weight_threshold: 1, account_auths: [[registrar, 1]] as [string, number][], key_auths: [] as [string, number][], address_auths: [] as [string, number][] };
  return ['account_create', {
    registrar,
    referrer: registrar,
    referrer_percent: 0,
    name,
    owner: auth,
    active: auth,
    options: { memo_key: memoKey, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: [], extensions: [] },
    extensions: {},
  }];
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
