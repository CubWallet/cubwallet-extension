/**
 * Plain-language balance-change preview from decoded operations, plus high-risk
 * classification. Pure (no chrome / network) so it can be unit tested.
 *
 * Fees are taken from each op's `fee` field (filled by get_required_fees).
 * Ops whose effect cannot be determined are listed as unknown.
 */
import { formatAmount } from './amount';
import { countOperations, HIGH_RISK_OP_COUNT, OPS_BY_ID, type OpDef, type Risk } from './ops';

export type Operation = [number, Record<string, unknown>];

export interface SimAsset {
  symbol: string;
  precision: number;
}

export interface SimAmount {
  assetId: string;
  symbol: string;
  precision: number;
  /** signed integer in asset precision; pay is negative, receive positive */
  amount: bigint;
  /** expected / min receive (limit orders, pool exchange) */
  estimated?: boolean;
  /** max sell (limit / exchange amount_to_sell) */
  max?: boolean;
}

export interface HighRiskReason {
  zh: string;
  en: string;
}

export interface Simulation {
  /** net asset movements excluding fees (negative = spend). Proposal inners are not included. */
  deltas: SimAmount[];
  fees: SimAmount[];
  unknown: { name: string; labelZh: string; labelEn: string }[];
  /** Balance effects of operations nested in a proposal. They happen only if the proposal executes. */
  laterDeltas?: SimAmount[];
  laterUnknown?: { name: string; labelZh: string; labelEn: string }[];
  highRisk: boolean;
  /** overall risk after escalation (high / caution / normal) */
  risk: Risk;
  highRiskReasons: HighRiskReason[];
  /** account name the user must type to confirm a high-risk op */
  confirmName: string;
  entireBalance: boolean;
  /** top-level plus nested proposal operations */
  opCount: number;
  /** combined pay / receive / fee lines in both languages */
  summaryZh: string;
  summaryEn: string;
}

export interface SimulateCtx {
  /** account the preview is from (selected / signing account) */
  accountId: string;
  accountName: string;
  /** ids that count as "mine" */
  myAccountIds: string[];
  accountNames: Record<string, string>;
  assets: Record<string, SimAsset>;
  /** balances of the perspective account, assetId → satoshi */
  balances?: Record<string, bigint>;
  /** current asset flags / issuer_permissions, for asset_update comparison */
  assetState?: Record<string, { flags?: number; issuer_permissions?: number }>;
  /** proposed ops already loaded for proposal_update ids */
  proposalOps?: Record<string, Operation[]>;
}

const HIGH: Risk = 'high';

export function asBig(v: unknown): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return BigInt(Math.trunc(v));
  if (typeof v === 'string' && v.trim()) {
    try { return BigInt(v.trim()); } catch { return 0n; }
  }
  return 0n;
}

function amtOf(obj: unknown): { amount: bigint; assetId: string } | null {
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as { amount?: unknown; asset_id?: unknown };
  if (o.asset_id == null && o.amount == null) return null;
  return { amount: asBig(o.amount), assetId: String(o.asset_id ?? '1.3.0') };
}

function feeOf(payload: Record<string, unknown>): { amount: bigint; assetId: string } | null {
  return amtOf(payload.fee);
}

function isMine(id: unknown, ctx: SimulateCtx): boolean {
  if (id == null) return false;
  const s = String(id);
  if (s === ctx.accountId || s === ctx.accountName) return true;
  if (ctx.myAccountIds.includes(s)) return true;
  const mapped = ctx.accountNames[s];
  if (mapped && (mapped === ctx.accountName || ctx.myAccountIds.includes(mapped))) return true;
  return false;
}

function assetInfo(id: string, ctx: SimulateCtx): SimAsset {
  return ctx.assets[id] ?? { symbol: id, precision: 5 };
}

function addDelta(map: Map<string, SimAmount>, assetId: string, amount: bigint, ctx: SimulateCtx, flags?: { estimated?: boolean; max?: boolean }) {
  if (amount === 0n) return;
  const cur = map.get(assetId);
  const info = assetInfo(assetId, ctx);
  if (!cur) {
    map.set(assetId, { assetId, symbol: info.symbol, precision: info.precision, amount, ...flags });
    return;
  }
  cur.amount += amount;
  if (flags?.estimated) cur.estimated = true;
  if (flags?.max) cur.max = true;
}

function acctName(id: unknown, ctx: SimulateCtx): string {
  if (id == null) return ctx.accountName;
  const s = String(id);
  return ctx.accountNames[s] || (/^1\.2\.\d+$/.test(s) ? s : s);
}

function opName(id: number): string {
  return OPS_BY_ID.get(id)?.name ?? `op_${id}`;
}

function labelEnOf(def: OpDef | undefined, name: string): string {
  return name.split('_').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function labelZhOf(def: OpDef | undefined, name: string): string {
  return def?.label ?? name;
}

/** Recurse into proposal_create / loaded proposal_update ops. */
export function flattenOps(ops: Operation[], ctx: SimulateCtx, into: Operation[] = [], seen = new Set<string>()): Operation[] {
  for (const op of ops) {
    into.push(op);
    const [id, payload] = op;
    const name = opName(id);
    if (name === 'proposal_create') {
      const proposed = payload.proposed_ops;
      if (Array.isArray(proposed)) {
        const inner: Operation[] = proposed.map((x: any) => {
          const raw = x?.op ?? x;
          return [Number(raw[0]), (raw[1] ?? {}) as Record<string, unknown>] as Operation;
        });
        flattenOps(inner, ctx, into, seen);
      }
    } else if (name === 'proposal_update' || name === 'proposal_delete') {
      const pid = String(payload.proposal ?? '');
      if (pid && !seen.has(pid) && ctx.proposalOps?.[pid]) {
        seen.add(pid);
        flattenOps(ctx.proposalOps[pid]!, ctx, into, seen);
      }
    }
  }
  return into;
}

/** Owner / active / special authority. Options and votes, including a preserved memo key, are not this wall. */
function authorityChanged(payload: Record<string, unknown>): boolean {
  if (payload.owner != null || payload.active != null) return true;
  const ext = payload.extensions as { owner_special_authority?: unknown; active_special_authority?: unknown } | unknown[] | undefined;
  return !!(ext && !Array.isArray(ext) && (ext.owner_special_authority || ext.active_special_authority));
}

function assetUpdatePermissionChange(payload: Record<string, unknown>, ctx: SimulateCtx): boolean {
  const aid = String(payload.asset_to_update ?? '');
  const opts = payload.new_options as { flags?: unknown; issuer_permissions?: unknown } | undefined;
  if (!opts) return false;
  const cur = aid ? ctx.assetState?.[aid] : undefined;
  const flags = opts.flags;
  const perms = opts.issuer_permissions;
  if (cur) {
    if (flags != null && Number(flags) !== Number(cur.flags)) return true;
    if (perms != null && Number(perms) !== Number(cur.issuer_permissions)) return true;
    return false;
  }
  // Without current state we cannot prove a change; still warn if the fields are present.
  return flags != null || perms != null;
}

export function assessOpRisk(op: Operation, ctx: SimulateCtx): { high: boolean; reasons: HighRiskReason[]; confirmName?: string; entireBalance?: boolean } {
  const [id, payload] = op;
  const def = OPS_BY_ID.get(id);
  const name = def?.name ?? `op_${id}`;
  const reasons: HighRiskReason[] = [];
  let confirmName: string | undefined;
  let entireBalance = false;

  if (name === 'account_update' && authorityChanged(payload)) {
    reasons.push({ zh: '此操作会修改账户权限（所有者或活跃权限）', en: 'This operation changes account authority (owner or active)' });
    confirmName = acctName(payload.account, ctx);
  }
  if (name === 'account_upgrade') {
    reasons.push({ zh: '此操作将账户升级为终身会员（费用较高且不可逆）', en: 'This upgrades the account to lifetime membership (expensive and irreversible)' });
    confirmName = acctName(payload.account_to_upgrade, ctx);
  }
  if (name === 'asset_update_issuer') {
    reasons.push({ zh: '此操作会更换资产发行人', en: 'This operation changes the asset issuer' });
    confirmName = acctName(payload.new_issuer ?? payload.issuer, ctx);
  }
  if (name === 'asset_reserve') {
    reasons.push({ zh: '此操作会永久销毁资产,无法撤回', en: 'This operation permanently burns the asset and cannot be undone' });
    confirmName = acctName(payload.payer, ctx);
  }
  if (name === 'asset_update' && assetUpdatePermissionChange(payload, ctx)) {
    reasons.push({ zh: '此操作可能修改资产权限或标志', en: 'This operation may change asset permissions or flags' });
    confirmName = acctName(payload.issuer, ctx);
  }
  if (name === 'custom_authority_create') {
    reasons.push({ zh: '此操作会创建自定义权限', en: 'This operation creates a custom authority' });
    confirmName = acctName(payload.account, ctx);
  }
  if (name === 'transfer' || name === 'override_transfer') {
    const from = name === 'override_transfer' ? payload.from : payload.from;
    const amount = amtOf(payload.amount);
    if (amount && isMine(from, ctx) && ctx.balances && ctx.balances[amount.assetId] != null) {
      let spend = amount.amount;
      const fee = feeOf(payload);
      if (fee && fee.assetId === amount.assetId) spend += fee.amount;
      if (spend >= ctx.balances[amount.assetId]!) {
        entireBalance = true;
        reasons.push({ zh: '此转账将花光该资产的全部余额', en: 'This transfer spends the entire balance of this asset' });
        confirmName = confirmName ?? acctName(from, ctx);
      }
    }
  }
  // witness / committee / worker updates stay at their base risk (not high).
  return { high: reasons.length > 0, reasons, confirmName, entireBalance };
}

interface Acc {
  deltas: Map<string, SimAmount>;
  fees: Map<string, SimAmount>;
  unknown: Simulation['unknown'];
  laterDeltas: Map<string, SimAmount>;
  laterUnknown: Simulation['unknown'];
  /** true while applying ops nested in a proposal: their fees are charged only if the proposal executes */
  nested?: boolean;
}

function deltaMap(acc: Acc): Map<string, SimAmount> {
  return acc.nested ? acc.laterDeltas : acc.deltas;
}
function pushUnknown(acc: Acc, item: Simulation['unknown'][number]) {
  (acc.nested ? acc.laterUnknown : acc.unknown).push(item);
}

function takeFee(acc: Acc, payload: Record<string, unknown>, ctx: SimulateCtx, payer?: unknown) {
  if (acc.nested) return;
  if (payer != null && !isMine(payer, ctx)) return;
  const fee = feeOf(payload);
  if (!fee || fee.amount === 0n) return;
  addDelta(acc.fees, fee.assetId, fee.amount, ctx);
}

function applyOp(op: Operation, ctx: SimulateCtx, acc: Acc) {
  const [id, payload] = op;
  const def = OPS_BY_ID.get(id);
  const name = def?.name ?? `op_${id}`;

  switch (name) {
    case 'transfer': {
      const amount = amtOf(payload.amount);
      takeFee(acc, payload, ctx, payload.from);
      if (amount) {
        if (isMine(payload.from, ctx)) addDelta(deltaMap(acc), amount.assetId, -amount.amount, ctx);
        if (isMine(payload.to, ctx)) addDelta(deltaMap(acc), amount.assetId, amount.amount, ctx);
      }
      return;
    }
    case 'override_transfer': {
      const amount = amtOf(payload.amount);
      takeFee(acc, payload, ctx, payload.issuer);
      if (amount) {
        if (isMine(payload.from, ctx)) addDelta(deltaMap(acc), amount.assetId, -amount.amount, ctx);
        if (isMine(payload.to, ctx)) addDelta(deltaMap(acc), amount.assetId, amount.amount, ctx);
      }
      return;
    }
    case 'limit_order_create': {
      takeFee(acc, payload, ctx, payload.seller);
      const sell = amtOf(payload.amount_to_sell);
      const recv = amtOf(payload.min_to_receive);
      if (sell && isMine(payload.seller, ctx)) addDelta(deltaMap(acc), sell.assetId, -sell.amount, ctx, { max: true });
      if (recv && isMine(payload.seller, ctx)) addDelta(deltaMap(acc), recv.assetId, recv.amount, ctx, { estimated: true });
      return;
    }
    case 'limit_order_cancel': {
      takeFee(acc, payload, ctx, payload.fee_paying_account);
      pushUnknown(acc, { name, labelZh: '取消限价单（退回余额取决于未成交数量）', labelEn: 'Cancel limit order (refund depends on the unfilled amount)' });
      return;
    }
    case 'limit_order_update': {
      takeFee(acc, payload, ctx, payload.seller);
      const delta = amtOf(payload.delta_amount_to_sell);
      if (delta && isMine(payload.seller, ctx)) addDelta(deltaMap(acc), delta.assetId, -delta.amount, ctx);
      if (payload.new_price) {
        pushUnknown(acc, { name, labelZh: '修改限价单价格（成交数量取决于新价格）', labelEn: 'Update limit order price (fill amount depends on the new price)' });
      }
      return;
    }
    case 'call_order_update': {
      takeFee(acc, payload, ctx, payload.funding_account);
      const col = amtOf(payload.delta_collateral);
      const debt = amtOf(payload.delta_debt);
      if (isMine(payload.funding_account, ctx)) {
        if (col) addDelta(deltaMap(acc), col.assetId, -col.amount, ctx); // positive delta_collateral = lock more
        if (debt) addDelta(deltaMap(acc), debt.assetId, debt.amount, ctx);
      }
      return;
    }
    case 'bid_collateral': {
      takeFee(acc, payload, ctx, payload.bidder);
      const col = amtOf(payload.additional_collateral);
      if (col && isMine(payload.bidder, ctx)) addDelta(deltaMap(acc), col.assetId, -col.amount, ctx);
      pushUnknown(acc, { name, labelZh: '竞价抵押（成交后获得的结算份额取决于清算结果）', labelEn: 'Collateral bid (settlement proceeds depend on the auction outcome)' });
      return;
    }
        case 'account_create': {
      takeFee(acc, payload, ctx, payload.registrar);
      return;
    }
    case 'account_update':
      takeFee(acc, payload, ctx, payload.account);
      return;
    case 'account_upgrade':
      takeFee(acc, payload, ctx, payload.account_to_upgrade);
      return;
    case 'asset_issue': {
      takeFee(acc, payload, ctx, payload.issuer);
      const amount = amtOf(payload.asset_to_issue);
      if (amount && isMine(payload.issue_to_account, ctx)) addDelta(deltaMap(acc), amount.assetId, amount.amount, ctx);
      return;
    }
    case 'asset_reserve': {
      takeFee(acc, payload, ctx, payload.payer);
      const amount = amtOf(payload.amount_to_reserve);
      if (amount && isMine(payload.payer, ctx)) addDelta(deltaMap(acc), amount.assetId, -amount.amount, ctx);
      return;
    }
    case 'asset_fund_fee_pool': {
      takeFee(acc, payload, ctx, payload.from_account);
      const amount = amtOf({ amount: payload.amount, asset_id: '1.3.0' });
      // amount is in CORE (BTS)
      if (isMine(payload.from_account, ctx) && payload.amount != null) {
        addDelta(deltaMap(acc), '1.3.0', -asBig(payload.amount), ctx);
      }
      return;
    }
    case 'liquidity_pool_exchange': {
      takeFee(acc, payload, ctx, payload.account);
      const sell = amtOf(payload.amount_to_sell);
      const recv = amtOf(payload.min_to_receive);
      if (isMine(payload.account, ctx)) {
        if (sell) addDelta(deltaMap(acc), sell.assetId, -sell.amount, ctx, { max: true });
        if (recv) addDelta(deltaMap(acc), recv.assetId, recv.amount, ctx, { estimated: true });
      }
      return;
    }
    case 'liquidity_pool_deposit': {
      takeFee(acc, payload, ctx, payload.account);
      const a = amtOf(payload.amount_a);
      const b = amtOf(payload.amount_b);
      if (isMine(payload.account, ctx)) {
        if (a) addDelta(deltaMap(acc), a.assetId, -a.amount, ctx, { max: true });
        if (b) addDelta(deltaMap(acc), b.assetId, -b.amount, ctx, { max: true });
      }
      // LP share received is not known exactly without the pool state
      pushUnknown(acc, { name, labelZh: '注入流动性池（获得的份额取决于池状态）', labelEn: 'Pool deposit (shares received depend on pool state)' });
      return;
    }
    case 'liquidity_pool_withdraw': {
      takeFee(acc, payload, ctx, payload.account);
      const share = amtOf(payload.share_amount);
      if (share && isMine(payload.account, ctx)) addDelta(deltaMap(acc), share.assetId, -share.amount, ctx, { max: true });
      pushUnknown(acc, { name, labelZh: '从流动性池取出（返还的资产取决于池状态）', labelEn: 'Pool withdraw (assets returned depend on pool state)' });
      return;
    }
    case 'liquidity_pool_create': {
      takeFee(acc, payload, ctx, payload.account);
      const a = amtOf(payload.amount_a);
      const b = amtOf(payload.amount_b);
      if (isMine(payload.account, ctx)) {
        if (a) addDelta(deltaMap(acc), a.assetId, -a.amount, ctx);
        if (b) addDelta(deltaMap(acc), b.assetId, -b.amount, ctx);
      }
      return;
    }
    case 'ticket_create': {
      takeFee(acc, payload, ctx, payload.account);
      const amount = amtOf(payload.amount);
      if (amount && isMine(payload.account, ctx)) addDelta(deltaMap(acc), amount.assetId, -amount.amount, ctx);
      return;
    }
    case 'vesting_balance_withdraw': {
      takeFee(acc, payload, ctx, payload.owner);
      const amount = amtOf(payload.amount);
      if (amount && isMine(payload.owner, ctx)) addDelta(deltaMap(acc), amount.assetId, amount.amount, ctx);
      return;
    }
    case 'htlc_create': {
      takeFee(acc, payload, ctx, payload.from);
      const amount = amtOf(payload.amount);
      if (amount && isMine(payload.from, ctx)) addDelta(deltaMap(acc), amount.assetId, -amount.amount, ctx);
      return;
    }
    case 'credit_offer_create': {
      takeFee(acc, payload, ctx, payload.owner_account);
      if (isMine(payload.owner_account, ctx) && payload.balance != null && payload.asset_type) {
        addDelta(deltaMap(acc), String(payload.asset_type), -asBig(payload.balance), ctx);
      }
      return;
    }
    case 'credit_offer_accept': {
      takeFee(acc, payload, ctx, payload.borrower);
      if (isMine(payload.borrower, ctx)) {
        const borrow = amtOf(payload.borrow_amount);
        const col = amtOf(payload.collateral);
        if (borrow) addDelta(deltaMap(acc), borrow.assetId, borrow.amount, ctx);
        if (col) addDelta(deltaMap(acc), col.assetId, -col.amount, ctx);
      }
      return;
    }
    case 'credit_deal_repay': {
      takeFee(acc, payload, ctx, payload.account);
      if (isMine(payload.account, ctx)) {
        const repay = amtOf(payload.repay_amount);
        const fee = amtOf(payload.credit_fee);
        if (repay) addDelta(deltaMap(acc), repay.assetId, -repay.amount, ctx);
        if (fee && fee.amount > 0n) addDelta(deltaMap(acc), fee.assetId, -fee.amount, ctx);
      }
      return;
    }
    case 'proposal_create':
      takeFee(acc, payload, ctx, payload.fee_paying_account);
      return; // nested ops are flattened separately
    case 'proposal_update':
      takeFee(acc, payload, ctx, payload.fee_paying_account);
      if (!ctx.proposalOps?.[String(payload.proposal ?? '')]) {
        pushUnknown(acc, { name, labelZh: '更新提案（未载入提案内容，无法预估内部操作）', labelEn: 'Update proposal (proposal body not loaded; inner ops cannot be estimated)' });
      }
      return;
    case 'proposal_delete':
      takeFee(acc, payload, ctx, payload.fee_paying_account);
      return;
    case 'asset_update':
    case 'asset_update_issuer':
    case 'asset_update_bitasset':
    case 'asset_update_feed_producers':
    case 'custom_authority_create':
    case 'custom_authority_update':
    case 'custom_authority_delete':
    case 'account_whitelist':
    case 'witness_create':
    case 'witness_update':
    case 'committee_member_update':
    case 'worker_create':
    case 'vesting_balance_create':
    case 'withdraw_permission_create':
    case 'withdraw_permission_update':
    case 'withdraw_permission_claim':
    case 'withdraw_permission_delete':
      takeFee(acc, payload, ctx, payload.witness_account ?? payload.committee_member_account ?? payload.fee_paying_account ?? payload.issuer ?? payload.account ?? payload.payer ?? payload.owner);
      return;
    default: {
      const payer = payload.fee_paying_account ?? payload.account ?? payload.payer ?? payload.issuer ?? payload.from;
      takeFee(acc, payload, ctx, payer);
      pushUnknown(acc, {
        name,
        labelZh: `${labelZhOf(def, name)}（余额变化无法准确预估）`,
        labelEn: `${labelEnOf(def, name)} (balance effect cannot be determined)`,
      });
    }
  }
}

function fmtAmt(a: SimAmount, signed = false): string {
  const abs = a.amount < 0n ? -a.amount : a.amount;
  const n = formatAmount(abs, a.precision);
  const sign = signed ? (a.amount < 0n ? '-' : a.amount > 0n ? '+' : '') : '';
  return `${sign}${n} ${a.symbol}`;
}

export function formatSimulationLines(sim: Omit<Simulation, 'summaryZh' | 'summaryEn'>): { zh: string; en: string } {
  const spends = sim.deltas.filter((d) => d.amount < 0n);
  const recvs = sim.deltas.filter((d) => d.amount > 0n);
  const fees = sim.fees.filter((d) => d.amount !== 0n);

  const spendZh = spends.map((d) => `${d.max ? '最多 ' : ''}${fmtAmt({ ...d, amount: -d.amount })}`).join(' + ');
  const spendEn = spends.map((d) => `${d.max ? 'up to ' : ''}${fmtAmt({ ...d, amount: -d.amount })}`).join(' + ');
  const feeZh = fees.map((d) => `${fmtAmt(d)}`).join(' + ');
  const feeEn = fees.map((d) => `${fmtAmt(d)}`).join(' + ');
  const recvZh = recvs.map((d) => `${d.estimated ? '约 ' : ''}${fmtAmt(d)}`).join(' + ');
  const recvEn = recvs.map((d) => `${d.estimated ? 'about ' : ''}${fmtAmt(d)}`).join(' + ');

  const partsZh: string[] = [];
  const partsEn: string[] = [];
  if (spends.length && fees.length) {
    partsZh.push(`你将支出 ${spendZh} + 手续费 ${feeZh}`);
    partsEn.push(`You will spend ${spendEn} + a fee of ${feeEn}`);
  } else if (spends.length) {
    partsZh.push(`你将支出 ${spendZh}`);
    partsEn.push(`You will spend ${spendEn}`);
  } else if (fees.length) {
    partsZh.push(`你将支付手续费 ${feeZh}`);
    partsEn.push(`You will pay a fee of ${feeEn}`);
  }
  if (recvs.length) {
    if (partsZh.length) {
      partsZh[0] += `，收到${recvZh.startsWith('约') ? '' : ' '}${recvZh}`;
      partsEn[0] += `, and receive ${recvEn}`;
    } else {
      partsZh.push(`你将收到${recvZh.startsWith('约') ? '' : ' '}${recvZh}`);
      partsEn.push(`You will receive ${recvEn}`);
    }
  }
  if (sim.unknown.length) {
    const uZh = sim.unknown.map((u) => u.labelZh).join('；');
    const uEn = sim.unknown.map((u) => u.labelEn).join('; ');
    const extraZh = `以下操作的余额变化无法确定：${uZh}`;
    const extraEn = `Balance effect cannot be determined for: ${uEn}`;
    if (partsZh.length) {
      partsZh.push(extraZh);
      partsEn.push(extraEn);
    } else {
      partsZh.push(extraZh);
      partsEn.push(extraEn);
    }
  }
  const laterZh = effectLine(sim.laterDeltas ?? [], sim.laterUnknown ?? [], 'zh');
  const laterEn = effectLine(sim.laterDeltas ?? [], sim.laterUnknown ?? [], 'en');
  if (laterZh) {
    partsZh.push(`提案执行后：${laterZh}`);
    partsEn.push(`After the proposal executes: ${laterEn}`);
  }
  if (!partsZh.length) {
    partsZh.push('未检测到余额变化');
    partsEn.push('No balance change detected');
  }
  return { zh: partsZh.join('。'), en: partsEn.join('. ') };
}

/** One sentence of balance effects, without the "proposal executes later" prefix. */
function effectLine(deltas: SimAmount[], unknown: Simulation['unknown'], lang: 'zh' | 'en'): string {
  const spends = deltas.filter((d) => d.amount < 0n);
  const recvs = deltas.filter((d) => d.amount > 0n);
  const spend = spends.map((d) => `${d.max ? (lang === 'zh' ? '最多 ' : 'up to ') : ''}${fmtAmt({ ...d, amount: -d.amount })}`).join(' + ');
  const recv = recvs.map((d) => `${d.estimated ? (lang === 'zh' ? '约 ' : 'about ') : ''}${fmtAmt(d)}`).join(' + ');
  const bits: string[] = [];
  if (lang === 'zh') {
    if (spend) bits.push(`支出 ${spend}`);
    if (recv) bits.push(`收到${recv.startsWith('约') ? '' : ' '}${recv}`);
    if (unknown.length) bits.push(`余额变化无法确定：${unknown.map((u) => u.labelZh).join('；')}`);
  } else {
    if (spend) bits.push(`spend ${spend}`);
    if (recv) bits.push(`receive ${recv}`);
    if (unknown.length) bits.push(`balance effect cannot be determined: ${unknown.map((u) => u.labelEn).join('; ')}`);
  }
  return bits.join(lang === 'zh' ? '，' : ', ');
}

export function simulateOperations(ops: Operation[], ctx: SimulateCtx): Simulation {
  const top = ops;
  const flat = flattenOps(top, ctx);
  const acc: Acc = { deltas: new Map(), fees: new Map(), unknown: [], laterDeltas: new Map(), laterUnknown: [] };
  // Apply top-level ops (flatten already includes nested; skip applying proposal inners twice
  // by applying every unique op in `flat`, but proposal_create itself only takes the fee).
  const applied = new Set<Operation>();
  const topSet = new Set<Operation>(top);
  for (const op of flat) {
    if (applied.has(op)) continue;
    applied.add(op);
    acc.nested = !topSet.has(op);
    applyOp(op, ctx, acc);
  }
  acc.nested = false;

  const reasons: HighRiskReason[] = [];
  let confirmName = ctx.accountName;
  let entireBalance = false;
  let anyHigh = false;
  for (const op of flat) {
    const r = assessOpRisk(op, ctx);
    if (r.high) {
      anyHigh = true;
      reasons.push(...r.reasons);
      if (r.confirmName) confirmName = r.confirmName;
    }
    if (r.entireBalance) entireBalance = true;
  }
  // Also: a proposal that only wraps high-risk ops should already have been
  // flagged via flatten. If proposal_create contains high-risk inners, add a wrapper reason.
  const hasProposal = top.some((op) => opName(op[0]) === 'proposal_create' || opName(op[0]) === 'proposal_update');
  if (hasProposal && anyHigh) {
    reasons.unshift({ zh: '此提案包含高风险操作', en: 'This proposal wraps high-risk operations' });
  }

  // Base risk from first op, escalated to high if we flagged it.
  let risk: Risk = 'normal';
  for (const op of flat) {
    const def = OPS_BY_ID.get(op[0]);
    const r = def ? def.baseRisk : 'caution';
    if (r === 'high') {
      risk = 'high';
      anyHigh = true;
      reasons.push({ zh: `操作「${def?.label ?? op[0]}」为高风险`, en: `Operation “${def?.name ?? op[0]}” is high risk` });
    } else if (r === 'caution' && risk !== 'high') risk = 'caution';
  }
  const opCount = countOperations(top);
  if (opCount > HIGH_RISK_OP_COUNT) {
    anyHigh = true;
    risk = HIGH;
    reasons.push({
      zh: `此交易包含 ${opCount} 个操作,请仔细核对全部资产与权限变动`,
      en: `This transaction contains ${opCount} operations. Review every asset and authority change`,
    });
  }
  if (anyHigh) risk = HIGH;

  const deltas = [...acc.deltas.values()].filter((d) => d.amount !== 0n);
  const fees = [...acc.fees.values()].filter((d) => d.amount !== 0n);
  const laterDeltas = [...acc.laterDeltas.values()].filter((d) => d.amount !== 0n);
  const base = { deltas, fees, unknown: acc.unknown, laterDeltas, laterUnknown: acc.laterUnknown, highRisk: anyHigh, risk, highRiskReasons: uniqueReasons(reasons), confirmName, entireBalance, opCount };
  const lines = formatSimulationLines(base);
  return { ...base, summaryZh: lines.zh, summaryEn: lines.en };
}

function uniqueReasons(rs: HighRiskReason[]): HighRiskReason[] {
  const seen = new Set<string>();
  const out: HighRiskReason[] = [];
  for (const r of rs) {
    const k = r.zh;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

/** JSON-safe view of a Simulation (bigint → decimal string of satoshis). */
/**
 * In-wallet transfers use a normal confirm page even when Max/全部 spends the
 * whole balance. The factual `entireBalance` flag is kept; only the high-risk
 * escalation and typed-name wall are dropped. dApp approval should keep the
 * original simulation (do not call this).
 */
export function escalateSimulationRisk<T extends {
  highRisk: boolean;
  risk: Risk;
  highRiskReasons: HighRiskReason[];
  confirmName: string;
}>(s: T, reasons: HighRiskReason[], confirmName?: string): T {
  if (!reasons.length) return s;
  return {
    ...s,
    highRisk: true,
    risk: 'high',
    highRiskReasons: uniqueReasons([...(s.highRiskReasons ?? []), ...reasons]),
    confirmName: s.confirmName || confirmName || s.confirmName,
  };
}

export function withoutEntireBalanceHighRisk<T extends {
  highRisk: boolean;
  risk: Risk;
  highRiskReasons: HighRiskReason[];
  entireBalance: boolean;
  confirmName: string;
}>(s: T): T {
  if (!s.entireBalance) return s;
  const reasons = s.highRiskReasons.filter((r) => !/花光该资产的全部余额/.test(r.zh) && !/entire balance/i.test(r.en));
  const stillHigh = reasons.length > 0;
  if (stillHigh && reasons.length === s.highRiskReasons.length) return s;
  return {
    ...s,
    highRisk: stillHigh,
    highRiskReasons: reasons,
    risk: stillHigh ? 'high' : (s.risk === 'high' ? 'normal' : s.risk),
    confirmName: stillHigh ? s.confirmName : '',
  };
}

export function simulationToView(s: Simulation): SimulationView {
  const conv = (a: SimAmount): SimAmountView => ({
    assetId: a.assetId,
    symbol: a.symbol,
    precision: a.precision,
    amount: a.amount.toString(),
    estimated: a.estimated,
    max: a.max,
  });
  return {
    deltas: s.deltas.map(conv),
    fees: s.fees.map(conv),
    unknown: s.unknown,
    highRisk: s.highRisk,
    risk: s.risk,
    highRiskReasons: s.highRiskReasons,
    confirmName: s.confirmName,
    entireBalance: s.entireBalance,
    opCount: s.opCount,
    summaryZh: s.summaryZh,
    summaryEn: s.summaryEn,
  };
}

export interface SimAmountView {
  assetId: string;
  symbol: string;
  precision: number;
  amount: string;
  estimated?: boolean;
  max?: boolean;
}

export interface SimulationView {
  deltas: SimAmountView[];
  fees: SimAmountView[];
  unknown: Simulation['unknown'];
  highRisk: boolean;
  risk: Risk;
  highRiskReasons: HighRiskReason[];
  confirmName: string;
  entireBalance: boolean;
  opCount?: number;
  summaryZh: string;
  summaryEn: string;
  /** Structured pre-sign preview. Absent only if the view was built before this field existed. */
  preview?: import('./tx-preview').TxPreview;
}
