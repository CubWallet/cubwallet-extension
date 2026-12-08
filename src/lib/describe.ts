/**
 * Turns a *decoded* transaction (from the exact bytes to be signed) into human-readable
 * Chinese summaries, field rows, risk levels and warnings, for every operation type,
 * including nested proposal operations. Shared by the approval UI and tests.
 */
import { formatAmount } from './amount';
import { OPS_BY_ID, Operation, Risk, Transaction, requiredAuthorities, MAX_PROPOSAL_DEPTH } from './ops';
import { confirmVisual, headlineOf } from './confirm-visual';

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
  extensions: '扩展',
};

const VARIANTS: Record<string, string[]> = {
  policy: ['线性锁仓', 'CDD 币天锁仓', '即时'],
  initializer: ['退款(refund)', '锁仓发放(vesting)', '销毁(burn)'],
  preimage_hash: ['RIPEMD160', 'SHA1', 'SHA256', 'HASH160'],
  htlc_preimage_hash: ['RIPEMD160', 'SHA1', 'SHA256', 'HASH160'],
  owner_special_authority: ['无', '持币大户(top holders)'],
  active_special_authority: ['无', '持币大户(top holders)'],
};
const WHITELIST = ['取消名单', '加入白名单', '加入黑名单', '白名单+黑名单'];
const TICKET = ['活期(liquid)', '锁定 180 天', '锁定 360 天', '锁定 720 天', '永久锁定'];
const AUTO_REPAY = ['不自动还款', '到期全额自动还款', '到期按可用余额自动还款'];

export class Fmt {
  constructor(readonly r: Resolved) {}
  private get en() { return this.r.lang === 'en'; }
  acct = (id: unknown): string => {
    const s = String(id);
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
    const parts = [`阈值 ${au.weight_threshold}`];
    for (const [i, w] of au.account_auths ?? []) parts.push(`账户 ${this.acct(i)} 权重 ${w}`);
    for (const [k, w] of au.key_auths ?? []) parts.push(`公钥 ${k} 权重 ${w}`);
    for (const [k, w] of au.address_auths ?? []) parts.push(`地址 ${k} 权重 ${w}`);
    return parts.join(';');
  };
  opName = (n: unknown): string => {
    const d = OPS_BY_ID.get(Number(n));
    if (!d) return `#${n}`;
    return this.en ? `${opTypeName(d.name, d.label, 'en')} (${d.name})` : `${d.label} (${d.name}, #${d.id})`;
  };
  /** generic value formatter with field-name hints */
  value = (key: string, v: any, path: string): string => {
    if (v === undefined || v === null) return '(无)';
    if (key === 'memo') return this.memo(path);
    if (key === 'new_listing') return WHITELIST[v] ?? String(v);
    if (key === 'target_type') return TICKET[v] ?? String(v);
    if (key === 'auto_repay') return AUTO_REPAY[v] ?? String(v);
    if (key === 'operation_type') return this.opName(v);
    if (typeof v === 'boolean') return v ? '是' : '否';
    if (typeof v === 'string') {
      if (/^1\.2\.\d+$/.test(v)) return this.acct(v);
      if (/^1\.3\.\d+$/.test(v)) return this.sym(v);
      return v.length > 200 ? v.slice(0, 200) + '…' : v;
    }
    if (typeof v === 'number') return String(v);
    if (Array.isArray(v)) {
      if (VARIANTS[key] && v.length === 2 && typeof v[0] === 'number') return `${VARIANTS[key]![v[0]] ?? '#' + v[0]}: ${this.compact(v[1])}`;
      if (!v.length) return '(空)';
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
    if (o === null || o === undefined) return '(无)';
    if (typeof o !== 'object') return this.value('', o, '');
    if (Array.isArray(o)) return this.value('', o, '');
    const entries = Object.entries(o).filter(([, x]) => !(Array.isArray(x) && x.length === 0) && !(x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === 0));
    if (!entries.length) return '{}';
    const s = entries.map(([k, x]) => `${FIELD_LABELS[k] ?? k}=${this.value(k, x, '')}`).join(',');
    return s.length > 600 ? s.slice(0, 600) + '…' : s;
  };
  memo = (path: string): string => {
    const m = this.r.memos?.[path];
    return m !== undefined ? `「${m}」(已在本钱包解密)` : '(加密备注,本钱包无法解密)';
  };
}

type Ctx = { d: any; f: Fmt; path: string; warn: (w: string) => void; risk: (r: Risk) => void };

/** One-line Chinese summary + op-specific warnings / risk escalation. */
const SPECIFIC: Record<string, (c: Ctx) => string> = {
  transfer: ({ d, f }) => `${f.acct(d.from)} 向 ${f.acct(d.to)} 转账 ${f.amt(d.amount)}`,
  limit_order_create: ({ d, f }) => `${f.acct(d.seller)} 挂单:卖出 ${f.amt(d.amount_to_sell)},至少买入 ${f.amt(d.min_to_receive)}${d.extensions?.on_fill?.length ? '(成交后自动挂止盈单)' : ''}`,
  limit_order_cancel: ({ d, f }) => `${f.acct(d.fee_paying_account)} 撤销订单 ${d.order}`,
  call_order_update: ({ d, f, warn, risk }) => {
    if (String(d.delta_collateral?.amount ?? '0').startsWith('-')) { warn('减少抵押品会提高爆仓(强制平仓)风险'); risk('high'); }
    return `${f.acct(d.funding_account)} 调整债仓:抵押 ${f.amt(d.delta_collateral)},债务 ${f.amt(d.delta_debt)}`;
  },
  fill_order: ({ d, f }) => `订单 ${d.order_id} 成交:${f.acct(d.account_id)} 支付 ${f.amt(d.pays)} 收到 ${f.amt(d.receives)}`,
  account_create: ({ d, f, warn }) => {
    if (d.extensions?.buyback_options) warn('创建回购(buyback)账户:需要资产发行人授权');
    return `${f.acct(d.registrar)} 注册新账户「${d.name}」`;
  },
  account_update: ({ d, f, warn, risk }) => {
    const parts: string[] = [];
    if (d.owner) { parts.push('OWNER 权限'); warn('⚠️ 将修改账户 OWNER 权限:如果不是你本人发起,账户可能被永久夺走'); }
    if (d.active) { parts.push('ACTIVE 权限'); warn('⚠️ 将修改账户 ACTIVE 权限:新权限持有者可以动用你的全部资产'); }
    if (d.extensions?.owner_special_authority || d.extensions?.active_special_authority) { parts.push('特殊权限'); warn('⚠️ 将设置特殊权限(special authority)'); }
    if (d.new_options) { parts.push('选项(备注密钥/投票/代理)'); warn('将修改账户选项:备注公钥、投票或投票代理'); }
    if (!d.owner && !d.active && !d.extensions?.owner_special_authority && !d.extensions?.active_special_authority) risk('caution');
    return `修改账户 ${f.acct(d.account)} 的 ${parts.join('、') || '(无变化)'}`;
  },
  account_whitelist: ({ d, f }) => `${f.acct(d.authorizing_account)} 把 ${f.acct(d.account_to_list)} 设为「${WHITELIST[d.new_listing] ?? d.new_listing}」`,
  account_upgrade: ({ d, f, warn }) => { warn('升级终身会员需要支付较高手续费'); return `${f.acct(d.account_to_upgrade)} 升级为终身会员`; },
  account_transfer: ({ d, f, warn }) => { warn('⚠️ 账户转让操作(链上已停用,会被拒绝)'); return `把账户 ${f.acct(d.account_id)} 转让给 ${f.acct(d.new_owner)}`; },
  asset_create: ({ d, f }) => `${f.acct(d.issuer)} 创建资产 ${d.symbol}(精度 ${d.precision}${d.bitasset_opts ? ',智能资产' : ''}${d.is_prediction_market ? ',预测市场' : ''})`,
  asset_update: ({ d, f, warn }) => {
    if (d.new_issuer) warn('⚠️ 同时转让发行人(旧方式)');
    return `${f.acct(d.issuer)} 修改资产 ${f.sym(d.asset_to_update)} 的参数`;
  },
  asset_update_bitasset: ({ d, f }) => `${f.acct(d.issuer)} 修改智能资产 ${f.sym(d.asset_to_update)} 参数(背书资产 ${f.sym(d.new_options?.short_backing_asset)})`,
  asset_update_feed_producers: ({ d, f }) => `${f.acct(d.issuer)} 设置 ${f.sym(d.asset_to_update)} 的喂价人:${(d.new_feed_producers ?? []).map(f.acct).join('、') || '(无)'}`,
  asset_issue: ({ d, f }) => `${f.acct(d.issuer)} 发行 ${f.amt(d.asset_to_issue)} 给 ${f.acct(d.issue_to_account)}`,
  asset_reserve: ({ d, f, warn }) => { warn('⚠️ 资产将被永久销毁,无法撤回'); return `${f.acct(d.payer)} 销毁 ${f.amt(d.amount_to_reserve)}`; },
  asset_fund_fee_pool: ({ d, f }) => `${f.acct(d.from_account)} 向 ${f.sym(d.asset_id)} 手续费池注资 ${f.amt({ amount: d.amount, asset_id: '1.3.0' })}`,
  asset_settle: ({ d, f, warn }) => { warn('强制清算按喂价结算,可能有清算费用和延迟'); return `${f.acct(d.account)} 强制清算 ${f.amt(d.amount)}`; },
  asset_global_settle: ({ d, f, warn }) => { warn('⚠️ 全局清算会关闭该智能资产的所有债仓'); return `${f.acct(d.issuer)} 以 ${f.price(d.settle_price)} 全局清算 ${f.sym(d.asset_to_settle)}`; },
  asset_publish_feed: ({ d, f }) => `${f.acct(d.publisher)} 为 ${f.sym(d.asset_id)} 喂价:${f.price(d.feed?.settlement_price)}`,
  witness_create: ({ d, f }) => `${f.acct(d.witness_account)} 申请成为见证人`,
  witness_update: ({ d, f, warn }) => { if (d.new_signing_key) warn('将更换出块签名公钥'); return `${f.acct(d.witness_account)} 修改见证人 ${d.witness}`; },
  proposal_create: ({ d, f, warn }) => {
    warn('创建提案本身不转移资产;提案在获得所需批准后才会执行下面的操作');
    return `${f.acct(d.fee_paying_account)} 创建提案(${(d.proposed_ops ?? []).length} 个操作),过期 ${d.expiration_time} UTC`;
  },
  proposal_update: ({ d, f, warn }) => {
    const adds = [...(d.active_approvals_to_add ?? []), ...(d.owner_approvals_to_add ?? []), ...(d.key_approvals_to_add ?? [])];
    if (adds.length) warn('⚠️ 批准提案等同于授权执行提案中的全部操作,请逐项核对下方“提案内容”');
    if ((d.owner_approvals_to_add ?? []).length) warn('⚠️ 使用 OWNER 权限批准提案');
    return `${f.acct(d.fee_paying_account)} ${adds.length ? '批准' : '撤销批准'}提案 ${d.proposal}`;
  },
  proposal_delete: ({ d, f }) => `${f.acct(d.fee_paying_account)} 否决/删除提案 ${d.proposal}`,
  withdraw_permission_create: ({ d, f, warn }) => {
    warn(`⚠️ ${f.acct(d.authorized_account)} 将可以每 ${d.withdrawal_period_sec} 秒从你的账户提取最多 ${f.amt(d.withdrawal_limit)},共 ${d.periods_until_expiration} 期`);
    return `${f.acct(d.withdraw_from_account)} 授权 ${f.acct(d.authorized_account)} 定期提款`;
  },
  withdraw_permission_update: ({ d, f, warn }) => {
    warn(`⚠️ 修改后 ${f.acct(d.authorized_account)} 每期可提取最多 ${f.amt(d.withdrawal_limit)}`);
    return `${f.acct(d.withdraw_from_account)} 修改提款授权 ${d.permission_to_update}`;
  },
  withdraw_permission_claim: ({ d, f }) => `${f.acct(d.withdraw_to_account)} 按授权 ${d.withdraw_permission} 从 ${f.acct(d.withdraw_from_account)} 提取 ${f.amt(d.amount_to_withdraw)}`,
  withdraw_permission_delete: ({ d, f }) => `${f.acct(d.withdraw_from_account)} 撤销对 ${f.acct(d.authorized_account)} 的提款授权 ${d.withdrawal_permission}`,
  committee_member_create: ({ d, f }) => `${f.acct(d.committee_member_account)} 申请成为理事会成员`,
  committee_member_update: ({ d, f }) => `${f.acct(d.committee_member_account)} 修改理事 ${d.committee_member}`,
  committee_member_update_global_parameters: ({ warn }) => { warn('⚠️ 修改全网链参数(只能由理事会通过提案执行)'); return '理事会修改全局链参数与手续费表'; },
  vesting_balance_create: ({ d, f }) => `${f.acct(d.creator)} 为 ${f.acct(d.owner)} 锁仓 ${f.amt(d.amount)}(${VARIANTS.policy![d.policy?.[0]] ?? '?'})`,
  vesting_balance_withdraw: ({ d, f }) => `${f.acct(d.owner)} 从锁仓 ${d.vesting_balance} 提取 ${f.amt(d.amount)}`,
  worker_create: ({ d, f }) => `${f.acct(d.owner)} 创建预算项目「${d.name}」,日薪 ${f.amt({ amount: d.daily_pay, asset_id: '1.3.0' })}`,
  custom: ({ d, f, warn }) => {
    if ((d.required_auths ?? []).length) warn('该自定义操作还要求以下账户的 active 权限:' + d.required_auths.map(f.acct).join('、'));
    return `${f.acct(d.payer)} 提交自定义数据(id ${d.id},${(d.data ?? '').length / 2} 字节)`;
  },
  assert: ({ d, f }) => `${f.acct(d.fee_paying_account)} 提交 ${(d.predicates ?? []).length} 条链上断言`,
  balance_claim: ({ d, f, warn }) => { warn(`需要公钥 ${d.balance_owner_key} 对应的私钥签名`); return `${f.acct(d.deposit_to_account)} 领取余额 ${d.balance_to_claim}:${f.amt(d.total_claimed)}`; },
  override_transfer: ({ d, f, warn }) => { warn('⚠️ 发行人强制转移他人持有的资产'); return `发行人 ${f.acct(d.issuer)} 把 ${f.amt(d.amount)} 从 ${f.acct(d.from)} 强制转给 ${f.acct(d.to)}`; },
  transfer_to_blind: ({ d, f, warn }) => { warn('⚠️ 隐私(盲)转账:输出的接收方和金额无法在此核对'); return `${f.acct(d.from)} 转入隐私余额 ${f.amt(d.amount)}(${(d.outputs ?? []).length} 个输出)`; },
  blind_transfer: ({ d, warn }) => { warn('⚠️ 隐私(盲)转账:金额和接收方无法在此核对;需要盲输入的一次性密钥签名'); return `隐私转账:${(d.inputs ?? []).length} 个输入 → ${(d.outputs ?? []).length} 个输出`; },
  transfer_from_blind: ({ d, f, warn }) => { warn('⚠️ 从隐私余额转出:需要盲输入的一次性密钥签名'); return `从隐私余额转出 ${f.amt(d.amount)} 到 ${f.acct(d.to)}`; },
  asset_settle_cancel: ({ d, f }) => `清算单 ${d.settlement} 被取消,退回 ${f.acct(d.account)} ${f.amt(d.amount)}`,
  asset_claim_fees: ({ d, f }) => `${f.acct(d.issuer)} 提取市场手续费 ${f.amt(d.amount_to_claim)}`,
  fba_distribute: ({ d, f }) => `FBA ${d.fba_id} 向 ${f.acct(d.account_id)} 分配 ${f.amt({ amount: d.amount, asset_id: '1.3.0' })}`,
  bid_collateral: ({ d, f }) => `${f.acct(d.bidder)} 竞价:追加抵押 ${f.amt(d.additional_collateral)},承担债务 ${f.amt(d.debt_covered)}`,
  execute_bid: ({ d, f }) => `${f.acct(d.bidder)} 竞价成交:债务 ${f.amt(d.debt)},抵押 ${f.amt(d.collateral)}`,
  asset_claim_pool: ({ d, f }) => `${f.acct(d.issuer)} 从 ${f.sym(d.asset_id)} 手续费池提取 ${f.amt(d.amount_to_claim)}`,
  asset_update_issuer: ({ d, f, warn }) => { warn('⚠️ 资产发行人将永久转给新账户(需要 OWNER 权限)'); return `${f.acct(d.issuer)} 把资产 ${f.sym(d.asset_to_update)} 的发行人转给 ${f.acct(d.new_issuer)}`; },
  htlc_create: ({ d, f }) => `${f.acct(d.from)} 创建 HTLC:${f.amt(d.amount)} 给 ${f.acct(d.to)},${d.claim_period_seconds} 秒内凭原像领取`,
  htlc_redeem: ({ d, f }) => `${f.acct(d.redeemer)} 兑付 HTLC ${d.htlc_id}`,
  htlc_redeemed: ({ d, f }) => `HTLC ${d.htlc_id} 已由 ${f.acct(d.redeemer)} 兑付 ${f.amt(d.amount)}`,
  htlc_extend: ({ d, f }) => `${f.acct(d.update_issuer)} 把 HTLC ${d.htlc_id} 延长 ${d.seconds_to_add} 秒`,
  htlc_refund: ({ d, f }) => `HTLC ${d.htlc_id} 到期退回 ${f.acct(d.to)} ${f.amt(d.htlc_amount)}`,
  custom_authority_create: ({ d, f, warn }) => {
    warn(`⚠️ 授予「${f.authority(d.auth)}」以你的账户执行 ${f.opName(d.operation_type)} 的权限(${(d.restrictions ?? []).length} 条限制),有效期 ${d.valid_from} ~ ${d.valid_to} UTC`);
    return `${f.acct(d.account)} 创建自定义权限:${f.opName(d.operation_type)}`;
  },
  custom_authority_update: ({ d, f, warn }) => {
    warn(`⚠️ 修改自定义权限 ${d.authority_to_update}${d.new_auth ? ',新被授权方:' + f.authority(d.new_auth) : ''}`);
    return `${f.acct(d.account)} 修改自定义权限 ${d.authority_to_update}`;
  },
  custom_authority_delete: ({ d, f }) => `${f.acct(d.account)} 删除自定义权限 ${d.authority_to_delete}`,
  ticket_create: ({ d, f, warn }) => { if (d.target_type >= 1) warn('资产将被锁定(投票锁仓),提前解锁需要等待'); return `${f.acct(d.account)} 创建投票锁仓票:${f.amt(d.amount)}(${TICKET[d.target_type] ?? d.target_type})`; },
  ticket_update: ({ d, f }) => `${f.acct(d.account)} 修改票 ${d.ticket} 为 ${TICKET[d.target_type] ?? d.target_type}`,
  liquidity_pool_create: ({ d, f }) => `${f.acct(d.account)} 创建流动池 ${f.sym(d.asset_a)} / ${f.sym(d.asset_b)}(份额 ${f.sym(d.share_asset)})`,
  liquidity_pool_delete: ({ d, f }) => `${f.acct(d.account)} 删除流动池 ${d.pool}`,
  liquidity_pool_deposit: ({ d, f }) => `${f.acct(d.account)} 向流动池 ${d.pool} 注入 ${f.amt(d.amount_a)} + ${f.amt(d.amount_b)}`,
  liquidity_pool_withdraw: ({ d, f }) => `${f.acct(d.account)} 从流动池 ${d.pool} 赎回份额 ${f.amt(d.share_amount)}`,
  liquidity_pool_exchange: ({ d, f }) => `${f.acct(d.account)} 在流动池 ${d.pool} 卖出 ${f.amt(d.amount_to_sell)},至少获得 ${f.amt(d.min_to_receive)}`,
  liquidity_pool_update: ({ d, f }) => `${f.acct(d.account)} 修改流动池 ${d.pool} 费率`,
  samet_fund_create: ({ d, f }) => `${f.acct(d.owner_account)} 创建闪电贷资金池 ${f.amt({ amount: d.balance, asset_id: d.asset_type })}`,
  samet_fund_delete: ({ d, f }) => `${f.acct(d.owner_account)} 删除闪电贷资金池 ${d.fund_id}`,
  samet_fund_update: ({ d, f }) => `${f.acct(d.owner_account)} 修改闪电贷资金池 ${d.fund_id}`,
  samet_fund_borrow: ({ d, f, warn }) => { warn('闪电贷必须在同一笔交易内归还,否则整笔交易失败'); return `${f.acct(d.borrower)} 从资金池 ${d.fund_id} 借 ${f.amt(d.borrow_amount)}`; },
  samet_fund_repay: ({ d, f }) => `${f.acct(d.account)} 向资金池 ${d.fund_id} 还款 ${f.amt(d.repay_amount)} + 费用 ${f.amt(d.fund_fee)}`,
  credit_offer_create: ({ d, f }) => `${f.acct(d.owner_account)} 创建借贷报价 ${f.amt({ amount: d.balance, asset_id: d.asset_type })}`,
  credit_offer_delete: ({ d, f }) => `${f.acct(d.owner_account)} 删除借贷报价 ${d.offer_id}`,
  credit_offer_update: ({ d, f }) => `${f.acct(d.owner_account)} 修改借贷报价 ${d.offer_id}`,
  credit_offer_accept: ({ d, f, warn }) => { warn('借款需抵押,逾期未还抵押品将归出借人'); return `${f.acct(d.borrower)} 借 ${f.amt(d.borrow_amount)},抵押 ${f.amt(d.collateral)}(报价 ${d.offer_id})`; },
  credit_deal_repay: ({ d, f }) => `${f.acct(d.account)} 偿还借贷 ${d.deal_id}:${f.amt(d.repay_amount)} + 费用 ${f.amt(d.credit_fee)}`,
  credit_deal_expired: ({ d, f }) => `借贷 ${d.deal_id} 到期:${f.acct(d.borrower)} 未还 ${f.amt(d.unpaid_amount)}`,
  credit_deal_update: ({ d, f }) => `${f.acct(d.account)} 设置借贷 ${d.deal_id}:${AUTO_REPAY[d.auto_repay] ?? d.auto_repay}`,
  limit_order_update: ({ d, f }) => `${f.acct(d.seller)} 修改订单 ${d.order}${d.new_price ? ',新价格 ' + f.price(d.new_price) : ''}${d.delta_amount_to_sell ? ',卖出变化 ' + f.amt(d.delta_amount_to_sell) : ''}`,
};

const SKIP_ROWS = new Set(['fee', 'proposed_ops']);

function authText(o: Operation, f: Fmt): { text: string; owner: boolean } {
  const req = requiredAuthorities(o);
  const parts = [
    ...req.owner.map((a) => `${f.acct(a)} OWNER`),
    ...req.active.filter((a) => a !== '1.2.4').map((a) => `${f.acct(a)} active`),
    ...req.keys.map((k) => `公钥 ${k}`),
    ...(req.authorities.length ? [`${req.authorities.length} 个盲输入权限`] : []),
  ];
  return { text: parts.join(';') || '(无)', owner: req.owner.length > 0 };
}

/** English one-line summary. Side effects (warnings, risk) stay on the Chinese SPECIFIC pass. */
function englishOpSummary(name: string, d: any, f: Fmt): string | undefined {
  const a = (id: unknown) => f.acct(id);
  const m = (x: any) => f.amt(x);
  switch (name) {
    case 'transfer': return `${a(d.from)} transfers ${m(d.amount)} to ${a(d.to)}`;
    case 'limit_order_create': return `${a(d.seller)} sells ${m(d.amount_to_sell)}, minimum receive ${m(d.min_to_receive)}${d.extensions?.on_fill?.length ? ' (take-profit after fill)' : ''}`;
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
    case 'account_whitelist': return `${a(d.authorizing_account)} sets ${a(d.account_to_list)} listing to ${d.new_listing}`;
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
    case 'ticket_create': return `${a(d.account)} creates a voting ticket ${m(d.amount)}`;
    case 'ticket_update': return `${a(d.account)} updates ticket ${d.ticket}`;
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
    case 'credit_deal_update': return `${a(d.account)} sets auto-repay on deal ${d.deal_id}`;
    default: return undefined;
  }
}

export function describeOperation(op: Operation, index: number, r: Resolved, path = String(index), depth = 0): OpView {
  const def = OPS_BY_ID.get(op[0]);
  if (!def) throw new Error(`不支持的操作 ${op[0]}`);
  const d: any = op[1];
  const lang = r.lang === 'en' ? 'en' : 'zh';
  const f = new Fmt(r);
  const warnings: string[] = [];
  let risk: Risk = def.baseRisk;
  const ctx: Ctx = { d, f, path, warn: (w) => warnings.push(w), risk: (x) => { risk = x; } };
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
      rows.push(['备注', f.memo(path)]);
      const { memo: _m, ...rest } = v as any;
      if (Object.keys(rest).length) rows.push([`${FIELD_LABELS[k]} (${k})`, f.compact(rest)]);
      continue;
    }
    rows.push([`${FIELD_LABELS[k] ?? k} (${k})`, f.value(k, v, path)]);
  }
  rows.push(['手续费', d.fee ? f.amt(d.fee) : '(未设置)']);
  const at = authText(op, f);
  rows.push([depth === 0 ? '签名所需权限' : '执行时所需权限', at.text]);
  if (depth === 0 && at.owner) warnings.push('⚠️ 此操作需要 OWNER 权限签名');
  if (depth === 0 && !def.virtual) {
    try {
      const ra = requiredAuthorities(op);
      const missing = [...ra.owner, ...ra.active].filter((a) => a !== '1.2.4' && !r.myAccounts.includes(a));
      if (missing.length) warnings.push(`签名账户不在本钱包中:${missing.map((a) => f.acct(a)).join('、')}`);
    } catch { /* shown elsewhere */ }
  }

  if (def.name === 'transfer' && !r.accounts[d.to]) warnings.push('收款账户名无法解析,请仔细核对账户 ID');
  if (def.virtual) warnings.push('⚠️ 这是链上自动生成的虚拟操作,不能由用户签名提交,钱包会拒绝签名');

  let nested: OpView[] | undefined;
  let nestedTitle: string | undefined;
  if (def.name === 'proposal_create' && Array.isArray(d.proposed_ops)) {
    if (depth >= MAX_PROPOSAL_DEPTH) throw new Error('提案嵌套过深');
    nested = d.proposed_ops.map((w: any, i: number) => describeOperation(w.op, i, r, `${path}/${i}`, depth + 1));
    nestedTitle = '提案中的操作(批准后执行)';
  } else if ((def.name === 'proposal_update' || def.name === 'proposal_delete') && r.proposals && d.proposal in r.proposals) {
    const p = r.proposals[d.proposal];
    if (p && depth < MAX_PROPOSAL_DEPTH) {
      try {
        nested = p.operations.map((o, i) => describeOperation(o, i, r, `${path}/p${i}`, depth + 1));
        nestedTitle = `提案内容(来自链上提案 ${d.proposal},非本交易字节)`;
      } catch (e) {
        warnings.push(`无法解析链上提案内容:${(e as Error).message}`);
      }
    } else if (!p) warnings.push(`链上找不到提案 ${d.proposal}(可能已执行或过期)`);
  }
  if (nested) {
    for (const n of nested) {
      risk = maxRisk(risk, n.risk);
      if (n.risk === 'high') warnings.push(`嵌套操作 #${n.index + 1}「${n.label}」为高风险`);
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
  const risk = ops.reduce<Risk>((a, o) => maxRisk(a, o.risk), 'normal');
  return { ops, risk };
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
      return en ? `Order ${plainAmt(r, d.amount_to_sell)} → ${plainAmt(r, d.min_to_receive)}` : `挂单 ${plainAmt(r, d.amount_to_sell)} → ${plainAmt(r, d.min_to_receive)}`;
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
