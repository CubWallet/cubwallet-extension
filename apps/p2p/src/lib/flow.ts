/**
 * 用户下单和商家处理订单要交给 CubWallet 签名的操作。
 * 这里只构造操作，不签名、不广播。
 * 托管账户由登记账户创建并写入托管池。分配后变成买卖双方和仲裁人的多签。
 * 已分配订单的结束提案，最后一条把 owner 和 active 交给存档账户单独控制。
 * 还没分配、仍由登记账户单独控制的退回不带这次权限变更。
 * 存档账户没配置时不改用登记账户或平台账户。网页不创建账户。
 * 用户保证金转账和订单记录放在同一笔交易里，签名程序按这个顺序核对保证金到账。
 */
import type { OrderView } from './machine';
import {
  ACCOUNT_RE, BTS_ASSET, CATALOG, CUSTOM_OP_ID, USD_ASSET, adHash, decodeRecord, fiatCents, formatFiat,
  type AdRecord, type Limits, type OrderRecord, type PayMethod, type SplitLine,
} from './protocol';
import { encodeEventData, encodeStorageData, encodeStorageRecord } from './storage';

export const ESCROW_CATALOG = 'cwp2p.pool.v1';
export type FlowOp = [string, Record<string, unknown>];

export interface AuthorityView {
  weight_threshold: number;
  account_auths: [string, number][];
  key_auths?: unknown[];
  address_auths?: unknown[];
}

/** 目录里的一条记录：值是账户数组或 {accounts}，也可以是它们的 JSON 字符串。键本身是账户号时，也算一个托管账户。 */
export function parseEscrowPool(value: unknown, key?: string): string[] {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { accounts?: unknown }).accounts) ? (raw as { accounts: unknown[] }).accounts : [];
  const ids = list.filter((id): id is string => typeof id === 'string' && ACCOUNT_RE.test(id));
  if (!ids.length && key && ACCOUNT_RE.test(key)) ids.push(key);
  return ids;
}

/**
 * 结束提案最后一步：只改 owner 和 active，交给存档账户单独控制。
 * 不写 new_options，备注公钥、投票和其它选项保持原样。费用由托管账户从储备里付。
 */
export function handoffUpdate(escrow: string, archive: string): FlowOp {
  const auth = { weight_threshold: 1, account_auths: [[archive, 1]] as [string, number][], key_auths: [] as [string, number][], address_auths: [] as [string, number][] };
  return ['account_update', { account: escrow, owner: auth, active: auth, extensions: [] }];
}

export function withHandoff(ops: FlowOp[], escrow: string, archive: string | null): FlowOp[] {
  if (!archive || !ACCOUNT_RE.test(archive)) return ops;
  return [...ops, handoffUpdate(escrow, archive)];
}

export interface AuthorityUpdate { account: string; owner: AuthorityView | null; active: AuthorityView | null; changesOptions: boolean }

export function updatesOf(ops: readonly unknown[]): AuthorityUpdate[] {
  const out: AuthorityUpdate[] = [];
  for (const item of ops) {
    const pair = Array.isArray(item) && item.length === 2 && item[1] && typeof item[1] === 'object' && !Array.isArray(item[1]) && 'op' in (item[1] as object)
      ? (item[1] as { op?: unknown }).op
      : item;
    if (!Array.isArray(pair) || pair.length < 2) continue;
    if (pair[0] !== 'account_update' && pair[0] !== 6) continue;
    const body = pair[1] as { account?: unknown; owner?: unknown; active?: unknown; new_options?: unknown };
    if (typeof body?.account !== 'string') continue;
    out.push({ account: body.account, owner: asAuthority(body.owner), active: asAuthority(body.active), changesOptions: body.new_options != null });
  }
  return out;
}

function asAuthority(raw: unknown): AuthorityView | null {
  if (!raw || typeof raw !== 'object') return null;
  const auth = raw as { weight_threshold?: unknown; account_auths?: unknown; key_auths?: unknown; address_auths?: unknown };
  if (typeof auth.weight_threshold !== 'number' || !Array.isArray(auth.account_auths)) return null;
  const accounts = auth.account_auths.filter((row): row is [string, number] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'number');
  const keys = Array.isArray(auth.key_auths) ? auth.key_auths.filter((row): row is [string, number] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'number') : [];
  const addresses = Array.isArray(auth.address_auths) ? auth.address_auths.filter((row): row is [string, number] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'number') : [];
  return { weight_threshold: auth.weight_threshold, account_auths: accounts, key_auths: keys, address_auths: addresses };
}

export type Handoff = 'ok' | 'missing' | 'wrong';

/** 结束提案的最后一条必须是交给存档账户单独控制，而且不改备注公钥等其它字段。没有这条时是 missing。 */
export function handoffOf(updates: readonly AuthorityUpdate[], escrow: string, archive: string | null, ops?: readonly unknown[]): Handoff {
  if (!updates.length) return 'missing';
  if (ops && !lastIsAccountUpdate(ops)) return 'wrong';
  if (!archive || updates.length !== 1) return 'wrong';
  const update = updates[0]!;
  if (update.account !== escrow || update.changesOptions) return 'wrong';
  if (!platformStillControls(update.owner, archive) || !platformStillControls(update.active, archive)) return 'wrong';
  return 'ok';
}

function lastIsAccountUpdate(ops: readonly unknown[]): boolean {
  const last = ops[ops.length - 1];
  const pair = Array.isArray(last) && last.length === 2 && last[1] && typeof last[1] === 'object' && !Array.isArray(last[1]) && 'op' in (last[1] as object)
    ? (last[1] as { op?: unknown }).op
    : last;
  return Array.isArray(pair) && (pair[0] === 'account_update' || pair[0] === 6);
}

/**
 * 已分配的结束提案必须移交存档账户。
 * 仍由登记账户控制时，只有不带移交的退保证金可以批准。
 * 登记账户没配置、或权限还没读到时，能从订单状态确定已分配的，仍按移交规则判断。
 * 只有退保证金在两种情况都分不清时先不批准。其它结束提案不受这条例外影响。
 */
export function endingCanApprove(hand: Handoff, registrarControls: boolean | null, kind: 'release' | 'cancel' | 'bond_refund' | 'ruling' = 'release', assigned = false): boolean {
  if (registrarControls === true) return kind === 'bond_refund' && hand === 'missing';
  if (kind === 'bond_refund' && registrarControls == null && !assigned) return false;
  return hand === 'ok';
}

export type EscrowControl = 'registrar' | 'assigned' | 'unread' | 'unconfigured';

/** 已进入接受及之后的状态，就可以确定托管账户分配过。仅过期还看不出。 */
export function assignedByState(state: OrderView['state']): boolean {
  return state !== 'unfunded' && state !== 'ordered' && state !== 'expired';
}

/**
 * 登记账户未配置，和权限还没读到，是两件事。
 * 权限已读到并且是多签，或已经归存档账户，就不是仍由登记账户控制。
 * 未配置且 owner、active 都只是某一个未知账户时，才是 unconfigured。
 */
export function escrowControl(owner: AuthorityView | null | undefined, active: AuthorityView | null | undefined, registrar: string | null, archive: string | null): EscrowControl {
  if (!owner || !active) return 'unread';
  if (registrar && platformStillControls(owner, registrar) && platformStillControls(active, registrar)) return 'registrar';
  if (registrar) return 'assigned';
  if (archive && platformStillControls(owner, archive) && platformStillControls(active, archive)) return 'assigned';
  if (!soleControl(owner) || !soleControl(active)) return 'assigned';
  return 'unconfigured';
}

function soleControl(auth: AuthorityView): boolean {
  if ((auth.key_auths?.length ?? 0) > 0 || (auth.address_auths?.length ?? 0) > 0) return false;
  if (auth.weight_threshold < 1 || auth.account_auths.length !== 1) return false;
  return (auth.account_auths[0]?.[1] ?? 0) >= auth.weight_threshold;
}

/** 转账付完之后，剩下的 BTS 要够付每笔转账费和账户更新费。不够时为 true。 */
export function endingReserveShort(balance: string, btsTransferred: string, transferCount: number, transferFee: string, updateFee: string): boolean {
  try {
    const left = BigInt(balance) - BigInt(btsTransferred);
    const need = BigInt(transferFee) * BigInt(transferCount) + BigInt(updateFee);
    return left < need;
  } catch { return true; }
}

/** 未分配的托管账户：登记账户自己的权重达到阈值，没有别的钥匙。 */
export function platformStillControls(auth: AuthorityView | null | undefined, registrar: string): boolean {
  if (!auth || auth.weight_threshold < 1) return false;
  if ((auth.key_auths?.length ?? 0) > 0 || (auth.address_auths?.length ?? 0) > 0) return false;
  const weight = auth.account_auths.find(([id]) => id === registrar)?.[1] ?? 0;
  return weight >= auth.weight_threshold;
}

export function unescrowedSellUsd(orders: readonly OrderView[], merchant: string): bigint {
  return orders.reduce((sum, order) => {
    if (order.parties.merchant !== merchant || order.parties.side !== 'sell' || order.state !== 'accepted') return sum;
    return sum + BigInt(order.order.amount.amount);
  }, 0n);
}

export function chainStamp(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(0, 19);
}

/** 链上提案最长 28 天。放币、协商取消和过期退回都用 7 天，短于这个上限。 */
export const PROPOSAL_MAX_SECS = 28 * 24 * 60 * 60;
export const PROPOSAL_LIFE_SECS = 7 * 24 * 60 * 60;

export function proposalDeadline(now: number): number {
  return now + Math.min(PROPOSAL_LIFE_SECS, PROPOSAL_MAX_SECS);
}

export function remainSecs(start: number | null, secs: number, now: number): number | null {
  if (start == null) return null;
  return Math.max(0, start + secs - now);
}

export interface OrderPreview {
  adRef: string;
  merchant: string;
  user: string;
  side: 'sell' | 'buy';
  escrow: string;
  arbiter: string;
  backup?: string;
  usdAmount: string;
  price: string;
  fiatAmount: string;
  bond: string;
  arbRulesVer: number;
  arbRulesHash: string;
  payMethod: PayMethod;
  operations: FlowOp[];
}

export function prepareOrder(input: {
  ad: AdRecord;
  adRef: string;
  user: string;
  escrow: string | null;
  escrowControlled: boolean;
  arbiter: string;
  usdAmount: string;
  payMethod: PayMethod;
  whitelistOk: boolean;
  merchantAvailable: bigint;
  now: number;
  limits: Limits;
  arbiterList: readonly string[];
  rulesHash: string | null;
}): { ok: true; preview: OrderPreview } | { ok: false; issues: string[] } {
  const issues: string[] = [];
  const { ad } = input;
  if (!ACCOUNT_RE.test(input.user) || input.user === adAccountOf(input.adRef)) issues.push('self');
  if (!input.whitelistOk) issues.push('whitelist');
  const choice = ad.arbiters.find((item) => item.arbiter === input.arbiter);
  if (!choice) issues.push('arbiter');
  else if (input.arbiterList.length && !input.arbiterList.includes(input.arbiter)) issues.push('arbiter');
  else if (choice.backup_arbiter && input.arbiterList.length && !input.arbiterList.includes(choice.backup_arbiter)) issues.push('arbiter');
  if (input.rulesHash && input.rulesHash !== ad.arb_rules_hash) issues.push('rules');
  if (!/^(0|[1-9]\d*)$/.test(input.usdAmount)) issues.push('amount');
  else {
    const qty = BigInt(input.usdAmount);
    if (qty < BigInt(ad.min) || qty > BigInt(ad.max) || qty > BigInt(input.limits.maxOrder)) issues.push('limit');
    if (ad.side === 'sell' && qty > input.merchantAvailable) issues.push('balance');
  }
  if (!input.escrow || !ACCOUNT_RE.test(input.escrow)) issues.push('escrow');
  else if (!input.escrowControlled) issues.push('escrow_control');
  if (!ad.pay.includes(input.payMethod)) issues.push('pay');
  const cents = /^(0|[1-9]\d*)$/.test(input.usdAmount) ? fiatCents(BigInt(input.usdAmount), ad.price) : null;
  if (cents == null) issues.push('amount');
  if (issues.length || !choice || !input.escrow || cents == null) return { ok: false, issues: [...new Set(issues)] };
  const merchant = adAccountOf(input.adRef);
  const record: OrderRecord = {
    p: 'cwp2p', v: 1, t: 'order', ad: input.adRef, ad_hash: adHash(ad),
    seller: ad.side === 'sell' ? merchant : input.user,
    price: ad.price, amount: { amount: input.usdAmount, asset_id: USD_ASSET }, fiat: 'CNY', fiat_amount: formatFiat(cents),
    pay_method: input.payMethod, arbiter: choice.arbiter, arb_rules_ver: ad.arb_rules_ver, arb_rules_hash: ad.arb_rules_hash,
    escrow: input.escrow, bond: input.limits.bond, bond_asset: BTS_ASSET, ts: input.now,
  };
  if (choice.backup_arbiter) record.backup_arbiter = choice.backup_arbiter;
  const decoded = decodeRecord(record, { arbiters: input.arbiterList, limits: input.limits, foundation: ad.foundation });
  if (!decoded.ok) return { ok: false, issues: ['record'] };
  return {
    ok: true,
    preview: {
      adRef: input.adRef, merchant, user: input.user, side: ad.side, escrow: input.escrow, arbiter: choice.arbiter,
      ...(choice.backup_arbiter ? { backup: choice.backup_arbiter } : {}),
      usdAmount: input.usdAmount, price: ad.price, fiatAmount: formatFiat(cents), bond: input.limits.bond,
      arbRulesVer: ad.arb_rules_ver, arbRulesHash: ad.arb_rules_hash, payMethod: input.payMethod,
      operations: [
        ['transfer', { from: input.user, to: input.escrow, amount: { amount: input.limits.bond, asset_id: BTS_ASSET }, extensions: [] }],
        ['custom', { payer: input.user, required_auths: [input.user], id: CUSTOM_OP_ID, data: encodeEventData(decoded.record) }],
      ],
    },
  };
}

export function acceptOp(merchant: string, orderId: string, escrow: string, now: number): FlowOp {
  return customEvent(merchant, { p: 'cwp2p', v: 1, t: 'accept', o: orderId, escrow, ts: now });
}

export function declineOp(merchant: string, orderId: string, now: number): FlowOp {
  return customEvent(merchant, { p: 'cwp2p', v: 1, t: 'decline', o: orderId, reason: 'merchant_declined', ts: now });
}

export function paidOp(payer: string, orderId: string, ref: string, now: number): FlowOp {
  return customEvent(payer, { p: 'cwp2p', v: 1, t: 'paid', o: orderId, ref, ts: now });
}

/** 卖币方转入 USD，并转入自己这一侧的 500 BTS。是否锁币以到账为准，所以这里不另附还不知道交易 ID 的说明事件。 */
export function escrowInOps(from: string, escrow: string, usd: string, bond: string): FlowOp[] {
  return [
    ['transfer', { from, to: escrow, amount: { amount: usd, asset_id: USD_ASSET }, extensions: [] }],
    ['transfer', { from, to: escrow, amount: { amount: bond, asset_id: BTS_ASSET }, extensions: [] }],
  ];
}

/** 收购广告里商家只转入自己的 500 BTS，交易币由接单用户另转。 */
export function merchantBondOp(merchant: string, escrow: string, bond: string): FlowOp {
  return ['transfer', { from: merchant, to: escrow, amount: { amount: bond, asset_id: BTS_ASSET }, extensions: [] }];
}

export function releaseProposal(proposer: string, escrow: string, coinBuyer: string, user: string, merchant: string, usd: string, bond: string, expirationUnix: number, extras: readonly ExtraRefund[] = [], archive: string | null = null): FlowOp {
  const transfer = (to: string, amount: string, asset: string): FlowOp => ['transfer', { from: escrow, to, amount: { amount, asset_id: asset }, extensions: [] }];
  const ops = [...withHandoff([transfer(coinBuyer, usd, USD_ASSET), transfer(user, bond, BTS_ASSET), transfer(merchant, bond, BTS_ASSET), ...extraOps(escrow, extras)], escrow, archive)];
  return ['proposal_create', {
    fee_paying_account: proposer,
    expiration_time: chainStamp(expirationUnix),
    proposed_ops: ops,
    extensions: [],
  }];
}

export function cancelProposal(proposer: string, order: OrderView, now: number, extras: readonly ExtraRefund[] = [], archive: string | null = null): FlowOp {
  const escrow = order.order.escrow;
  const bond = BigInt(order.order.bond);
  const ops: FlowOp[] = [];
  const coin = BigInt(order.coinIn);
  const qty = BigInt(order.order.amount.amount);
  if (coin > 0n) ops.push(xfer(escrow, order.parties.coinSeller, minAmount(coin, qty), USD_ASSET));
  const userIn = BigInt(order.userBond);
  if (userIn > 0n) ops.push(xfer(escrow, order.parties.user, minAmount(userIn, bond), BTS_ASSET));
  const merchantIn = BigInt(order.merchantBond);
  if (merchantIn > 0n) ops.push(xfer(escrow, order.parties.merchant, minAmount(merchantIn, bond), BTS_ASSET));
  if (!ops.length) ops.push(xfer(escrow, order.parties.user, order.order.bond, BTS_ASSET));
  ops.push(...extraOps(escrow, extras));
  return proposalOf(proposer, withHandoff(ops, escrow, archive), now);
}

/** 商家未接受而过期：只把用户的 500 BTS 退回用户。执行仍要第二个签名。链上费用从托管账户留下的余额出，不从这 500 里扣。 */
export function bondRefundProposal(user: string, escrow: string, bond: string, now: number, extras: readonly ExtraRefund[] = [], archive: string | null = null): FlowOp {
  return proposalOf(user, withHandoff([xfer(escrow, user, bond, BTS_ASSET), ...extraOps(escrow, extras)], escrow, archive), now);
}

export function settleOfferOp(proposer: string, order: OrderView, proposalId: string, now: number, feeFrom: 'buyer' | 'seller' | null = null, feeAmount = '0'): FlowOp {
  const bond = order.order.bond;
  const split: SplitLine[] = [];
  if (BigInt(order.coinIn) > 0n) split.push({ to: 'seller', amount: order.order.amount.amount, asset: USD_ASSET, kind: 'coin_return' });
  if (BigInt(order.userBond) > 0n) split.push({ to: order.parties.user === order.parties.coinBuyer ? 'buyer' : 'seller', amount: minAmount(BigInt(order.userBond), BigInt(bond)), asset: BTS_ASSET, kind: 'bond_return' });
  if (BigInt(order.merchantBond) > 0n) split.push({ to: order.parties.merchant === order.parties.coinBuyer ? 'buyer' : 'seller', amount: minAmount(BigInt(order.merchantBond), BigInt(bond)), asset: BTS_ASSET, kind: 'bond_return' });
  if (feeFrom && /^[1-9]\d*$/.test(feeAmount)) split.push({ to: feeFrom === 'buyer' ? 'seller' : 'buyer', amount: feeAmount, asset: BTS_ASSET, kind: 'fee' });
  if (!split.length) split.push({ to: 'buyer', amount: bond, asset: BTS_ASSET, kind: 'bond_return' });
  const fee = proposer === order.parties.coinBuyer ? 'buyer' : 'seller';
  return customEvent(proposer, {
    p: 'cwp2p', v: 1, t: 'settle_offer', o: order.id, proposal: proposalId, split, fee_payer: fee, reason: 'mutual_cancel', ts: now,
  });
}

export interface ParsedTransfer { from: string; to: string; amount: string; asset: string }

export function transfersOf(ops: readonly unknown[]): ParsedTransfer[] {
  const out: ParsedTransfer[] = [];
  for (const item of ops) {
    const pair = Array.isArray(item) && item.length === 2 && item[1] && typeof item[1] === 'object' && !Array.isArray(item[1]) && 'op' in (item[1] as object)
      ? (item[1] as { op?: unknown }).op
      : item;
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const name = pair[0];
    if (name !== 'transfer' && name !== 0) continue;
    const body = pair[1] as { from?: unknown; to?: unknown; amount?: { amount?: unknown; asset_id?: unknown } };
    if (typeof body?.from !== 'string' || typeof body.to !== 'string') continue;
    const amount = body.amount?.amount;
    const asset = body.amount?.asset_id;
    if ((typeof amount !== 'string' && typeof amount !== 'number') || typeof asset !== 'string') continue;
    out.push({ from: body.from, to: body.to, amount: String(amount), asset });
  }
  return out;
}

export interface ExtraRefund { to: string; amount: string; asset: string }

/**
 * 不属于订单双方、也不属于登记账户的净转入。
 * 只扣已经退回的部分。放币、结算、裁决和保证金支付不算退回。
 */
export function extraRefunds(order: OrderView, registrar: string | null): ExtraRefund[] {
  const keep = new Set([order.parties.user, order.parties.merchant, order.parties.coinBuyer, order.parties.coinSeller]);
  if (registrar) keep.add(registrar);
  const net = new Map<string, bigint>();
  for (const row of order.credits ?? []) addNet(net, row.from, row.asset, row.amount);
  for (const row of order.payouts ?? []) {
    if (keep.has(row.to) || !/^(0|[1-9]\d*)$/.test(row.amount)) continue;
    const protocol = protocolPayment(order, row.to, row.asset);
    const paid = BigInt(row.amount);
    const refunded = protocol > 0n && paid >= protocol ? paid - protocol : paid;
    if (refunded > 0n) addNet(net, row.to, row.asset, `-${refunded.toString()}`);
  }
  return [...net.entries()].flatMap(([key, amount]) => {
    if (amount <= 0n) return [];
    const [from, asset] = key.split('\n') as [string, string];
    if (keep.has(from) || !ACCOUNT_RE.test(from)) return [];
    return [{ to: from, amount: amount.toString(), asset }];
  });
}

/** 裁决、放币、结算里本来就要付的金额。超出的部分才是退回。 */
function protocolPayment(order: OrderView, account: string, asset: string): bigint {
  const bond = /^(0|[1-9]\d*)$/.test(order.order.bond) ? BigInt(order.order.bond) : 0n;
  if (asset === USD_ASSET && (account === order.parties.coinBuyer || account === order.parties.coinSeller)) return BigInt(order.order.amount.amount);
  if (asset !== BTS_ASSET) return 0n;
  if (account === order.parties.user || account === order.parties.merchant) return bond * 2n;
  if (account === order.order.arbiter || (order.order.backup_arbiter && account === order.order.backup_arbiter)) return bond / 10n;
  if (order.foundation && account === order.foundation) return (bond * 2n) / 5n;
  return 0n;
}

function addNet(net: Map<string, bigint>, account: string, asset: string, amount: string) {
  if (!/^-?(0|[1-9]\d*)$/.test(amount)) return;
  const key = `${account}\n${asset}`;
  net.set(key, (net.get(key) ?? 0n) + BigInt(amount));
}

export function proposalKind(transfers: readonly ParsedTransfer[], order: OrderView, registrar: string | null = null, handoff?: { updates: readonly AuthorityUpdate[]; archive: string | null }): 'release' | 'cancel' | 'bond_refund' | 'ruling' | null {
  if (handoff && handoffOf(handoff.updates, order.order.escrow, handoff.archive) === 'wrong') return null;
  const fromEscrow = stripExtras(transfers.filter((item) => item.from === order.order.escrow), extraRefunds(order, registrar));
  if (!fromEscrow.length) return null;
  const bond = BigInt(order.order.bond);
  const amount = BigInt(order.order.amount.amount);
  const userBts = sumTo(fromEscrow, order.parties.user, BTS_ASSET);
  const merchantBts = sumTo(fromEscrow, order.parties.merchant, BTS_ASSET);
  const usdBuyer = sumTo(fromEscrow, order.parties.coinBuyer, USD_ASSET);
  const usdSeller = sumTo(fromEscrow, order.parties.coinSeller, USD_ASSET);
  const usdOther = fromEscrow.some((item) => item.asset === USD_ASSET && item.to !== order.parties.coinBuyer && item.to !== order.parties.coinSeller);
  if (usdOther) return null;
  if (usdBuyer >= amount && userBts >= bond && merchantBts >= bond) return 'release';
  const onlyUser = fromEscrow.every((item) => item.asset === BTS_ASSET && item.to === order.parties.user);
  if (usdBuyer === 0n && usdSeller === 0n && onlyUser && userBts === bond) return 'bond_refund';
  if (looksLikeRuling(fromEscrow, order, bond)) return 'ruling';
  const partyBts = userBts + merchantBts;
  const btsOnlyParties = fromEscrow.filter((item) => item.asset === BTS_ASSET).every((item) => item.to === order.parties.user || item.to === order.parties.merchant);
  if (usdBuyer === 0n && btsOnlyParties && partyBts > 0n && partyBts <= bond * 2n) return 'cancel';
  return null;
}

function looksLikeRuling(rows: readonly ParsedTransfer[], order: OrderView, bond: bigint): boolean {
  const known = new Set([order.parties.user, order.parties.merchant, order.order.arbiter, order.order.backup_arbiter].filter((id): id is string => !!id));
  const tenth = bond / 10n;
  const share = (bond * 2n) / 5n;
  const winnerAmt = bond + bond / 2n;
  const arbiterPaid = [order.order.arbiter, order.order.backup_arbiter].filter((id): id is string => !!id).some((id) => sumTo(rows, id, BTS_ASSET) >= tenth);
  const foundationPaid = rows.some((item) => item.asset === BTS_ASSET && !known.has(item.to) && BigInt(item.amount) >= share);
  const winnerPaid = sumTo(rows, order.parties.user, BTS_ASSET) >= winnerAmt || sumTo(rows, order.parties.merchant, BTS_ASSET) >= winnerAmt;
  return arbiterPaid && foundationPaid && winnerPaid;
}

export function compensationFromTransfers(order: OrderView, transfers: readonly ParsedTransfer[], registrar: string | null = null): { feeFrom: 'buyer' | 'seller' | null; feeAmount: string } | null {
  const core = stripExtras(transfers.filter((item) => item.from === order.order.escrow), extraRefunds(order, registrar));
  const bond = BigInt(order.order.bond);
  const buyerGot = sumTo(core, order.parties.coinBuyer, BTS_ASSET);
  const sellerGot = sumTo(core, order.parties.coinSeller, BTS_ASSET);
  if (buyerGot + sellerGot !== bond * 2n) return null;
  if (buyerGot === bond && sellerGot === bond) return { feeFrom: null, feeAmount: '0' };
  if (buyerGot < bond && sellerGot === bond * 2n - buyerGot) return { feeFrom: 'buyer', feeAmount: (bond - buyerGot).toString() };
  if (sellerGot < bond && buyerGot === bond * 2n - sellerGot) return { feeFrom: 'seller', feeAmount: (bond - sellerGot).toString() };
  return null;
}

export type ProposalCheck = 'ok' | 'mismatch' | 'pending' | 'unconfigured' | 'no_foundation';

export function rulingFromTransfers(order: OrderView, transfers: readonly ParsedTransfer[], registrar: string | null = null): { winner: 'buyer' | 'seller'; usdTo: 'buyer' | 'seller' | null } | null {
  const inferred = inferRuling(stripExtras(transfers.filter((item) => item.from === order.order.escrow), extraRefunds(order, registrar)), order);
  if (!inferred) return null;
  if (BigInt(order.coinIn) > 0n && !inferred.usdTo) return null;
  return { winner: inferred.winner, usdTo: BigInt(order.coinIn) > 0n ? inferred.usdTo : null };
}

export function proposalCheck(order: OrderView, kind: 'release' | 'cancel' | 'bond_refund' | 'ruling', transfers: readonly ParsedTransfer[], extras: readonly ExtraRefund[] = []): ProposalCheck {
  if (kind !== 'ruling') return proposalAgrees(order, kind, transfers, extras) ? 'ok' : 'mismatch';
  const core = stripExtras(transfers.filter((item) => item.from === order.order.escrow), extras);
  const inferred = inferRuling(core, order);
  if (!inferred) return 'mismatch';
  const foundation = order.foundation && ACCOUNT_RE.test(order.foundation) ? order.foundation : null;
  const coins = BigInt(order.coinIn) > 0n;
  const recorded = !!order.resolvedWinner && !!order.rulingArbiter && (!coins || !!order.usdTo);
  const partiesOk = order.resolvedWinner === inferred.winner && order.rulingArbiter === inferred.arbiter && (inferred.usdTo ?? null) === (order.usdTo ?? null);
  if (!foundation) {
    if (!recorded) return 'unconfigured';
    return partiesOk ? 'no_foundation' : 'mismatch';
  }
  if (inferred.foundation !== foundation) return 'mismatch';
  if (!recorded) return 'pending';
  return proposalAgrees(order, kind, transfers, extras) ? 'ok' : 'mismatch';
}

export function proposalAgrees(order: OrderView, kind: 'release' | 'cancel' | 'bond_refund' | 'ruling', transfers: readonly ParsedTransfer[], extras: readonly ExtraRefund[] = [], handoff?: { updates: readonly AuthorityUpdate[]; archive: string | null }): boolean {
  const fromEscrow = transfers.filter((item) => item.from === order.order.escrow);
  const expected = kind === 'ruling' ? rulingExpected(order, fromEscrow, extras) : expectedTransfers(order, kind, extras);
  if (!expected.length) return false;
  const actual = fromEscrow.map(lineKey).sort();
  const want = expected.map(lineKey).sort();
  const transfersOk = actual.length === want.length && actual.every((line, index) => line === want[index]);
  if (!transfersOk) return false;
  if (!handoff) return true;
  return handoffOf(handoff.updates, order.order.escrow, handoff.archive) === 'ok';
}

function expectedTransfers(order: OrderView, kind: 'release' | 'cancel' | 'bond_refund', extras: readonly ExtraRefund[]): ParsedTransfer[] {
  const now = order.orderTime;
  const op = kind === 'release'
    ? releaseProposal(order.parties.merchant, order.order.escrow, order.parties.coinBuyer, order.parties.user, order.parties.merchant, order.order.amount.amount, order.order.bond, now, extras)
    : kind === 'cancel'
      ? cancelLike(order, extras, now)
      : bondRefundProposal(order.parties.user, order.order.escrow, order.order.bond, now, extras);
  return transfersOf((op[1] as { proposed_ops: unknown[] }).proposed_ops);
}

function cancelLike(order: OrderView, extras: readonly ExtraRefund[], now: number): FlowOp {
  const escrow = order.order.escrow;
  const bond = BigInt(order.order.bond);
  const fee = order.settleFeeFrom && order.settleFeeAmount && /^(0|[1-9]\d*)$/.test(order.settleFeeAmount) ? BigInt(order.settleFeeAmount) : 0n;
  const ops: FlowOp[] = [];
  if (BigInt(order.coinIn) > 0n) ops.push(xfer(escrow, order.parties.coinSeller, order.order.amount.amount, USD_ASSET));
  const buyerOut = order.settleFeeFrom === 'buyer' ? bond - fee : bond;
  const sellerOut = order.settleFeeFrom === 'seller' ? bond - fee : bond;
  if (buyerOut > 0n) ops.push(xfer(escrow, order.parties.coinBuyer, buyerOut.toString(), BTS_ASSET));
  if (sellerOut > 0n) ops.push(xfer(escrow, order.parties.coinSeller, sellerOut.toString(), BTS_ASSET));
  if (fee > 0n && order.settleFeeFrom) ops.push(xfer(escrow, order.settleFeeFrom === 'buyer' ? order.parties.coinSeller : order.parties.coinBuyer, fee.toString(), BTS_ASSET));
  ops.push(...extraOps(escrow, extras));
  return proposalOf(order.parties.user, ops.length ? ops : [xfer(escrow, order.parties.user, order.order.bond, BTS_ASSET)], now);
}

function stripExtras(rows: readonly ParsedTransfer[], extras: readonly ExtraRefund[]): ParsedTransfer[] {
  const left = extras.map((item) => ({ ...item, left: BigInt(item.amount) }));
  const core: ParsedTransfer[] = [];
  for (const row of rows) {
    const hit = left.find((item) => item.to === row.to && item.asset === row.asset && item.left > 0n);
    if (!hit) { core.push(row); continue; }
    const amount = BigInt(row.amount);
    const used = amount < hit.left ? amount : hit.left;
    hit.left -= used;
    if (amount > used) core.push({ ...row, amount: (amount - used).toString() });
  }
  return core.filter((row) => BigInt(row.amount) > 0n);
}

function rulingExpected(order: OrderView, rows: readonly ParsedTransfer[], extras: readonly ExtraRefund[]): ParsedTransfer[] {
  const inferred = inferRuling(stripExtras(rows, extras), order);
  if (!inferred) return [];
  if (!order.foundation || !ACCOUNT_RE.test(order.foundation) || inferred.foundation !== order.foundation) return [];
  const coins = BigInt(order.coinIn) > 0n;
  if (!order.resolvedWinner || !order.rulingArbiter || (coins && !order.usdTo)) return [];
  if (order.resolvedWinner !== inferred.winner || order.rulingArbiter !== inferred.arbiter) return [];
  if ((inferred.usdTo ?? null) !== (order.usdTo ?? null) && (coins || order.usdTo != null)) return [];
  const bond = BigInt(order.order.bond);
  const winnerId = inferred.winner === 'buyer' ? order.parties.coinBuyer : order.parties.coinSeller;
  const lines: ParsedTransfer[] = [];
  if (BigInt(order.coinIn) > 0n && inferred.usdTo) {
    const usdWho = inferred.usdTo === 'buyer' ? order.parties.coinBuyer : order.parties.coinSeller;
    lines.push({ from: order.order.escrow, to: usdWho, amount: order.order.amount.amount, asset: USD_ASSET });
  }
  lines.push(
    { from: order.order.escrow, to: winnerId, amount: bond.toString(), asset: BTS_ASSET },
    { from: order.order.escrow, to: winnerId, amount: (bond / 2n).toString(), asset: BTS_ASSET },
    { from: order.order.escrow, to: inferred.arbiter, amount: (bond / 10n).toString(), asset: BTS_ASSET },
    { from: order.order.escrow, to: inferred.foundation, amount: ((bond * 2n) / 5n).toString(), asset: BTS_ASSET },
  );
  for (const extra of extras) lines.push({ from: order.order.escrow, to: extra.to, amount: extra.amount, asset: extra.asset });
  return lines;
}

function inferRuling(rows: readonly ParsedTransfer[], order: OrderView): { winner: 'buyer' | 'seller'; usdTo: 'buyer' | 'seller' | null; arbiter: string; foundation: string } | null {
  const bond = BigInt(order.order.bond);
  const winnerAmt = bond + bond / 2n;
  const userWins = sumTo(rows, order.parties.user, BTS_ASSET) >= winnerAmt;
  const merchantWins = sumTo(rows, order.parties.merchant, BTS_ASSET) >= winnerAmt;
  if (userWins === merchantWins) return null;
  const winnerId = userWins ? order.parties.user : order.parties.merchant;
  const winner = winnerId === order.parties.coinBuyer ? 'buyer' : winnerId === order.parties.coinSeller ? 'seller' : null;
  if (!winner) return null;
  const arbiters = [order.order.arbiter, order.order.backup_arbiter].filter((id): id is string => !!id && sumTo(rows, id, BTS_ASSET) >= bond / 10n);
  if (arbiters.length !== 1) return null;
  const known = new Set([order.parties.user, order.parties.merchant, order.order.arbiter, order.order.backup_arbiter, order.order.escrow].filter((id): id is string => !!id));
  const foundations = [...new Set(rows.filter((item) => item.asset === BTS_ASSET && !known.has(item.to) && BigInt(item.amount) >= (bond * 2n) / 5n).map((item) => item.to))];
  if (foundations.length !== 1) return null;
  const buyerUsd = sumTo(rows, order.parties.coinBuyer, USD_ASSET);
  const sellerUsd = sumTo(rows, order.parties.coinSeller, USD_ASSET);
  const usdTo = buyerUsd > 0n && sellerUsd === 0n ? 'buyer' : sellerUsd > 0n && buyerUsd === 0n ? 'seller' : null;
  if ((buyerUsd > 0n && sellerUsd > 0n) || (BigInt(order.coinIn) > 0n && !usdTo)) return null;
  return { winner, usdTo, arbiter: arbiters[0]!, foundation: foundations[0]! };
}

function lineKey(item: ParsedTransfer): string {
  return `${item.to}:${item.asset}:${item.amount}`;
}

function sumTo(rows: readonly ParsedTransfer[], to: string, asset: string): bigint {
  return rows.reduce((sum, item) => sum + (item.to === to && item.asset === asset ? BigInt(item.amount) : 0n), 0n);
}

function extraOps(escrow: string, extras: readonly ExtraRefund[]): FlowOp[] {
  return extras.flatMap((row) => {
    if (!ACCOUNT_RE.test(row.to) || !/^(0|[1-9]\d*)$/.test(row.amount) || BigInt(row.amount) <= 0n) return [];
    return [xfer(escrow, row.to, row.amount, row.asset)];
  });
}

/** 已解析的基金会优先。没有时，用与订单广告哈希一致的广告里的基金会。 */
export function orderFoundation(resolved: string | null, order: { ad: string; ad_hash: string }, ads: readonly { ref: string; ad: AdRecord }[]): string | null {
  if (resolved && ACCOUNT_RE.test(resolved)) return resolved;
  const ad = ads.find((item) => item.ref === order.ad)?.ad;
  if (!ad || !ACCOUNT_RE.test(ad.foundation) || adHash(ad) !== order.ad_hash) return null;
  return ad.foundation;
}

export function reserveShort(balance: string | null | undefined, reserve: string): boolean {
  try { return BigInt(balance ?? '0') < BigInt(reserve); } catch { return true; }
}

export function approveProposal(account: string, proposalId: string): FlowOp {
  return ['proposal_update', {
    fee_paying_account: account,
    proposal: proposalId,
    active_approvals_to_add: [account],
    active_approvals_to_remove: [],
    owner_approvals_to_add: [],
    owner_approvals_to_remove: [],
    key_approvals_to_add: [],
    key_approvals_to_remove: [],
    extensions: [],
  }];
}

export function adStorageOp(merchant: string, key: string, ad: AdRecord | null): FlowOp {
  const data = ad ? encodeStorageRecord(CATALOG.ad, key, ad) : encodeStorageData(CATALOG.ad, { [key]: null }, true);
  return ['custom', { payer: merchant, required_auths: [merchant], id: CUSTOM_OP_ID, data }];
}

export function adDraft(ad: AdRecord) {
  return {
    side: ad.side,
    price: ad.price,
    min: usdFromUnits(ad.min),
    max: usdFromUnits(ad.max),
    total: usdFromUnits(ad.total),
    pays: [...ad.pay],
    arbiter: ad.arbiters[0]?.arbiter ?? '',
    backup: ad.arbiters[0]?.backup_arbiter ?? '',
    deposit: ad.deposit_account,
    depositRef: ad.deposit_ref,
  };
}

export function usdFromUnits(amount: string): string {
  let value: bigint;
  try { value = BigInt(amount); } catch { return ''; }
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / 10000n;
  const frac = (abs % 10000n).toString().padStart(4, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${frac ? `${whole}.${frac}` : whole.toString()}`;
}

/** 托管账户的最终权限：买家 2、卖家 2、仲裁人 1、有备用时再加备用仲裁人 1，阈值 3，登记账户已不在里面。 */
export function escrowAuthorityIssue(
  auth: AuthorityView | null | undefined,
  expect: { buyer: string; seller: string; arbiter: string; backup?: string; registrar: string | null },
): string | null {
  if (!auth) return 'missing';
  if ((auth.key_auths?.length ?? 0) > 0 || (auth.address_auths?.length ?? 0) > 0) return 'keys';
  if (auth.weight_threshold !== 3) return 'threshold';
  const got = new Map(auth.account_auths);
  if (expect.registrar && got.has(expect.registrar)) return 'registrar';
  const want = new Map<string, number>([[expect.buyer, 2], [expect.seller, 2], [expect.arbiter, 1]]);
  if (expect.backup) want.set(expect.backup, 1);
  if (got.size !== want.size) return 'extra';
  if (got.get(expect.buyer) !== 2) return 'buyer';
  if (got.get(expect.seller) !== 2) return 'seller';
  if (got.get(expect.arbiter) !== 1) return 'arbiter';
  if (expect.backup && got.get(expect.backup) !== 1) return 'backup';
  return null;
}

export function usdToUnits(human: string): string | null {
  const text = human.replace(/,/g, '');
  if (!/^(0|[1-9]\d*)(\.\d{1,4})?$/.test(text) || text.endsWith('.')) return null;
  const [whole, frac = ''] = text.split('.');
  if (whole!.length > 1 && whole!.startsWith('0')) return null;
  const units = BigInt(whole + frac.padEnd(4, '0'));
  return units > 0n ? units.toString() : null;
}

function minAmount(have: bigint, cap: bigint): string {
  return (have < cap ? have : cap).toString();
}

function xfer(from: string, to: string, amount: string, asset: string): FlowOp {
  return ['transfer', { from, to, amount: { amount, asset_id: asset }, extensions: [] }];
}

function proposalOf(proposer: string, ops: FlowOp[], now: number): FlowOp {
  return ['proposal_create', {
    fee_paying_account: proposer,
    expiration_time: chainStamp(proposalDeadline(now)),
    proposed_ops: ops,
    extensions: [],
  }];
}

function customEvent(payer: string, record: Parameters<typeof encodeEventData>[0]): FlowOp {
  const decoded = decodeRecord(record);
  if (!decoded.ok) throw new Error(decoded.errors.map((item) => item.message).join('；'));
  return ['custom', { payer, required_auths: [payer], id: CUSTOM_OP_ID, data: encodeEventData(decoded.record) }];
}

function adAccountOf(adRef: string): string {
  return adRef.split('/')[0] ?? '';
}
