/**
 * Wallet-native DeFi operations: voting tickets (lock), samet-fund flash loans,
 * lifetime-member upgrade, and witness create / update. Pure validation so the
 * service worker and tests share the same rules. Flash-loan borrow must be paired
 * with repay in the same tx.
 */
import { biError } from './amount';
import { OPS_BY_ID, OPS_BY_NAME, MAX_OPS_PER_LEVEL, MAX_PROPOSAL_DEPTH } from './ops';
import type { Operation } from './ops';
import { assertWitnessPayload, isWitnessOpName } from './witness-ops';
import { ASSET_OP_NAMES, assertAssetOpShape } from './asset-ops';
import { assertPoolCreateBundle, assertPoolCreateShape } from './pool-create';
import { GRAPHENE_100_PERCENT, TAKE_PROFIT_EXPIRATION_MAX_SEC, takeProfitFromOnFill } from './limit-order';

export const WALLET_DEFI_OPS = [
  'ticket_create', 'ticket_update',
  'samet_fund_create', 'samet_fund_delete', 'samet_fund_update',
  'samet_fund_borrow', 'samet_fund_repay',
  'account_upgrade',
  'call_order_update', 'bid_collateral',
  'liquidity_pool_deposit', 'liquidity_pool_withdraw',
  'liquidity_pool_create', 'liquidity_pool_delete', 'liquidity_pool_exchange', 'liquidity_pool_update',
  'limit_order_create', 'limit_order_cancel', 'limit_order_update',
  'account_update',
  'proposal_create', 'proposal_update', 'proposal_delete',
  'witness_create', 'witness_update',
  'vesting_balance_create', 'vesting_balance_withdraw',
  'credit_offer_create', 'credit_offer_delete', 'credit_offer_update', 'credit_offer_accept',
  'credit_deal_repay', 'credit_deal_update',
  'htlc_create', 'htlc_redeem', 'htlc_extend',
  ...ASSET_OP_NAMES,
] as const;

/**
 * Operations a wallet-built proposal may wrap. Virtual operations stay out.
 * Nested proposal_create is not in this list; depth is still capped at MAX_PROPOSAL_DEPTH.
 */
export const PROPOSABLE_OPS = [
  'transfer', 'account_update',
  'limit_order_create', 'limit_order_cancel', 'limit_order_update',
  'call_order_update', 'bid_collateral',
  'liquidity_pool_create', 'liquidity_pool_delete', 'liquidity_pool_deposit', 'liquidity_pool_withdraw',
  'liquidity_pool_exchange', 'liquidity_pool_update',
  'account_upgrade',
  'ticket_create', 'ticket_update',
  'witness_create', 'witness_update',
  'vesting_balance_create', 'vesting_balance_withdraw',
  'samet_fund_create', 'samet_fund_delete', 'samet_fund_update', 'samet_fund_borrow', 'samet_fund_repay',
  'credit_offer_create', 'credit_offer_delete', 'credit_offer_update', 'credit_offer_accept',
  'credit_deal_repay', 'credit_deal_update',
  'htlc_create', 'htlc_redeem', 'htlc_extend',
  ...ASSET_OP_NAMES,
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

/**
 * Fee rate stored as millionths of the amount (10_000 = 1%).
 * Uses enough decimals that a small rate such as 10 (0.001%) is not rounded to 0.00%.
 */
export function feeRatePercent(millionths: number): string {
  if (!Number.isFinite(millionths)) return '—';
  const pct = millionths / 10_000;
  const abs = Math.abs(pct);
  const decimals = abs === 0 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  const text = pct.toFixed(decimals).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `${text}%`;
}

/** BitShares lifetime membership: self lifetime_referrer, or expiration at time_point_sec::maximum (2106-02-07). 1970-01-01 is a basic/expired account, not LTM. */
export function isLifetimeMember(acc: { id: string; lifetime_referrer?: string; membership_expiration_date?: string }): boolean {
  if (acc.lifetime_referrer && acc.lifetime_referrer === acc.id) return true;
  const exp = String(acc.membership_expiration_date ?? '');
  return exp.startsWith('2106-');
}

export function fundFeeAmount(borrowAmount: bigint, feeRate: number): bigint {
  if (!Number.isInteger(feeRate) || feeRate < 0 || feeRate > Number(SAMET_FEE_DENOM)) {
    throw biError('费率必须是 0–1000000 的整数(百万分比)', 'Fee rate must be an integer from 0 to 1000000 (millionths)');
  }
  if (borrowAmount < 0n) throw biError('借款数量无效', 'Invalid borrow amount');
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
    limit_order_update: 'seller',
    account_update: 'account',
    vesting_balance_create: 'creator',
    vesting_balance_withdraw: 'owner',
    credit_offer_create: 'owner_account',
    credit_offer_delete: 'owner_account',
    credit_offer_update: 'owner_account',
    credit_offer_accept: 'borrower',
    credit_deal_repay: 'account',
    credit_deal_update: 'account',
    htlc_create: 'from',
    htlc_redeem: 'redeemer',
    htlc_extend: 'update_issuer',
    liquidity_pool_create: 'account',
    liquidity_pool_delete: 'account',
    liquidity_pool_exchange: 'account',
    liquidity_pool_update: 'account',
    asset_create: 'issuer',
    asset_update: 'issuer',
    asset_update_bitasset: 'issuer',
    asset_update_feed_producers: 'issuer',
    asset_issue: 'issuer',
    asset_reserve: 'payer',
    asset_fund_fee_pool: 'from_account',
    asset_claim_fees: 'issuer',
    asset_claim_pool: 'issuer',
    asset_publish_feed: 'publisher',
    asset_update_issuer: 'issuer',
    proposal_create: 'fee_paying_account',
    proposal_update: 'fee_paying_account',
    proposal_delete: 'fee_paying_account',
    witness_create: 'witness_account',
    witness_update: 'witness_account',
  };
  const k = keys[name];
  return k ? String(data[k] ?? '') : undefined;
}

/** Reject any op outside the DeFi allowlist, and require all account fields to be `accountId`. */
export function assertWalletDefiOps(ops: Operation[], accountId: string, prefix?: string): void {
  if (!ops.length) throw new Error('交易没有操作');
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const witnessOps = ops.filter((op) => isWitnessOpName(opName(op)));
  if (witnessOps.length && (ops.length !== 1 || witnessOps.length !== 1)) throw new Error('见证人操作必须单独提交');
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
    if (opName(op) === 'limit_order_cancel') assertLimitCancelShape(op[1] as Record<string, unknown>);
    if (opName(op) === 'limit_order_update') assertLimitUpdateShape(op[1] as Record<string, unknown>);
    if ((ASSET_OP_NAMES as readonly string[]).includes(opName(op))) assertAssetOpShape(opName(op), op[1] as Record<string, unknown>);
    if (opName(op) === 'vesting_balance_withdraw') {
      const id = String((op[1] as { vesting_balance?: string }).vesting_balance ?? '');
      if (!/^1\.13\.\d+$/.test(id)) throw new Error('锁仓余额 ID 格式不正确');
    }
    if (opName(op) === 'proposal_create') assertProposalCreateShape(op[1] as Record<string, unknown>, prefix);
    if (opName(op) === 'proposal_update') assertProposalUpdateShape(op[1] as Record<string, unknown>, accountId);
    if (opName(op) === 'proposal_delete') {
      const d = op[1] as { proposal?: string; using_owner_authority?: unknown };
      if (!/^1\.10\.\d+$/.test(String(d.proposal ?? ''))) throw new Error('提案 ID 格式不正确');
      if (typeof d.using_owner_authority !== 'boolean') throw new Error('proposal_delete 须指定 using_owner_authority');
    }
    if (isWitnessOpName(opName(op))) {
      if (!prefix) throw new Error('见证人操作需要网络前缀');
      assertWitnessPayload(opName(op) as 'witness_create' | 'witness_update', op[1] as Record<string, unknown>, prefix);
    }
    if (opName(op) === 'liquidity_pool_deposit' || opName(op) === 'liquidity_pool_withdraw') {
      const pool = String((op[1] as { pool?: string }).pool ?? '');
      if (!/^1\.19\.\d+$/.test(pool)) throw new Error('流动池 ID 格式不正确');
    }
    if (opName(op) === 'liquidity_pool_create') assertPoolCreateShape(op[1] as Record<string, unknown>);
    if (isCreditOrHtlc(opName(op))) assertCreditOrHtlc(opName(op), op[1] as Record<string, unknown>);
  }
  assertPoolCreateBundle(ops);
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
  const ext = d.extensions;
  const onFill = ext && !Array.isArray(ext) ? (ext as { on_fill?: unknown }).on_fill : undefined;
  if (onFill == null) return;
  if (!Array.isArray(onFill) || onFill.length !== 1) throw new Error('止盈动作须恰好一项');
  const action = takeProfitFromOnFill(onFill);
  if (!action) throw new Error('止盈动作无效');
  if (!/^1\.3\.\d+$/.test(action.fee_asset_id)) throw new Error('止盈手续费资产无效');
  if (!Number.isInteger(action.spread_percent) || action.spread_percent <= 0) throw new Error('止盈价差必须大于 0');
  if (!Number.isInteger(action.size_percent) || action.size_percent <= 0 || action.size_percent > GRAPHENE_100_PERCENT) throw new Error('止盈数量须在 0% 到 100% 之间');
  if (!Number.isInteger(action.expiration_seconds) || action.expiration_seconds <= 0 || action.expiration_seconds > TAKE_PROFIT_EXPIRATION_MAX_SEC) throw new Error('止盈有效期必须大于 0 秒');
}

function assertLimitCancelShape(d: Record<string, unknown>): void {
  const order = String(d.order ?? '');
  if (!/^1\.7\.\d+$/.test(order)) throw new Error('订单 ID 格式不正确');
}

function assertLimitUpdateShape(d: Record<string, unknown>): void {
  assertLimitCancelShape(d);
  if (!/^1\.2\.\d+$/.test(String(d.seller ?? ''))) throw new Error('改单账户无效');
  const price = d.new_price as { base?: unknown; quote?: unknown } | undefined;
  const delta = d.delta_amount_to_sell;
  if (!price && delta == null && !d.new_expiration) throw biError('改单至少要修改价格、数量或过期时间', 'Change the price, the amount, or the expiration');
  if (price) {
    if (signedInt(price.base, '价格') <= 0n || signedInt(price.quote, '价格') <= 0n) throw new Error('新价格必须大于 0');
    assetIdOf(price.base, '价格');
    assetIdOf(price.quote, '价格');
  }
  if (delta != null) {
    signedInt(delta, '数量变化');
    assetIdOf(delta, '数量变化');
  }
}

function assertAccountId(id: unknown, label: string): void {
  if (!/^1\.2\.\d+$/.test(String(id ?? ''))) throw new Error(`${label}账户无效`);
}

function assertVotingOptions(opts: unknown): void {
  if (!opts || typeof opts !== 'object') throw new Error('投票选项无效');
  const o = opts as Record<string, unknown>;
  if (typeof o.memo_key !== 'string' || !o.memo_key) throw new Error('投票选项缺少备注公钥');
  if (!/^1\.2\.\d+$/.test(String(o.voting_account ?? ''))) throw new Error('投票代理账户无效');
  if (!Array.isArray(o.votes)) throw new Error('投票列表无效');
  if (!Number.isInteger(Number(o.num_witness)) || !Number.isInteger(Number(o.num_committee))) throw new Error('投票数量无效');
}

/** How many proposal_create wrappers sit above `depth` (0 = the op itself). */
export function proposalNesting(op: Operation, depth = 0): number {
  if (depth > MAX_PROPOSAL_DEPTH) return depth;
  if (opName(op) !== 'proposal_create') return depth;
  const inner = ((op[1] as { proposed_ops?: { op: Operation }[] }).proposed_ops ?? []);
  let max = depth + 1;
  for (const w of inner) {
    if (w?.op) max = Math.max(max, proposalNesting(w.op, depth + 1));
  }
  return max;
}

function assertProposableOp(op: Operation, prefix: string | undefined, depth: number): void {
  if (depth > MAX_PROPOSAL_DEPTH) throw new Error('提案嵌套过深');
  const def = OPS_BY_ID.get(op[0]);
  const name = opName(op);
  if (def?.virtual) throw new Error(`${name} 是链上自动生成的虚拟操作,不能放进提案`);
  if (!PROPOSABLE_OPS.includes(name as typeof PROPOSABLE_OPS[number])) throw new Error(`钱包内提案不支持操作 ${name}`);
  const x = op[1] as Record<string, any>;
  if (name === 'transfer') {
    assertAccountId(x.from, '提案转账付款');
    assertAccountId(x.to, '提案转账收款');
    if (x.from === x.to) throw new Error('提案转账的付款方与收款方不能相同');
    if (signedInt(x.amount, '转账') <= 0n) throw new Error('提案转账数量必须大于 0');
    assetIdOf(x.amount, '转账');
  } else if (name === 'account_update') {
    assertAccountId(x.account, '提案修改的');
    const ext = x.extensions;
    if (ext && !Array.isArray(ext) && (ext.owner_special_authority || ext.active_special_authority)) throw new Error('钱包内提案不得设置特殊权限');
    if (x.owner || x.active) {
      if (x.new_options) throw new Error('钱包内权限提案不修改账户选项');
    } else if (x.new_options) {
      assertVotingOptions(x.new_options);
    } else throw new Error('提案修改权限须包含 owner 或 active,或包含投票选项');
  } else if (name === 'limit_order_create') assertLimitCreateShape(x);
  else if (name === 'limit_order_cancel') assertLimitCancelShape(x);
  else if (name === 'limit_order_update') assertLimitUpdateShape(x);
  else if (name === 'call_order_update') assertCallOrderShape(x);
  else if (name === 'bid_collateral') assertBidShape(x);
  else if (name === 'account_upgrade' && x.upgrade_to_lifetime_member !== true) throw new Error('账户升级必须选择终身会员');
  else if (name === 'ticket_create' || name === 'ticket_update') {
    const t = Number(x.target_type);
    if (!Number.isInteger(t) || t < 0 || t > 4) throw new Error('锁仓类型无效');
  } else if (name === 'liquidity_pool_create') assertPoolCreateShape(x);
  else if (name === 'liquidity_pool_deposit' || name === 'liquidity_pool_withdraw' || name === 'liquidity_pool_exchange' || name === 'liquidity_pool_update' || name === 'liquidity_pool_delete') {
    if (!/^1\.19\.\d+$/.test(String(x.pool ?? ''))) throw new Error('流动池 ID 格式不正确');
  } else if (isWitnessOpName(name)) {
    if (!prefix) throw new Error('见证人操作需要网络前缀');
    assertWitnessPayload(name, x, prefix);
  } else if ((ASSET_OP_NAMES as readonly string[]).includes(name)) assertAssetOpShape(name, x);
  else if (name === 'vesting_balance_withdraw' && !/^1\.13\.\d+$/.test(String(x.vesting_balance ?? ''))) throw new Error('锁仓余额 ID 格式不正确');
  else if (name === 'vesting_balance_create') {
    assertAccountId(x.creator, '锁仓创建');
    assertAccountId(x.owner, '锁仓接收');
  } else if (isCreditOrHtlc(name)) assertCreditOrHtlc(name, x);
}

const CREDIT_HTLC = new Set([
  'credit_offer_create', 'credit_offer_delete', 'credit_offer_update', 'credit_offer_accept',
  'credit_deal_repay', 'credit_deal_update',
  'htlc_create', 'htlc_redeem', 'htlc_extend',
]);

function isCreditOrHtlc(name: string): boolean {
  return CREDIT_HTLC.has(name);
}

function assertFeeRateField(v: unknown): void {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new Error('费率必须是 0–1000000 的整数');
}

function assertAutoRepay(v: unknown): void {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 2) throw new Error('自动还款类型无效');
}

function assertHtlcHash(v: unknown): void {
  if (!Array.isArray(v) || v.length !== 2) throw new Error('原像哈希格式不正确');
  const idx = Number(v[0]);
  const hex = String(v[1] ?? '');
  const len = idx === 2 ? 64 : (idx === 0 || idx === 3) ? 40 : 0;
  if (!len || !/^[0-9a-fA-F]+$/.test(hex) || hex.length !== len) throw new Error('原像哈希长度与算法不符');
}

function assertCreditOrHtlc(name: string, d: Record<string, unknown>): void {
  if (name === 'credit_offer_create') {
    if (!/^1\.3\.\d+$/.test(String(d.asset_type ?? ''))) throw new Error('借贷资产无效');
    if (signedInt(d.balance, '出借') <= 0n) throw new Error('出借数量必须大于 0');
    assertFeeRateField(d.fee_rate);
    if (!Number.isInteger(Number(d.max_duration_seconds)) || Number(d.max_duration_seconds) <= 0) throw new Error('最长期限无效');
    if (signedInt(d.min_deal_amount, '最小成交') < 0n) throw new Error('最小成交数量无效');
    if (typeof d.enabled !== 'boolean') throw new Error('须指定是否启用');
    if (!d.auto_disable_time) throw new Error('须指定自动关闭时间');
  } else if (name === 'credit_offer_delete' || name === 'credit_offer_update' || name === 'credit_offer_accept') {
    if (!/^1\.21\.\d+$/.test(String(d.offer_id ?? ''))) throw new Error('借贷报价 ID 格式不正确');
  }
  if (name === 'credit_offer_update' && d.fee_rate != null) assertFeeRateField(d.fee_rate);
  if (name === 'credit_offer_accept') {
    if (signedInt(d.borrow_amount, '借款') <= 0n) throw new Error('借款数量必须大于 0');
    if (signedInt(d.collateral, '抵押') <= 0n) throw new Error('抵押数量必须大于 0');
    assetIdOf(d.borrow_amount, '借款');
    assetIdOf(d.collateral, '抵押');
    assertFeeRateField(d.max_fee_rate);
    if (!Number.isInteger(Number(d.min_duration_seconds)) || Number(d.min_duration_seconds) < 0) throw new Error('最短期限无效');
  }
  if (name === 'credit_deal_repay' || name === 'credit_deal_update') {
    if (!/^1\.22\.\d+$/.test(String(d.deal_id ?? ''))) throw new Error('借贷合约 ID 格式不正确');
  }
  if (name === 'credit_deal_repay') {
    if (signedInt(d.repay_amount, '还款') <= 0n) throw new Error('还款数量必须大于 0');
    if (signedInt(d.credit_fee, '借贷费') < 0n) throw new Error('借贷费无效');
    assetIdOf(d.repay_amount, '还款');
    assetIdOf(d.credit_fee, '借贷费');
  }
  if (name === 'credit_deal_update') assertAutoRepay(d.auto_repay);
  if (name === 'htlc_create') {
    assertAccountId(d.to, 'HTLC 收款');
    if (signedInt(d.amount, '锁定') <= 0n) throw new Error('锁定数量必须大于 0');
    assetIdOf(d.amount, '锁定');
    assertHtlcHash(d.preimage_hash);
    const size = Number(d.preimage_size);
    if (!Number.isInteger(size) || size < 1 || size > 65535) throw new Error('原像长度必须是 1–65535');
    if (!Number.isInteger(Number(d.claim_period_seconds)) || Number(d.claim_period_seconds) <= 0) throw new Error('领取期限无效');
  }
  if (name === 'htlc_redeem' || name === 'htlc_extend') {
    if (!/^1\.16\.\d+$/.test(String(d.htlc_id ?? ''))) throw new Error('HTLC ID 格式不正确');
  }
  if (name === 'htlc_redeem') {
    const pre = String(d.preimage ?? '');
    if (!/^[0-9a-fA-F]+$/.test(pre) || pre.length < 2 || pre.length % 2 !== 0) throw new Error('原像必须是十六进制');
  }
  if (name === 'htlc_extend' && (!Number.isInteger(Number(d.seconds_to_add)) || Number(d.seconds_to_add) <= 0)) {
    throw new Error('延长时间必须大于 0 秒');
  }
}

function assertProposalCreateShape(d: Record<string, unknown>, prefix?: string, depth = 1): void {
  const inner = d.proposed_ops as { op: Operation }[] | undefined;
  if (!Array.isArray(inner) || !inner.length) throw new Error('提案至少包含一个操作');
  if (inner.length > MAX_OPS_PER_LEVEL) throw new Error(`提案最多 ${MAX_OPS_PER_LEVEL} 个操作`);
  if (depth > MAX_PROPOSAL_DEPTH) throw new Error('提案嵌套过深');
  if (!d.expiration_time) throw new Error('提案须指定过期时间');
  const r = d.review_period_seconds;
  if (r != null && (!Number.isInteger(Number(r)) || Number(r) < 0)) throw new Error('审核期必须是非负整数(秒)');
  const ops: Operation[] = [];
  for (const w of inner) {
    const op = (w && (w as { op?: Operation }).op) as Operation;
    if (!op || !Array.isArray(op)) throw new Error('提案中的操作格式不正确');
    const name = opName(op);
    if (name === 'proposal_create') throw new Error('钱包内提案不能再嵌套提案');
    assertProposableOp(op, prefix, depth);
    ops.push(op);
  }
  if (ops.some((o) => opName(o) === 'samet_fund_borrow' || opName(o) === 'samet_fund_repay')) assertFlashLoanPaired(ops);
  assertPoolCreateBundle(ops);
}

function assertProposalUpdateShape(d: Record<string, unknown>, accountId: string): void {
  if (!/^1\.10\.\d+$/.test(String(d.proposal ?? ''))) throw new Error('提案 ID 格式不正确');
  const list = (k: string) => ((d[k] as string[] | undefined) ?? []).map(String);
  for (const k of ['active_approvals_to_add', 'active_approvals_to_remove', 'owner_approvals_to_add', 'owner_approvals_to_remove']) {
    if (list(k).some((a) => a !== accountId)) throw new Error('只能以当前账户批准或撤销批准');
  }
  const total = ['active_approvals_to_add', 'active_approvals_to_remove', 'owner_approvals_to_add', 'owner_approvals_to_remove', 'key_approvals_to_add', 'key_approvals_to_remove']
    .reduce((s, k) => s + list(k).length, 0);
  if (!total) throw new Error('提案更新没有任何批准变化');
  const both = (a: string, b: string) => list(a).some((x) => list(b).includes(x));
  if (both('active_approvals_to_add', 'active_approvals_to_remove') || both('owner_approvals_to_add', 'owner_approvals_to_remove') || both('key_approvals_to_add', 'key_approvals_to_remove')) {
    throw new Error('同一批准不能同时添加和撤销');
  }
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
