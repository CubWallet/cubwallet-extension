/**
 * Turns a *decoded* transaction (from the exact bytes to be signed) into
 * human-readable rows + risk warnings. Shared by the approval UI.
 */
import { formatAmount } from './amount';
import { OPS_BY_ID, Operation, Risk, Transaction } from './ops';

export interface Resolved {
  accounts: Record<string, string>; // id -> name
  assets: Record<string, { symbol: string; precision: number; issuer?: string }>;
  myAccounts: string[]; // ids in this wallet
  memos?: Record<number, string>; // op index -> decrypted memo
}

export interface OpView {
  index: number;
  name: string;
  label: string;
  risk: Risk;
  rows: [string, string][];
  warnings: string[];
}

const riskRank: Record<Risk, number> = { normal: 0, medium: 1, high: 2 };
export const maxRisk = (a: Risk, b: Risk): Risk => (riskRank[a] >= riskRank[b] ? a : b);

function acct(r: Resolved, id: unknown): string {
  const s = String(id);
  const n = r.accounts[s];
  const mine = r.myAccounts.includes(s) ? '(我的账户)' : '';
  return n ? `${n} [${s}]${mine}` : `[${s}] (未能解析账户名)`;
}

function amt(r: Resolved, a: any): string {
  const asset = r.assets[a?.asset_id];
  if (!asset) return `${a?.amount} (原始单位) 资产 [${a?.asset_id}] (未能解析)`;
  return `${formatAmount(a.amount, asset.precision)} ${asset.symbol} [${a.asset_id}]`;
}

function authority(r: Resolved, au: any): string {
  const parts = [`阈值 ${au.weight_threshold}`];
  for (const [id, w] of au.account_auths ?? []) parts.push(`账户 ${acct(r, id)} 权重 ${w}`);
  for (const [k, w] of au.key_auths ?? []) parts.push(`公钥 ${k} 权重 ${w}`);
  return parts.join(';');
}

export function describeOperation(op: Operation, index: number, r: Resolved): OpView {
  const def = OPS_BY_ID.get(op[0]);
  if (!def) throw new Error(`不支持的操作 ${op[0]}`);
  const d: any = op[1];
  const rows: [string, string][] = [];
  const warnings: string[] = [];
  let risk: Risk = def.baseRisk;

  switch (def.name) {
    case 'transfer':
      rows.push(['付款方', acct(r, d.from)], ['收款方', acct(r, d.to)], ['金额', amt(r, d.amount)]);
      if (d.memo) {
        const m = r.memos?.[index];
        rows.push(['备注(加密)', m !== undefined ? m : '(无法在本钱包解密)']);
      }
      if (!r.accounts[d.to]) warnings.push('收款账户名无法解析,请仔细核对账户 ID');
      break;
    case 'limit_order_create':
      rows.push(
        ['账户', acct(r, d.seller)], ['卖出', amt(r, d.amount_to_sell)], ['至少买入', amt(r, d.min_to_receive)],
        ['过期时间(UTC)', d.expiration], ['立即成交否则取消', d.fill_or_kill ? '是' : '否'],
      );
      break;
    case 'limit_order_cancel':
      rows.push(['账户', acct(r, d.fee_paying_account)], ['订单', d.order]);
      break;
    case 'call_order_update':
      rows.push(['账户', acct(r, d.funding_account)], ['抵押变化', amt(r, d.delta_collateral)], ['债务变化', amt(r, d.delta_debt)]);
      if (d.extensions?.target_collateral_ratio !== undefined) rows.push(['目标抵押率', String(d.extensions.target_collateral_ratio / 1000)]);
      if (String(d.delta_collateral?.amount ?? '0').startsWith('-')) {
        warnings.push('减少抵押品会提高爆仓(强制平仓)风险');
        risk = 'high';
      }
      break;
    case 'account_update':
      rows.push(['账户', acct(r, d.account)]);
      if (d.owner) {
        rows.push(['新 owner 权限', authority(r, d.owner)]);
        warnings.push('⚠️ 将修改账户 OWNER 权限:如果不是你本人发起,账户可能被永久夺走');
      }
      if (d.active) {
        rows.push(['新 active 权限', authority(r, d.active)]);
        warnings.push('⚠️ 将修改账户 ACTIVE 权限:新权限持有者可以动用你的全部资产');
      }
      if (d.new_options) {
        rows.push(
          ['新备注公钥', d.new_options.memo_key], ['投票代理', acct(r, d.new_options.voting_account)],
          ['投票', (d.new_options.votes ?? []).join(', ') || '(无)'],
        );
        warnings.push('将修改账户选项(备注密钥/投票/代理)');
      }
      risk = 'high';
      break;
    case 'account_whitelist': {
      const L = ['取消名单', '加入白名单', '加入黑名单', '白名单+黑名单'];
      rows.push(['授权账户', acct(r, d.authorizing_account)], ['目标账户', acct(r, d.account_to_list)], ['新状态', L[d.new_listing] ?? String(d.new_listing)]);
      break;
    }
    case 'account_upgrade':
      rows.push(['账户', acct(r, d.account_to_upgrade)], ['升级为终身会员', d.upgrade_to_lifetime_member ? '是' : '否']);
      warnings.push('升级终身会员需要支付较高手续费');
      break;
    case 'asset_issue':
      rows.push(['发行人', acct(r, d.issuer)], ['发行数量', amt(r, d.asset_to_issue)], ['发给', acct(r, d.issue_to_account)]);
      break;
    case 'asset_reserve':
      rows.push(['账户', acct(r, d.payer)], ['销毁数量', amt(r, d.amount_to_reserve)]);
      warnings.push('⚠️ 资产将被永久销毁,无法撤回');
      break;
    case 'vesting_balance_withdraw':
      rows.push(['账户', acct(r, d.owner)], ['锁仓对象', d.vesting_balance], ['数量', amt(r, d.amount)]);
      break;
    case 'override_transfer':
      rows.push(['发行人', acct(r, d.issuer)], ['从', acct(r, d.from)], ['到', acct(r, d.to)], ['金额', amt(r, d.amount)]);
      warnings.push('⚠️ 发行人强制转移他人持有的资产');
      break;
    case 'liquidity_pool_exchange':
      rows.push(['账户', acct(r, d.account)], ['流动池', d.pool], ['卖出', amt(r, d.amount_to_sell)], ['至少获得', amt(r, d.min_to_receive)]);
      break;
  }
  rows.push(['手续费', amt(r, d.fee)]);
  const signer = d[def.signer];
  if (typeof signer === 'string' && !r.myAccounts.includes(signer)) warnings.push('签名账户不在本钱包中');
  if (warnings.some((w) => w.startsWith('⚠️'))) risk = 'high';
  return { index, name: def.name, label: def.label, risk, rows, warnings };
}

export function describeTransaction(tx: Transaction, r: Resolved) {
  const ops = tx.operations.map((op, i) => describeOperation(op, i, r));
  const risk = ops.reduce<Risk>((a, o) => maxRisk(a, o.risk), 'normal');
  return { ops, risk };
}

/** Collect 1.2.x / 1.3.x ids referenced anywhere in decoded ops. */
export function collectIds(tx: Transaction): { accounts: string[]; assets: string[] } {
  const accounts = new Set<string>(), assets = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      if (/^1\.2\.\d+$/.test(v)) accounts.add(v);
      else if (/^1\.3\.\d+$/.test(v)) assets.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(tx.operations);
  return { accounts: [...accounts], assets: [...assets] };
}
