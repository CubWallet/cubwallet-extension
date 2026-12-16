/**
 * 用户下单和商家处理订单要交给 CubWallet 签名的操作。
 * 这里只构造操作，不签名、不广播。
 * 托管账户必须已经由平台创建并写在目录 cwp2p.pool.v1 里，而且仍由平台单独控制。
 * 网页不创建账户，也不修改托管账户权限。
 */
import type { OrderView } from './machine';
import {
  ACCOUNT_RE, BTS_ASSET, CATALOG, CUSTOM_OP_ID, USD_ASSET, adHash, decodeRecord, fiatCents, formatFiat,
  type AdRecord, type Limits, type OrderRecord, type PayMethod,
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

/** 未分配的托管账户：平台自己的权重达到阈值，没有别的钥匙。 */
export function platformStillControls(auth: AuthorityView | null | undefined, platform: string): boolean {
  if (!auth || auth.weight_threshold < 1) return false;
  if ((auth.key_auths?.length ?? 0) > 0 || (auth.address_auths?.length ?? 0) > 0) return false;
  const weight = auth.account_auths.find(([id]) => id === platform)?.[1] ?? 0;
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

export function releaseProposal(proposer: string, escrow: string, coinBuyer: string, user: string, merchant: string, usd: string, bond: string, expirationUnix: number): FlowOp {
  const transfer = (to: string, amount: string, asset: string): FlowOp => ['transfer', { from: escrow, to, amount: { amount, asset_id: asset }, extensions: [] }];
  return ['proposal_create', {
    fee_paying_account: proposer,
    expiration_time: chainStamp(expirationUnix),
    proposed_ops: [transfer(coinBuyer, usd, USD_ASSET), transfer(user, bond, BTS_ASSET), transfer(merchant, bond, BTS_ASSET)],
    extensions: [],
  }];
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

export function usdToUnits(human: string): string | null {
  if (!/^(0|[1-9]\d*)(\.\d{1,4})?$/.test(human) || human.endsWith('.')) return null;
  const [whole, frac = ''] = human.split('.');
  if (whole!.length > 1 && whole!.startsWith('0')) return null;
  const units = BigInt(whole + frac.padEnd(4, '0'));
  return units > 0n ? units.toString() : null;
}

function customEvent(payer: string, record: Parameters<typeof encodeEventData>[0]): FlowOp {
  const decoded = decodeRecord(record);
  if (!decoded.ok) throw new Error(decoded.errors.map((item) => item.message).join('；'));
  return ['custom', { payer, required_auths: [payer], id: CUSTOM_OP_ID, data: encodeEventData(decoded.record) }];
}

function adAccountOf(adRef: string): string {
  return adRef.split('/')[0] ?? '';
}
