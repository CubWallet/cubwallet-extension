/**
 * Turns a *decoded* transaction (from the exact bytes to be signed) into human-readable
 * Chinese summaries, field rows, risk levels and warnings, for every operation type,
 * including nested proposal operations. Shared by the approval UI and tests.
 */
import { biError, formatAmount } from './amount';
import { OPS_BY_ID, Operation, Risk, Transaction, requiredAuthorities, MAX_PROPOSAL_DEPTH, countOperations, HIGH_RISK_OP_COUNT } from './ops';
import { confirmVisual, headlineOf } from './confirm-visual';
import { isPermanentExpiration, takeProfitFromOnFill, takeProfitSummary } from './limit-order';
import { NULL_ACCOUNT_ID } from './account-control';

export interface Resolved {
  accounts: Record<string, string>; // id -> name
  assets: Record<string, { symbol: string; precision: number; issuer?: string }>;
  myAccounts: string[]; // ids in this wallet
  /** decrypted memos keyed by op path ("0", "0/1" for nested op 1 of proposal 0) */
  memos?: Record<string, string>;
  /** on-chain contents of proposals referenced by proposal_update / proposal_delete */
  proposals?: Record<string, { operations: Operation[]; expiration_time?: string } | null>;
  lang?: 'zh' | 'en';
}

export interface OpView {
  path: string;
  index: number;
  name: string;
  label: string;
  risk: Risk;
  summary: string;
  /** Plain confirm headline (no object ids). Language follows Resolved.lang. */
  headline: string;
  visual: import('./confirm-visual').ConfirmVisual;
  rows: [string, string][];
  warnings: string[];
  nested?: OpView[];
  nestedTitle?: string;
  virtual?: boolean;
}

const riskRank: Record<Risk, number> = { normal: 0, caution: 1, high: 2 };
export const maxRisk = (a: Risk, b: Risk): Risk => (riskRank[a] >= riskRank[b] ? a : b);
export const RISK_LABEL: Record<Risk, string> = { normal: '普通', caution: '注意', high: '高' };

export const FIELD_LABELS: Record<string, string> = {
  target_collateral_ratio: '目标抵押率(‰)', memo_key: '备注公钥', voting_account: '投票代理账户', num_witness: '见证人投票数',
  num_committee: '理事会投票数', votes: '投票', null_ext: '空扩展', owner_special_authority: 'owner 特殊权限',
  active_special_authority: 'active 特殊权限', buyback_options: '回购账户选项', asset_to_buy: '回购资产', asset_to_buy_issuer: '回购资产发行人',
  markets: '市场', max_supply: '最大供应量', market_fee_percent: '市场手续费(1/100 %)', max_market_fee: '最大市场手续费',
  issuer_permissions: '发行人权限位', flags: '标志位', core_exchange_rate: '手续费兑换率(CER)', whitelist_authorities: '白名单管理账户',
  blacklist_authorities: '黑名单管理账户', whitelist_markets: '允许的市场', blacklist_markets: '禁止的市场', description: '描述',
  reward_percent: '推荐人分成(1/100 %)', whitelist_market_fee_sharing: '市场手续费分成白名单', feed_lifetime_sec: '喂价有效期(秒)',
  minimum_feeds: '最少喂价数', force_settlement_delay_sec: '强制清算延迟(秒)', force_settlement_offset_percent: '强制清算价格偏移(1/100 %)',
  maximum_force_settlement_volume: '每期最大强制清算量(1/100 %)', short_backing_asset: '抵押资产', initial_collateral_ratio: '初始抵押率(‰)',
  maintenance_collateral_ratio: '维持抵押率(‰)', maximum_short_squeeze_ratio: '最大挤仓比率(‰)', margin_call_fee_ratio: '爆仓手续费率(‰)',
  force_settle_fee_percent: '强制清算手续费(1/100 %)', black_swan_response_method: '黑天鹅处理方式', new_precision: '新精度',
  skip_core_exchange_rate: '跳过 CER 更新', settlement_price: '清算价/喂价', proposed_ops: '提案内操作', claim_from_asset_id: '从此资产领取',
  from: '付款方', to: '收款方', amount: '金额', memo: '备注', seller: '卖方账户', amount_to_sell: '卖出', min_to_receive: '至少买入',
  expiration: '过期时间(UTC)', fill_or_kill: '全部成交否则取消', fee_paying_account: '付费账户', order: '订单', funding_account: '账户',
  delta_collateral: '抵押变化', delta_debt: '债务变化', order_id: '订单', account_id: '账户', pays: '支付', receives: '收到',
  fill_price: '成交价', is_maker: '挂单方(maker)', registrar: '注册人', referrer: '推荐人', referrer_percent: '推荐人分成(1/100 %)',
  name: '名称', owner: 'owner 权限 / 所有者', active: 'active 权限', options: '账户选项', new_options: '新选项', account: '账户',
  authorizing_account: '授权账户', account_to_list: '目标账户', new_listing: '名单状态', account_to_upgrade: '账户',
  upgrade_to_lifetime_member: '升级为终身会员', new_owner: '新所有者', issuer: '发行人', symbol: '资产符号', precision: '精度',
  common_options: '资产参数', bitasset_opts: '智能资产参数', is_prediction_market: '预测市场', asset_to_update: '资产',
  new_issuer: '新发行人', new_feed_producers: '新喂价人', asset_to_issue: '发行数量', issue_to_account: '发给', payer: '账户',
  amount_to_reserve: '销毁数量', from_account: '出资账户', asset_id: '资产', asset_to_settle: '资产', settle_price: '清算价',
  publisher: '喂价人', feed: '喂价', witness_account: '见证人账户', url: '网址', block_signing_key: '出块签名公钥', witness: '见证人',
  new_url: '新网址', new_signing_key: '新出块公钥', expiration_time: '提案过期时间(UTC)', review_period_seconds: '审核期(秒)',
  proposal: '提案', active_approvals_to_add: '增加 active 批准', active_approvals_to_remove: '撤销 active 批准',
  owner_approvals_to_add: '增加 OWNER 批准', owner_approvals_to_remove: '撤销 OWNER 批准', key_approvals_to_add: '增加公钥批准',
  key_approvals_to_remove: '撤销公钥批准', using_owner_authority: '使用 owner 权限', withdraw_from_account: '被提款账户',
  authorized_account: '被授权账户', withdrawal_limit: '每期限额', withdrawal_period_sec: '周期(秒)', periods_until_expiration: '期数',
  period_start_time: '开始时间(UTC)', permission_to_update: '授权对象', withdraw_permission: '授权对象', withdraw_to_account: '收款账户',
  amount_to_withdraw: '提款金额', withdrawal_permission: '授权对象', committee_member_account: '理事账户', committee_member: '理事',
  new_parameters: '新链参数', creator: '创建人', policy: '锁仓策略', vesting_balance: '锁仓对象', work_begin_date: '开始(UTC)',
  work_end_date: '结束(UTC)', daily_pay: '日薪', initializer: '类型', required_auths: '附加所需权限账户', id: '自定义 ID', data: '数据(hex)',
  predicates: '断言', deposit_to_account: '入账账户', balance_to_claim: '余额对象', balance_owner_key: '余额公钥', total_claimed: '领取数量',
  blinding_factor: '盲因子', outputs: '盲输出', inputs: '盲输入', settlement: '清算单', amount_to_claim: '提取数量', fba_id: 'FBA 对象',
  bidder: '竞价人', additional_collateral: '追加抵押', debt_covered: '承担债务', debt: '债务', collateral: '抵押', preimage_hash: '原像哈希',
  preimage_size: '原像长度', claim_period_seconds: '有效期(秒)', htlc_id: 'HTLC', redeemer: '兑付人', preimage: '原像(hex)',
  seconds_to_add: '延长(秒)', update_issuer: '账户', original_htlc_recipient: '原收款人', htlc_amount: '金额', htlc_preimage_hash: '原像哈希',
  htlc_preimage_size: '原像长度', enabled: '启用', valid_from: '生效(UTC)', valid_to: '失效(UTC)', operation_type: '允许的操作类型',
  auth: '被授予的权限', restrictions: '限制条件', authority_to_update: '自定义权限对象', new_enabled: '启用', new_valid_from: '新生效时间',
  new_valid_to: '新失效时间', new_auth: '新被授予权限', restrictions_to_remove: '移除限制(序号)', restrictions_to_add: '新增限制',
  authority_to_delete: '自定义权限对象', target_type: '目标类型', ticket: '票', amount_for_new_target: '转入新目标数量',
  asset_a: '资产 A', asset_b: '资产 B', share_asset: '份额资产', taker_fee_percent: 'taker 费率(1/100 %)',
  withdrawal_fee_percent: '撤资费率(1/100 %)', pool: '流动池', amount_a: '数量 A', amount_b: '数量 B', share_amount: '份额',
  owner_account: '所有者', asset_type: '资产', balance: '余额', fee_rate: '费率(1/1000000)', fund_id: '资金池', delta_amount: '变化量',
  new_fee_rate: '新费率', borrower: '借款人', borrow_amount: '借款', repay_amount: '还款', fund_fee: '资金池费用',
  max_duration_seconds: '最长期限(秒)', min_deal_amount: '最小借款', auto_disable_time: '自动停用(UTC)',
  acceptable_collateral: '可接受抵押', acceptable_borrowers: '可接受借款人', offer_id: '报价', max_fee_rate: '最高费率',
  min_duration_seconds: '最短期限(秒)', deal_id: '借贷', credit_fee: '借贷费用', offer_owner: '报价人', unpaid_amount: '未还',
  auto_repay: '自动还款', new_price: '新价格', delta_amount_to_sell: '卖出变化量', new_expiration: '新过期时间', on_fill: '成交后动作',
  spread_percent: '止盈价差(1/100 %)', size_percent: '止盈数量(1/100 %)', expiration_seconds: '止盈有效期(秒)',
  repeat: '循环止盈', fee_asset_id: '手续费资产',
  extensions: '扩展',
};

const FIELD_LABELS_EN: Record<string, string> = {
  target_collateral_ratio: 'Target Collateral Ratio',
  memo_key: 'Memo public key',
  voting_account: 'Voting proxy',
  num_witness: 'Num Witness',
  num_committee: 'Num Committee',
  votes: 'Votes',
  null_ext: 'Null Ext',
  owner_special_authority: 'Owner Special Authority',
  active_special_authority: 'Active Special Authority',
  buyback_options: 'Buyback Options',
  asset_to_buy: 'Asset To Buy',
  asset_to_buy_issuer: 'Asset To Buy Issuer',
  markets: 'Markets',
  max_supply: 'Max Supply',
  market_fee_percent: 'Market Fee Percent',
  max_market_fee: 'Max Market Fee',
  issuer_permissions: 'Issuer Permissions',
  flags: 'Flags',
  core_exchange_rate: 'Core Exchange Rate',
  whitelist_authorities: 'Whitelist Authorities',
  blacklist_authorities: 'Blacklist Authorities',
  whitelist_markets: 'Whitelist Markets',
  blacklist_markets: 'Blacklist Markets',
  description: 'Description',
  reward_percent: 'Reward Percent',
  whitelist_market_fee_sharing: 'Whitelist Market Fee Sharing',
  feed_lifetime_sec: 'Feed Lifetime Sec',
  minimum_feeds: 'Minimum Feeds',
  force_settlement_delay_sec: 'Force Settlement Delay Sec',
  force_settlement_offset_percent: 'Force Settlement Offset Percent',
  maximum_force_settlement_volume: 'Maximum Force Settlement Volume',
  short_backing_asset: 'Short Backing Asset',
  initial_collateral_ratio: 'Initial Collateral Ratio',
  maintenance_collateral_ratio: 'Maintenance Collateral Ratio',
  maximum_short_squeeze_ratio: 'Maximum Short Squeeze Ratio',
  margin_call_fee_ratio: 'Margin Call Fee Ratio',
  force_settle_fee_percent: 'Force Settle Fee Percent',
  black_swan_response_method: 'Black Swan Response Method',
  new_precision: 'New Precision',
  skip_core_exchange_rate: 'Skip Core Exchange Rate',
  settlement_price: 'Settlement Price',
  proposed_ops: 'Proposed Ops',
  claim_from_asset_id: 'Claim From Asset ID',
  from: 'From',
  to: 'To',
  amount: 'Amount',
  memo: 'Memo',
  seller: 'Seller',
  amount_to_sell: 'Amount to sell',
  min_to_receive: 'Minimum to receive',
  expiration: 'Expiration (UTC)',
  fill_or_kill: 'Fill or kill',
  fee_paying_account: 'Fee-paying account',
  order: 'Order',
  funding_account: 'Account',
  delta_collateral: 'Collateral change',
  delta_debt: 'Debt change',
  order_id: 'Order',
  account_id: 'Account',
  pays: 'Pays',
  receives: 'Receives',
  fill_price: 'Fill price',
  is_maker: 'Maker',
  registrar: 'Registrar',
  referrer: 'Introducing account',
  referrer_percent: 'Introduction share',
  name: 'Name',
  owner: 'Owner authority',
  active: 'Active authority',
  options: 'Account options',
  new_options: 'New options',
  account: 'Account',
  authorizing_account: 'Authorizing account',
  account_to_list: 'Listed account',
  new_listing: 'Listing status',
  account_to_upgrade: 'Account',
  upgrade_to_lifetime_member: 'Upgrade to lifetime member',
  new_owner: 'New owner',
  issuer: 'Issuer',
  symbol: 'Symbol',
  precision: 'Precision',
  common_options: 'Common Options',
  bitasset_opts: 'Bitasset Opts',
  is_prediction_market: 'Is Prediction Market',
  asset_to_update: 'Asset To Update',
  new_issuer: 'New issuer',
  new_feed_producers: 'New Feed Producers',
  asset_to_issue: 'Amount to issue',
  issue_to_account: 'Issue to',
  payer: 'Account',
  amount_to_reserve: 'Amount to burn',
  from_account: 'From Account',
  asset_id: 'Asset ID',
  asset_to_settle: 'Asset To Settle',
  settle_price: 'Settle Price',
  publisher: 'Publisher',
  feed: 'Feed',
  witness_account: 'Witness account',
  url: 'URL',
  block_signing_key: 'Block-signing key',
  witness: 'Witness',
  new_url: 'New URL',
  new_signing_key: 'New Signing Key',
  expiration_time: 'Expiration Time',
  review_period_seconds: 'Review Period Seconds',
  proposal: 'Proposal',
  active_approvals_to_add: 'Active Approvals To Add',
  active_approvals_to_remove: 'Active Approvals To Remove',
  owner_approvals_to_add: 'Owner Approvals To Add',
  owner_approvals_to_remove: 'Owner Approvals To Remove',
  key_approvals_to_add: 'Key Approvals To Add',
  key_approvals_to_remove: 'Key Approvals To Remove',
  using_owner_authority: 'Use owner authority',
  withdraw_from_account: 'Withdraw From Account',
  authorized_account: 'Authorized Account',
  withdrawal_limit: 'Withdrawal Limit',
  withdrawal_period_sec: 'Withdrawal Period Sec',
  periods_until_expiration: 'Periods Until Expiration',
  period_start_time: 'Period Start Time',
  permission_to_update: 'Permission To Update',
  withdraw_permission: 'Withdraw Permission',
  withdraw_to_account: 'Withdraw To Account',
  amount_to_withdraw: 'Amount To Withdraw',
  withdrawal_permission: 'Withdrawal Permission',
  committee_member_account: 'Committee Member Account',
  committee_member: 'Committee Member',
  new_parameters: 'New Parameters',
  creator: 'Creator',
  policy: 'Policy',
  vesting_balance: 'Vesting Balance',
  work_begin_date: 'Work Begin Date',
  work_end_date: 'Work End Date',
  daily_pay: 'Daily Pay',
  initializer: 'Initializer',
  required_auths: 'Required Auths',
  id: 'ID',
  data: 'Data',
  predicates: 'Predicates',
  deposit_to_account: 'Deposit To Account',
  balance_to_claim: 'Balance To Claim',
  balance_owner_key: 'Balance Owner Key',
  total_claimed: 'Total Claimed',
  blinding_factor: 'Blinding Factor',
  outputs: 'Outputs',
  inputs: 'Inputs',
  settlement: 'Settlement',
  amount_to_claim: 'Amount To Claim',
  fba_id: 'Fba ID',
  bidder: 'Bidder',
  additional_collateral: 'Additional Collateral',
  debt_covered: 'Debt Covered',
  debt: 'Debt',
  collateral: 'Collateral',
  preimage_hash: 'Preimage Hash',
  preimage_size: 'Preimage Size',
  claim_period_seconds: 'Claim Period Seconds',
  htlc_id: 'Htlc ID',
  redeemer: 'Redeemer',
  preimage: 'Preimage',
  seconds_to_add: 'Seconds To Add',
  update_issuer: 'Update Issuer',
  original_htlc_recipient: 'Original Htlc Recipient',
  htlc_amount: 'Htlc Amount',
  htlc_preimage_hash: 'Htlc Preimage Hash',
  htlc_preimage_size: 'Htlc Preimage Size',
  enabled: 'Enabled',
  valid_from: 'Valid From',
  valid_to: 'Valid To',
  operation_type: 'Operation Type',
  auth: 'Auth',
  restrictions: 'Restrictions',
  authority_to_update: 'Authority To Update',
  new_enabled: 'New Enabled',
  new_valid_from: 'New Valid From',
  new_valid_to: 'New Valid To',
  new_auth: 'New Auth',
  restrictions_to_remove: 'Restrictions To Remove',
  restrictions_to_add: 'Restrictions To Add',
  authority_to_delete: 'Authority To Delete',
  target_type: 'Target Type',
  ticket: 'Ticket',
  amount_for_new_target: 'Amount For New Target',
  asset_a: 'Asset A',
  asset_b: 'Asset B',
  share_asset: 'Share Asset',
  taker_fee_percent: 'Taker Fee Percent',
  withdrawal_fee_percent: 'Withdrawal Fee Percent',
  pool: 'Pool',
  amount_a: 'Amount A',
  amount_b: 'Amount B',
  share_amount: 'Share Amount',
  owner_account: 'Owner Account',
  asset_type: 'Asset Type',
  balance: 'Balance',
  fee_rate: 'Fee rate',
  fund_id: 'Fund ID',
  delta_amount: 'Delta Amount',
  new_fee_rate: 'New Fee Rate',
  borrower: 'Borrower',
  borrow_amount: 'Amount borrowed',
  repay_amount: 'Repayment',
  fund_fee: 'Fund Fee',
  max_duration_seconds: 'Max Duration Seconds',
  min_deal_amount: 'Min Deal Amount',
  auto_disable_time: 'Auto Disable Time',
  acceptable_collateral: 'Acceptable Collateral',
  acceptable_borrowers: 'Acceptable Borrowers',
  offer_id: 'Offer ID',
  max_fee_rate: 'Max Fee Rate',
  min_duration_seconds: 'Min Duration Seconds',
  deal_id: 'Deal ID',
  credit_fee: 'Credit Fee',
  offer_owner: 'Offer Owner',
  unpaid_amount: 'Unpaid Amount',
  auto_repay: 'Auto Repay',
  new_price: 'New Price',
  delta_amount_to_sell: 'Delta Amount To Sell',
  new_expiration: 'New Expiration',
  on_fill: 'On Fill',
  spread_percent: 'Take-profit spread (1/100 %)',
  size_percent: 'Take-profit size (1/100 %)',
  expiration_seconds: 'Take-profit expiration (seconds)',
  repeat: 'Repeating take profit',
  fee_asset_id: 'Fee asset',
  extensions: 'Extensions',
};

/** Row label. Chinese keeps the historical "中文 (field)" form. */
export function fieldName(key: string, lang: 'zh' | 'en'): string {
  if (lang === 'en') return FIELD_LABELS_EN[key] ?? key.replace(/_/g, ' ');
  return FIELD_LABELS[key] ?? key;
}
export function fieldLabel(key: string, lang: 'zh' | 'en'): string {
  if (lang === 'en') return fieldName(key, 'en');
  return `${FIELD_LABELS[key] ?? key} (${key})`;
}

const VARIANTS: Record<string, [string, string][]> = {
  policy: [['线性锁仓', 'Linear vesting'], ['CDD 币天锁仓', 'Coin-days (CDD) vesting'], ['即时', 'Immediate']],
  initializer: [['退款(refund)', 'Refund'], ['锁仓发放(vesting)', 'Vesting'], ['销毁(burn)', 'Burn']],
  preimage_hash: [['RIPEMD160', 'RIPEMD160'], ['SHA1', 'SHA1'], ['SHA256', 'SHA256'], ['HASH160', 'HASH160']],
  htlc_preimage_hash: [['RIPEMD160', 'RIPEMD160'], ['SHA1', 'SHA1'], ['SHA256', 'SHA256'], ['HASH160', 'HASH160']],
  owner_special_authority: [['无', 'None'], ['持币大户(top holders)', 'Top holders']],
  active_special_authority: [['无', 'None'], ['持币大户(top holders)', 'Top holders']],
};
const WHITELIST: [string, string][] = [['取消名单', 'No listing'], ['加入白名单', 'Whitelisted'], ['加入黑名单', 'Blacklisted'], ['白名单+黑名单', 'Whitelisted and blacklisted']];
const TICKET: [string, string][] = [['活期(liquid)', 'Liquid'], ['锁定 180 天', 'Locked 180 days'], ['锁定 360 天', 'Locked 360 days'], ['锁定 720 天', 'Locked 720 days'], ['永久锁定', 'Locked permanently']];
const AUTO_REPAY: [string, string][] = [['不自动还款', 'No auto-repay'], ['到期全额自动还款', 'Repay in full at expiry'], ['到期按可用余额自动还款', 'Repay from the available balance at expiry']];
function pairAt(rows: readonly [string, string][] | undefined, index: number, en: boolean): string {
  const row = rows?.[index];
  if (!row) return '#' + index;
  return en ? row[1] : row[0];
}

export class Fmt {
  constructor(readonly r: Resolved) {}
  private get en() { return this.r.lang === 'en'; }
  acct = (id: unknown): string => {
    const s = String(id);
    if (s === NULL_ACCOUNT_ID) return this.en ? `null account (burn) [${NULL_ACCOUNT_ID}]` : `空账户（销毁）[${NULL_ACCOUNT_ID}]`;
    if (s === '1.2.4') return this.en ? 'temp-account [1.2.4]' : 'temp-account [1.2.4](临时账户)';
    const n = this.r.accounts[s];
    const mine = this.r.myAccounts.includes(s) ? (this.en ? ' (mine)' : '(我的账户)') : '';
    if (n) return `${n} [${s}]${mine}`;
    return this.en ? `[${s}] (unresolved account)` : `[${s}] (未能解析账户名)`;
  };
  sym = (id: unknown): string => {
    const a = this.r.assets[String(id)];
    return a ? `${a.symbol} [${id}]` : `[${id}]`;
  };
  amt = (a: any): string => {
    const asset = this.r.assets[a?.asset_id];
    if (!asset) return this.en ? `${a?.amount} (asset ${a?.asset_id}, raw value, unresolved)` : `${a?.amount}（资产 ${a?.asset_id}，原始值）(未能解析)`;
    return `${formatAmount(a.amount, asset.precision)} ${asset.symbol} [${a.asset_id}]`;
  };
  price = (p: any): string => `${this.amt(p?.base)} / ${this.amt(p?.quote)}`;
  authority = (au: any): string => {
    const parts = [this.en ? `threshold ${au.weight_threshold}` : `阈值 ${au.weight_threshold}`];
    for (const [i, w] of au.account_auths ?? []) parts.push(this.en ? `account ${this.acct(i)} weight ${w}` : `账户 ${this.acct(i)} 权重 ${w}`);
    for (const [k, w] of au.key_auths ?? []) parts.push(this.en ? `public key ${k} weight ${w}` : `公钥 ${k} 权重 ${w}`);
    for (const [k, w] of au.address_auths ?? []) parts.push(this.en ? `address ${k} weight ${w}` : `地址 ${k} 权重 ${w}`);
    return parts.join(';');
  };
  opName = (n: unknown): string => {
    const d = OPS_BY_ID.get(Number(n));
    if (!d) return `#${n}`;
    return this.en ? `${opTypeName(d.name, d.label, 'en')} (${d.name})` : `${d.label} (${d.name}, #${d.id})`;
  };
  /** generic value formatter with field-name hints */
  value = (key: string, v: any, path: string): string => {
    if (v === undefined || v === null) return this.en ? '(none)' : '(无)';
    if (key === 'memo') return this.memo(path);
    if (key === 'new_listing') return pairAt(WHITELIST, v, this.en);
    if (key === 'target_type') return pairAt(TICKET, v, this.en);
    if (key === 'auto_repay') return pairAt(AUTO_REPAY, v, this.en);
    if (key === 'operation_type') return this.opName(v);
    if ((key === 'expiration' || key === 'new_expiration') && typeof v === 'string' && isPermanentExpiration(v)) return this.en ? 'never' : '永久';
    if (key === 'on_fill') {
      const tp = takeProfitFromOnFill(v);
      if (tp) return takeProfitSummary(tp, this.en ? 'en' : 'zh');
    }
    if (typeof v === 'boolean') return v ? (this.en ? 'yes' : '是') : (this.en ? 'no' : '否');
    if (typeof v === 'string') {
      if (/^1\.2\.\d+$/.test(v)) return this.acct(v);
      if (/^1\.3\.\d+$/.test(v)) return this.sym(v);
      return v.length > 200 ? v.slice(0, 200) + '…' : v;
    }
    if (typeof v === 'number') return String(v);
    if (Array.isArray(v)) {
      if (VARIANTS[key] && v.length === 2 && typeof v[0] === 'number') return `${pairAt(VARIANTS[key], v[0], this.en)}: ${this.compact(v[1])}`;
      if (!v.length) return this.en ? '(empty)' : '(空)';
      if (key === 'votes') return v.join(', ');
      return v.map((x) => (Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' ? `${this.value('', x[0], path)} → ${this.value('', x[1], path)}` : this.value('', x, path))).join(';');
    }
    if (typeof v === 'object') {
      if ('amount' in v && 'asset_id' in v && Object.keys(v).length === 2) return this.amt(v);
      if ('base' in v && 'quote' in v && Object.keys(v).length === 2) return this.price(v);
      if ('weight_threshold' in v) return this.authority(v);
      return this.compact(v);
    }
    return String(v);
  };
  compact = (o: any): string => {
    if (o === null || o === undefined) return this.en ? '(none)' : '(无)';
    if (typeof o !== 'object') return this.value('', o, '');
    if (Array.isArray(o)) return this.value('', o, '');
    const entries = Object.entries(o).filter(([, x]) => !(Array.isArray(x) && x.length === 0) && !(x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === 0));
    if (!entries.length) return '{}';
    const s = entries.map(([k, x]) => `${fieldName(k, this.en ? 'en' : 'zh')}=${this.value(k, x, '')}`).join(',');
    return s.length > 600 ? s.slice(0, 600) + '…' : s;
  };
  memo = (path: string): string => {
    const m = this.r.memos?.[path];
    return m !== undefined
      ? (this.en ? `“${m}” (decrypted in this wallet)` : `「${m}」(已在本钱包解密)`)
      : (this.en ? '(encrypted memo, this wallet cannot decrypt it)' : '(加密备注,本钱包无法解密)');
  };
}

type Ctx = { d: any; f: Fmt; path: string; warn: (zh: string, en: string) => void; risk: (r: Risk) => void };

/** One-line Chinese summary + op-specific warnings / risk escalation. */
const SPECIFIC: Record<string, (c: Ctx) => string> = {
  transfer: ({ d, f }) => `${f.acct(d.from)} 向 ${f.acct(d.to)} 转账 ${f.amt(d.amount)}`,
  limit_order_create: ({ d, f }) => {
    const tp = takeProfitFromOnFill(d.extensions?.on_fill);
    const extra = tp ? `(${takeProfitSummary(tp, 'zh')})` : '';
    const life = isPermanentExpiration(d.expiration) ? ',永久有效' : '';
    const fok = d.fill_or_kill ? ',全部成交否则取消' : '';
    return `${f.acct(d.seller)} 挂单:卖出 ${f.amt(d.amount_to_sell)},至少买入 ${f.amt(d.min_to_receive)}${life}${fok}${extra}`;
  },
  limit_order_cancel: ({ d, f }) => `${f.acct(d.fee_paying_account)} 撤销订单 ${d.order}`,
  call_order_update: ({ d, f, warn, risk }) => {
    if (String(d.delta_collateral?.amount ?? '0').startsWith('-')) { warn('减少抵押品会提高爆仓(强制平仓)风险', 'Reducing collateral raises the risk of a margin call'); risk('high'); }
    return `${f.acct(d.funding_account)} 调整债仓:抵押 ${f.amt(d.delta_collateral)},债务 ${f.amt(d.delta_debt)}`;
  },
  fill_order: ({ d, f }) => `订单 ${d.order_id} 成交:${f.acct(d.account_id)} 支付 ${f.amt(d.pays)} 收到 ${f.amt(d.receives)}`,
  account_create: ({ d, f, warn }) => {
    if (d.extensions?.buyback_options) warn('创建回购(buyback)账户:需要资产发行人授权', 'Creating a buyback account requires the asset issuer\'s approval');
    return `${f.acct(d.registrar)} 注册新账户「${d.name}」`;
  },
  account_update: ({ d, f, warn, risk }) => {
    const parts: string[] = [];
    if (d.owner) { parts.push('OWNER 权限'); warn('⚠️ 将修改账户 OWNER 权限:如果不是你本人发起,账户可能被永久夺走', '⚠️ This changes the account OWNER authority. If you did not start this, the account can be taken from you permanently'); }
    if (d.active) { parts.push('ACTIVE 权限'); warn('⚠️ 将修改账户 ACTIVE 权限:新权限持有者可以动用你的全部资产', '⚠️ This changes the account ACTIVE authority. The new holder can move all of your assets'); }
    if (d.extensions?.owner_special_authority || d.extensions?.active_special_authority) { parts.push('特殊权限'); warn('⚠️ 将设置特殊权限(special authority)', '⚠️ This sets a special authority'); }
    if (d.new_options) { parts.push('选项(备注密钥/投票/代理)'); warn('将修改账户选项:备注公钥、投票或投票代理', 'This changes account options: memo key, votes, or voting proxy'); }
    if (!d.owner && !d.active && !d.extensions?.owner_special_authority && !d.extensions?.active_special_authority) risk('caution');
    return `修改账户 ${f.acct(d.account)} 的 ${parts.join('、') || '(无变化)'}`;
  },
  account_whitelist: ({ d, f }) => `${f.acct(d.authorizing_account)} 把 ${f.acct(d.account_to_list)} 设为「${WHITELIST[d.new_listing] ?? d.new_listing}」`,
  account_upgrade: ({ d, f, warn }) => { warn('升级终身会员需要支付较高手续费', 'Upgrading to lifetime member pays a higher fee'); return `${f.acct(d.account_to_upgrade)} 升级为终身会员`; },
  account_transfer: ({ d, f, warn }) => { warn('⚠️ 账户转让操作(链上已停用,会被拒绝)', '⚠️ Account transfer is disabled on chain and will be rejected'); return `把账户 ${f.acct(d.account_id)} 转让给 ${f.acct(d.new_owner)}`; },
  asset_create: ({ d, f }) => `${f.acct(d.issuer)} 创建资产 ${d.symbol}(精度 ${d.precision}${d.bitasset_opts ? ',智能资产' : ''}${d.is_prediction_market ? ',预测市场' : ''})`,
  asset_update: ({ d, f, warn }) => {
    if (d.new_issuer) warn('⚠️ 同时转让发行人(旧方式)', '⚠️ This also transfers the issuer (legacy method)');
    return `${f.acct(d.issuer)} 修改资产 ${f.sym(d.asset_to_update)} 的参数`;
  },
  asset_update_bitasset: ({ d, f }) => `${f.acct(d.issuer)} 修改智能资产 ${f.sym(d.asset_to_update)} 参数(背书资产 ${f.sym(d.new_options?.short_backing_asset)})`,
  asset_update_feed_producers: ({ d, f }) => `${f.acct(d.issuer)} 设置 ${f.sym(d.asset_to_update)} 的喂价人:${(d.new_feed_producers ?? []).map(f.acct).join('、') || '(无)'}`,
  asset_issue: ({ d, f }) => `${f.acct(d.issuer)} 发行 ${f.amt(d.asset_to_issue)} 给 ${f.acct(d.issue_to_account)}`,
  asset_reserve: ({ d, f, warn }) => { warn('⚠️ 资产将被永久销毁,无法撤回', '⚠️ The asset will be burned permanently and cannot be undone'); return `${f.acct(d.payer)} 销毁 ${f.amt(d.amount_to_reserve)}`; },
  asset_fund_fee_pool: ({ d, f }) => `${f.acct(d.from_account)} 向 ${f.sym(d.asset_id)} 手续费池注资 ${f.amt({ amount: d.amount, asset_id: '1.3.0' })}`,
  asset_settle: ({ d, f, warn }) => { warn('强制清算按喂价结算,可能有清算费用和延迟', 'Force settlement uses the price feed and may include a fee and a delay'); return `${f.acct(d.account)} 强制清算 ${f.amt(d.amount)}`; },
  asset_global_settle: ({ d, f, warn }) => { warn('⚠️ 全局清算会关闭该智能资产的所有债仓', '⚠️ A global settlement closes every debt position of this smartcoin'); return `${f.acct(d.issuer)} 以 ${f.price(d.settle_price)} 全局清算 ${f.sym(d.asset_to_settle)}`; },
  asset_publish_feed: ({ d, f }) => `${f.acct(d.publisher)} 为 ${f.sym(d.asset_id)} 喂价:${f.price(d.feed?.settlement_price)}`,
  witness_create: ({ d, f }) => `${f.acct(d.witness_account)} 申请成为见证人`,
  witness_update: ({ d, f, warn }) => { if (d.new_signing_key) warn('将更换出块签名公钥', 'This replaces the block-signing public key'); return `${f.acct(d.witness_account)} 修改见证人 ${d.witness}`; },
  proposal_create: ({ d, f, warn }) => {
    warn('创建提案本身不转移资产;提案在获得所需批准后才会执行下面的操作', 'Creating a proposal does not move assets. The operations below run only after the required approvals');
    return `${f.acct(d.fee_paying_account)} 创建提案(${(d.proposed_ops ?? []).length} 个操作),过期 ${d.expiration_time} UTC`;
  },
  proposal_update: ({ d, f, warn }) => {
    const adds = [...(d.active_approvals_to_add ?? []), ...(d.owner_approvals_to_add ?? []), ...(d.key_approvals_to_add ?? [])];
    if (adds.length) warn('⚠️ 批准提案等同于授权执行提案中的全部操作,请逐项核对下方“提案内容”', '⚠️ Approving a proposal authorizes every operation inside it. Check each item under Proposal contents');
    if ((d.owner_approvals_to_add ?? []).length) warn('⚠️ 使用 OWNER 权限批准提案', '⚠️ This approves the proposal with OWNER authority');
    return `${f.acct(d.fee_paying_account)} ${adds.length ? '批准' : '撤销批准'}提案 ${d.proposal}`;
  },
  proposal_delete: ({ d, f }) => `${f.acct(d.fee_paying_account)} 否决/删除提案 ${d.proposal}`,
  withdraw_permission_create: ({ d, f, warn }) => {
    warn(
      `⚠️ ${f.acct(d.authorized_account)} 将可以每 ${d.withdrawal_period_sec} 秒从你的账户提取最多 ${f.amt(d.withdrawal_limit)},共 ${d.periods_until_expiration} 期`,
      `⚠️ ${f.acct(d.authorized_account)} may withdraw up to ${f.amt(d.withdrawal_limit)} from your account every ${d.withdrawal_period_sec} seconds, for ${d.periods_until_expiration} periods`,
    );
    return `${f.acct(d.withdraw_from_account)} 授权 ${f.acct(d.authorized_account)} 定期提款`;
  },
  withdraw_permission_update: ({ d, f, warn }) => {
    warn(
      `⚠️ 修改后 ${f.acct(d.authorized_account)} 每期可提取最多 ${f.amt(d.withdrawal_limit)}`,
      `⚠️ After this change, ${f.acct(d.authorized_account)} may withdraw up to ${f.amt(d.withdrawal_limit)} each period`,
    );
    return `${f.acct(d.withdraw_from_account)} 修改提款授权 ${d.permission_to_update}`;
  },
  withdraw_permission_claim: ({ d, f }) => `${f.acct(d.withdraw_to_account)} 按授权 ${d.withdraw_permission} 从 ${f.acct(d.withdraw_from_account)} 提取 ${f.amt(d.amount_to_withdraw)}`,
  withdraw_permission_delete: ({ d, f }) => `${f.acct(d.withdraw_from_account)} 撤销对 ${f.acct(d.authorized_account)} 的提款授权 ${d.withdrawal_permission}`,
  committee_member_create: ({ d, f }) => `${f.acct(d.committee_member_account)} 申请成为理事会成员`,
  committee_member_update: ({ d, f }) => `${f.acct(d.committee_member_account)} 修改理事 ${d.committee_member}`,
  committee_member_update_global_parameters: ({ warn }) => { warn('⚠️ 修改全网链参数(只能由理事会通过提案执行)', '⚠️ This changes global chain parameters (only the committee can do this, via a proposal)'); return '理事会修改全局链参数与手续费表'; },
  vesting_balance_create: ({ d, f }) => `${f.acct(d.creator)} 为 ${f.acct(d.owner)} 锁仓 ${f.amt(d.amount)}(${VARIANTS.policy![d.policy?.[0]] ?? '?'})`,
  vesting_balance_withdraw: ({ d, f }) => `${f.acct(d.owner)} 从锁仓 ${d.vesting_balance} 提取 ${f.amt(d.amount)}`,
  worker_create: ({ d, f }) => `${f.acct(d.owner)} 创建预算项目「${d.name}」,日薪 ${f.amt({ amount: d.daily_pay, asset_id: '1.3.0' })}`,
  custom: ({ d, f, warn }) => {
    if ((d.required_auths ?? []).length) warn(
      '该自定义操作还要求以下账户的 active 权限:' + d.required_auths.map(f.acct).join('、'),
      'This custom operation also requires active authority from: ' + d.required_auths.map(f.acct).join(', '),
    );
    return `${f.acct(d.payer)} 提交自定义数据(id ${d.id},${(d.data ?? '').length / 2} 字节)`;
  },
  assert: ({ d, f }) => `${f.acct(d.fee_paying_account)} 提交 ${(d.predicates ?? []).length} 条链上断言`,
  balance_claim: ({ d, f, warn }) => { warn(`需要公钥 ${d.balance_owner_key} 对应的私钥签名`, `The private key for public key ${d.balance_owner_key} must sign`); return `${f.acct(d.deposit_to_account)} 领取余额 ${d.balance_to_claim}:${f.amt(d.total_claimed)}`; },
  override_transfer: ({ d, f, warn }) => { warn('⚠️ 发行人强制转移他人持有的资产', '⚠️ The issuer is force-moving assets held by someone else'); return `发行人 ${f.acct(d.issuer)} 把 ${f.amt(d.amount)} 从 ${f.acct(d.from)} 强制转给 ${f.acct(d.to)}`; },
  transfer_to_blind: ({ d, f, warn }) => { warn('⚠️ 隐私(盲)转账:输出的接收方和金额无法在此核对', '⚠️ Blinded transfer: the outputs\' recipients and amounts cannot be checked here'); return `${f.acct(d.from)} 转入隐私余额 ${f.amt(d.amount)}(${(d.outputs ?? []).length} 个输出)`; },
  blind_transfer: ({ d, warn }) => { warn('⚠️ 隐私(盲)转账:金额和接收方无法在此核对;需要盲输入的一次性密钥签名', '⚠️ Blinded transfer: amounts and recipients cannot be checked here, and one-time keys for the blinded inputs must sign'); return `隐私转账:${(d.inputs ?? []).length} 个输入 → ${(d.outputs ?? []).length} 个输出`; },
  transfer_from_blind: ({ d, f, warn }) => { warn('⚠️ 从隐私余额转出:需要盲输入的一次性密钥签名', '⚠️ Withdrawing from a blinded balance requires one-time keys for the blinded inputs'); return `从隐私余额转出 ${f.amt(d.amount)} 到 ${f.acct(d.to)}`; },
  asset_settle_cancel: ({ d, f }) => `清算单 ${d.settlement} 被取消,退回 ${f.acct(d.account)} ${f.amt(d.amount)}`,
  asset_claim_fees: ({ d, f }) => `${f.acct(d.issuer)} 提取市场手续费 ${f.amt(d.amount_to_claim)}`,
  fba_distribute: ({ d, f }) => `FBA ${d.fba_id} 向 ${f.acct(d.account_id)} 分配 ${f.amt({ amount: d.amount, asset_id: '1.3.0' })}`,
  bid_collateral: ({ d, f }) => `${f.acct(d.bidder)} 竞价:追加抵押 ${f.amt(d.additional_collateral)},承担债务 ${f.amt(d.debt_covered)}`,
  execute_bid: ({ d, f }) => `${f.acct(d.bidder)} 竞价成交:债务 ${f.amt(d.debt)},抵押 ${f.amt(d.collateral)}`,
  asset_claim_pool: ({ d, f }) => `${f.acct(d.issuer)} 从 ${f.sym(d.asset_id)} 手续费池提取 ${f.amt(d.amount_to_claim)}`,
  asset_update_issuer: ({ d, f, warn }) => { warn('⚠️ 资产发行人将永久转给新账户(需要 OWNER 权限)', '⚠️ The asset issuer is permanently transferred to a new account (OWNER authority required)'); return `${f.acct(d.issuer)} 把资产 ${f.sym(d.asset_to_update)} 的发行人转给 ${f.acct(d.new_issuer)}`; },
  htlc_create: ({ d, f }) => `${f.acct(d.from)} 创建 HTLC:${f.amt(d.amount)} 给 ${f.acct(d.to)},${d.claim_period_seconds} 秒内凭原像领取`,
  htlc_redeem: ({ d, f }) => `${f.acct(d.redeemer)} 兑付 HTLC ${d.htlc_id}`,
  htlc_redeemed: ({ d, f }) => `HTLC ${d.htlc_id} 已由 ${f.acct(d.redeemer)} 兑付 ${f.amt(d.amount)}`,
  htlc_extend: ({ d, f }) => `${f.acct(d.update_issuer)} 把 HTLC ${d.htlc_id} 延长 ${d.seconds_to_add} 秒`,
  htlc_refund: ({ d, f }) => `HTLC ${d.htlc_id} 到期退回 ${f.acct(d.to)} ${f.amt(d.htlc_amount)}`,
  custom_authority_create: ({ d, f, warn }) => {
    warn(
      `⚠️ 授予「${f.authority(d.auth)}」以你的账户执行 ${f.opName(d.operation_type)} 的权限(${(d.restrictions ?? []).length} 条限制),有效期 ${d.valid_from} ~ ${d.valid_to} UTC`,
      `⚠️ Grants “${f.authority(d.auth)}” permission to run ${f.opName(d.operation_type)} as your account (${(d.restrictions ?? []).length} restrictions), valid ${d.valid_from} ~ ${d.valid_to} UTC`,
    );
    return `${f.acct(d.account)} 创建自定义权限:${f.opName(d.operation_type)}`;
  },
  custom_authority_update: ({ d, f, warn }) => {
    warn(
      `⚠️ 修改自定义权限 ${d.authority_to_update}${d.new_auth ? ',新被授权方:' + f.authority(d.new_auth) : ''}`,
      `⚠️ Updates custom authority ${d.authority_to_update}${d.new_auth ? ', new grantee: ' + f.authority(d.new_auth) : ''}`,
    );
    return `${f.acct(d.account)} 修改自定义权限 ${d.authority_to_update}`;
  },
  custom_authority_delete: ({ d, f }) => `${f.acct(d.account)} 删除自定义权限 ${d.authority_to_delete}`,
  ticket_create: ({ d, f, warn }) => { if (d.target_type >= 1) warn('资产将被锁定(投票锁仓),提前解锁需要等待', 'The asset will be locked for voting. Unlocking early requires a wait'); return `${f.acct(d.account)} 创建投票锁仓票:${f.amt(d.amount)}(${pairAt(TICKET, d.target_type, false)})`; },
  ticket_update: ({ d, f }) => `${f.acct(d.account)} 修改票 ${d.ticket} 为 ${pairAt(TICKET, d.target_type, false)}`,
  liquidity_pool_create: ({ d, f }) => `${f.acct(d.account)} 创建流动池 ${f.sym(d.asset_a)} / ${f.sym(d.asset_b)}(份额 ${f.sym(d.share_asset)})`,
  liquidity_pool_delete: ({ d, f }) => `${f.acct(d.account)} 删除流动池 ${d.pool}`,
  liquidity_pool_deposit: ({ d, f }) => `${f.acct(d.account)} 向流动池 ${d.pool} 注入 ${f.amt(d.amount_a)} + ${f.amt(d.amount_b)}`,
  liquidity_pool_withdraw: ({ d, f }) => `${f.acct(d.account)} 从流动池 ${d.pool} 赎回份额 ${f.amt(d.share_amount)}`,
  liquidity_pool_exchange: ({ d, f }) => `${f.acct(d.account)} 在流动池 ${d.pool} 卖出 ${f.amt(d.amount_to_sell)},至少获得 ${f.amt(d.min_to_receive)}`,
  liquidity_pool_update: ({ d, f }) => `${f.acct(d.account)} 修改流动池 ${d.pool} 费率`,
  samet_fund_create: ({ d, f }) => `${f.acct(d.owner_account)} 创建闪电贷资金池 ${f.amt({ amount: d.balance, asset_id: d.asset_type })}`,
  samet_fund_delete: ({ d, f }) => `${f.acct(d.owner_account)} 删除闪电贷资金池 ${d.fund_id}`,
  samet_fund_update: ({ d, f }) => `${f.acct(d.owner_account)} 修改闪电贷资金池 ${d.fund_id}`,
  samet_fund_borrow: ({ d, f, warn }) => { warn('闪电贷必须在同一笔交易内归还,否则整笔交易失败', 'A flash loan must be repaid in the same transaction, or the whole transaction fails'); return `${f.acct(d.borrower)} 从资金池 ${d.fund_id} 借 ${f.amt(d.borrow_amount)}`; },
  samet_fund_repay: ({ d, f }) => `${f.acct(d.account)} 向资金池 ${d.fund_id} 还款 ${f.amt(d.repay_amount)} + 费用 ${f.amt(d.fund_fee)}`,
  credit_offer_create: ({ d, f }) => `${f.acct(d.owner_account)} 创建借贷报价 ${f.amt({ amount: d.balance, asset_id: d.asset_type })}`,
  credit_offer_delete: ({ d, f }) => `${f.acct(d.owner_account)} 删除借贷报价 ${d.offer_id}`,
  credit_offer_update: ({ d, f }) => `${f.acct(d.owner_account)} 修改借贷报价 ${d.offer_id}`,
  credit_offer_accept: ({ d, f, warn }) => { warn('借款需抵押,逾期未还抵押品将归出借人', 'The loan requires collateral. If it is not repaid on time, the collateral goes to the lender'); return `${f.acct(d.borrower)} 借 ${f.amt(d.borrow_amount)},抵押 ${f.amt(d.collateral)}(报价 ${d.offer_id})`; },
  credit_deal_repay: ({ d, f }) => `${f.acct(d.account)} 偿还借贷 ${d.deal_id}:${f.amt(d.repay_amount)} + 费用 ${f.amt(d.credit_fee)}`,
  credit_deal_expired: ({ d, f }) => `借贷 ${d.deal_id} 到期:${f.acct(d.borrower)} 未还 ${f.amt(d.unpaid_amount)}`,
  credit_deal_update: ({ d, f }) => `${f.acct(d.account)} 设置借贷 ${d.deal_id}:${pairAt(AUTO_REPAY, d.auto_repay, false)}`,
  limit_order_update: ({ d, f }) => `${f.acct(d.seller)} 修改订单 ${d.order}${d.new_price ? ',新价格 ' + f.price(d.new_price) : ''}${d.delta_amount_to_sell ? ',卖出变化 ' + f.amt(d.delta_amount_to_sell) : ''}`,
};

const SKIP_ROWS = new Set(['fee', 'proposed_ops']);

function authText(o: Operation, f: Fmt): { text: string; owner: boolean } {
  const req = requiredAuthorities(o);
  const parts = [
    ...req.owner.map((a) => `${f.acct(a)} OWNER`),
    ...req.active.filter((a) => a !== '1.2.4').map((a) => `${f.acct(a)} active`),
    ...req.keys.map((k) => (f.r.lang === 'en' ? `public key ${k}` : `公钥 ${k}`)),
    ...(req.authorities.length ? [f.r.lang === 'en' ? `${req.authorities.length} blinded-input authorities` : `${req.authorities.length} 个盲输入权限`] : []),
  ];
  return { text: parts.join(';') || (f.r.lang === 'en' ? '(none)' : '(无)'), owner: req.owner.length > 0 };
}

/** English one-line summary. Side effects (warnings, risk) stay on the Chinese SPECIFIC pass. */
function englishOpSummary(name: string, d: any, f: Fmt): string | undefined {
  const a = (id: unknown) => f.acct(id);
  const m = (x: any) => f.amt(x);
  switch (name) {
    case 'transfer': return `${a(d.from)} transfers ${m(d.amount)} to ${a(d.to)}`;
    case 'limit_order_create': {
      const tp = takeProfitFromOnFill(d.extensions?.on_fill);
      const extra = tp ? ` (${takeProfitSummary(tp, 'en')})` : '';
      const life = isPermanentExpiration(d.expiration) ? ', never expires' : '';
      const fok = d.fill_or_kill ? ', fill or kill' : '';
      return `${a(d.seller)} sells ${m(d.amount_to_sell)}, minimum receive ${m(d.min_to_receive)}${life}${fok}${extra}`;
    }
    case 'limit_order_cancel': return `${a(d.fee_paying_account)} cancels order ${d.order}`;
    case 'limit_order_update': return `${a(d.seller)} updates order ${d.order}${d.new_price ? ', new price ' + f.price(d.new_price) : ''}${d.delta_amount_to_sell ? ', sell change ' + m(d.delta_amount_to_sell) : ''}`;
    case 'call_order_update': return `${a(d.funding_account)} adjusts debt: collateral ${m(d.delta_collateral)}, debt ${m(d.delta_debt)}`;
    case 'fill_order': return `Order ${d.order_id} filled: ${a(d.account_id)} pays ${m(d.pays)} and receives ${m(d.receives)}`;
    case 'account_create': return `${a(d.registrar)} registers “${d.name}”`;
    case 'account_update': {
      const parts: string[] = [];
      if (d.owner) parts.push('owner authority');
      if (d.active) parts.push('active authority');
      if (d.extensions?.owner_special_authority || d.extensions?.active_special_authority) parts.push('special authority');
      if (d.new_options) parts.push('options (memo key / votes / proxy)');
      return `Update ${a(d.account)}: ${parts.join(', ') || '(no change)'}`;
    }
    case 'account_whitelist': return `${a(d.authorizing_account)} sets ${a(d.account_to_list)} to ${pairAt(WHITELIST, d.new_listing, true)}`;
    case 'account_upgrade': return `${a(d.account_to_upgrade)} upgrades to lifetime member`;
    case 'account_transfer': return `Transfer account ${a(d.account_id)} to ${a(d.new_owner)}`;
    case 'asset_create': return `${a(d.issuer)} creates asset ${d.symbol} (precision ${d.precision}${d.bitasset_opts ? ', smartcoin' : ''}${d.is_prediction_market ? ', prediction market' : ''})`;
    case 'asset_update': return `${a(d.issuer)} updates asset ${f.sym(d.asset_to_update)}`;
    case 'asset_update_bitasset': return `${a(d.issuer)} updates smartcoin ${f.sym(d.asset_to_update)} (backing ${f.sym(d.new_options?.short_backing_asset)})`;
    case 'asset_update_feed_producers': return `${a(d.issuer)} sets feed producers for ${f.sym(d.asset_to_update)}: ${(d.new_feed_producers ?? []).map(a).join(', ') || '(none)'}`;
    case 'asset_issue': return `${a(d.issuer)} issues ${m(d.asset_to_issue)} to ${a(d.issue_to_account)}`;
    case 'asset_reserve': return `${a(d.payer)} burns ${m(d.amount_to_reserve)}`;
    case 'asset_fund_fee_pool': return `${a(d.from_account)} funds the fee pool of ${f.sym(d.asset_id)} with ${m({ amount: d.amount, asset_id: '1.3.0' })}`;
    case 'asset_settle': return `${a(d.account)} force-settles ${m(d.amount)}`;
    case 'asset_global_settle': return `${a(d.issuer)} globally settles ${f.sym(d.asset_to_settle)} at ${f.price(d.settle_price)}`;
    case 'asset_publish_feed': return `${a(d.publisher)} publishes a feed for ${f.sym(d.asset_id)}: ${f.price(d.feed?.settlement_price)}`;
    case 'witness_create': return `${a(d.witness_account)} registers as a witness`;
    case 'witness_update': return `${a(d.witness_account)} updates witness ${d.witness}`;
    case 'proposal_create': return `${a(d.fee_paying_account)} creates a proposal (${(d.proposed_ops ?? []).length} ops), expires ${d.expiration_time} UTC`;
    case 'proposal_update': {
      const adds = [...(d.active_approvals_to_add ?? []), ...(d.owner_approvals_to_add ?? []), ...(d.key_approvals_to_add ?? [])];
      return `${a(d.fee_paying_account)} ${adds.length ? 'approves' : 'revokes approval of'} proposal ${d.proposal}`;
    }
    case 'proposal_delete': return `${a(d.fee_paying_account)} deletes proposal ${d.proposal}`;
    case 'withdraw_permission_create': return `${a(d.withdraw_from_account)} lets ${a(d.authorized_account)} withdraw on a schedule`;
    case 'withdraw_permission_update': return `${a(d.withdraw_from_account)} updates withdrawal permission ${d.permission_to_update}`;
    case 'withdraw_permission_claim': return `${a(d.withdraw_to_account)} claims ${m(d.amount_to_withdraw)} from ${a(d.withdraw_from_account)}`;
    case 'withdraw_permission_delete': return `${a(d.withdraw_from_account)} revokes withdrawal permission ${d.withdrawal_permission}`;
    case 'committee_member_create': return `${a(d.committee_member_account)} registers as a committee member`;
    case 'committee_member_update': return `${a(d.committee_member_account)} updates committee member ${d.committee_member}`;
    case 'committee_member_update_global_parameters': return 'Committee updates global chain parameters and the fee schedule';
    case 'vesting_balance_create': return `${a(d.creator)} vests ${m(d.amount)} for ${a(d.owner)}`;
    case 'vesting_balance_withdraw': return `${a(d.owner)} withdraws ${m(d.amount)} from vesting ${d.vesting_balance}`;
    case 'worker_create': return `${a(d.owner)} creates worker “${d.name}”, daily pay ${m({ amount: d.daily_pay, asset_id: '1.3.0' })}`;
    case 'custom': return `${a(d.payer)} submits custom data (id ${d.id}, ${String(d.data ?? '').length / 2} bytes)`;
    case 'assert': return `${a(d.fee_paying_account)} submits ${(d.predicates ?? []).length} on-chain assertions`;
    case 'balance_claim': return `${a(d.deposit_to_account)} claims balance ${d.balance_to_claim}: ${m(d.total_claimed)}`;
    case 'override_transfer': return `Issuer ${a(d.issuer)} forces ${m(d.amount)} from ${a(d.from)} to ${a(d.to)}`;
    case 'transfer_to_blind': return `${a(d.from)} moves ${m(d.amount)} into blind balances (${(d.outputs ?? []).length} outputs)`;
    case 'blind_transfer': return `Blind transfer: ${(d.inputs ?? []).length} inputs → ${(d.outputs ?? []).length} outputs`;
    case 'transfer_from_blind': return `Blind withdrawal of ${m(d.amount)} to ${a(d.to)}`;
    case 'asset_settle_cancel': return `Settlement ${d.settlement} cancelled, ${m(d.amount)} returned to ${a(d.account)}`;
    case 'asset_claim_fees': return `${a(d.issuer)} claims market fees ${m(d.amount_to_claim)}`;
    case 'fba_distribute': return `FBA ${d.fba_id} pays ${m({ amount: d.amount, asset_id: '1.3.0' })} to ${a(d.account_id)}`;
    case 'bid_collateral': return `${a(d.bidder)} bids collateral ${m(d.additional_collateral)} for debt ${m(d.debt_covered)}`;
    case 'execute_bid': return `${a(d.bidder)} bid filled: debt ${m(d.debt)}, collateral ${m(d.collateral)}`;
    case 'asset_claim_pool': return `${a(d.issuer)} claims ${m(d.amount_to_claim)} from the fee pool of ${f.sym(d.asset_id)}`;
    case 'asset_update_issuer': return `${a(d.issuer)} transfers issuer of ${f.sym(d.asset_to_update)} to ${a(d.new_issuer)}`;
    case 'htlc_create': return `${a(d.from)} creates an HTLC of ${m(d.amount)} to ${a(d.to)}, claimable for ${d.claim_period_seconds}s`;
    case 'htlc_redeem': return `${a(d.redeemer)} redeems HTLC ${d.htlc_id}`;
    case 'htlc_redeemed': return `HTLC ${d.htlc_id} redeemed by ${a(d.redeemer)} for ${m(d.amount)}`;
    case 'htlc_extend': return `${a(d.update_issuer)} extends HTLC ${d.htlc_id} by ${d.seconds_to_add}s`;
    case 'htlc_refund': return `HTLC ${d.htlc_id} refunds ${m(d.htlc_amount)} to ${a(d.to)}`;
    case 'custom_authority_create': return `${a(d.account)} creates a custom authority for ${f.opName(d.operation_type)}`;
    case 'custom_authority_update': return `${a(d.account)} updates custom authority ${d.authority_to_update}`;
    case 'custom_authority_delete': return `${a(d.account)} deletes custom authority ${d.authority_to_delete}`;
    case 'ticket_create': return `${a(d.account)} creates a voting ticket of ${m(d.amount)} (${pairAt(TICKET, d.target_type, true)})`;
    case 'ticket_update': return `${a(d.account)} updates ticket ${d.ticket} to ${pairAt(TICKET, d.target_type, true)}`;
    case 'liquidity_pool_create': return `${a(d.account)} creates pool ${f.sym(d.asset_a)} / ${f.sym(d.asset_b)} (share ${f.sym(d.share_asset)})`;
    case 'liquidity_pool_delete': return `${a(d.account)} deletes pool ${d.pool}`;
    case 'liquidity_pool_deposit': return `${a(d.account)} deposits ${m(d.amount_a)} + ${m(d.amount_b)} into pool ${d.pool}`;
    case 'liquidity_pool_withdraw': return `${a(d.account)} withdraws share ${m(d.share_amount)} from pool ${d.pool}`;
    case 'liquidity_pool_exchange': return `${a(d.account)} sells ${m(d.amount_to_sell)} in pool ${d.pool}, minimum ${m(d.min_to_receive)}`;
    case 'liquidity_pool_update': return `${a(d.account)} updates fees of pool ${d.pool}`;
    case 'samet_fund_create': return `${a(d.owner_account)} creates a flash-loan fund of ${m({ amount: d.balance, asset_id: d.asset_type })}`;
    case 'samet_fund_delete': return `${a(d.owner_account)} deletes flash-loan fund ${d.fund_id}`;
    case 'samet_fund_update': return `${a(d.owner_account)} updates flash-loan fund ${d.fund_id}`;
    case 'samet_fund_borrow': return `${a(d.borrower)} borrows ${m(d.borrow_amount)} from fund ${d.fund_id}`;
    case 'samet_fund_repay': return `${a(d.account)} repays fund ${d.fund_id}: ${m(d.repay_amount)} + fee ${m(d.fund_fee)}`;
    case 'credit_offer_create': return `${a(d.owner_account)} creates a credit offer of ${m({ amount: d.balance, asset_id: d.asset_type })}`;
    case 'credit_offer_delete': return `${a(d.owner_account)} deletes credit offer ${d.offer_id}`;
    case 'credit_offer_update': return `${a(d.owner_account)} updates credit offer ${d.offer_id}`;
    case 'credit_offer_accept': return `${a(d.borrower)} borrows ${m(d.borrow_amount)} against ${m(d.collateral)} (offer ${d.offer_id})`;
    case 'credit_deal_repay': return `${a(d.account)} repays deal ${d.deal_id}: ${m(d.repay_amount)} + fee ${m(d.credit_fee)}`;
    case 'credit_deal_expired': return `Deal ${d.deal_id} expired: ${a(d.borrower)} left ${m(d.unpaid_amount)} unpaid`;
    case 'credit_deal_update': return `${a(d.account)} sets deal ${d.deal_id}: ${pairAt(AUTO_REPAY, d.auto_repay, true)}`;
    default: return undefined;
  }
}

export function describeOperation(op: Operation, index: number, r: Resolved, path = String(index), depth = 0): OpView {
  const def = OPS_BY_ID.get(op[0]);
  if (!def) throw biError(`不支持的操作 ${op[0]}`, `Unsupported operation ${op[0]}`);
  const d: any = op[1];
  const lang = r.lang === 'en' ? 'en' : 'zh';
  const f = new Fmt(r);
  const warnings: string[] = [];
  let risk: Risk = def.baseRisk;
  const ctx: Ctx = { d, f, path, warn: (zh, en) => warnings.push(lang === 'en' ? en : zh), risk: (x) => { risk = x; } };
  let summary: string;
  try {
    const zh = SPECIFIC[def.name]?.(ctx) ?? def.label;
    summary = lang === 'en' ? (englishOpSummary(def.name, d, f) ?? opTypeName(def.name, def.label, 'en')) : zh;
  } catch {
    summary = lang === 'en' ? opTypeName(def.name, def.label, 'en') : def.label;
  }
  const rows: [string, string][] = [];
  for (const [k, v] of Object.entries(d)) {
    if (SKIP_ROWS.has(k)) continue;
    if (k === 'extensions' && (v === undefined || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length))) continue;
    if (k === 'extensions' && v && typeof v === 'object' && !Array.isArray(v) && (v as any).memo) {
      rows.push([lang === 'en' ? 'Memo' : '备注', f.memo(path)]);
      const { memo: _m, ...rest } = v as any;
      if (Object.keys(rest).length) rows.push([fieldLabel(k, lang), f.compact(rest)]);
      continue;
    }
    rows.push([fieldLabel(k, lang), f.value(k, v, path)]);
  }
  rows.push([lang === 'en' ? 'Fee' : '手续费', d.fee ? f.amt(d.fee) : (lang === 'en' ? '(not set)' : '(未设置)')]);
  const at = authText(op, f);
  rows.push([depth === 0 ? (lang === 'en' ? 'Authority required to sign' : '签名所需权限') : (lang === 'en' ? 'Authority required to execute' : '执行时所需权限'), at.text]);
  if (depth === 0 && at.owner) warnings.push(lang === 'en' ? '⚠️ This operation must be signed with OWNER authority' : '⚠️ 此操作需要 OWNER 权限签名');
  if (depth === 0 && !def.virtual) {
    try {
      const ra = requiredAuthorities(op);
      const missing = [...ra.owner, ...ra.active].filter((a) => a !== '1.2.4' && !r.myAccounts.includes(a));
      if (missing.length) warnings.push(lang === 'en'
        ? `Signing account is not in this wallet: ${missing.map((a) => f.acct(a)).join(', ')}`
        : `签名账户不在本钱包中:${missing.map((a) => f.acct(a)).join('、')}`);
    } catch { /* shown elsewhere */ }
  }

  if (def.name === 'transfer' && String(d.to ?? '') !== NULL_ACCOUNT_ID && !r.accounts[d.to]) warnings.push(lang === 'en'
    ? 'The recipient account name could not be resolved. Check the account id carefully.'
    : '收款账户名无法解析,请仔细核对账户 ID');
  if (def.virtual) warnings.push(lang === 'en'
    ? '⚠️ This is a virtual operation generated on chain. A user cannot sign and submit it, and the wallet will refuse to sign.'
    : '⚠️ 这是链上自动生成的虚拟操作,不能由用户签名提交,钱包会拒绝签名');

  let nested: OpView[] | undefined;
  let nestedTitle: string | undefined;
  if (def.name === 'proposal_create' && Array.isArray(d.proposed_ops)) {
    if (depth >= MAX_PROPOSAL_DEPTH) throw biError('提案嵌套过深', 'Proposal nesting is too deep');
    nested = d.proposed_ops.map((w: any, i: number) => describeOperation(w.op, i, r, `${path}/${i}`, depth + 1));
    nestedTitle = lang === 'en' ? 'Operations in this proposal (they run after approval)' : '提案中的操作(批准后执行)';
  } else if ((def.name === 'proposal_update' || def.name === 'proposal_delete') && r.proposals && d.proposal in r.proposals) {
    const p = r.proposals[d.proposal];
    if (p && depth < MAX_PROPOSAL_DEPTH) {
      try {
        nested = p.operations.map((o, i) => describeOperation(o, i, r, `${path}/p${i}`, depth + 1));
        nestedTitle = lang === 'en'
          ? `Proposal contents (from on-chain proposal ${d.proposal}, not the bytes of this transaction)`
          : `提案内容(来自链上提案 ${d.proposal},非本交易字节)`;
      } catch (e) {
        const msg = (e as Error).message;
        warnings.push(lang === 'en' ? `Could not parse the on-chain proposal: ${msg}` : `无法解析链上提案内容:${msg}`);
      }
    } else if (!p) warnings.push(lang === 'en'
      ? `Proposal ${d.proposal} was not found on chain (it may have executed or expired)`
      : `链上找不到提案 ${d.proposal}(可能已执行或过期)`);
  }
  if (nested) {
    for (const n of nested) {
      risk = maxRisk(risk, n.risk);
      if (n.risk === 'high') warnings.push(lang === 'en'
        ? `Nested operation #${n.index + 1} “${n.label}” is high risk`
        : `嵌套操作 #${n.index + 1}「${n.label}」为高风险`);
    }
  }
  if (warnings.some((w) => w.startsWith('⚠️'))) risk = 'high';
  const visual = confirmVisual(op, r);
  const headline = headlineOf(op, r);
  const label = opTypeName(def.name, def.label, lang);
  return { path, index, name: def.name, label, risk, summary, headline, visual, rows, warnings, nested, nestedTitle, virtual: def.virtual };
}

export function describeTransaction(tx: Transaction, r: Resolved) {
  const ops = tx.operations.map((op, i) => describeOperation(op, i, r));
  let risk = ops.reduce<Risk>((a, o) => maxRisk(a, o.risk), 'normal');
  const opCount = countOperations(tx.operations);
  if (opCount > HIGH_RISK_OP_COUNT) risk = 'high';
  return { ops, risk, opCount };
}

/** Collect 1.2.x / 1.3.x ids referenced anywhere (incl. nested proposals). */
export function collectIds(v: unknown): { accounts: string[]; assets: string[] } {
  const accounts = new Set<string>(), assets = new Set<string>();
  const walk = (x: unknown) => {
    if (typeof x === 'string') {
      if (/^1\.2\.\d+$/.test(x)) accounts.add(x);
      else if (/^1\.3\.\d+$/.test(x)) assets.add(x);
    } else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') Object.values(x).forEach(walk);
  };
  walk((v as any)?.operations ?? v);
  return { accounts: [...accounts], assets: [...assets] };
}

/** Memo positions in (possibly nested) ops: path -> memo object. */
export function collectMemos(ops: Operation[], prefix = ''): { path: string; memo: any }[] {
  const out: { path: string; memo: any }[] = [];
  ops.forEach((o, i) => {
    const path = prefix ? `${prefix}/${i}` : String(i);
    const d: any = o[1];
    if (d.memo && typeof d.memo === 'object' && d.memo.message !== undefined) out.push({ path, memo: d.memo });
    if (d.extensions && !Array.isArray(d.extensions) && d.extensions.memo) out.push({ path, memo: d.extensions.memo });
    if (OPS_BY_ID.get(o[0])?.name === 'proposal_create') out.push(...collectMemos((d.proposed_ops ?? []).map((w: any) => w.op), path));
  });
  return out;
}

function plainAcct(r: Resolved, id: unknown): string {
  const s = String(id ?? '');
  return r.accounts[s] || s;
}

function plainAmt(r: Resolved, a: any): string {
  const asset = r.assets[String(a?.asset_id)];
  if (!asset) return a?.amount != null ? String(a.amount) : '';
  return `${formatAmount(a.amount, asset.precision)} ${asset.symbol}`;
}

/** English operation name. Virtual ops keep that fact when the Chinese label says so. */
export function opTypeName(name: string, zhLabel: string, lang: 'zh' | 'en' = 'zh'): string {
  if (lang !== 'en') return zhLabel;
  const words = name.split('_').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const base = words || name;
  return /虚拟/.test(zhLabel) && !/virtual/i.test(base) ? `${base} (virtual)` : base;
}

/** One compact activity line (no object ids). `lang` defaults to Chinese so existing callers stay stable. */
export function compactOpLine(op: Operation, r: Resolved, accountId: string, lang: 'zh' | 'en' = 'zh'): string {
  const def = OPS_BY_ID.get(op[0]);
  const d: any = op[1] ?? {};
  const name = def?.name ?? '';
  const label = opTypeName(name, def?.label ?? `操作 #${op[0]}`, lang);
  const en = lang === 'en';
  switch (name) {
    case 'transfer': {
      const amt = plainAmt(r, d.amount);
      if (d.from === accountId && d.to === accountId) return en ? `Transfer ${amt}` : `转账 ${amt}`;
      if (d.to === accountId) return en ? `In ${amt} ← ${plainAcct(r, d.from)}` : `转入 ${amt} ← ${plainAcct(r, d.from)}`;
      if (d.from === accountId) return en ? `Out ${amt} → ${plainAcct(r, d.to)}` : `转出 ${amt} → ${plainAcct(r, d.to)}`;
      return en ? `Transfer ${amt}` : `转账 ${amt}`;
    }
    case 'override_transfer':
      return en ? `Forced transfer ${plainAmt(r, d.amount)} → ${plainAcct(r, d.to)}` : `强制转账 ${plainAmt(r, d.amount)} → ${plainAcct(r, d.to)}`;
    case 'liquidity_pool_exchange':
      return en ? `Swap ${plainAmt(r, d.amount_to_sell)} → ${plainAmt(r, d.min_to_receive)}` : `兑换 ${plainAmt(r, d.amount_to_sell)} → ${plainAmt(r, d.min_to_receive)}`;
    case 'fill_order':
      return en ? `Fill ${plainAmt(r, d.pays)} → ${plainAmt(r, d.receives)}` : `成交 ${plainAmt(r, d.pays)} → ${plainAmt(r, d.receives)}`;
    case 'limit_order_create':
      return en
        ? `Order ${plainAmt(r, d.amount_to_sell)} → ${plainAmt(r, d.min_to_receive)}${d.fill_or_kill ? ' (fill or kill)' : ''}`
        : `挂单 ${plainAmt(r, d.amount_to_sell)} → ${plainAmt(r, d.min_to_receive)}${d.fill_or_kill ? '(全部成交否则取消)' : ''}`;
    case 'limit_order_cancel':
      return (en ? `Cancel ${d.order ?? ''}` : `撤单 ${d.order ?? ''}`).trim();
    case 'limit_order_update':
      return (en ? `Update order ${d.order ?? ''}` : `改单 ${d.order ?? ''}`).trim();
    case 'account_create':
      return (en ? `Register ${d.name ?? ''}` : `注册 ${d.name ?? ''}`).trim();
    case 'account_upgrade':
      return d.upgrade_to_lifetime_member ? (en ? 'Lifetime upgrade' : '升级终身会员') : label;
    case 'account_update':
      return en ? 'Update account' : '更新账户';
    case 'asset_issue':
      return en ? `Issue ${plainAmt(r, d.asset_to_issue)} → ${plainAcct(r, d.issue_to_account)}` : `发行 ${plainAmt(r, d.asset_to_issue)} → ${plainAcct(r, d.issue_to_account)}`;
    default:
      return label;
  }
}
