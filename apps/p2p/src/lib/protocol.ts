/**
 * CubWallet 法币 P2P 链上记录（p=cwp2p, v=1）。
 *
 * 金额是最小单位的整数字符串。订单号是包含下单事件的交易 ID（40 位十六进制），
 * 没有交易 ID 时用区块号加交易序号 `b{区块}.{序号}`。账户只用 1.2.x，不用账户名。
 *
 * 哈希是「已知字段」的规范 JSON（键名排序、无空白）的 sha256，前缀 `sha256:`。
 * 设计草案没有规定字节级规范，这里把已知字段的规范 JSON 定为哈希输入；未知字段不进入哈希。
 */
import { sha256 } from '@noble/hashes/sha2.js';

export const PROTOCOL = 'cwp2p' as const;
export const VERSION = 1 as const;
/** custom_operation.id。协议识别靠 data，不靠这个编号。 */
export const CUSTOM_OP_ID = 0;

export const COMMITTEE_ACCOUNT = '1.2.0';
export const BTS_ASSET = '1.3.0';
export const USD_ASSET = '1.3.121';
export const USD_PRECISION = 4;

export const CATALOG = {
  ad: 'cwp2p.ad.v1',
  arbiters: 'cwp2p.arbiters.v1',
  rating: 'cwp2p.arbiter_rating.v1',
  params: 'cwp2p.params.v1',
  rules: 'cwp2p.arb_rules.v1',
} as const;

export const PAY_METHODS = ['alipay', 'wechat', 'bank'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** 已确定的暂定默认值。链上参数记录可以覆盖。交易进行的四项默认 1 小时。 */
export const DEFAULT_LIMITS = {
  acceptSecs: 60 * 60,
  transferSecs: 60 * 60,
  paySecs: 60 * 60,
  releaseSecs: 60 * 60,
  settleSecs: 2 * 60 * 60,
  statementSecs: 12 * 60 * 60,
  arbSecs: 24 * 60 * 60,
  bond: '50000000',
  displayDeposit: '1000000000',
  maxOrder: '50000000',
  displayRefundSecs: 28 * 24 * 60 * 60,
  /** 托管账户留下的 BTS，用来支付之后提案执行时的链上费用。3.5 BTS。 */
  escrowReserve: '350000',
} as const;

export interface Limits {
  acceptSecs: number;
  transferSecs: number;
  paySecs: number;
  releaseSecs: number;
  settleSecs: number;
  statementSecs: number;
  arbSecs: number;
  bond: string;
  displayDeposit: string;
  maxOrder: string;
  displayRefundSecs: number;
  escrowReserve: string;
}

export const ACCOUNT_RE = /^1\.2\.(0|[1-9]\d*)$/;
export const ASSET_RE = /^1\.3\.(0|[1-9]\d*)$/;
export const PROPOSAL_RE = /^1\.10\.(0|[1-9]\d*)$/;
export const HISTORY_RE = /^1\.11\.(0|[1-9]\d*)$/;
export const AMOUNT_RE = /^(0|[1-9]\d*)$/;
export const TRX_RE = /^[0-9a-f]{40}$/;
export const ORDER_ID_RE = /^(?:[0-9a-f]{40}|b[1-9]\d*\.\d+)$/;
export const SHA_RE = /^[0-9a-f]{64}$/;
export const HASH_RE = /^sha256:[0-9a-f]{64}$/;

const PAY_SET = new Set<string>(PAY_METHODS);
const SPLIT_KINDS = new Set(['bond_return', 'coin_return', 'loser_to_winner', 'loser_to_arbiter', 'loser_to_foundation', 'fee']);
const SPLIT_TO = new Set(['buyer', 'seller', 'arbiter', 'foundation']);

export interface FieldError { path: string; message: string }
export type DecodeResult = { ok: true; record: P2pRecord } | { ok: false; errors: FieldError[] };

export interface ValidateCtx {
  /** 非空时，广告和订单里的基金会账户必须一致。空表示尚未指定。 */
  foundation?: string | null;
  /** 非空时，仲裁人必须来自这份名单。空表示名单尚未公布，不因此拒绝。 */
  arbiters?: readonly string[] | null;
  limits?: Limits;
}

export interface ArbiterChoice { arbiter: string; backup_arbiter?: string }
export interface AssetAmount { amount: string; asset_id: string }
export interface BondTerms { amount: string; asset: string }
export interface SplitLine { to: string; amount: string; asset: string; kind: string }

export interface AdRecord {
  p: typeof PROTOCOL; v: 1; t: 'ad';
  side: 'sell' | 'buy';
  asset: string;
  fiat: 'CNY';
  price: string;
  min: string;
  max: string;
  total: string;
  max_fiat: string;
  pay: PayMethod[];
  pay_secs: number;
  accept_secs: number;
  transfer_secs: number;
  ad_ver: number;
  arbiters: ArbiterChoice[];
  arb_secs: number;
  arb_rules_ver: number;
  arb_rules_hash: string;
  display_deposit: string;
  display_deposit_asset: string;
  deposit_account: string;
  deposit_ref: string;
  bond: BondTerms;
  foundation: string;
  status: 'open' | 'closed';
  ts: number;
}
export interface DepositRecord {
  p: typeof PROTOCOL; v: 1; t: 'deposit';
  merchant: string; platform: string; committee: string; deposit_account: string;
  arb_rules_ver: number; arb_rules_hash?: string;
  amount: string; asset: string; tx: string; ts: number;
}
export interface DelistRecord {
  p: typeof PROTOCOL; v: 1; t: 'delist_all';
  merchant: string; deposit_account: string; ts: number;
}
export interface DepositRefundRequestRecord {
  p: typeof PROTOCOL; v: 1; t: 'deposit_refund_request';
  merchant: string; deposit_account: string; ts: number;
}
export interface DepositRefundRecord {
  p: typeof PROTOCOL; v: 1; t: 'deposit_refund';
  merchant: string; deposit_account: string; amount: string; asset: string; tx: string; ts: number;
}
export interface DepositSlashRecord {
  p: typeof PROTOCOL; v: 1; t: 'deposit_slash';
  merchant: string; deposit_account: string; amount: string; asset: string;
  reason: string; tx: string; ts: number;
  o?: string; to?: string; complaint?: string;
}
export interface ArbiterListRecord {
  p: typeof PROTOCOL; v: 1; t: 'arbiter_list';
  arbiters: string[]; updated: number;
}
export interface ArbiterRatingRecord {
  p: typeof PROTOCOL; v: 1; t: 'arbiter_rating';
  arbiter: string; rating: string; period: string; updated: number;
}
export interface OrderRecord {
  p: typeof PROTOCOL; v: 1; t: 'order';
  ad: string; ad_hash: string; seller: string;
  price: string; amount: AssetAmount; fiat: 'CNY'; fiat_amount: string;
  pay_method: PayMethod; arbiter: string; backup_arbiter?: string;
  arb_rules_ver: number; arb_rules_hash: string;
  escrow: string; bond: string; bond_asset: string; ts: number;
}
export interface BondRecord {
  p: typeof PROTOCOL; v: 1; t: 'bond';
  o: string; role: 'user' | 'merchant'; amount: string; asset: string; ts: number; tx?: string;
}
export interface AcceptRecord {
  p: typeof PROTOCOL; v: 1; t: 'accept';
  o: string; escrow: string; ts: number;
}
export interface DeclineRecord {
  p: typeof PROTOCOL; v: 1; t: 'decline';
  o: string; reason: string; ts: number;
}
export interface EscrowInRecord {
  p: typeof PROTOCOL; v: 1; t: 'escrow_in';
  o: string; escrow: string; amount: string; merchant_bond: string; merchant_bond_asset: string; tx: string; ts: number;
}
export interface NopayClaimRecord {
  p: typeof PROTOCOL; v: 1; t: 'nopay_claim';
  o: string; payer: string; deadline_block: number; ts: number;
}
export interface NopayRefundRecord {
  p: typeof PROTOCOL; v: 1; t: 'nopay_refund';
  o: string; proposal: string; payer: string; reason: string; ts: number;
}
export interface ArbRulesRecord {
  p: typeof PROTOCOL; v: 1; t: 'arb_rules';
  ver: number; sha256: string; text: string; ts: number;
}
export interface PaidRecord {
  p: typeof PROTOCOL; v: 1; t: 'paid';
  o: string; ref: string; ts: number;
}
export interface CancelRecord {
  p: typeof PROTOCOL; v: 1; t: 'cancel';
  o: string; by: 'user' | 'merchant'; reason: string; ts: number;
}
export interface DisputeRecord {
  p: typeof PROTOCOL; v: 1; t: 'dispute';
  o: string; reason: string; ts: number;
}
export interface SettleOfferRecord {
  p: typeof PROTOCOL; v: 1; t: 'settle_offer';
  o: string; proposal: string; split: SplitLine[]; fee_payer: 'buyer' | 'seller'; reason: string; ts: number;
}
export interface SettleRejectRecord {
  p: typeof PROTOCOL; v: 1; t: 'settle_reject';
  o: string; proposal: string; reason: string; ts: number;
}
export interface ResolvedRecord {
  p: typeof PROTOCOL; v: 1; t: 'resolved';
  o: string; winner: 'buyer' | 'seller'; by: string; reason: string; ts: number;
}
export interface EscalateRecord {
  p: typeof PROTOCOL; v: 1; t: 'dispute_escalate';
  o: string; from_arbiter: string; to_arbiter: string; reason: string; ts: number;
}
export interface RulingSplitRecord {
  p: typeof PROTOCOL; v: 1; t: 'ruling_split';
  o: string; proposal: string; winner: 'buyer' | 'seller'; loser: 'buyer' | 'seller';
  /** 交易币给谁。旧记录没有这个字段时按 seller。托管里没有交易币时写成 null，表示无需去向。 */
  usd_to: 'buyer' | 'seller' | null;
  split: SplitLine[]; ts: number;
}
export interface ChatKeyRecord {
  p: typeof PROTOCOL; v: 1; t: 'chat_key';
  o: string; to: string; from_key: string; to_key: string; nonce: string; cipher: string;
}
export interface MsgRecord {
  p: typeof PROTOCOL; v: 1; t: 'msg';
  o: string; nonce: string; cipher: string;
}
export interface StatementRecord {
  p: typeof PROTOCOL; v: 1; t: 'statement';
  o: string; to: string; role: 'buyer' | 'seller'; proof: string; refs: string[];
  from_key: string; to_key: string; nonce: string; cipher: string; ts: number;
}
export interface ParamsRecord {
  p: typeof PROTOCOL; v: 1; t: 'params';
  accept_secs: number; transfer_secs: number; pay_secs: number; release_secs: number;
  settle_secs: number; statement_secs: number; arb_secs: number;
  bond: string; bond_asset: string;
  display_deposit: string; display_deposit_asset: string; display_refund_secs: number;
  max_order: string; max_order_asset: string;
  fiat: 'CNY'; asset: string; pay: PayMethod[];
  ts: number;
  foundation?: string; platform?: string;
  /** 托管登记账户。可选。代码配置优先，没有时采用平台账户最新发布的值。 */
  registrar?: string;
  /** 评级发布账户。可选。规则与 registrar 相同。 */
  rating_publisher?: string;
  /** 存档账户。可选。结束提案把托管权限交给它单独控制。代码配置优先。 */
  archive?: string;
  /** 托管账户留下的 BTS 最小单位。可选，缺省 350000。 */
  escrow_reserve?: string;
}

export type P2pRecord =
  | AdRecord | DepositRecord | DelistRecord | DepositRefundRequestRecord | DepositRefundRecord | DepositSlashRecord
  | ArbiterListRecord | ArbiterRatingRecord | OrderRecord | BondRecord | AcceptRecord | DeclineRecord | EscrowInRecord
  | NopayClaimRecord | NopayRefundRecord | ArbRulesRecord | PaidRecord | CancelRecord | DisputeRecord
  | SettleOfferRecord | SettleRejectRecord | ResolvedRecord | EscalateRecord | RulingSplitRecord
  | ChatKeyRecord | MsgRecord | StatementRecord | ParamsRecord;

const RECORD_TYPES = new Set<string>([
  'ad', 'deposit', 'delist_all', 'deposit_refund_request', 'deposit_refund', 'deposit_slash',
  'arbiter_list', 'arbiter_rating', 'order', 'bond', 'accept', 'decline', 'escrow_in',
  'nopay_claim', 'nopay_refund', 'arb_rules', 'paid', 'cancel', 'dispute',
  'settle_offer', 'settle_reject', 'resolved', 'dispute_escalate', 'ruling_split',
  'chat_key', 'msg', 'statement', 'params',
]);

export function canonicalString(v: unknown): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error('规范 JSON 只接受安全整数');
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => canonicalString(x)).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalString(o[k])}`).join(',')}}`;
  }
  throw new Error('无法写成规范 JSON');
}

export function sha256Hex(text: string): string {
  const digest = sha256(new TextEncoder().encode(text));
  let s = '';
  for (const b of digest) s += b.toString(16).padStart(2, '0');
  return s;
}

export function prefixedHash(text: string): string {
  return `sha256:${sha256Hex(text)}`;
}

/** 下单时写入的广告哈希。 */
export function adHash(ad: AdRecord): string {
  return prefixedHash(canonicalString(recordToJson(ad)));
}

export function encodeRecord(record: P2pRecord): string {
  const again = decodeRecord(recordToJson(record));
  if (!again.ok) throw new Error(again.errors.map((e) => `${e.path}: ${e.message}`).join('; '));
  return canonicalString(recordToJson(again.record));
}

export function decodeRecord(input: unknown, ctx: ValidateCtx = {}): DecodeResult {
  let value = input;
  if (typeof input === 'string') {
    try { value = JSON.parse(input); } catch { return fail('json', '不是合法 JSON'); }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('json', '记录必须是对象');
  const o = value as Record<string, unknown>;
  if (o.p !== PROTOCOL) return fail('p', '协议标识必须是 cwp2p');
  if (o.v !== VERSION) return fail('v', '不认识的版本');
  if (typeof o.t !== 'string' || !RECORD_TYPES.has(o.t)) return fail('t', '不认识的记录类型');
  const errors: FieldError[] = [];
  const record = build(o, o.t, ctx, errors);
  if (!record || errors.length) return { ok: false, errors: errors.length ? errors : [{ path: 't', message: '无法解析' }] };
  return { ok: true, record };
}

export function recordToJson(record: P2pRecord): Record<string, unknown> {
  return JSON.parse(canonicalString(record)) as Record<string, unknown>;
}

export function orderIdFromLoc(loc: { trxId?: string | null; blockNum: number; trxInBlock: number }): string {
  const id = loc.trxId?.toLowerCase();
  if (id && TRX_RE.test(id)) return id;
  if (!Number.isSafeInteger(loc.blockNum) || loc.blockNum <= 0 || !Number.isSafeInteger(loc.trxInBlock) || loc.trxInBlock < 0) {
    throw new Error('无法生成订单号');
  }
  return `b${loc.blockNum}.${loc.trxInBlock}`;
}

export function isOrderId(s: string): boolean {
  return ORDER_ID_RE.test(s);
}

/** 法币金额（分）= USD 最小单位 × 价格，向上取整到 0.01 CNY。 */
export function fiatCents(usdUnits: bigint, price: string, precision = USD_PRECISION): bigint | null {
  const parsed = parseDecimal(price, 8);
  if (!parsed || usdUnits < 0n) return null;
  const den = 10n ** BigInt(parsed.scale + precision);
  const num = usdUnits * parsed.units * 100n;
  if (den === 0n) return null;
  return (num + den - 1n) / den;
}

export function formatFiat(cents: bigint): string {
  const v = cents < 0n ? -cents : cents;
  const frac = (v % 100n).toString().padStart(2, '0');
  return `${v / 100n}.${frac}`;
}

export function parseFiat(s: string): bigint | null {
  if (!/^(0|[1-9]\d*)\.\d{2}$/.test(s)) return null;
  const [a, b] = s.split('.') as [string, string];
  return BigInt(a) * 100n + BigInt(b);
}

export function parseDecimal(s: string, maxScale: number): { units: bigint; scale: number } | null {
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  if (!whole || whole.length > 1 && whole.startsWith('0')) return null;
  if (frac.length > maxScale) return null;
  const units = BigInt(whole + frac);
  if (units <= 0n) return null;
  return { units, scale: frac.length };
}

export function adAccount(adRef: string): string | null {
  const i = adRef.indexOf('/');
  if (i <= 0) return null;
  const account = adRef.slice(0, i);
  const key = adRef.slice(i + 1);
  if (!ACCOUNT_RE.test(account) || !/^[\w-]{1,64}$/.test(key)) return null;
  return account;
}

export function adKey(adRef: string): string | null {
  const account = adAccount(adRef);
  if (!account) return null;
  return adRef.slice(account.length + 1);
}

export function limitsFromParams(params: ParamsRecord | null | undefined): Limits {
  if (!params) return { ...DEFAULT_LIMITS };
  return {
    acceptSecs: params.accept_secs,
    transferSecs: params.transfer_secs,
    paySecs: params.pay_secs,
    releaseSecs: params.release_secs,
    settleSecs: params.settle_secs,
    statementSecs: params.statement_secs,
    arbSecs: params.arb_secs,
    bond: params.bond,
    displayDeposit: params.display_deposit,
    maxOrder: params.max_order,
    displayRefundSecs: params.display_refund_secs,
    escrowReserve: params.escrow_reserve && AMOUNT_RE.test(params.escrow_reserve) && BigInt(params.escrow_reserve) > 0n ? params.escrow_reserve : DEFAULT_LIMITS.escrowReserve,
  };
}

export interface Parties {
  side: 'sell' | 'buy';
  merchant: string;
  user: string;
  /** 卖币方。出售广告是商家，收购广告是下单用户。 */
  coinSeller: string;
  /** 收币方，也就是付法币的一方。 */
  coinBuyer: string;
  fiatPayer: string;
}

/**
 * 出售广告：seller 是商家，签名者是下单用户（买家）。
 * 收购广告：seller 是下单用户（卖币方），签名者就是 seller，商家是付法币的一方。
 */
export function deriveParties(order: OrderRecord, signers: readonly string[]): Parties | null {
  const merchant = adAccount(order.ad);
  if (!merchant || signers.length !== 1) return null;
  const user = signers[0]!;
  if (user === merchant) return null;
  if (order.seller === merchant) {
    return { side: 'sell', merchant, user, coinSeller: merchant, coinBuyer: user, fiatPayer: user };
  }
  if (order.seller === user) {
    return { side: 'buy', merchant, user, coinSeller: user, coinBuyer: merchant, fiatPayer: merchant };
  }
  return null;
}

/** 链上实际要签名的账户：手续费支付账户，加上 required_auths。 */
export function signersOf(payer: string, requiredAuths: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of [payer, ...requiredAuths]) {
    if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
  }
  return out;
}

function fail(path: string, message: string): DecodeResult {
  return { ok: false, errors: [{ path, message }] };
}

function build(o: Record<string, unknown>, t: string, ctx: ValidateCtx, errors: FieldError[]): P2pRecord | null {
  const e = (path: string, message: string) => errors.push({ path, message });
  const str = (path: string) => {
    const v = o[path];
    if (typeof v !== 'string' || !v) { e(path, '必须是非空字符串'); return undefined; }
    return v;
  };
  const account = (path: string) => {
    const v = str(path);
    if (v && !ACCOUNT_RE.test(v)) e(path, '必须是账户 ID');
    return v;
  };
  const amount = (path: string, min = 1n) => {
    const v = str(path);
    if (!v) return undefined;
    if (!AMOUNT_RE.test(v)) { e(path, '必须是最小单位整数字符串'); return undefined; }
    if (BigInt(v) < min) e(path, '金额太小');
    return v;
  };
  const asset = (path: string, expect?: string) => {
    const v = str(path);
    if (v && !ASSET_RE.test(v)) e(path, '必须是资产 ID');
    if (v && expect && v !== expect) e(path, `必须是 ${expect}`);
    return v;
  };
  const secs = (path: string) => {
    const v = o[path];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1 || v > 2419200) {
      e(path, '必须是 1 到 2419200 的整数秒');
      return undefined;
    }
    return v;
  };
  const ts = (path = 'ts') => {
    const v = o[path];
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) { e(path, '必须是 unix 秒'); return undefined; }
    return v;
  };
  const order = (path = 'o') => {
    const v = str(path);
    if (v && !ORDER_ID_RE.test(v)) e(path, '订单号必须是交易 ID 或 b区块.序号');
    return v;
  };
  const hash = (path: string) => {
    const v = str(path);
    if (v && !HASH_RE.test(v)) e(path, '必须是 sha256: 加 64 位十六进制');
    return v;
  };
  const trx = (path = 'tx') => {
    const v = str(path);
    if (v && !TRX_RE.test(v)) e(path, '必须是 40 位交易 ID');
    return v;
  };
  const reason = (path = 'reason') => {
    const v = str(path);
    if (v && (v.length > 200 || /[\u0000-\u001f]/.test(v))) e(path, '原因最长 200 且不能含控制字符');
    return v;
  };
  const price = (path = 'price') => {
    const v = str(path);
    if (v && !parseDecimal(v, 8)) e(path, '价格必须是正的十进制字符串');
    return v;
  };
  const onList = (id: string | undefined, path: string) => {
    if (!id) return;
    const list = ctx.arbiters;
    if (list && list.length && !list.includes(id)) e(path, '不在仲裁人名单中');
  };
  const head = { p: PROTOCOL, v: VERSION };

  switch (t) {
    case 'ad': {
      const side = o.side === 'sell' || o.side === 'buy' ? o.side : undefined;
      if (!side) e('side', '必须是 sell 或 buy');
      const fiat = o.fiat === 'CNY' ? 'CNY' : undefined;
      if (!fiat) e('fiat', '第一阶段只支持 CNY');
      const status = o.status === 'open' || o.status === 'closed' ? o.status : undefined;
      if (!status) e('status', '必须是 open 或 closed');
      const adVer = o.ad_ver;
      if (typeof adVer !== 'number' || !Number.isSafeInteger(adVer) || adVer < 1) e('ad_ver', '版本号必须是正整数');
      const rulesVer = o.arb_rules_ver;
      if (typeof rulesVer !== 'number' || !Number.isSafeInteger(rulesVer) || rulesVer < 1) e('arb_rules_ver', '规则版本必须是正整数');
      const pay = payList(o.pay, e);
      const arbiters = arbiterChoices(o.arbiters, e, onList);
      const min = amount('min');
      const max = amount('max');
      const total = amount('total');
      const limits = ctx.limits ?? { ...DEFAULT_LIMITS };
      if (min && max && BigInt(min) > BigInt(max)) e('max', '不能小于最小数量');
      if (max && total && BigInt(max) > BigInt(total)) e('total', '广告数量不能小于单笔最大数量');
      if (max && BigInt(max) > BigInt(limits.maxOrder)) e('max', '超过平台单笔最大数量');
      const maxFiat = str('max_fiat');
      if (maxFiat && parseFiat(maxFiat) == null) e('max_fiat', '必须是两位小数的法币金额');
      if (max && maxFiat && parseFiat(maxFiat) != null) {
        const cap = fiatCents(BigInt(max), typeof o.price === 'string' ? o.price : '0');
        const stated = parseFiat(maxFiat);
        if (cap != null && stated != null && cap > stated) e('max_fiat', '小于单笔最大数量对应的法币金额');
      }
      const bondAmt = nestedAmount(o.bond, 'bond', e);
      const bondAsset = nestedAsset(o.bond, 'bond', e, BTS_ASSET);
      if (bondAmt && bondAmt !== limits.bond) e('bond.amount', '与当前订单保证金不一致');
      const foundation = account('foundation');
      if (foundation && ctx.foundation && foundation !== ctx.foundation) e('foundation', '与基金会账户不一致');
      const rec: AdRecord = {
        ...head, t: 'ad', side: side ?? 'sell', asset: asset('asset', USD_ASSET) ?? '', fiat: 'CNY',
        price: price() ?? '', min: min ?? '', max: max ?? '', total: total ?? '', max_fiat: maxFiat ?? '',
        pay: pay ?? [], pay_secs: secs('pay_secs') ?? 0, accept_secs: secs('accept_secs') ?? 0, transfer_secs: secs('transfer_secs') ?? 0,
        ad_ver: typeof adVer === 'number' ? adVer : 0, arbiters: arbiters ?? [], arb_secs: secs('arb_secs') ?? 0,
        arb_rules_ver: typeof rulesVer === 'number' ? rulesVer : 0, arb_rules_hash: hash('arb_rules_hash') ?? '',
        display_deposit: amount('display_deposit') ?? '', display_deposit_asset: asset('display_deposit_asset', BTS_ASSET) ?? '',
        deposit_account: account('deposit_account') ?? '', deposit_ref: historyId('deposit_ref', o, e) ?? '',
        bond: { amount: bondAmt ?? '', asset: bondAsset ?? '' }, foundation: foundation ?? '',
        status: status ?? 'open', ts: ts() ?? 0,
      };
      if (rec.display_deposit && BigInt(rec.display_deposit) < BigInt(limits.displayDeposit)) e('display_deposit', '低于平台展示保证金');
      return errors.length ? null : rec;
    }
    case 'deposit': {
      const rulesVer = posInt(o.arb_rules_ver, 'arb_rules_ver', e);
      const rec: DepositRecord = {
        ...head, t: 'deposit', merchant: account('merchant') ?? '', platform: account('platform') ?? '',
        committee: account('committee') ?? '', deposit_account: account('deposit_account') ?? '',
        arb_rules_ver: rulesVer ?? 0, amount: amount('amount') ?? '', asset: asset('asset', BTS_ASSET) ?? '',
        tx: trx() ?? '', ts: ts() ?? 0,
      };
      if (rec.committee && rec.committee !== COMMITTEE_ACCOUNT) e('committee', '委员会必须是 1.2.0');
      const rulesHash = o.arb_rules_hash;
      if (rulesHash !== undefined) {
        const h = hash('arb_rules_hash');
        if (h) rec.arb_rules_hash = h;
      }
      return errors.length ? null : rec;
    }
    case 'delist_all':
      return errors.length ? null : { ...head, t: 'delist_all', merchant: account('merchant') ?? '', deposit_account: account('deposit_account') ?? '', ts: ts() ?? 0 };
    case 'deposit_refund_request':
      return errors.length ? null : { ...head, t: 'deposit_refund_request', merchant: account('merchant') ?? '', deposit_account: account('deposit_account') ?? '', ts: ts() ?? 0 };
    case 'deposit_refund':
      return errors.length ? null : {
        ...head, t: 'deposit_refund', merchant: account('merchant') ?? '', deposit_account: account('deposit_account') ?? '',
        amount: amount('amount') ?? '', asset: asset('asset', BTS_ASSET) ?? '', tx: trx() ?? '', ts: ts() ?? 0,
      };
    case 'deposit_slash': {
      const reasonText = reason();
      const rec: DepositSlashRecord = {
        ...head, t: 'deposit_slash', merchant: account('merchant') ?? '', deposit_account: account('deposit_account') ?? '',
        amount: amount('amount') ?? '', asset: asset('asset', BTS_ASSET) ?? '', reason: reasonText ?? '', tx: trx() ?? '', ts: ts() ?? 0,
      };
      if (o.o !== undefined) rec.o = order() ?? '';
      if (o.to !== undefined) rec.to = account('to') ?? '';
      if (o.complaint !== undefined) {
        const c = str('complaint');
        if (c && c.length > 500) e('complaint', '最长 500');
        if (c) rec.complaint = c;
      }
      if (reasonText === 'inactive' && !rec.o) e('o', '不活跃扣除必须带订单号');
      return errors.length ? null : rec;
    }
    case 'arbiter_list': {
      const ids = accountList(o.arbiters, 'arbiters', e);
      const updated = ts('updated');
      return errors.length ? null : { ...head, t: 'arbiter_list', arbiters: ids ?? [], updated: updated ?? 0 };
    }
    case 'arbiter_rating': {
      const period = str('period');
      if (period && !/^\d{4}-\d{2}$/.test(period)) e('period', '必须是 YYYY-MM');
      const rating = str('rating');
      if (rating && rating.length > 200) e('rating', '最长 200');
      return errors.length ? null : {
        ...head, t: 'arbiter_rating', arbiter: account('arbiter') ?? '', rating: rating ?? '', period: period ?? '', updated: ts('updated') ?? 0,
      };
    }
    case 'order': {
      const fiat = o.fiat === 'CNY' ? 'CNY' as const : undefined;
      if (!fiat) e('fiat', '第一阶段只支持 CNY');
      const adRef = str('ad');
      if (adRef && !adAccount(adRef)) e('ad', '必须是 账户ID/广告编号');
      const amt = assetAmount(o.amount, e);
      const priceText = price();
      const fiatAmount = str('fiat_amount');
      if (fiatAmount && parseFiat(fiatAmount) == null) e('fiat_amount', '必须是两位小数');
      if (amt && priceText && fiatAmount && parseFiat(fiatAmount) != null) {
        const expect = fiatCents(BigInt(amt.amount), priceText);
        if (expect != null && formatFiat(expect) !== fiatAmount) e('fiat_amount', '必须等于数量乘价格后向上取整到分');
      }
      const payMethod = typeof o.pay_method === 'string' && PAY_SET.has(o.pay_method) ? o.pay_method as PayMethod : undefined;
      if (!payMethod) e('pay_method', '付款方式必须是 alipay、wechat 或 bank');
      const arbiter = account('arbiter');
      onList(arbiter, 'arbiter');
      const merchant = adRef ? adAccount(adRef) : null;
      if (arbiter && merchant && arbiter === merchant) e('arbiter', '仲裁人不能是商家');
      let backup: string | undefined;
      if (o.backup_arbiter !== undefined) {
        backup = account('backup_arbiter');
        onList(backup, 'backup_arbiter');
        if (backup && arbiter && backup === arbiter) e('backup_arbiter', '不能与主仲裁人相同');
        if (backup && merchant && backup === merchant) e('backup_arbiter', '不能是商家');
      }
      const rulesVer = posInt(o.arb_rules_ver, 'arb_rules_ver', e);
      const limits = ctx.limits ?? { ...DEFAULT_LIMITS };
      const bond = amount('bond');
      if (bond && bond !== limits.bond) e('bond', '与当前订单保证金不一致');
      const rec: OrderRecord = {
        ...head, t: 'order', ad: adRef ?? '', ad_hash: hash('ad_hash') ?? '', seller: account('seller') ?? '',
        price: priceText ?? '', amount: amt ?? { amount: '', asset_id: '' }, fiat: 'CNY', fiat_amount: fiatAmount ?? '',
        pay_method: payMethod ?? 'bank', arbiter: arbiter ?? '', arb_rules_ver: rulesVer ?? 0, arb_rules_hash: hash('arb_rules_hash') ?? '',
        escrow: account('escrow') ?? '', bond: bond ?? '', bond_asset: asset('bond_asset', BTS_ASSET) ?? '', ts: ts() ?? 0,
      };
      if (backup) rec.backup_arbiter = backup;
      if (rec.escrow && merchant && rec.escrow === merchant) e('escrow', '托管账户不能是商家');
      if (rec.seller && arbiter && rec.seller === arbiter) e('arbiter', '仲裁人不能是卖币方');
      return errors.length ? null : rec;
    }
    case 'bond': {
      const role = o.role === 'user' || o.role === 'merchant' ? o.role : undefined;
      if (!role) e('role', '必须是 user 或 merchant');
      const rec: BondRecord = {
        ...head, t: 'bond', o: order() ?? '', role: role ?? 'user', amount: amount('amount') ?? '', asset: asset('asset', BTS_ASSET) ?? '', ts: ts() ?? 0,
      };
      if (o.tx !== undefined) rec.tx = trx() ?? '';
      return errors.length ? null : rec;
    }
    case 'accept':
      return errors.length ? null : { ...head, t: 'accept', o: order() ?? '', escrow: account('escrow') ?? '', ts: ts() ?? 0 };
    case 'decline':
      return errors.length ? null : { ...head, t: 'decline', o: order() ?? '', reason: reason() ?? '', ts: ts() ?? 0 };
    case 'escrow_in':
      return errors.length ? null : {
        ...head, t: 'escrow_in', o: order() ?? '', escrow: account('escrow') ?? '', amount: amount('amount') ?? '',
        merchant_bond: amount('merchant_bond') ?? '', merchant_bond_asset: asset('merchant_bond_asset', BTS_ASSET) ?? '', tx: trx() ?? '', ts: ts() ?? 0,
      };
    case 'nopay_claim': {
      const block = o.deadline_block;
      if (typeof block !== 'number' || !Number.isSafeInteger(block) || block < 1) e('deadline_block', '必须是区块高度');
      return errors.length ? null : { ...head, t: 'nopay_claim', o: order() ?? '', payer: account('payer') ?? '', deadline_block: typeof block === 'number' ? block : 0, ts: ts() ?? 0 };
    }
    case 'nopay_refund':
      return errors.length ? null : {
        ...head, t: 'nopay_refund', o: order() ?? '', proposal: proposal('proposal', o, e) ?? '', payer: account('payer') ?? '', reason: reason() ?? '', ts: ts() ?? 0,
      };
    case 'arb_rules': {
      const ver = posInt(o.ver, 'ver', e);
      const sum = str('sha256');
      if (sum && !SHA_RE.test(sum)) e('sha256', '必须是 64 位十六进制，不带前缀');
      const text = str('text');
      if (text && text.length > 80_000) e('text', '正文过长');
      if (text && sum && sha256Hex(text) !== sum) e('sha256', '与正文不一致');
      return errors.length ? null : { ...head, t: 'arb_rules', ver: ver ?? 0, sha256: sum ?? '', text: text ?? '', ts: ts() ?? 0 };
    }
    case 'paid': {
      const ref = str('ref');
      if (ref && !/^[A-Za-z0-9_-]{1,64}$/.test(ref)) e('ref', '流水号只含字母数字、下划线和连字符');
      return errors.length ? null : { ...head, t: 'paid', o: order() ?? '', ref: ref ?? '', ts: ts() ?? 0 };
    }
    case 'cancel': {
      const by = o.by === 'user' || o.by === 'merchant' ? o.by : undefined;
      if (!by) e('by', '必须是 user 或 merchant');
      return errors.length ? null : { ...head, t: 'cancel', o: order() ?? '', by: by ?? 'user', reason: reason() ?? '', ts: ts() ?? 0 };
    }
    case 'dispute':
      return errors.length ? null : { ...head, t: 'dispute', o: order() ?? '', reason: reason() ?? '', ts: ts() ?? 0 };
    case 'settle_offer': {
      const fee = o.fee_payer === 'buyer' || o.fee_payer === 'seller' ? o.fee_payer : undefined;
      if (!fee) e('fee_payer', '必须是 buyer 或 seller');
      return errors.length ? null : {
        ...head, t: 'settle_offer', o: order() ?? '', proposal: proposal('proposal', o, e) ?? '', split: splitLines(o.split, e) ?? [],
        fee_payer: fee ?? 'buyer', reason: reason() ?? '', ts: ts() ?? 0,
      };
    }
    case 'settle_reject':
      return errors.length ? null : { ...head, t: 'settle_reject', o: order() ?? '', proposal: proposal('proposal', o, e) ?? '', reason: reason() ?? '', ts: ts() ?? 0 };
    case 'resolved': {
      const winner = o.winner === 'buyer' || o.winner === 'seller' ? o.winner : undefined;
      if (!winner) e('winner', '必须是 buyer 或 seller');
      return errors.length ? null : { ...head, t: 'resolved', o: order() ?? '', winner: winner ?? 'buyer', by: account('by') ?? '', reason: reason() ?? '', ts: ts() ?? 0 };
    }
    case 'dispute_escalate':
      return errors.length ? null : {
        ...head, t: 'dispute_escalate', o: order() ?? '', from_arbiter: account('from_arbiter') ?? '', to_arbiter: account('to_arbiter') ?? '', reason: reason() ?? '', ts: ts() ?? 0,
      };
    case 'ruling_split': {
      const winner = o.winner === 'buyer' || o.winner === 'seller' ? o.winner : undefined;
      const loser = o.loser === 'buyer' || o.loser === 'seller' ? o.loser : undefined;
      if (!winner) e('winner', '必须是 buyer 或 seller');
      if (!loser) e('loser', '必须是 buyer 或 seller');
      if (winner && loser && winner === loser) e('loser', '不能与胜诉方相同');
      let usdTo: 'buyer' | 'seller' | null = 'seller';
      if (o.usd_to === null) usdTo = null;
      else if (o.usd_to !== undefined) {
        if (o.usd_to !== 'buyer' && o.usd_to !== 'seller') e('usd_to', '必须是 buyer 或 seller');
        else usdTo = o.usd_to;
      }
      return errors.length ? null : {
        ...head, t: 'ruling_split', o: order() ?? '', proposal: proposal('proposal', o, e) ?? '', winner: winner ?? 'buyer', loser: loser ?? 'seller', usd_to: usdTo, split: splitLines(o.split, e) ?? [], ts: ts() ?? 0,
      };
    }
    case 'chat_key':
      return errors.length ? null : {
        ...head, t: 'chat_key', o: order() ?? '', to: account('to') ?? '', from_key: memoKey('from_key', o, e) ?? '', to_key: memoKey('to_key', o, e) ?? '',
        nonce: nonceOf(o, e) ?? '', cipher: cipherOf(o, e) ?? '',
      };
    case 'msg':
      return errors.length ? null : { ...head, t: 'msg', o: order() ?? '', nonce: nonceOf(o, e) ?? '', cipher: cipherOf(o, e) ?? '' };
    case 'statement': {
      const role = o.role === 'buyer' || o.role === 'seller' ? o.role : undefined;
      if (!role) e('role', '必须是 buyer 或 seller');
      const proof = typeof o.proof === 'string' ? o.proof : undefined;
      if (typeof o.proof !== 'string' || o.proof.length > 4000) e('proof', '凭证必须是不超过 4000 字符的字符串');
      const refs = o.refs;
      const refIds: string[] = [];
      if (!Array.isArray(refs) || refs.length > 20) e('refs', '证据引用最多 20 条');
      else for (const item of refs) {
        if (typeof item !== 'string' || !HISTORY_RE.test(item)) e('refs', '必须是 1.11.x');
        else refIds.push(item);
      }
      return errors.length ? null : {
        ...head, t: 'statement', o: order() ?? '', to: account('to') ?? '', role: role ?? 'buyer', proof: proof ?? '', refs: refIds,
        from_key: memoKey('from_key', o, e) ?? '', to_key: memoKey('to_key', o, e) ?? '', nonce: nonceOf(o, e) ?? '', cipher: cipherOf(o, e) ?? '', ts: ts() ?? 0,
      };
    }
    case 'params': {
      const fiat = o.fiat === 'CNY' ? 'CNY' as const : undefined;
      if (!fiat) e('fiat', '第一阶段只支持 CNY');
      const pay = payList(o.pay, e);
      const rec: ParamsRecord = {
        ...head, t: 'params',
        accept_secs: secs('accept_secs') ?? 0, transfer_secs: secs('transfer_secs') ?? 0, pay_secs: secs('pay_secs') ?? 0,
        release_secs: secs('release_secs') ?? 0, settle_secs: secs('settle_secs') ?? 0, statement_secs: secs('statement_secs') ?? 0, arb_secs: secs('arb_secs') ?? 0,
        bond: amount('bond') ?? '', bond_asset: asset('bond_asset', BTS_ASSET) ?? '',
        display_deposit: amount('display_deposit') ?? '', display_deposit_asset: asset('display_deposit_asset', BTS_ASSET) ?? '',
        display_refund_secs: secs('display_refund_secs') ?? 0,
        max_order: amount('max_order') ?? '', max_order_asset: asset('max_order_asset', USD_ASSET) ?? '',
        fiat: 'CNY', asset: asset('asset', USD_ASSET) ?? '', pay: pay ?? [], ts: ts() ?? 0,
      };
      if (o.foundation !== undefined) rec.foundation = account('foundation') ?? '';
      if (o.platform !== undefined) rec.platform = account('platform') ?? '';
      if (o.registrar !== undefined) rec.registrar = account('registrar') ?? '';
      if (o.rating_publisher !== undefined) rec.rating_publisher = account('rating_publisher') ?? '';
      if (o.archive !== undefined) rec.archive = account('archive') ?? '';
      if (o.escrow_reserve !== undefined) {
        const reserve = typeof o.escrow_reserve === 'string' && AMOUNT_RE.test(o.escrow_reserve) && BigInt(o.escrow_reserve) > 0n ? o.escrow_reserve : undefined;
        if (!reserve) e('escrow_reserve', '必须是 BTS 最小单位的正整数字符串');
        else rec.escrow_reserve = reserve;
      }
      return errors.length ? null : rec;
    }
    default:
      e('t', '不认识的记录类型');
      return null;
  }
}

function posInt(v: unknown, path: string, e: (path: string, message: string) => void): number | undefined {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) { e(path, '必须是正整数'); return undefined; }
  return v;
}

function historyId(path: string, o: Record<string, unknown>, e: (path: string, message: string) => void): string | undefined {
  const v = o[path];
  if (typeof v !== 'string' || !HISTORY_RE.test(v)) { e(path, '必须是 1.11.x'); return undefined; }
  return v;
}

function proposal(path: string, o: Record<string, unknown>, e: (path: string, message: string) => void): string | undefined {
  const v = o[path];
  if (typeof v !== 'string' || !PROPOSAL_RE.test(v)) { e(path, '必须是 1.10.x'); return undefined; }
  return v;
}

function memoKey(path: string, o: Record<string, unknown>, e: (path: string, message: string) => void): string | undefined {
  const v = o[path];
  if (typeof v !== 'string' || !/^BTS[1-9A-HJ-NP-Za-km-z]{40,55}$/.test(v)) { e(path, '必须是备注公钥'); return undefined; }
  return v;
}

function nonceOf(o: Record<string, unknown>, e: (path: string, message: string) => void): string | undefined {
  const v = o.nonce;
  if (typeof v !== 'string' || !/^[A-Za-z0-9+/=_-]{1,128}$/.test(v)) { e('nonce', '随机数格式不正确'); return undefined; }
  return v;
}

function cipherOf(o: Record<string, unknown>, e: (path: string, message: string) => void): string | undefined {
  const v = o.cipher;
  if (typeof v !== 'string' || !/^[A-Za-z0-9+/=]{4,8000}$/.test(v)) { e('cipher', '密文必须是 base64'); return undefined; }
  return v;
}

function payList(v: unknown, e: (path: string, message: string) => void): PayMethod[] | undefined {
  if (!Array.isArray(v) || v.length < 1 || v.length > 3) { e('pay', '至少一种付款方式'); return undefined; }
  const out: PayMethod[] = [];
  for (const item of v) {
    if (typeof item !== 'string' || !PAY_SET.has(item) || out.includes(item as PayMethod)) { e('pay', '付款方式只能是 alipay、wechat、bank，且不能重复'); return undefined; }
    out.push(item as PayMethod);
  }
  return out;
}

function accountList(v: unknown, path: string, e: (path: string, message: string) => void): string[] | undefined {
  if (!Array.isArray(v)) { e(path, '必须是账户数组'); return undefined; }
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string' || !ACCOUNT_RE.test(item) || out.includes(item)) { e(path, '账户 ID 无效或重复'); return undefined; }
    out.push(item);
  }
  return out;
}

function arbiterChoices(v: unknown, e: (path: string, message: string) => void, onList: (id: string | undefined, path: string) => void): ArbiterChoice[] | undefined {
  if (!Array.isArray(v) || v.length < 1 || v.length > 20) { e('arbiters', '需要 1 到 20 个仲裁人'); return undefined; }
  const out: ArbiterChoice[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { e('arbiters', '每一项必须是对象'); return undefined; }
    const row = item as Record<string, unknown>;
    const arbiter = row.arbiter;
    if (typeof arbiter !== 'string' || !ACCOUNT_RE.test(arbiter) || seen.has(arbiter)) { e('arbiters', '仲裁人无效或重复'); return undefined; }
    seen.add(arbiter);
    onList(arbiter, 'arbiters');
    const choice: ArbiterChoice = { arbiter };
    if (row.backup_arbiter !== undefined) {
      const backup = row.backup_arbiter;
      if (typeof backup !== 'string' || !ACCOUNT_RE.test(backup) || backup === arbiter) { e('arbiters', '备用仲裁人无效'); return undefined; }
      onList(backup, 'arbiters');
      choice.backup_arbiter = backup;
    }
    out.push(choice);
  }
  return out;
}

function nestedAmount(v: unknown, path: string, e: (path: string, message: string) => void): string | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) { e(path, '必须是对象'); return undefined; }
  const amount = (v as Record<string, unknown>).amount;
  if (typeof amount !== 'string' || !AMOUNT_RE.test(amount) || BigInt(amount) < 1n) { e(`${path}.amount`, '必须是最小单位整数字符串'); return undefined; }
  return amount;
}

function nestedAsset(v: unknown, path: string, e: (path: string, message: string) => void, expect: string): string | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const asset = (v as Record<string, unknown>).asset;
  if (typeof asset !== 'string' || asset !== expect) { e(`${path}.asset`, `必须是 ${expect}`); return undefined; }
  return asset;
}

function assetAmount(v: unknown, e: (path: string, message: string) => void): AssetAmount | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) { e('amount', '必须是 {amount, asset_id}'); return undefined; }
  const row = v as Record<string, unknown>;
  if (typeof row.amount !== 'string' || !AMOUNT_RE.test(row.amount) || BigInt(row.amount) < 1n) e('amount.amount', '必须是最小单位整数字符串');
  if (row.asset_id !== USD_ASSET) e('amount.asset_id', '交易币只支持 USD');
  if (typeof row.amount !== 'string' || typeof row.asset_id !== 'string') return undefined;
  return { amount: row.amount, asset_id: row.asset_id };
}

function splitLines(v: unknown, e: (path: string, message: string) => void): SplitLine[] | undefined {
  if (!Array.isArray(v) || v.length < 1 || v.length > 12) { e('split', '分配需要 1 到 12 行'); return undefined; }
  const out: SplitLine[] = [];
  for (const item of v) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { e('split', '每一行必须是对象'); return undefined; }
    const row = item as Record<string, unknown>;
    const to = row.to;
    if (typeof to !== 'string' || (!SPLIT_TO.has(to) && !ACCOUNT_RE.test(to))) { e('split', '去向必须是角色或账户 ID'); return undefined; }
    if (typeof row.amount !== 'string' || !AMOUNT_RE.test(row.amount)) { e('split', '金额必须是整数字符串'); return undefined; }
    if (typeof row.asset !== 'string' || !ASSET_RE.test(row.asset)) { e('split', '资产 ID 无效'); return undefined; }
    if (typeof row.kind !== 'string' || !SPLIT_KINDS.has(row.kind)) { e('split', '分配类型无效'); return undefined; }
    out.push({ to, amount: row.amount, asset: row.asset, kind: row.kind });
  }
  return out;
}
