/**
 * Pre-sign change preview. Pure: operation bytes plus optional read-only
 * chain state (balances, current authorities). Never broadcasts.
 *
 * Immediate effects are what this transaction does to the signing account.
 * Operations nested in a proposal are reported separately and are not
 * applied to the immediate balance check.
 *
 * The insufficient-balance check walks operations in order. A pool exchange
 * or fill-or-kill hop credits the expected output when that amount is known,
 * and otherwise credits min_to_receive, so a later hop can spend the
 * intermediate asset. A resting limit-order fill is not credited, because it
 * may not happen inside this transaction.
 */
import { formatAmount } from './amount';
import { cloneAuthority, diffAuthority, totalWeight, walletControls, type Authority } from './authority';
import { OPS_BY_ID, type OpDef } from './ops';
import { asBig, type Operation, type SimulateCtx } from './simulate';
import { NULL_ACCOUNT_ID } from './account-control';

export interface AccountAuthSnap {
  owner?: Authority;
  active?: Authority;
  memoKey?: string;
  votingAccount?: string;
  /** Chain value of owner_special_authority / active_special_authority, when the account was loaded. */
  ownerSpecial?: unknown;
  activeSpecial?: unknown;
}

/** On-chain pool quote for a liquidity_pool_exchange, when a read-only quote succeeded. */
export interface PoolQuote {
  poolId: string;
  receiveAsset: string;
  expected: bigint;
  /** Top-level operation index. Prefer this over poolId when the same pool is used more than once. */
  opIndex?: number;
}

/** Expected output of one pool or fill-or-kill hop. */
export interface HopExpected {
  opIndex: number;
  receiveAsset: string;
  expected: bigint;
}

export interface PreviewCtx extends SimulateCtx {
  /** false when the balance read failed or was not attempted */
  balancesLoaded?: boolean;
  /** a read-only query the preview needed has failed; signing must still proceed */
  queryFailed?: boolean;
  authorities?: Record<string, AccountAuthSnap>;
  /** public keys this wallet can actually sign with */
  walletPubs?: string[];
  /** Expected pool output. The operation still only guarantees min_to_receive. */
  poolQuotes?: PoolQuote[];
  /**
   * Expected receive of a swap hop, from the aggregator quote or a fresh book/pool estimate.
   * Used for the balance walk. The operation itself still only guarantees min_to_receive.
   */
  hopExpected?: HopExpected[];
  /** Asset ids the chain lookup answered with "no such object". */
  absentAssets?: string[];
}

/** exact spend/receive, lock (resting order), max (upper bound), floor (minimum receive), fill (limit-price full fill). */
export type PreviewKind = 'exact' | 'lock' | 'max' | 'floor' | 'fill';

export interface PreviewLine {
  assetId: string;
  symbol: string;
  display: string;
  direction: 'out' | 'in';
  kind: PreviewKind;
  zh: string;
  en: string;
}

export interface PreviewParty {
  roleZh: string;
  roleEn: string;
  name: string;
}

export type PreviewSeverity = 'info' | 'danger' | 'lock';

export interface PreviewRisk {
  severity: PreviewSeverity;
  zh: string;
  en: string;
}

export interface PreviewUnknown {
  name: string;
  zh: string;
  en: string;
}

export interface TxPreview {
  unavailable: boolean;
  unavailableZh?: string;
  unavailableEn?: string;
  immediate: PreviewLine[];
  later: PreviewLine[];
  laterRisks: PreviewRisk[];
  parties: PreviewParty[];
  risks: PreviewRisk[];
  unknown: PreviewUnknown[];
  insufficient: { symbol: string; zh: string; en: string }[];
}

interface Piece {
  dir: 'out' | 'in';
  amount: bigint;
  kind: PreviewKind;
  tagZh: string;
  tagEn: string;
  /** Expected receive from a pool quote, in the same asset as this piece. */
  quote?: bigint;
}

interface Step { assetId: string; delta: bigint }

const MAX_OPS = 4096;
const MAX_DEPTH = 8;
const PROXY_TO_SELF = '1.2.5';

const WHITELIST_ZH = ['从名单中移除', '加入白名单', '加入黑名单', '同时加入白名单和黑名单'];
const WHITELIST_EN = ['remove from lists', 'add to the whitelist', 'add to the blacklist', 'add to both the whitelist and the blacklist'];

/** Account ids whose current authority a preview may compare against. */
export function accountUpdateIds(ops: Operation[], proposalOps?: Record<string, Operation[]>, into = new Set<string>(), seen = new Set<string>()): string[] {
  for (const op of ops) {
    const name = OPS_BY_ID.get(op[0])?.name;
    const payload = op[1];
    if (name === 'account_update' && payload.account != null) into.add(String(payload.account));
    if (name === 'proposal_create' && Array.isArray(payload.proposed_ops)) {
      accountUpdateIds(innerOps(payload.proposed_ops), proposalOps, into, seen);
    } else if ((name === 'proposal_update' || name === 'proposal_delete') && proposalOps) {
      const pid = String(payload.proposal ?? '');
      if (pid && !seen.has(pid) && proposalOps[pid]) {
        seen.add(pid);
        accountUpdateIds(proposalOps[pid]!, proposalOps, into, seen);
      }
    }
  }
  return [...into];
}

export function unavailablePreview(zh = '链上查询失败，签名前预览不可用', en = 'The chain read failed, so the pre-sign preview is unavailable'): TxPreview {
  return {
    unavailable: true, unavailableZh: zh, unavailableEn: en,
    immediate: [], later: [], laterRisks: [], parties: [], risks: [], unknown: [], insufficient: [],
  };
}

export function buildTxPreview(ops: Operation[], ctx: PreviewCtx): TxPreview {
  const now = new Map<string, Piece[]>();
  const later = new Map<string, Piece[]>();
  const steps: Step[] = [];
  const parties: PreviewParty[] = [];
  const partySeen = new Set<string>();
  const risks: PreviewRisk[] = [];
  const laterRisks: PreviewRisk[] = [];
  const unknown: PreviewUnknown[] = [];
  let count = 0;
  let truncated = false;

  const isMine = (id: unknown) => currentAccount(id, ctx);
  const nameOf = (id: unknown) => accountName(id, ctx);

  const addParty = (roleZh: string, roleEn: string, id: unknown) => {
    if (id == null || isMine(id)) return;
    const name = nameOf(id);
    const key = `${roleZh}|${name}`;
    if (partySeen.has(key)) return;
    partySeen.add(key);
    parties.push({ roleZh, roleEn, name });
  };

  const pushUnknown = (item: PreviewUnknown) => {
    if (unknown.some((u) => u.name === item.name && u.zh === item.zh)) return;
    unknown.push(item);
  };

  const add = (book: Map<string, Piece[]>, assetId: string, signed: bigint, kind: PreviewKind, tagZh: string, tagEn: string, deferred: boolean, quote?: bigint) => {
    if (signed === 0n) return;
    const dir: 'out' | 'in' = signed < 0n ? 'out' : 'in';
    const amount = signed < 0n ? -signed : signed;
    const list = book.get(assetId) ?? [];
    const prev = list.find((p) => p.dir === dir && p.kind === kind && p.tagZh === tagZh);
    if (prev) {
      prev.amount += amount;
      if (quote != null) prev.quote = (prev.quote ?? 0n) + quote;
    } else list.push({ dir, amount, kind, tagZh, tagEn, ...(quote != null ? { quote } : {}) });
    book.set(assetId, list);
    if (deferred) return;
    // A pool receive, and a fill-or-kill limit-order receive, can be spent by a
    // later operation in this transaction. A resting limit-order fill may not
    // happen here, and a pool-share receive is unknown, so those stay out.
    if (signed > 0n && (kind === 'max' || kind === 'fill')) return;
    steps.push({ assetId, delta: signed });
  };

  const feeOf = (payload: Record<string, unknown>) => {
    const fee = amt(payload.fee);
    return fee && fee.amount > 0n ? fee : null;
  };

  const payerOf = (def: OpDef, payload: Record<string, unknown>) => (
    typeof def.feePayer === 'string' ? payload[def.feePayer] : def.feePayer.fixed
  );

  const chargeFee = (def: OpDef, payload: Record<string, unknown>, deferred: boolean) => {
    const payer = payerOf(def, payload);
    if (payer != null && !isMine(payer)) return;
    const fee = feeOf(payload);
    if (!fee) return;
    add(deferred ? later : now, fee.assetId, -fee.amount, 'exact', '手续费', 'fee', deferred);
  };

  const riskTo = (deferred: boolean) => (deferred ? laterRisks : risks);

  const note = (op: Operation, deferred: boolean) => {
    const bag = riskTo(deferred);
    const [id, payload] = op;
    const def = OPS_BY_ID.get(id);
    const name = def?.name ?? `op_${id}`;
    const say = (severity: PreviewSeverity, zh: string, en: string) => bag.push({ severity, zh, en });

    if (name === 'account_update') noteAccountUpdate(payload, ctx, say, addParty);
    else if (name === 'account_whitelist') {
      const listing = Number(payload.new_listing);
      const who = nameOf(payload.account_to_list);
      addParty('名单对象', 'listed account', payload.account_to_list);
      say('danger', `将把 ${who} ${WHITELIST_ZH[listing] ?? '调整名单状态'}`, `Will ${WHITELIST_EN[listing] ?? 'change the listing of'} ${who}`);
    } else if (name === 'account_transfer') {
      const who = nameOf(payload.new_owner);
      const owns = isMine(payload.account_id);
      addParty('新所有者', 'new owner', payload.new_owner);
      say('lock', `账户将转让给 ${who}，${owns ? '对方将能控制你的资金/账户' : '对方将能控制该账户的资金'}`, `The account will be transferred to ${who}. They will be able to control ${owns ? 'your funds and account' : 'that account\'s funds'}.`);
    } else if (name === 'asset_update' && payload.new_issuer != null) {
      const who = nameOf(payload.new_issuer);
      addParty('新发行人', 'new issuer', payload.new_issuer);
      say('danger', `资产 ${sym(payload.asset_to_update, ctx)} 的所有权将转给 ${who}，对方将能控制该资产的发行`, `Ownership of ${sym(payload.asset_to_update, ctx)} will pass to ${who}. They will control issuance of that asset.`);
    } else if (name === 'asset_update_issuer') {
      const who = nameOf(payload.new_issuer);
      addParty('新发行人', 'new issuer', payload.new_issuer);
      say('danger', `资产 ${sym(payload.asset_to_update, ctx)} 的所有权将转给 ${who}，对方将能控制该资产的发行`, `Ownership of ${sym(payload.asset_to_update, ctx)} will pass to ${who}. They will control issuance of that asset.`);
    } else if (name === 'withdraw_permission_create' || name === 'withdraw_permission_update') {
      const who = nameOf(payload.authorized_account);
      const limit = payload.withdrawal_limit ? showAmt(amt(payload.withdrawal_limit), ctx) : '';
      addParty('被授权人', 'authorized account', payload.authorized_account);
      say('danger', `授权 ${who} 定期从你的账户提取最多 ${limit}，对方将能转走这些资金`, `${who} will be allowed to withdraw up to ${limit} from your account on a schedule. They will be able to move those funds.`);
    } else if (name === 'withdraw_permission_delete') {
      addParty('被授权人', 'authorized account', payload.authorized_account);
      say('info', `将撤销 ${nameOf(payload.authorized_account)} 的定期提款授权`, `The scheduled withdrawal permission for ${nameOf(payload.authorized_account)} will be revoked.`);
    } else if (name === 'witness_create') {
      say('info', '将注册为见证人', 'This registers a witness.');
    } else if (name === 'witness_update') {
      const extra = payload.new_signing_key ? `，出块公钥将改为 ${shortPub(String(payload.new_signing_key))}` : '';
      say('info', `见证人资料将变更${extra}`, `Witness details will change${payload.new_signing_key ? `; the block-signing key becomes ${shortPub(String(payload.new_signing_key))}` : ''}.`);
    } else if (name === 'committee_member_create') {
      say('info', '将注册为理事会成员', 'This registers a committee member.');
    } else if (name === 'committee_member_update') {
      say('info', '理事会成员资料将变更', 'Committee-member details will change.');
    } else if (name === 'committee_member_update_global_parameters') {
      say('danger', '将修改链的全局参数（理事会）', 'This changes the chain\'s global parameters (committee).');
    } else if (name === 'custom_authority_create' || name === 'custom_authority_update') {
      const owns = isMine(payload.account);
      say('danger', `将把部分操作权限交给自定义授权，${owns ? '对方将能控制你的资金/账户' : '对方将能控制该账户的资金'}`, `A custom authority will be able to act for this account. They will be able to control ${owns ? 'your funds and account' : 'that account\'s funds'}.`);
    } else if (name === 'asset_global_settle') {
      say('danger', `将全局清算资产 ${sym(payload.asset_to_settle, ctx)}`, `This globally settles ${sym(payload.asset_to_settle, ctx)}.`);
    }
  };

  const apply = (op: Operation, deferred: boolean, depth: number, opIndex: number, siblings: Operation[]) => {
    if (truncated) return;
    if (count >= MAX_OPS) {
      truncated = true;
      pushUnknown({ name: 'truncated', zh: '操作过多，超出部分无法预览，请谨慎', en: 'Too many operations. The rest cannot be previewed. Proceed carefully.' });
      return;
    }
    count += 1;
    const [id, payload] = op;
    const def = OPS_BY_ID.get(id);
    const name = def?.name ?? `op_${id}`;
    if (!def) {
      pushUnknown({ name, zh: '无法预览，请谨慎', en: 'This operation cannot be previewed. Proceed carefully.' });
      const fee = feeOf(payload);
      const payer = payload.fee_paying_account ?? payload.account ?? payload.payer ?? payload.from;
      if (fee && (payer == null || isMine(payer))) add(deferred ? later : now, fee.assetId, -fee.amount, 'exact', '手续费', 'fee', deferred);
      return;
    }
    note(op, deferred);
    const book = deferred ? later : now;
    const put = (assetId: string, signed: bigint, kind: PreviewKind, tagZh: string, tagEn: string, quote?: bigint) => add(book, assetId, signed, kind, tagZh, tagEn, deferred, quote);

    switch (name) {
      case 'transfer':
      case 'override_transfer': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.amount);
        if (amount && isMine(payload.from)) {
          put(amount.assetId, -amount.amount, 'exact', '转账', 'transfer');
          addParty('收款人', 'recipient', payload.to);
        }
        if (amount && isMine(payload.to) && !isMine(payload.from)) {
          put(amount.assetId, amount.amount, 'exact', '收到', 'received');
          addParty('付款人', 'sender', payload.from);
        }
        return;
      }
      case 'limit_order_create': {
        chargeFee(def, payload, deferred);
        if (!isMine(payload.seller)) return;
        const sell = amt(payload.amount_to_sell);
        const recv = amt(payload.min_to_receive);
        if (sell) put(sell.assetId, -sell.amount, 'lock', '挂单卖出', 'limit sell');
        if (recv) {
          // fill_or_kill either fills in this transaction or cancels the whole
          // transaction, so later hops may spend the credited receive. A resting
          // order stays a fill: it may not pay anything inside this transaction.
          if (payload.fill_or_kill === true) {
            const expected = expectedForOp(ctx.hopExpected, deferred ? -1 : opIndex, recv.assetId);
            const credit = expected != null && expected > recv.amount
              ? expected
              : fillOrKillCredit(recv.amount, siblings, opIndex, recv.assetId);
            put(recv.assetId, credit, 'floor', '全部成交', 'fill or kill');
          } else {
            put(recv.assetId, recv.amount, 'fill', '挂单', 'limit order');
          }
        }
        return;
      }
      case 'limit_order_cancel':
        chargeFee(def, payload, deferred);
        pushUnknown({ name, zh: '取消挂单后退回的数量视未成交部分而定，请谨慎', en: 'The refund from cancelling a limit order depends on the unfilled amount. Proceed carefully.' });
        return;
      case 'limit_order_update': {
        chargeFee(def, payload, deferred);
        const delta = amt(payload.delta_amount_to_sell);
        if (delta && isMine(payload.seller)) {
          if (delta.amount > 0n) put(delta.assetId, -delta.amount, 'lock', '挂单加仓', 'larger limit order');
          else put(delta.assetId, -delta.amount, 'exact', '挂单减仓退回', 'limit order refund');
        }
        if (payload.new_price) pushUnknown({ name, zh: '修改挂单价格后的成交数量视新价格而定，请谨慎', en: 'The fill after a price change depends on the new price. Proceed carefully.' });
        return;
      }
      case 'call_order_update': {
        chargeFee(def, payload, deferred);
        if (!isMine(payload.funding_account)) return;
        const col = amt(payload.delta_collateral);
        const debt = amt(payload.delta_debt);
        if (col) {
          if (col.amount > 0n) put(col.assetId, -col.amount, 'exact', '增加抵押', 'more collateral');
          else put(col.assetId, -col.amount, 'exact', '赎回抵押', 'collateral released');
        }
        if (debt) {
          if (debt.amount > 0n) put(debt.assetId, debt.amount, 'exact', '增加债务', 'more debt');
          else put(debt.assetId, debt.amount, 'exact', '偿还债务', 'debt repaid');
        }
        return;
      }
      case 'bid_collateral': {
        chargeFee(def, payload, deferred);
        const col = amt(payload.additional_collateral);
        if (col && isMine(payload.bidder)) put(col.assetId, -col.amount, 'lock', '竞价抵押', 'collateral bid');
        pushUnknown({ name, zh: '竞价成交后得到的资产视清算结果而定，请谨慎', en: 'What a collateral bid pays depends on the auction. Proceed carefully.' });
        return;
      }
      case 'asset_issue': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.asset_to_issue);
        if (amount && isMine(payload.issue_to_account)) {
          put(amount.assetId, amount.amount, 'exact', '发行', 'issued');
          addParty('发行人', 'issuer', payload.issuer);
        } else if (amount && isMine(payload.issuer)) {
          addParty('接收方', 'recipient', payload.issue_to_account);
        }
        return;
      }
      case 'asset_reserve': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.amount_to_reserve);
        if (amount && isMine(payload.payer)) put(amount.assetId, -amount.amount, 'exact', '销毁', 'burned');
        return;
      }
      case 'asset_fund_fee_pool': {
        chargeFee(def, payload, deferred);
        if (isMine(payload.from_account) && payload.amount != null) put('1.3.0', -asBig(payload.amount), 'exact', '注入手续费池', 'fee pool funding');
        return;
      }
      case 'asset_settle': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.amount);
        if (amount && isMine(payload.account)) put(amount.assetId, -amount.amount, 'exact', '强制清算', 'settlement');
        pushUnknown({ name, zh: '清算得到的抵押资产视喂价而定，请谨慎', en: 'Settlement proceeds depend on the price feed. Proceed carefully.' });
        return;
      }
      case 'fill_order': {
        chargeFee(def, payload, deferred);
        if (!isMine(payload.account_id)) return;
        const pays = amt(payload.pays);
        const receives = amt(payload.receives);
        if (pays) put(pays.assetId, -pays.amount, 'exact', '成交付出', 'fill paid');
        if (receives) put(receives.assetId, receives.amount, 'exact', '成交得到', 'fill received');
        return;
      }
      case 'balance_claim':
      case 'asset_claim_fees':
      case 'asset_claim_pool':
      case 'fba_distribute':
      case 'vesting_balance_withdraw': {
        chargeFee(def, payload, deferred);
        const who = payload.deposit_to_account ?? payload.issuer ?? payload.account_id ?? payload.owner;
        if (!isMine(who)) return;
        const amount = amt(payload.total_claimed ?? payload.amount_to_claim ?? payload.amount);
        if (name === 'fba_distribute' && payload.amount != null) put('1.3.0', asBig(payload.amount), 'exact', '领取', 'claimed');
        else if (amount) put(amount.assetId, amount.amount, 'exact', '领取', 'claimed');
        return;
      }
      case 'vesting_balance_create':
      case 'htlc_create':
      case 'ticket_create':
      case 'transfer_to_blind': {
        chargeFee(def, payload, deferred);
        const who = payload.creator ?? payload.from ?? payload.account;
        const amount = amt(payload.amount);
        if (amount && isMine(who)) put(amount.assetId, -amount.amount, 'exact', name === 'htlc_create' ? '锁入哈希时间锁' : name === 'ticket_create' ? '锁仓投票' : name === 'transfer_to_blind' ? '转入盲余额' : '创建锁仓', 'locked');
        if (name === 'htlc_create') addParty('对方', 'counterparty', payload.to);
        return;
      }
      case 'transfer_from_blind': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.amount);
        if (amount && isMine(payload.to)) put(amount.assetId, amount.amount, 'exact', '盲余额转出', 'from blind');
        return;
      }
      case 'htlc_refund': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.htlc_amount);
        if (amount && isMine(payload.to)) put(amount.assetId, amount.amount, 'exact', '哈希时间锁退回', 'htlc refund');
        return;
      }
      case 'asset_settle_cancel': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.amount);
        if (amount && isMine(payload.account)) put(amount.assetId, amount.amount, 'exact', '取消清算退回', 'settlement cancelled');
        return;
      }
      case 'withdraw_permission_claim': {
        chargeFee(def, payload, deferred);
        const amount = amt(payload.amount_to_withdraw);
        if (!amount) return;
        if (isMine(payload.withdraw_from_account)) {
          put(amount.assetId, -amount.amount, 'exact', '按授权付出', 'withdrawn by permission');
          addParty('收款人', 'recipient', payload.withdraw_to_account);
        } else if (isMine(payload.withdraw_to_account)) {
          put(amount.assetId, amount.amount, 'exact', '按授权领取', 'claimed by permission');
          addParty('付款人', 'sender', payload.withdraw_from_account);
        }
        return;
      }
      case 'liquidity_pool_exchange': {
        chargeFee(def, payload, deferred);
        if (!isMine(payload.account)) return;
        const sell = amt(payload.amount_to_sell);
        const recv = amt(payload.min_to_receive);
        if (sell) put(sell.assetId, -sell.amount, 'exact', '兑换卖出', 'pool sell');
        if (recv) {
          const quoted = quoteForOp(ctx.poolQuotes, deferred ? -1 : opIndex, String(payload.pool ?? ''), recv.assetId);
          const hop = expectedForOp(ctx.hopExpected, deferred ? -1 : opIndex, recv.assetId);
          const quotedOut = quoted?.expected;
          let credit = recv.amount;
          if (quotedOut != null && quotedOut > credit) credit = quotedOut;
          if (hop != null && hop > credit) credit = hop;
          put(recv.assetId, credit, 'floor', '兑换', 'pool exchange', quotedOut);
        }
        return;
      }
      case 'liquidity_pool_deposit': {
        chargeFee(def, payload, deferred);
        if (isMine(payload.account)) {
          const a = amt(payload.amount_a);
          const b = amt(payload.amount_b);
          if (a) put(a.assetId, -a.amount, 'max', '注入流动池', 'pool deposit');
          if (b) put(b.assetId, -b.amount, 'max', '注入流动池', 'pool deposit');
        }
        pushUnknown({ name, zh: '注入流动池后得到的份额视池中余额而定，请谨慎', en: 'Pool shares received depend on the pool balances. Proceed carefully.' });
        return;
      }
      case 'liquidity_pool_withdraw': {
        chargeFee(def, payload, deferred);
        const share = amt(payload.share_amount);
        if (share && isMine(payload.account)) put(share.assetId, -share.amount, 'exact', '销毁流动池份额', 'pool shares burned');
        pushUnknown({ name, zh: '从流动池取回的资产数量视池中余额而定，请谨慎', en: 'Assets returned from the pool depend on the pool balances. Proceed carefully.' });
        return;
      }
      case 'credit_offer_create': {
        chargeFee(def, payload, deferred);
        if (isMine(payload.owner_account) && payload.asset_type != null && payload.balance != null) {
          put(String(payload.asset_type), -asBig(payload.balance), 'lock', '借贷资金锁定', 'credit offer locked');
        }
        return;
      }
      case 'credit_offer_update':
      case 'samet_fund_update': {
        chargeFee(def, payload, deferred);
        const who = payload.owner_account;
        const delta = amt(payload.delta_amount);
        if (delta && isMine(who)) {
          const tagZh = name === 'credit_offer_update' ? '调整借贷资金' : '调整闪电贷资金';
          if (delta.amount > 0n) put(delta.assetId, -delta.amount, 'lock', tagZh, 'fund increased');
          else put(delta.assetId, -delta.amount, 'exact', tagZh, 'fund decreased');
        }
        return;
      }
      case 'credit_offer_accept': {
        chargeFee(def, payload, deferred);
        if (!isMine(payload.borrower)) return;
        const borrow = amt(payload.borrow_amount);
        const col = amt(payload.collateral);
        if (col) put(col.assetId, -col.amount, 'lock', '借贷抵押', 'credit collateral');
        if (borrow) put(borrow.assetId, borrow.amount, 'exact', '借入', 'borrowed');
        return;
      }
      case 'credit_deal_repay': {
        chargeFee(def, payload, deferred);
        if (!isMine(payload.account)) return;
        const repay = amt(payload.repay_amount);
        const fee = amt(payload.credit_fee);
        if (repay) put(repay.assetId, -repay.amount, 'exact', '偿还借贷', 'credit repay');
        if (fee && fee.amount > 0n) put(fee.assetId, -fee.amount, 'exact', '借贷利息', 'credit fee');
        return;
      }
      case 'samet_fund_create': {
        chargeFee(def, payload, deferred);
        if (isMine(payload.owner_account) && payload.asset_type != null && payload.balance != null) {
          put(String(payload.asset_type), -asBig(payload.balance), 'lock', '闪电贷资金锁定', 'same-t fund locked');
        }
        return;
      }
      case 'samet_fund_borrow': {
        chargeFee(def, payload, deferred);
        const borrow = amt(payload.borrow_amount);
        if (borrow && isMine(payload.borrower)) put(borrow.assetId, borrow.amount, 'exact', '闪电贷借入', 'flash borrow');
        return;
      }
      case 'samet_fund_repay': {
        chargeFee(def, payload, deferred);
        if (!isMine(payload.account)) return;
        const repay = amt(payload.repay_amount);
        const fee = amt(payload.fund_fee);
        if (repay) put(repay.assetId, -repay.amount, 'exact', '闪电贷归还', 'flash repay');
        if (fee && fee.amount > 0n) put(fee.assetId, -fee.amount, 'exact', '闪电贷费用', 'flash fee');
        return;
      }
      case 'samet_fund_delete':
      case 'credit_offer_delete':
        chargeFee(def, payload, deferred);
        pushUnknown({ name, zh: '删除后会退回剩余资金，数量视链上余额而定，请谨慎', en: 'Deleting this returns the remaining balance, which depends on chain state. Proceed carefully.' });
        return;
      case 'htlc_redeem':
        chargeFee(def, payload, deferred);
        pushUnknown({ name, zh: '兑付哈希时间锁的金额不在本操作里，视链上锁仓而定，请谨慎', en: 'The HTLC redeem amount is not in this operation and depends on the lock. Proceed carefully.' });
        return;
      case 'proposal_create': {
        chargeFee(def, payload, deferred);
        if (depth >= MAX_DEPTH) {
          pushUnknown({ name, zh: '提案嵌套过深，无法预览，请谨慎', en: 'The proposal is nested too deeply to preview. Proceed carefully.' });
          return;
        }
        if (Array.isArray(payload.proposed_ops)) walk(innerOps(payload.proposed_ops), true, depth + 1);
        return;
      }
      case 'proposal_update': {
        chargeFee(def, payload, deferred);
        const pid = String(payload.proposal ?? '');
        const body = pid ? ctx.proposalOps?.[pid] : undefined;
        if (body) {
          if (depth >= MAX_DEPTH) pushUnknown({ name, zh: '提案嵌套过深，无法预览，请谨慎', en: 'The proposal is nested too deeply to preview. Proceed carefully.' });
          else walk(body, true, depth + 1);
        } else {
          pushUnknown({ name, zh: '提案内容未能载入，无法预览，请谨慎', en: 'The proposal body was not loaded and cannot be previewed. Proceed carefully.' });
        }
        return;
      }
      case 'proposal_delete':
      case 'account_create':
      case 'account_update':
      case 'account_whitelist':
      case 'account_upgrade':
      case 'account_transfer':
      case 'asset_create':
      case 'asset_update':
      case 'asset_update_bitasset':
      case 'asset_update_feed_producers':
      case 'asset_update_issuer':
      case 'asset_publish_feed':
      case 'asset_global_settle':
      case 'witness_create':
      case 'witness_update':
      case 'committee_member_create':
      case 'committee_member_update':
      case 'committee_member_update_global_parameters':
      case 'worker_create':
      case 'custom':
      case 'assert':
      case 'withdraw_permission_create':
      case 'withdraw_permission_update':
      case 'withdraw_permission_delete':
      case 'custom_authority_create':
      case 'custom_authority_update':
      case 'custom_authority_delete':
      case 'liquidity_pool_create':
      case 'liquidity_pool_delete':
      case 'liquidity_pool_update':
      case 'credit_deal_update':
      case 'htlc_extend':
      case 'ticket_update':
        chargeFee(def, payload, deferred);
        return;
      default:
        chargeFee(def, payload, deferred);
        const enName = name.split('_').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
        pushUnknown({ name, zh: `${def.label}的余额变化无法确定，请谨慎`, en: `${enName}: the balance effect cannot be determined. Proceed carefully.` });
    }
  };

  const walk = (list: Operation[], deferred: boolean, depth: number) => {
    for (let i = 0; i < list.length; i++) {
      apply(list[i]!, deferred, depth, i, list);
      if (truncated) return;
    }
  };

  walk(ops, false, 0);

  const loaded = ctx.balancesLoaded !== false && ctx.balances != null && !ctx.queryFailed;
  const insufficient = loaded ? shortfalls(steps, ctx) : [];
  const failed = !!ctx.queryFailed;
  const unresolved = new Set<string>();
  const immediate = linesOf(now, ctx, unresolved);
  const laterLines = linesOf(later, ctx, unresolved);
  const absent = new Set(ctx.absentAssets ?? []);
  const missingInfo = [...unresolved].filter((id) => !absent.has(id));
  if (missingInfo.length) {
    unknown.unshift({
      name: 'asset',
      zh: '资产信息未能载入，数量为链上原始值',
      en: 'Asset details did not load. Amounts shown are raw chain integers.',
    });
  }
  for (const id of unresolved) {
    if (!absent.has(id)) continue;
    unknown.unshift({
      name: `absent:${id}`,
      zh: `资产不存在，交易会失败（${id}）`,
      en: `Asset ${id} does not exist, so the transaction will fail.`,
    });
  }
  return {
    unavailable: failed,
    unavailableZh: failed ? '链上查询失败，签名前预览不可用' : undefined,
    unavailableEn: failed ? 'The chain read failed, so the pre-sign preview is unavailable' : undefined,
    immediate,
    later: laterLines,
    laterRisks,
    parties,
    risks,
    unknown,
    insufficient,
  };
}

function noteAccountUpdate(
  payload: Record<string, unknown>,
  ctx: PreviewCtx,
  say: (severity: PreviewSeverity, zh: string, en: string) => void,
  addParty: (roleZh: string, roleEn: string, id: unknown) => void,
) {
  const accountId = String(payload.account ?? '');
  const snap = ctx.authorities?.[accountId];
  const pubs = new Set(ctx.walletPubs ?? []);
  const controlled = new Set((ctx.myAccountIds ?? []).filter((id) => id !== accountId));
  const owns = currentAccount(accountId, ctx) || (ctx.myAccountIds ?? []).includes(accountId);
  const stakeZh = owns ? '对方将能控制你的资金/账户' : '对方将能控制该账户的资金';
  const stakeEn = owns ? 'They will be able to control your funds and account.' : 'They will be able to control that account\'s funds.';
  const whoOf = (what: string) => {
    if (/^1\.2\.\d+$/.test(what)) {
      const name = accountName(what, ctx);
      return { kind: 'account' as const, zh: `账户 ${name}`, en: `account ${name}`, name };
    }
    const shown = shortPub(what);
    return { kind: 'key' as const, zh: `公钥 ${shown}`, en: `key ${shown}`, name: shown };
  };
  const ours = (what: string) => pubs.has(what) || controlled.has(what) || what === accountId;
  const describe = (role: string, raw: unknown, before?: Authority) => {
    if (raw == null) return;
    const after = cloneAuthority(raw as Authority);
    const locked = totalWeight(after) < Number(after.weight_threshold);
    if (locked) {
      say('lock', `${role} 权限的权重合计小于阈值，阈值无法达到，账户会被锁死`, `The ${role} weight total is below the threshold, so the threshold cannot be met and the account will be locked.`);
    }
    if (pubs.size) {
      const afterOk = walletControls(after, pubs, controlled);
      const beforeOk = before ? walletControls(before, pubs, controlled) : undefined;
      const removedOwn = !!before && before.key_auths.some(([k]) => pubs.has(k) && !after.key_auths.some(([k2]) => k2 === k));
      if (removedOwn && afterOk) {
        say('info', `移除了自己的一把 ${role} 密钥，其余密钥仍能达到阈值`, `One of your own ${role} keys was removed. The remaining keys still meet the threshold.`);
      }
      if (!afterOk && (owns || beforeOk === true)) {
        say('lock', removedOwn
          ? `移除了自己的 ${role} 密钥，修改后本钱包将无法再控制这个账户`
          : `新的 ${role} 权限达到不了本钱包能提供的权重，你将无法再控制这个账户`,
        removedOwn
          ? `Your own ${role} key is removed. This wallet will no longer be able to control the account.`
          : `The new ${role} authority is above the weight this wallet can provide. You will no longer be able to control the account.`);
      }
    }
    if (!before) {
      say('info', `未能读取当前 ${role} 权限，无法对比新增或移除的成员`, `The current ${role} authority was not loaded, so added and removed members cannot be compared.`);
      return;
    }
    for (const line of diffAuthority(before, after)) {
      if (line.kind === 'threshold') {
        if (locked) continue;
        say('info', `${role} 权限阈值从 ${line.from} 改为 ${line.to}`, `The ${role} threshold changes from ${line.from} to ${line.to}.`);
        continue;
      }
      const who = whoOf(line.what);
      if (who.kind === 'account' && !ours(line.what)) addParty(`${role} 权限`, `${role} authority`, line.what);
      if (line.kind === 'add') {
        if (ours(line.what)) {
          say('info', `${role} 权限新增本钱包的${who.zh}（权重 ${line.to}）`, `Adds this wallet's ${who.en} to ${role} (weight ${line.to}).`);
        } else {
          say('danger', `把 ${role} 权限交给${who.zh}（权重 ${line.to}），${stakeZh}`, `Gives ${role} authority to ${who.en} (weight ${line.to}). ${stakeEn}`);
        }
      } else if (line.kind === 'weight' && (line.to ?? 0) > (line.from ?? 0)) {
        if (ours(line.what)) {
          say('info', `${role} 权限里${who.zh}的权重从 ${line.from} 提高到 ${line.to}`, `The ${who.en} weight on ${role} rises from ${line.from} to ${line.to}.`);
        } else {
          say('danger', `${role} 权限里${who.zh}的权重从 ${line.from} 提高到 ${line.to}，${stakeZh}`, `The ${who.en} weight on ${role} rises from ${line.from} to ${line.to}. ${stakeEn}`);
        }
      } else if (line.kind === 'weight') {
        say('info', `${role} 权限里${who.zh}的权重从 ${line.from} 降到 ${line.to}`, `The ${who.en} weight on ${role} falls from ${line.from} to ${line.to}.`);
      } else if (line.kind === 'remove') {
        say('info', `将从 ${role} 权限移除${who.zh}`, `Removes ${who.en} from ${role}.`);
      }
    }
  };
  describe('owner', payload.owner, snap?.owner);
  describe('active', payload.active, snap?.active);
  const ext = payload.extensions as { owner_special_authority?: unknown; active_special_authority?: unknown } | unknown[] | undefined;
  const noteSpecial = (role: string, next: unknown, prev: unknown) => {
    if (next == null) return;
    const nextNone = isNoSpecial(next);
    if (!snap) {
      if (!nextNone) say('info', `将设置 ${role} 特殊权限。未能读取当前权限，无法确认是否为新授权`, `A ${role} special authority is included. The current authority was not loaded, so this may not be a new grant.`);
      return;
    }
    const prevNone = prev == null || isNoSpecial(prev);
    if (sameJson(prev ?? [0], next)) return;
    if (nextNone && !prevNone) say('info', `将取消 ${role} 特殊权限`, `The ${role} special authority will be cleared.`);
    else if (!nextNone) say('danger', `将设置 ${role} 特殊权限，持币大户可能获得账户控制权，${stakeZh}`, `A ${role} special authority will be set. ${stakeEn}`);
  };
  if (ext && !Array.isArray(ext)) {
    noteSpecial('owner', ext.owner_special_authority, snap?.ownerSpecial);
    noteSpecial('active', ext.active_special_authority, snap?.activeSpecial);
  }
  const opts = payload.new_options as { memo_key?: unknown; voting_account?: unknown; votes?: unknown } | undefined;
  if (!opts) return;
  const memo = opts.memo_key != null ? String(opts.memo_key) : '';
  if (memo && memo !== snap?.memoKey) {
    say('info', snap?.memoKey
      ? `备注公钥将从 ${shortPub(snap.memoKey)} 改为 ${shortPub(memo)}`
      : `备注公钥将改为 ${shortPub(memo)}`,
    snap?.memoKey
      ? `The memo key will change from ${shortPub(snap.memoKey)} to ${shortPub(memo)}.`
      : `The memo key will change to ${shortPub(memo)}.`);
  }
  if (opts.voting_account != null) {
    const next = String(opts.voting_account);
    const prev = snap?.votingAccount;
    const changed = prev != null ? next !== prev : next !== PROXY_TO_SELF && next !== accountId;
    if (changed) {
      if (next === PROXY_TO_SELF || next === accountId) {
        say('info', '投票代理将取消，改为自己投票', 'The voting proxy will be cleared. This account will vote for itself.');
      } else {
        const who = accountName(next, ctx);
        addParty('投票代理', 'voting proxy', next);
        say('info', `投票将委托给 ${who} 代理`, `Votes will be proxied to ${who}.`);
      }
    }
  }
  const authorityChange = payload.owner != null || payload.active != null;
  const memoChange = !!memo && memo !== snap?.memoKey;
  const proxyChange = opts.voting_account != null && (snap?.votingAccount != null
    ? String(opts.voting_account) !== snap.votingAccount
    : String(opts.voting_account) !== PROXY_TO_SELF && String(opts.voting_account) !== accountId);
  if (!authorityChange && !memoChange && !proxyChange && Array.isArray(opts.votes)) {
    say('info', `见证人/委员会投票将变更（${opts.votes.length} 项）`, `Witness and committee votes will change (${opts.votes.length} entries).`);
  }
}

function isNoSpecial(v: unknown): boolean {
  return Array.isArray(v) ? v[0] === 0 || v.length === 0 : v === 0 || v == null;
}

function sameJson(a: unknown, b: unknown): boolean {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

function expectedForOp(rows: HopExpected[] | undefined, opIndex: number, receiveAsset: string): bigint | undefined {
  if (opIndex < 0) return undefined;
  const row = (rows ?? []).find((item) => item.opIndex === opIndex && item.receiveAsset === receiveAsset);
  return row?.expected;
}

/** Match a pool quote by operation index, then fall back to pool id + receive asset. */
function quoteForOp(quotes: PoolQuote[] | undefined, opIndex: number, poolId: string, receiveAsset: string): PoolQuote | undefined {
  const list = quotes ?? [];
  if (opIndex >= 0) {
    const byIndex = list.find((q) => q.opIndex === opIndex);
    if (byIndex) return byIndex;
  }
  if (list.some((q) => q.opIndex != null)) return undefined;
  return list.find((q) => q.poolId === poolId && q.receiveAsset === receiveAsset);
}

/**
 * Old aggregator servers put min_to_receive = 1 on intermediate fill-or-kill hops.
 * When that placeholder is used and the next swap sells the received asset, credit
 * that chained sell so the later hop is not treated as spending a missing balance.
 */
function fillOrKillCredit(minReceive: bigint, ops: Operation[], opIndex: number, receiveAsset: string): bigint {
  if (minReceive > 1n || opIndex < 0) return minReceive;
  const next = ops[opIndex + 1];
  if (!next) return minReceive;
  const name = OPS_BY_ID.get(next[0])?.name;
  if (name !== 'liquidity_pool_exchange' && name !== 'limit_order_create') return minReceive;
  const sell = amt(next[1].amount_to_sell);
  if (!sell || sell.assetId !== receiveAsset || sell.amount <= minReceive) return minReceive;
  return sell.amount;
}

function shortfalls(steps: Step[], ctx: PreviewCtx): TxPreview['insufficient'] {
  const start = new Map<string, bigint>(Object.entries(ctx.balances ?? {}));
  const bal = new Map(start);
  const debit = new Map<string, bigint>();
  const hit = new Set<string>();
  for (const step of steps) {
    if (step.delta < 0n) debit.set(step.assetId, (debit.get(step.assetId) ?? 0n) + (-step.delta));
    const have = bal.get(step.assetId) ?? 0n;
    if (step.delta < 0n && -step.delta > have) {
      hit.add(step.assetId);
      bal.set(step.assetId, 0n);
    } else {
      bal.set(step.assetId, have + step.delta);
    }
  }
  const out: TxPreview['insufficient'] = [];
  for (const assetId of hit) {
    const known = knownAsset(assetId, ctx);
    if (!known) {
      const need = (debit.get(assetId) ?? 0n).toString();
      const have = (start.get(assetId) ?? 0n).toString();
      const gone = ctx.absentAssets?.includes(assetId);
      out.push({
        symbol: assetId,
        zh: gone
          ? `资产不存在，交易会失败（${assetId}，需要 ${need}，当前 ${have}）`
          : `余额不足，交易会失败（资产 ${assetId} 需要 ${need}，当前 ${have}，原始值）`,
        en: gone
          ? `Asset ${assetId} does not exist, so the transaction will fail (needs ${need}, you have ${have}).`
          : `Insufficient balance, the transaction will fail (asset ${assetId} needs ${need}, you have ${have}; raw chain integers).`,
      });
      continue;
    }
    const needText = formatAmount(debit.get(assetId) ?? 0n, known.precision);
    const haveText = formatAmount(start.get(assetId) ?? 0n, known.precision);
    out.push({
      symbol: known.symbol,
      zh: `余额不足，交易会失败（${known.symbol} 需要 ${needText}，当前 ${haveText}）`,
      en: `Insufficient balance, the transaction will fail (${known.symbol} needs ${needText}, you have ${haveText}).`,
    });
  }
  return out;
}

function linesOf(book: Map<string, Piece[]>, ctx: PreviewCtx, unresolved: Set<string>): PreviewLine[] {
  const out: PreviewLine[] = [];
  for (const [assetId, pieces] of book) {
    const fee = pieces.filter((p) => p.dir === 'out' && p.tagZh === '手续费');
    const exactOut = pieces.filter((p) => p.dir === 'out' && p.kind === 'exact' && p.tagZh !== '手续费');
    const lock = pieces.filter((p) => p.dir === 'out' && p.kind === 'lock');
    const maxOut = pieces.filter((p) => p.dir === 'out' && p.kind === 'max');
    const exactIn = pieces.filter((p) => p.dir === 'in' && p.kind === 'exact');
    const floor = pieces.filter((p) => p.dir === 'in' && p.kind === 'floor');
    const fill = pieces.filter((p) => p.dir === 'in' && p.kind === 'fill');
    const maxIn = pieces.filter((p) => p.dir === 'in' && p.kind === 'max');
    const spend = renderSpend(assetId, [...exactOut, ...fee], ctx, unresolved);
    const frozen = renderLock(assetId, lock, ctx, unresolved);
    const capped = renderBound(assetId, 'out', maxOut, ctx, unresolved);
    const received = renderSpend(assetId, exactIn, ctx, unresolved);
    const least = renderFloor(assetId, floor, ctx, unresolved);
    const limit = renderFill(assetId, fill, ctx, unresolved);
    const more = renderBound(assetId, 'in', maxIn, ctx, unresolved);
    for (const line of [spend, frozen, capped, received, least, limit, more]) if (line) out.push(line);
  }
  return out;
}

function renderSpend(assetId: string, pieces: Piece[], ctx: PreviewCtx, unresolved: Set<string>): PreviewLine | null {
  if (!pieces.length) return null;
  const total = pieces.reduce((s, p) => s + p.amount, 0n);
  if (total === 0n) return null;
  const shown = show(assetId, total, ctx, unresolved);
  const dir = pieces[0]!.dir;
  const fee = pieces.filter((p) => p.tagZh === '手续费');
  const rest = pieces.filter((p) => p.tagZh !== '手续费');
  const feeAmt = fee.length ? show(assetId, fee.reduce((s, p) => s + p.amount, 0n), ctx, unresolved) : null;
  const detailZh = rest.map((p) => `${p.tagZh} ${show(assetId, p.amount, ctx, unresolved).zh}`).join('，');
  const detailEn = rest.map((p) => `${p.tagEn} ${show(assetId, p.amount, ctx, unresolved).en}`).join(', ');
  let zh: string;
  let en: string;
  if (shown.raw) {
    zh = `${dir === 'out' ? '减少' : '增加'} ${shown.zh}`;
    en = `${dir === 'out' ? 'Decrease' : 'Increase'} ${shown.en}`;
  } else if (dir === 'out' && fee.length && !rest.length) {
    zh = `减少 ${shown.zh}（手续费）`;
    en = `Decrease ${shown.en} (fee).`;
  } else if (dir === 'out' && fee.length) {
    zh = `减少 ${shown.zh}（${detailZh}，含手续费 ${feeAmt!.zh}）`;
    en = `Decrease ${shown.en} (${detailEn}, including a fee of ${feeAmt!.en}).`;
  } else if (dir === 'out') {
    zh = `减少 ${shown.zh}（${detailZh}）`;
    en = `Decrease ${shown.en} (${detailEn}).`;
  } else {
    zh = `增加 ${shown.zh}（${detailZh}）`;
    en = `Increase ${shown.en} (${detailEn}).`;
  }
  return { assetId, symbol: shown.symbol, display: shown.zh, direction: dir, kind: 'exact', zh, en };
}

function renderLock(assetId: string, pieces: Piece[], ctx: PreviewCtx, unresolved: Set<string>): PreviewLine | null {
  if (!pieces.length) return null;
  const total = pieces.reduce((s, p) => s + p.amount, 0n);
  if (total === 0n) return null;
  const shown = show(assetId, total, ctx, unresolved);
  const detailZh = pieces.map((p) => `${p.tagZh} ${show(assetId, p.amount, ctx, unresolved).zh}`).join('，');
  const detailEn = pieces.map((p) => `${p.tagEn} ${show(assetId, p.amount, ctx, unresolved).en}`).join(', ');
  const zh = shown.raw ? `冻结 ${shown.zh}` : `冻结 ${shown.zh}（${detailZh}）`;
  const en = shown.raw ? `Lock ${shown.en}` : `Lock ${shown.en} (${detailEn}).`;
  return { assetId, symbol: shown.symbol, display: shown.zh, direction: 'out', kind: 'lock', zh, en };
}

function renderFloor(assetId: string, pieces: Piece[], ctx: PreviewCtx, unresolved: Set<string>): PreviewLine | null {
  if (!pieces.length) return null;
  const total = pieces.reduce((s, p) => s + p.amount, 0n);
  if (total === 0n) return null;
  const shown = show(assetId, total, ctx, unresolved);
  const quote = pieces.reduce((s, p) => s + (p.quote ?? 0n), 0n);
  const about = quote > 0n ? show(assetId, quote, ctx, unresolved) : null;
  const zh = about
    ? `至少增加 ${shown.zh}（按当前池价预计 ${about.zh}）`
    : `至少增加 ${shown.zh}`;
  const en = about
    ? `Increase by at least ${shown.en} (about ${about.en} at the current pool price).`
    : `Increase by at least ${shown.en}.`;
  return { assetId, symbol: shown.symbol, display: shown.zh, direction: 'in', kind: 'floor', zh, en };
}

function renderFill(assetId: string, pieces: Piece[], ctx: PreviewCtx, unresolved: Set<string>): PreviewLine | null {
  if (!pieces.length) return null;
  const total = pieces.reduce((s, p) => s + p.amount, 0n);
  if (total === 0n) return null;
  const shown = show(assetId, total, ctx, unresolved);
  const zh = `按挂单价全部成交可得 ${shown.zh}，视成交而定`;
  const en = `A full fill at the limit price pays ${shown.en}; it depends on the fill.`;
  return { assetId, symbol: shown.symbol, display: shown.zh, direction: 'in', kind: 'fill', zh, en };
}

function renderBound(assetId: string, dir: 'out' | 'in', pieces: Piece[], ctx: PreviewCtx, unresolved: Set<string>): PreviewLine | null {
  if (!pieces.length) return null;
  const total = pieces.reduce((s, p) => s + p.amount, 0n);
  if (total === 0n) return null;
  const shown = show(assetId, total, ctx, unresolved);
  const deposit = dir === 'out' && pieces.every((p) => p.tagZh === '注入流动池');
  const verbZh = dir === 'out' ? '最多减少' : '最多增加';
  const verbEn = dir === 'out' ? 'Decrease by at most' : 'Increase by at most';
  const zh = deposit
    ? `最多减少 ${shown.zh}（按池子比例可能退回部分）`
    : `${verbZh} ${shown.zh}（视成交而定）`;
  const en = deposit
    ? `Decrease by at most ${shown.en} (the pool may return part of it to match the ratio).`
    : `${verbEn} ${shown.en} (depends on the fill).`;
  return { assetId, symbol: shown.symbol, display: shown.zh, direction: dir, kind: 'max', zh, en };
}

function innerOps(proposed: unknown): Operation[] {
  if (!Array.isArray(proposed)) return [];
  return proposed.map((x) => {
    const raw = (x as { op?: unknown })?.op ?? x;
    const pair = raw as [unknown, unknown];
    return [Number(pair[0]), (pair[1] ?? {}) as Record<string, unknown>] as Operation;
  });
}

function amt(obj: unknown): { amount: bigint; assetId: string } | null {
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as { amount?: unknown; asset_id?: unknown };
  if (o.asset_id == null && o.amount == null) return null;
  return { amount: asBig(o.amount), assetId: String(o.asset_id ?? '1.3.0') };
}

function showAmt(a: { amount: bigint; assetId: string } | null, ctx: PreviewCtx): string {
  if (!a) return '';
  const known = knownAsset(a.assetId, ctx);
  const abs = a.amount < 0n ? -a.amount : a.amount;
  if (!known) return `${abs.toString()}（资产 ${a.assetId}，原始值）`;
  return `${formatAmount(abs, known.precision)} ${known.symbol}`;
}

function knownAsset(id: string, ctx: PreviewCtx): { symbol: string; precision: number } | null {
  const a = ctx.assets[id];
  if (!a || !a.symbol || /^1\.3\.\d+$/.test(a.symbol)) return null;
  if (!Number.isInteger(a.precision) || a.precision < 0 || a.precision > 18) return null;
  return a;
}

function show(id: string, amount: bigint, ctx: PreviewCtx, unresolved: Set<string>): { zh: string; en: string; symbol: string; raw: boolean } {
  const known = knownAsset(id, ctx);
  if (!known) {
    unresolved.add(id);
    const n = (amount < 0n ? -amount : amount).toString();
    return {
      zh: `${n}（资产 ${id}，原始值）`,
      en: `${n} (asset ${id}, raw value)`,
      symbol: id,
      raw: true,
    };
  }
  const formatted = `${formatAmount(amount < 0n ? -amount : amount, known.precision)} ${known.symbol}`;
  return { zh: formatted, en: formatted, symbol: known.symbol, raw: false };
}

function assetOf(id: string, ctx: PreviewCtx): { symbol: string; precision: number } {
  return knownAsset(id, ctx) ?? { symbol: id, precision: 0 };
}

function sym(id: unknown, ctx: PreviewCtx): string {
  return assetOf(String(id ?? ''), ctx).symbol;
}

/** Balance lines are for the account the user is signing as, not every account in the wallet. */
function currentAccount(id: unknown, ctx: PreviewCtx): boolean {
  if (id == null) return false;
  const s = String(id);
  if (s === ctx.accountId || s === ctx.accountName) return true;
  const mapped = ctx.accountNames[s];
  return mapped === ctx.accountName && !!ctx.accountName;
}

function accountName(id: unknown, ctx: PreviewCtx): string {
  if (id == null) return '';
  const s = String(id);
  if (s === NULL_ACCOUNT_ID) return '空账户（销毁）';
  return ctx.accountNames[s] || s;
}

function shortPub(pub: string): string {
  return pub.length > 18 ? `${pub.slice(0, 8)}…${pub.slice(-4)}` : pub;
}
