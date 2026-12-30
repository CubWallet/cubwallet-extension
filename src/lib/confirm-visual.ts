/**
 * Plain-language confirmation headlines and structured amounts/parties
 * for the approval UI. Object ids stay out of the headline; they belong
 * in the collapsed details. Shared by the UI and unit tests.
 */
import { formatAmount } from './amount';
import { OPS_BY_ID, Operation, Transaction } from './ops';
import type { Resolved } from './describe';
import { NULL_ACCOUNT_ID } from './account-control';

export interface ConfirmAssetAmt {
  assetId: string;
  symbol: string;
  display: string;
  precision: number;
  raw?: string;
  approx?: boolean;
}

export interface ConfirmParty {
  id: string;
  name: string;
}

export interface ConfirmVisual {
  headlineZh: string;
  headlineEn: string;
  send?: ConfirmAssetAmt;
  receive?: ConfirmAssetAmt;
  from?: ConfirmParty;
  to?: ConfirmParty;
}

/** Warnings that must stay visible as a banner; everything else goes into details. */
export function isDangerWarning(w: string): boolean {
  return (
    w.startsWith('⚠️')
    || /无法解析|权重不足|签名会失败|找不到提案|不能由用户签名|可能被永久夺走|失去.*控制/.test(w)
    || /could not be resolved|could not parse the on-chain proposal|was not found on chain|cannot be signed by a user|insufficient weight/i.test(w)
  );
}

function party(r: Resolved, id: unknown): ConfirmParty {
  const s = String(id ?? '');
  if (s === NULL_ACCOUNT_ID) {
    return { id: s, name: r.lang === 'en' ? 'null account (burn)' : '空账户（销毁）' };
  }
  return { id: s, name: r.accounts[s] || s };
}

function assetAmt(r: Resolved, a: any, approx = false): ConfirmAssetAmt | undefined {
  if (!a || a.asset_id == null || a.amount == null) return undefined;
  const id = String(a.asset_id);
  const info = r.assets[id];
  const precision = info?.precision ?? 0;
  const symbol = info?.symbol ?? id;
  const display = info
    ? `${formatAmount(a.amount, info.precision)} ${info.symbol}`
    : `${a.amount} (${id})`;
  return { assetId: id, symbol, display, precision, raw: String(a.amount), approx };
}

function amtText(a: ConfirmAssetAmt | undefined): string {
  return a?.display ?? '';
}

function nameOf(p: ConfirmParty | undefined): string {
  return p?.name ?? '';
}

export function confirmVisual(op: Operation, r: Resolved): ConfirmVisual {
  const def = OPS_BY_ID.get(op[0]);
  const d: any = op[1] ?? {};
  const name = def?.name ?? '';
  const label = def?.label ?? `操作 #${op[0]}`;
  const labelEn = name
    ? name.split('_').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
    : `Operation #${op[0]}`;
  const empty: ConfirmVisual = { headlineZh: label, headlineEn: /虚拟/.test(label) && !/virtual/i.test(labelEn) ? `${labelEn} (virtual)` : labelEn };

  switch (name) {
    case 'transfer': {
      const send = assetAmt(r, d.amount);
      const from = party(r, d.from);
      const to = party(r, d.to);
      return {
        headlineZh: `转账 ${amtText(send)} 给 ${nameOf(to)}`,
        headlineEn: `Send ${amtText(send)} to ${nameOf(to)}`,
        send, from, to,
      };
    }
    case 'override_transfer': {
      const send = assetAmt(r, d.amount);
      const from = party(r, d.from);
      const to = party(r, d.to);
      return {
        headlineZh: `强制转账 ${amtText(send)} 给 ${nameOf(to)}`,
        headlineEn: `Force-transfer ${amtText(send)} to ${nameOf(to)}`,
        send, from, to,
      };
    }
    case 'liquidity_pool_exchange': {
      const send = assetAmt(r, d.amount_to_sell);
      const receive = assetAmt(r, d.min_to_receive, true);
      return {
        headlineZh: `用 ${amtText(send)} 换 约 ${amtText(receive)}`,
        headlineEn: `Swap ${amtText(send)} for about ${amtText(receive)}`,
        send, receive, from: party(r, d.account),
      };
    }
    case 'limit_order_create': {
      const send = assetAmt(r, d.amount_to_sell);
      const receive = assetAmt(r, d.min_to_receive);
      return {
        headlineZh: `挂单卖出 ${amtText(send)}，至少买入 ${amtText(receive)}${d.fill_or_kill ? '，全部成交否则取消' : ''}`,
        headlineEn: `Place order: sell ${amtText(send)}, receive at least ${amtText(receive)}${d.fill_or_kill ? ', fill or kill' : ''}`,
        send, receive, from: party(r, d.seller),
      };
    }
    case 'limit_order_cancel':
      return { headlineZh: d.order ? `撤单 ${d.order}` : '撤单', headlineEn: d.order ? `Cancel order ${d.order}` : 'Cancel order' };
    case 'limit_order_update':
      return { headlineZh: d.order ? `改单 ${d.order}` : '改单', headlineEn: d.order ? `Update order ${d.order}` : 'Update order' };
    case 'fill_order': {
      const send = assetAmt(r, d.pays);
      const receive = assetAmt(r, d.receives);
      return {
        headlineZh: `成交 ${amtText(send)} → ${amtText(receive)}`,
        headlineEn: `Filled ${amtText(send)} → ${amtText(receive)}`,
        send, receive,
      };
    }
    case 'account_upgrade':
      return d.upgrade_to_lifetime_member
        ? { headlineZh: '升级终身会员', headlineEn: 'Upgrade to lifetime member', from: party(r, d.account_to_upgrade) }
        : { ...empty, from: party(r, d.account_to_upgrade) };
    case 'account_update': {
      const partsZh: string[] = [];
      const partsEn: string[] = [];
      if (d.owner) { partsZh.push('OWNER 权限'); partsEn.push('owner authority'); }
      if (d.active) { partsZh.push('ACTIVE 权限'); partsEn.push('active authority'); }
      if (d.extensions?.owner_special_authority || d.extensions?.active_special_authority) {
        partsZh.push('特殊权限'); partsEn.push('special authority');
      }
      if (d.new_options) { partsZh.push('账户选项'); partsEn.push('account options'); }
      const whatZh = partsZh.join('、') || '账户';
      const whatEn = partsEn.join(', ') || 'account';
      return {
        headlineZh: `修改 ${whatZh}`,
        headlineEn: `Update ${whatEn}`,
        from: party(r, d.account),
      };
    }
    case 'account_create':
      return {
        headlineZh: `注册账户 ${d.name ?? ''}`.trim(),
        headlineEn: `Register account ${d.name ?? ''}`.trim(),
        from: party(r, d.registrar),
      };
    case 'account_transfer': {
      const to = party(r, d.new_owner);
      return {
        headlineZh: `转让账户给 ${nameOf(to)}`,
        headlineEn: `Transfer account to ${nameOf(to)}`,
        from: party(r, d.account_id), to,
      };
    }
    case 'account_whitelist':
      return {
        headlineZh: '设置账户名单',
        headlineEn: 'Update account listing',
        from: party(r, d.authorizing_account),
        to: party(r, d.account_to_list),
      };
    case 'proposal_create': {
      const n = (d.proposed_ops ?? []).length;
      return {
        headlineZh: `创建提案（${n} 个操作）`,
        headlineEn: `Create proposal (${n} operation${n === 1 ? '' : 's'})`,
        from: party(r, d.fee_paying_account),
      };
    }
    case 'proposal_update': {
      const adds = [...(d.active_approvals_to_add ?? []), ...(d.owner_approvals_to_add ?? []), ...(d.key_approvals_to_add ?? [])];
      const approve = adds.length > 0;
      return {
        headlineZh: approve ? '批准提案' : '撤销批准提案',
        headlineEn: approve ? 'Approve proposal' : 'Remove proposal approval',
        from: party(r, d.fee_paying_account),
      };
    }
    case 'proposal_delete':
      return { headlineZh: '删除提案', headlineEn: 'Delete proposal', from: party(r, d.fee_paying_account) };
    case 'asset_issue': {
      const send = assetAmt(r, d.asset_to_issue);
      const to = party(r, d.issue_to_account);
      return {
        headlineZh: `发行 ${amtText(send)} 给 ${nameOf(to)}`,
        headlineEn: `Issue ${amtText(send)} to ${nameOf(to)}`,
        send, to, from: party(r, d.issuer),
      };
    }
    case 'asset_reserve': {
      const send = assetAmt(r, d.amount_to_reserve);
      return { headlineZh: `销毁 ${amtText(send)}`, headlineEn: `Burn ${amtText(send)}`, send, from: party(r, d.payer) };
    }
    case 'asset_create':
      return { headlineZh: `创建资产 ${d.symbol ?? ''}`.trim(), headlineEn: `Create asset ${d.symbol ?? ''}`.trim(), from: party(r, d.issuer) };
    case 'asset_update':
      return { headlineZh: '修改资产参数', headlineEn: 'Update asset', from: party(r, d.issuer) };
    case 'asset_update_bitasset':
      return { headlineZh: label, headlineEn: 'Update smartcoin parameters', from: party(r, d.issuer) };
    case 'asset_update_feed_producers':
      return { headlineZh: label, headlineEn: 'Update feed producers', from: party(r, d.issuer) };
    case 'asset_global_settle':
      return { headlineZh: label, headlineEn: 'Globally settle asset', from: party(r, d.issuer) };
    case 'asset_publish_feed':
      return { headlineZh: label, headlineEn: 'Publish price feed', from: party(r, d.publisher) };
    case 'asset_settle_cancel':
      return { headlineZh: label, headlineEn: 'Cancel force settlement', from: party(r, d.account) };
    case 'fba_distribute':
      return { headlineZh: label, headlineEn: 'Distribute fee-backed asset', from: party(r, d.account_id) };
    case 'execute_bid':
      return { headlineZh: label, headlineEn: 'Execute collateral bid', from: party(r, d.bidder) };
    case 'htlc_redeemed':
      return { headlineZh: label, headlineEn: 'HTLC redeemed', from: party(r, d.redeemer) };
    case 'htlc_refund':
      return { headlineZh: label, headlineEn: 'Refund HTLC', to: party(r, d.to) };
    case 'credit_deal_expired':
      return { headlineZh: label, headlineEn: 'Credit deal expired', from: party(r, d.borrower) };
    case 'asset_update_issuer': {
      const to = party(r, d.new_issuer);
      return { headlineZh: `转让资产发行人给 ${nameOf(to)}`, headlineEn: `Transfer asset issuer to ${nameOf(to)}`, from: party(r, d.issuer), to };
    }
    case 'asset_settle': {
      const send = assetAmt(r, d.amount);
      return { headlineZh: `强制清算 ${amtText(send)}`, headlineEn: `Force-settle ${amtText(send)}`, send, from: party(r, d.account) };
    }
    case 'call_order_update':
      return { headlineZh: '调整债仓', headlineEn: 'Update debt position', from: party(r, d.funding_account) };
    case 'liquidity_pool_deposit': {
      const send = assetAmt(r, d.amount_a);
      const receive = assetAmt(r, d.amount_b);
      return {
        headlineZh: `向流动池注入 ${amtText(send)} + ${amtText(receive)}`,
        headlineEn: `Deposit ${amtText(send)} + ${amtText(receive)} into pool`,
        send, receive, from: party(r, d.account),
      };
    }
    case 'liquidity_pool_withdraw': {
      const send = assetAmt(r, d.share_amount);
      return { headlineZh: `从流动池赎回 ${amtText(send)}`, headlineEn: `Withdraw ${amtText(send)} from pool`, send, from: party(r, d.account) };
    }
    case 'liquidity_pool_create':
      return { headlineZh: '创建流动池', headlineEn: 'Create liquidity pool', from: party(r, d.account) };
    case 'liquidity_pool_delete':
      return { headlineZh: '删除流动池', headlineEn: 'Delete liquidity pool', from: party(r, d.account) };
    case 'liquidity_pool_update':
      return { headlineZh: '修改流动池费率', headlineEn: 'Update pool fees', from: party(r, d.account) };
    case 'vesting_balance_create': {
      const send = assetAmt(r, d.amount);
      return { headlineZh: `锁仓 ${amtText(send)}`, headlineEn: `Lock ${amtText(send)}`, send, from: party(r, d.creator), to: party(r, d.owner) };
    }
    case 'vesting_balance_withdraw': {
      const send = assetAmt(r, d.amount);
      return { headlineZh: `提取锁仓 ${amtText(send)}`, headlineEn: `Withdraw locked ${amtText(send)}`, send, from: party(r, d.owner) };
    }
    case 'htlc_create': {
      const send = assetAmt(r, d.amount);
      const to = party(r, d.to);
      return { headlineZh: `创建 HTLC：${amtText(send)} 给 ${nameOf(to)}`, headlineEn: `Create HTLC: ${amtText(send)} to ${nameOf(to)}`, send, from: party(r, d.from), to };
    }
    case 'htlc_redeem':
      return { headlineZh: '兑付 HTLC', headlineEn: 'Redeem HTLC', from: party(r, d.redeemer) };
    case 'htlc_extend':
      return { headlineZh: '延长 HTLC', headlineEn: 'Extend HTLC', from: party(r, d.update_issuer) };
    case 'transfer_to_blind': {
      const send = assetAmt(r, d.amount);
      return { headlineZh: `转入隐私余额 ${amtText(send)}`, headlineEn: `Transfer ${amtText(send)} to blinded balance`, send, from: party(r, d.from) };
    }
    case 'transfer_from_blind': {
      const send = assetAmt(r, d.amount);
      const to = party(r, d.to);
      return { headlineZh: `从隐私余额转出 ${amtText(send)} 到 ${nameOf(to)}`, headlineEn: `Transfer ${amtText(send)} from blinded balance to ${nameOf(to)}`, send, to };
    }
    case 'blind_transfer':
      return { headlineZh: '隐私转账', headlineEn: 'Blinded transfer' };
    case 'withdraw_permission_create':
      return { headlineZh: '授权定期提款', headlineEn: 'Create withdrawal permission', from: party(r, d.withdraw_from_account), to: party(r, d.authorized_account) };
    case 'withdraw_permission_claim': {
      const send = assetAmt(r, d.amount_to_withdraw);
      return { headlineZh: `按授权提取 ${amtText(send)}`, headlineEn: `Claim ${amtText(send)} under withdrawal permission`, send, from: party(r, d.withdraw_from_account), to: party(r, d.withdraw_to_account) };
    }
    case 'withdraw_permission_delete':
      return { headlineZh: '撤销提款授权', headlineEn: 'Delete withdrawal permission', from: party(r, d.withdraw_from_account) };
    case 'withdraw_permission_update':
      return { headlineZh: '修改提款授权', headlineEn: 'Update withdrawal permission', from: party(r, d.withdraw_from_account) };
    case 'samet_fund_borrow': {
      const send = assetAmt(r, d.borrow_amount);
      return { headlineZh: `闪电贷借入 ${amtText(send)}`, headlineEn: `Flash-borrow ${amtText(send)}`, send, from: party(r, d.borrower) };
    }
    case 'samet_fund_repay': {
      const send = assetAmt(r, d.repay_amount);
      return { headlineZh: `偿还闪电贷 ${amtText(send)}`, headlineEn: `Repay flash loan ${amtText(send)}`, send, from: party(r, d.account) };
    }
    case 'samet_fund_create':
      return { headlineZh: '创建闪电贷资金池', headlineEn: 'Create same-T fund', from: party(r, d.owner_account) };
    case 'samet_fund_delete':
      return { headlineZh: '删除闪电贷资金池', headlineEn: 'Delete same-T fund', from: party(r, d.owner_account) };
    case 'samet_fund_update':
      return { headlineZh: '修改闪电贷资金池', headlineEn: 'Update same-T fund', from: party(r, d.owner_account) };
    case 'credit_offer_accept': {
      const send = assetAmt(r, d.borrow_amount);
      const receive = assetAmt(r, d.collateral);
      return { headlineZh: `借款 ${amtText(send)}，抵押 ${amtText(receive)}`, headlineEn: `Borrow ${amtText(send)} against ${amtText(receive)}`, send, receive, from: party(r, d.borrower) };
    }
    case 'credit_deal_repay': {
      const send = assetAmt(r, d.repay_amount);
      return { headlineZh: `偿还借贷 ${amtText(send)}`, headlineEn: `Repay credit deal ${amtText(send)}`, send, from: party(r, d.account) };
    }
    case 'credit_offer_create':
      return { headlineZh: '创建借贷报价', headlineEn: 'Create credit offer', from: party(r, d.owner_account) };
    case 'credit_offer_delete':
      return { headlineZh: '删除借贷报价', headlineEn: 'Delete credit offer', from: party(r, d.owner_account) };
    case 'credit_offer_update':
      return { headlineZh: '修改借贷报价', headlineEn: 'Update credit offer', from: party(r, d.owner_account) };
    case 'credit_deal_update':
      return { headlineZh: '修改借贷设置', headlineEn: 'Update credit deal', from: party(r, d.account) };
    case 'ticket_create': {
      const send = assetAmt(r, d.amount);
      return { headlineZh: `创建投票锁仓 ${amtText(send)}`, headlineEn: `Create voting lock ${amtText(send)}`, send, from: party(r, d.account) };
    }
    case 'ticket_update':
      return { headlineZh: '修改投票锁仓票', headlineEn: 'Update voting lock', from: party(r, d.account) };
    case 'custom_authority_create':
      return { headlineZh: '创建自定义权限', headlineEn: 'Create custom authority', from: party(r, d.account) };
    case 'custom_authority_update':
      return { headlineZh: '修改自定义权限', headlineEn: 'Update custom authority', from: party(r, d.account) };
    case 'custom_authority_delete':
      return { headlineZh: '删除自定义权限', headlineEn: 'Delete custom authority', from: party(r, d.account) };
    case 'balance_claim': {
      const send = assetAmt(r, d.total_claimed);
      return { headlineZh: `领取余额 ${amtText(send)}`, headlineEn: `Claim balance ${amtText(send)}`, send, to: party(r, d.deposit_to_account) };
    }
    case 'asset_claim_fees': {
      const send = assetAmt(r, d.amount_to_claim);
      return { headlineZh: `提取市场手续费 ${amtText(send)}`, headlineEn: `Claim market fees ${amtText(send)}`, send, from: party(r, d.issuer) };
    }
    case 'asset_claim_pool': {
      const send = assetAmt(r, d.amount_to_claim);
      return { headlineZh: `提取手续费池 ${amtText(send)}`, headlineEn: `Claim fee pool ${amtText(send)}`, send, from: party(r, d.issuer) };
    }
    case 'asset_fund_fee_pool': {
      const send = assetAmt(r, { amount: d.amount, asset_id: '1.3.0' });
      return { headlineZh: `向手续费池注资 ${amtText(send)}`, headlineEn: `Fund fee pool with ${amtText(send)}`, send, from: party(r, d.from_account) };
    }
    case 'bid_collateral':
      return { headlineZh: '竞价追加抵押', headlineEn: 'Bid collateral', from: party(r, d.bidder) };
    case 'worker_create':
      return { headlineZh: `创建预算项目${d.name ? `「${d.name}」` : ''}`.trim(), headlineEn: `Create worker${d.name ? ` “${d.name}”` : ''}`.trim(), from: party(r, d.owner) };
    case 'witness_create':
      return { headlineZh: '申请成为见证人', headlineEn: 'Register as witness', from: party(r, d.witness_account) };
    case 'witness_update':
      return { headlineZh: '修改见证人信息', headlineEn: 'Update witness', from: party(r, d.witness_account) };
    case 'committee_member_create':
      return { headlineZh: '申请成为理事会成员', headlineEn: 'Register as committee member', from: party(r, d.committee_member_account) };
    case 'committee_member_update':
      return { headlineZh: '修改理事信息', headlineEn: 'Update committee member', from: party(r, d.committee_member_account) };
    case 'committee_member_update_global_parameters':
      return { headlineZh: '修改全局链参数', headlineEn: 'Update global chain parameters' };
    case 'assert':
      return { headlineZh: '提交链上断言', headlineEn: 'Submit on-chain assertion', from: party(r, d.fee_paying_account) };
    case 'custom':
      return { headlineZh: '提交自定义数据', headlineEn: 'Submit custom data', from: party(r, d.payer) };
    default:
      return empty;
  }
}

export function headlineOf(op: Operation, r: Resolved): string {
  const v = confirmVisual(op, r);
  return r.lang === 'en' ? v.headlineEn : v.headlineZh;
}

/** Sum per-op fees in a transaction (usually a single asset). */
export function txFeeSummary(tx: Transaction, r: Resolved): ConfirmAssetAmt | null {
  const byAsset = new Map<string, bigint>();
  for (const op of tx.operations) {
    const fee = (op[1] as any)?.fee;
    if (!fee || fee.amount == null || fee.asset_id == null) continue;
    const id = String(fee.asset_id);
    byAsset.set(id, (byAsset.get(id) ?? 0n) + BigInt(String(fee.amount)));
  }
  if (byAsset.size === 0) return null;
  // Prefer the first (typical) fee asset; if several, join displays later in the UI.
  const [assetId, raw] = [...byAsset.entries()][0]!;
  const info = r.assets[assetId];
  const precision = info?.precision ?? 0;
  const symbol = info?.symbol ?? assetId;
  const display = info ? `${formatAmount(raw.toString(), info.precision)} ${info.symbol}` : `${raw.toString()} ${assetId}`;
  const extra = byAsset.size > 1
    ? ' + ' + [...byAsset.entries()].slice(1).map(([id, amt]) => {
      const a = r.assets[id];
      return a ? `${formatAmount(amt.toString(), a.precision)} ${a.symbol}` : `${amt} ${id}`;
    }).join(' + ')
    : '';
  return { assetId, symbol, display: display + extra, precision, raw: raw.toString() };
}
