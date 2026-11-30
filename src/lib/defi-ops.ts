/**
 * Wallet-native DeFi operations: voting tickets (lock), samet-fund flash loans,
 * and lifetime-member upgrade. Pure validation so the service worker and tests
 * share the same rules. Flash-loan borrow must be paired with repay in the same tx.
 */
import { OPS_BY_ID, OPS_BY_NAME } from './ops';
import type { Operation } from './ops';

export const WALLET_DEFI_OPS = [
  'ticket_create', 'ticket_update',
  'samet_fund_create', 'samet_fund_delete', 'samet_fund_update',
  'samet_fund_borrow', 'samet_fund_repay',
  'account_upgrade',
  'call_order_update', 'bid_collateral',
  'liquidity_pool_deposit', 'liquidity_pool_withdraw',
  'limit_order_create', 'limit_order_cancel',
  'account_update',
] as const;
export type WalletDefiOp = typeof WALLET_DEFI_OPS[number];

export const TICKET_TYPES: { id: number; zh: string; en: string }[] = [
  { id: 0, zh: '活期 (liquid)', en: 'Liquid' },
  { id: 1, zh: '锁定 180 天', en: 'Lock 180 days' },
  { id: 2, zh: '锁定 360 天', en: 'Lock 360 days' },
  { id: 3, zh: '锁定 720 天', en: 'Lock 720 days' },
  { id: 4, zh: '永久锁定', en: 'Lock forever' },
];

/** samet_fund fee_rate is millionths (1e6 = 100%). */
export const SAMET_FEE_DENOM = 1_000_000n;

/** BitShares lifetime membership: self lifetime_referrer, or expiration at time_point_sec::maximum (2106-02-07). 1970-01-01 is a basic/expired account, not LTM. */
export function isLifetimeMember(acc: { id: string; lifetime_referrer?: string; membership_expiration_date?: string }): boolean {
  if (acc.lifetime_referrer && acc.lifetime_referrer === acc.id) return true;
  const exp = String(acc.membership_expiration_date ?? '');
  return exp.startsWith('2106-');
}

export function fundFeeAmount(borrowAmount: bigint, feeRate: number): bigint {
  if (!Number.isInteger(feeRate) || feeRate < 0 || feeRate > Number(SAMET_FEE_DENOM)) {
    throw new Error('费率必须是 0–1000000 的整数(百万分比)');
  }
  if (borrowAmount < 0n) throw new Error('借款数量无效');
  return (borrowAmount * BigInt(feeRate)) / SAMET_FEE_DENOM;
}

export function opName(op: Operation): string {
  return OPS_BY_ID.get(op[0])?.name ?? `op_${op[0]}`;
}

function accountField(name: string, data: Record<string, unknown>): string | undefined {
  const keys: Record<string, string> = {
    ticket_create: 'account',
    ticket_update: 'account',
    samet_fund_create: 'owner_account',
    samet_fund_delete: 'owner_account',
    samet_fund_update: 'owner_account',
    samet_fund_borrow: 'borrower',
    samet_fund_repay: 'account',
    account_upgrade: 'account_to_upgrade',
    call_order_update: 'funding_account',
    bid_collateral: 'bidder',
    liquidity_pool_deposit: 'account',
    liquidity_pool_withdraw: 'account',
    limit_order_create: 'seller',
    limit_order_cancel: 'fee_paying_account',
    account_update: 'account',
  };
  const k = keys[name];
  return k ? String(data[k] ?? '') : undefined;
}

/** Reject any op outside the DeFi allowlist, and require all account fields to be `accountId`. */
export function assertWalletDefiOps(ops: Operation[], accountId: string): void {
  if (!ops.length) throw new Error('交易没有操作');
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  for (const op of ops) {
    const name = opName(op);
    if (!WALLET_DEFI_OPS.includes(name as WalletDefiOp)) {
      throw new Error(`钱包内去中心化金融入口不支持操作 ${name}`);
    }
    const acct = accountField(name, op[1] as Record<string, unknown>);
    if (!acct || acct !== accountId) throw new Error('操作账户必须是当前钱包账户');
  }
  assertFlashLoanPaired(ops);
  for (const op of ops) {
    if (opName(op) === 'account_upgrade' && (op[1] as { upgrade_to_lifetime_member?: boolean }).upgrade_to_lifetime_member !== true) {
      throw new Error('账户升级必须选择终身会员');
    }
    if (opName(op) === 'ticket_create' || opName(op) === 'ticket_update') {
      const t = Number((op[1] as { target_type?: number }).target_type);
      if (!Number.isInteger(t) || t < 0 || t > 4) throw new Error('锁仓类型无效');
    }
    if (opName(op) === 'account_update') assertVotingShape(op[1] as Record<string, unknown>);
    if (opName(op) === 'call_order_update') assertCallOrderShape(op[1] as Record<string, unknown>);
    if (opName(op) === 'bid_collateral') assertBidShape(op[1] as Record<string, unknown>);
    if (opName(op) === 'limit_order_create') assertLimitCreateShape(op[1] as Record<string, unknown>);
    if (opName(op) === 'limit_order_cancel') {
      const order = String((op[1] as { order?: string }).order ?? '');
      if (!/^1\.7\.\d+$/.test(order)) throw new Error('订单 ID 格式不正确');
    }
    if (opName(op) === 'liquidity_pool_deposit' || opName(op) === 'liquidity_pool_withdraw') {
      const pool = String((op[1] as { pool?: string }).pool ?? '');
      if (!/^1\.19\.\d+$/.test(pool)) throw new Error('流动池 ID 格式不正确');
    }
  }
}

function signedInt(v: unknown, label: string): bigint {
  const s = String((v as { amount?: unknown })?.amount ?? v ?? '');
  if (!/^-?\d+$/.test(s)) throw new Error(label + '数量无效');
  return BigInt(s);
}

function assetIdOf(v: unknown, label: string): string {
  const id = String((v as { asset_id?: string })?.asset_id ?? '');
  if (!/^1\.3\.\d+$/.test(id)) throw new Error(label + '资产 ID 无效');
  return id;
}

function assertCallOrderShape(d: Record<string, unknown>): void {
  const col = d.delta_collateral, debt = d.delta_debt;
  signedInt(col, '抵押');
  signedInt(debt, '债务');
  assetIdOf(col, '抵押');
  assetIdOf(debt, '债务');
  const ext = d.extensions as { target_collateral_ratio?: number } | unknown[] | undefined;
  const tcr = ext && !Array.isArray(ext) ? ext.target_collateral_ratio : undefined;
  if (tcr != null) {
    const n = Number(tcr);
    if (!Number.isInteger(n) || n < 1000 || n > 10000) throw new Error('目标抵押率须在 100.0%–1000.0% 之间');
  }
}

function assertBidShape(d: Record<string, unknown>): void {
  if (signedInt(d.additional_collateral, '竞价抵押') <= 0n) throw new Error('竞价抵押必须大于 0');
  if (signedInt(d.debt_covered, '承担债务') <= 0n) throw new Error('承担债务必须大于 0');
  assetIdOf(d.additional_collateral, '竞价抵押');
  assetIdOf(d.debt_covered, '承担债务');
}

function assertLimitCreateShape(d: Record<string, unknown>): void {
  if (signedInt(d.amount_to_sell, '卖出') <= 0n) throw new Error('卖出数量必须大于 0');
  if (signedInt(d.min_to_receive, '买入') <= 0n) throw new Error('买入数量必须大于 0');
  assetIdOf(d.amount_to_sell, '卖出');
  assetIdOf(d.min_to_receive, '买入');
  if (!d.expiration) throw new Error('挂单须指定过期时间');
}

function assertVotingShape(d: Record<string, unknown>): void {
  if (d.owner) throw new Error('钱包内投票不得修改 owner 权限');
  if (d.active) throw new Error('钱包内投票不得修改 active 权限');
  const ext = d.extensions as { owner_special_authority?: unknown; active_special_authority?: unknown } | unknown[] | undefined;
  if (ext && !Array.isArray(ext) && (ext.owner_special_authority || ext.active_special_authority)) {
    throw new Error('钱包内投票不得设置特殊权限');
  }
  if (!d.new_options) throw new Error('投票更新必须包含 new_options');
}

/**
 * Every samet_fund_borrow must be followed later in the same transaction by a
 * samet_fund_repay for the same fund and the same amount (chain requires this
 * or the whole transaction is invalid).
 */
export function assertFlashLoanPaired(ops: Operation[]): void {
  const pending: { fund: string; amount: string; index: number }[] = [];
  ops.forEach((op, i) => {
    const name = opName(op);
    const d = op[1] as Record<string, any>;
    if (name === 'samet_fund_borrow') {
      const fund = String(d.fund_id ?? '');
      const amount = String(d.borrow_amount?.amount ?? '');
      if (!/^1\.20\.\d+$/.test(fund)) throw new Error('闪电贷资金池 ID 格式不正确');
      if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n) throw new Error('借款数量必须大于 0');
      pending.push({ fund, amount, index: i });
    }
    if (name === 'samet_fund_repay') {
      const fund = String(d.fund_id ?? '');
      const amount = String(d.repay_amount?.amount ?? '');
      const fee = String(d.fund_fee?.amount ?? '');
      if (!/^1\.20\.\d+$/.test(fund)) throw new Error('闪电贷资金池 ID 格式不正确');
      if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n) throw new Error('还款数量必须大于 0');
      if (!/^\d+$/.test(fee)) throw new Error('闪电贷费用无效');
      const asset = String(d.repay_amount?.asset_id ?? '');
      const feeAsset = String(d.fund_fee?.asset_id ?? '');
      if (asset && feeAsset && asset !== feeAsset) throw new Error('还款与费用必须是同一种资产');
      const idx = pending.findIndex((p) => p.fund === fund && p.amount === amount);
      if (idx < 0) throw new Error('闪电贷还款必须对应同一笔交易中相同资金池和数量的借款');
      pending.splice(idx, 1);
    }
  });
  if (pending.length) throw new Error('闪电贷必须在同一笔交易内借款并还款,否则整笔交易会失败');
}

export function buildFlashLoanPair(opts: {
  accountId: string;
  fundId: string;
  assetId: string;
  amount: bigint;
  feeRate: number;
}): [Operation, Operation] {
  if (!/^1\.20\.\d+$/.test(opts.fundId)) throw new Error('闪电贷资金池 ID 格式不正确');
  if (!/^1\.3\.\d+$/.test(opts.assetId)) throw new Error('资产 ID 格式不正确');
  if (opts.amount <= 0n) throw new Error('借款数量必须大于 0');
  const fee = fundFeeAmount(opts.amount, opts.feeRate);
  const assetAmt = (amount: bigint) => ({ amount: amount.toString(), asset_id: opts.assetId });
  const borrowId = OPS_BY_NAME.get('samet_fund_borrow')!.id;
  const repayId = OPS_BY_NAME.get('samet_fund_repay')!.id;
  const borrow: Operation = [borrowId, {
    fee: { amount: 0, asset_id: '1.3.0' },
    borrower: opts.accountId,
    fund_id: opts.fundId,
    borrow_amount: assetAmt(opts.amount),
    extensions: [],
  }];
  const repay: Operation = [repayId, {
    fee: { amount: 0, asset_id: '1.3.0' },
    account: opts.accountId,
    fund_id: opts.fundId,
    repay_amount: assetAmt(opts.amount),
    fund_fee: assetAmt(fee),
    extensions: [],
  }];
  assertFlashLoanPaired([borrow, repay]);
  return [borrow, repay];
}

export { OPS_BY_NAME };
