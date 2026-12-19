/**
 * 第一阶段订单状态：下单、接单、锁币、付款、放币、协商取消、买家不付款、商家未接受过期。
 *
 * 资金以进出托管账户的转账为准，事件只说明是谁在什么前提下做了这件事。
 * 放币没有单独的事件：币转给收币方并且双方保证金退回，才是完成。
 */
import {
  ACCOUNT_RE, BTS_ASSET, USD_ASSET, adHash, decodeRecord, deriveParties, isOrderId, orderIdFromLoc, signersOf,
  type AdRecord, type Limits, type OrderRecord, type Parties, type P2pRecord,
} from './protocol';
import {
  BOND_SETTLED_STATES, classifyOrderEvent, globalSignerOk, isLate, later, opKey, orderMatchesAd, windowsFor,
  type ChainOp, type OrderLive, type OrderState,
} from './events';

export interface ComputeContext {
  now: number;
  platform: string | null;
  foundation: string | null;
  /** 空数组表示名单还没公布，不因此拒绝订单。 */
  arbiters: readonly string[];
  ratingPublisher: string | null;
  /** 存档账户。它不能发布全局记录。 */
  archive?: string | null;
  limits: Limits;
  ads?: ReadonlyMap<string, AdRecord>;
  /** 只在参数里没有基金会、且广告哈希与订单一致时，用广告里的基金会账户核对。不拿它拒绝订单。 */
  foundationAds?: ReadonlyMap<string, AdRecord>;
}

export interface Ignored { key: string; reason: string; t?: string }

export interface OrderView {
  id: string;
  state: OrderState;
  parties: Parties;
  order: OrderRecord;
  orderTime: number;
  acceptTime: number | null;
  lockTime: number | null;
  paidTime: number | null;
  settleStarted: number | null;
  offerBy: string | null;
  settleSecs: number;
  fundsSettled: boolean;
  terminal: boolean;
  userBond: string;
  merchantBond: string;
  coinIn: string;
  userBondOut: string;
  disputeTime: number | null;
  resolvedTime: number | null;
  resolvedWinner: 'buyer' | 'seller' | null;
  resolvedReason: string | null;
  /** 转入托管账户的款项，按来源和资产合计。退回看 payouts。 */
  credits: { from: string; asset: string; amount: string }[];
  /** 上一笔结束后、这笔订单出现前的转入。不属于这笔订单，要按原路退回。 */
  stray?: { from: string; asset: string; amount: string }[];
  /** 托管账户转出的款项，按收款账户和资产合计。 */
  payouts?: { to: string; asset: string; amount: string }[];
  settleFeeFrom?: 'buyer' | 'seller' | null;
  settleFeeAmount?: string | null;
  usdTo?: 'buyer' | 'seller' | null;
  rulingArbiter?: string | null;
  /** 已解析的基金会账户。用来核对裁决提案，不从提案本身猜测。 */
  foundation?: string | null;
  blockNum?: number;
  trxInBlock?: number;
  opInTrx?: number;
  /** 订单第一次变成终态时的链上位置。这之后的转入是迟到转入。 */
  ended?: { blockNum: number; trxInBlock: number; opInTrx: number };
  /** 同一托管账户上下一笔订单的开始位置。到这里为止，不含这笔。 */
  endedBefore?: { blockNum: number; trxInBlock: number; opInTrx: number };
  /** 按时间过期的截止时刻。这之后的转入是迟到转入。 */
  endedTime?: number;
  /** 这笔订单的托管转账历史没读全。订单仍列出，保证金和放币数字可能不准。 */
  transferGap?: boolean;
  acceptSecs: number;
  transferSecs: number;
  paySecs: number;
  releaseSecs: number;
  ignored: Ignored[];
}

export interface GlobalHit { key: string; time: number; payer: string; record: P2pRecord }

export interface Analysis {
  orders: OrderView[];
  globals: GlobalHit[];
  ignored: Ignored[];
}

const GLOBAL = new Set([
  'deposit', 'delist_all', 'deposit_refund_request', 'deposit_refund', 'deposit_slash',
  'arbiter_list', 'arbiter_rating', 'params', 'arb_rules',
]);

interface Flow { t: number; account: string; asset: string; amount: bigint }
interface Book {
  live: OrderLive;
  base: OrderState;
  inn: Flow[];
  out: Flow[];
  ignored: Ignored[];
  amount: bigint;
  foundation: string | null;
  stray: { from: string; asset: string; amount: string }[];
}

export function analyze(ops: readonly ChainOp[], ctx: ComputeContext): Analysis {
  const ordered = [...ops].filter((op) => op.blockTime <= ctx.now && op.blockTime >= 0).sort(later);
  const ignored: Ignored[] = [];
  const globals: GlobalHit[] = [];
  const books = new Map<string, Book>();
  const byEscrow = new Map<string, string>();
  const seen = new Set<string>();

  const parked: Parked = new Map();

  for (const op of ordered) {
    const key = opKey(op);
    if (seen.has(key)) {
      ignored.push({ key, reason: 'duplicate' });
      continue;
    }
    if (op.op.type === 'transfer') {
      applyTransfer(op, byEscrow, books, parked);
      seen.add(key);
      continue;
    }
    const parsed = asRecord(op, ctx);
    if (!parsed || 'error' in parsed) {
      ignored.push({ key, reason: parsed && 'error' in parsed ? parsed.error : 'bad_record' });
      seen.add(key);
      continue;
    }
    const { record } = parsed;
    if (record.t === 'order') {
      registerOrder(op, record, books, byEscrow, ctx, ignored, parked);
      seen.add(key);
      continue;
    }
    if (record.t === 'ad') {
      ignored.push({ key, reason: 'use_storage', t: 'ad' });
      seen.add(key);
      continue;
    }
    if (GLOBAL.has(record.t)) {
      const signers = signersOf(op.op.payer, op.op.requiredAuths);
      if (!globalSignerOk(record, signers, ctx.platform, ctx.ratingPublisher, ctx.archive ?? null)) ignored.push({ key, reason: 'bad_signer', t: record.t });
      else globals.push({ key, time: op.blockTime, payer: op.op.payer, record });
      seen.add(key);
      continue;
    }
    if (!('o' in record) || typeof record.o !== 'string' || !isOrderId(record.o)) {
      ignored.push({ key, reason: 'unknown_order', t: record.t });
      seen.add(key);
      continue;
    }
    const book = books.get(record.o);
    const verdict = classifyOrderEvent(op, record, book?.live ?? null, seen);
    if (!verdict.ok) {
      const bucket = book ? book.ignored : ignored;
      bucket.push({ key, reason: verdict.reason, t: record.t });
      seen.add(key);
      continue;
    }
    if (!book) {
      ignored.push({ key, reason: 'unknown_order', t: record.t });
      seen.add(key);
      continue;
    }
    seen.add(key);
    applyEvent(book, record, op);
    refresh(book, op.blockTime, ctx);
    if (book.live.terminal && !book.live.ended) book.live.ended = { blockNum: op.blockNum, trxInBlock: op.trxInBlock, opInTrx: op.opInTrx };
  }

  const orders: OrderView[] = [];
  for (const book of books.values()) {
    closeByTime(book, ctx.now);
    refresh(book, ctx.now, ctx);
    orders.push(toView(book));
  }
  orders.sort((a, b) => a.orderTime - b.orderTime || (a.id < b.id ? -1 : 1));
  capWithNextOrder(orders);
  return { orders, globals, ignored };
}

/** 同一托管账户的下一笔订单开始处，就是上一笔的位置上限。 */
function capWithNextOrder(orders: OrderView[]) {
  const groups = new Map<string, OrderView[]>();
  for (const order of orders) {
    const rows = groups.get(order.order.escrow) ?? [];
    rows.push(order);
    groups.set(order.order.escrow, rows);
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) => comparePos(startPos(a), startPos(b)) || a.orderTime - b.orderTime);
    for (let index = 0; index < rows.length - 1; index += 1) {
      const next = startPos(rows[index + 1]!);
      if (next) rows[index]!.endedBefore = next;
    }
  }
}

function startPos(order: OrderView): { blockNum: number; trxInBlock: number; opInTrx: number } | null {
  if (order.blockNum == null || order.trxInBlock == null) return null;
  return { blockNum: order.blockNum, trxInBlock: order.trxInBlock, opInTrx: order.opInTrx ?? 0 };
}

function comparePos(a: { blockNum: number; trxInBlock: number; opInTrx: number } | null, b: { blockNum: number; trxInBlock: number; opInTrx: number } | null): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return a.blockNum - b.blockNum || a.trxInBlock - b.trxInBlock || a.opInTrx - b.opInTrx;
}

type ParkedFlow = Flow & { dir: 'inn' | 'out'; blockNum: number; trxInBlock: number; opInTrx: number };
type Parked = Map<string, ParkedFlow[]>;

function registerOrder(op: ChainOp, order: OrderRecord, books: Map<string, Book>, byEscrow: Map<string, string>, ctx: ComputeContext, ignored: Ignored[], parked: Parked) {
  if (op.op.type !== 'custom') return;
  const key = opKey(op);
  const signers = signersOf(op.op.payer, op.op.requiredAuths);
  const parties = deriveParties(order, signers);
  if (!parties) { ignored.push({ key, reason: 'bad_signer', t: 'order' }); return; }
  if (ctx.arbiters.length && (!ctx.arbiters.includes(order.arbiter) || (order.backup_arbiter != null && !ctx.arbiters.includes(order.backup_arbiter)))) {
    ignored.push({ key, reason: 'off_list', t: 'order' });
    return;
  }
  const ad = ctx.ads?.get(order.ad);
  if (ad) {
    const why = orderMatchesAd(order, ad, parties);
    if (why) { ignored.push({ key, reason: why, t: 'order' }); return; }
  }
  let id: string;
  try { id = orderIdFromLoc(op); } catch { ignored.push({ key, reason: 'bad_record', t: 'order' }); return; }
  if (books.has(id)) { ignored.push({ key, reason: 'duplicate', t: 'order' }); return; }
  if (currentBook(order.escrow, op.blockTime, books, byEscrow)) { ignored.push({ key, reason: 'escrow_taken', t: 'order' }); return; }
  if (order.escrow === parties.user || order.escrow === parties.merchant) {
    ignored.push({ key, reason: 'bad_record', t: 'order' });
    return;
  }
  const windows = windowsFor(ad, ctx.limits);
  const live: OrderLive = {
    id, parties, order, state: 'unfunded', terminal: false, orderTime: op.blockTime,
    acceptTime: null, lockTime: null, paidTime: null, disputeTime: null, escalated: false,
    offerOpen: false, offerBy: null, settleStarted: null, statements: { buyer: false, seller: false },
    bond: BigInt(order.bond), paid: false, disputeOpen: false, offerProposal: null, resolvedTime: null, resolvedWinner: null, resolvedReason: null, usdTo: null, rulingArbiter: null, settleFeeFrom: null, settleFeeAmount: null, blockNum: op.blockNum, trxInBlock: op.trxInBlock, opInTrx: op.opInTrx, ...windows,
  };
  const queued = parked.get(order.escrow) ?? [];
  parked.delete(order.escrow);
  const book: Book = { live, base: 'unfunded', inn: [], out: [], ignored: [], amount: BigInt(order.amount.amount), foundation: foundationFor(order, ctx), stray: [] };
  for (const item of queued) {
    const sameTx = item.blockNum === op.blockNum && item.trxInBlock === op.trxInBlock;
    if (!sameTx) continue;
    if (item.dir === 'inn') book.inn.push(item);
    else book.out.push(item);
  }
  book.stray = strayNets(queued.filter((item) => item.blockNum !== op.blockNum || item.trxInBlock !== op.trxInBlock));
  books.set(id, book);
  byEscrow.set(order.escrow, id);
  refresh(book, op.blockTime, ctx);
  if (book.live.terminal && !book.live.ended) book.live.ended = { blockNum: op.blockNum, trxInBlock: op.trxInBlock, opInTrx: op.opInTrx };
  if (escrowSettled(book)) byEscrow.delete(order.escrow);
}

function foundationFor(order: OrderRecord, ctx: ComputeContext): string | null {
  if (ctx.foundation && ACCOUNT_RE.test(ctx.foundation)) return ctx.foundation;
  const ad = ctx.foundationAds?.get(order.ad);
  if (ad && adHash(ad) === order.ad_hash && ACCOUNT_RE.test(ad.foundation)) return ad.foundation;
  return null;
}

function applyTransfer(op: ChainOp, byEscrow: Map<string, string>, books: Map<string, Book>, parked: Parked) {
  if (op.op.type !== 'transfer') return;
  const amount = parseAmount(op.op.amount);
  if (amount == null || amount <= 0n) return;
  const loc = { blockNum: op.blockNum, trxInBlock: op.trxInBlock, opInTrx: op.opInTrx };
  noteFlow(op.op.to, op.blockTime, 'inn', { t: op.blockTime, account: op.op.from, asset: op.op.asset, amount, dir: 'inn', ...loc }, byEscrow, books, parked);
  noteFlow(op.op.from, op.blockTime, 'out', { t: op.blockTime, account: op.op.to, asset: op.op.asset, amount, dir: 'out', ...loc }, byEscrow, books, parked);
}

function strayNets(rows: readonly ParkedFlow[]): { from: string; asset: string; amount: string }[] {
  const net = new Map<string, bigint>();
  for (const item of rows) {
    const key = `${item.account}\n${item.asset}`;
    net.set(key, (net.get(key) ?? 0n) + (item.dir === 'inn' ? item.amount : -item.amount));
  }
  return [...net.entries()].flatMap(([key, amount]) => {
    if (amount <= 0n) return [];
    const [from, asset] = key.split('\n') as [string, string];
    return [{ from, asset, amount: amount.toString() }];
  });
}

/** 这一刻之前的订单若已结束且保证金已处理完，就不再占用托管账户。 */
function currentBook(escrow: string, time: number, books: Map<string, Book>, byEscrow: Map<string, string>): Book | null {
  const id = byEscrow.get(escrow);
  if (!id) return null;
  const book = books.get(id);
  if (!book) { byEscrow.delete(escrow); return null; }
  if (!book.live.terminal) {
    closeByTime(book, time);
    refresh(book, time, null);
  }
  if (escrowSettled(book)) { byEscrow.delete(escrow); return null; }
  return book;
}

function noteFlow(escrow: string, time: number, dir: 'inn' | 'out', flow: ParkedFlow, byEscrow: Map<string, string>, books: Map<string, Book>, parked: Parked) {
  const book = currentBook(escrow, time, books, byEscrow);
  if (!book) {
    const rows = parked.get(escrow) ?? [];
    rows.push(flow);
    parked.set(escrow, rows);
    return;
  }
  if (dir === 'inn') book.inn.push(flow);
  else book.out.push(flow);
  if (!book.live.terminal) refresh(book, time, null);
  if (book.live.terminal && !book.live.ended) {
    book.live.ended = { blockNum: flow.blockNum, trxInBlock: flow.trxInBlock, opInTrx: flow.opInTrx };
  }
  if (escrowSettled(book)) byEscrow.delete(escrow);
}

function escrowSettled(book: Book): boolean {
  const live = book.live;
  if (!live.terminal) return false;
  if ((BOND_SETTLED_STATES as readonly string[]).includes(live.state)) return true;
  const userIn = inbound(book, live.parties.user, BTS_ASSET, () => true);
  if (userIn > outbound(book, live.parties.user, BTS_ASSET)) return false;
  const merchantIn = inbound(book, live.parties.merchant, BTS_ASSET, () => true);
  if (merchantIn > outbound(book, live.parties.merchant, BTS_ASSET)) return false;
  return true;
}

function applyEvent(book: Book, record: P2pRecord, op: ChainOp) {
  const live = book.live;
  const time = op.blockTime;
  if (op.op.type !== 'custom') return;
  const signer = signersOf(op.op.payer, op.op.requiredAuths)[0] ?? op.op.payer;
  switch (record.t) {
    case 'accept':
      live.state = 'accepted';
      live.acceptTime = time;
      book.base = 'accepted';
      break;
    case 'decline':
      live.state = 'expired';
      live.terminal = true;
      break;
    case 'paid':
      live.state = 'paid';
      live.paid = true;
      live.paidTime = time;
      book.base = 'paid';
      break;
    case 'settle_offer':
      if (live.state !== 'negotiating') {
        book.base = live.state;
        live.settleStarted = time;
      }
      live.state = 'negotiating';
      live.offerOpen = true;
      live.offerBy = signer;
      live.offerProposal = record.proposal;
      const feeLine = record.split.find((line) => line.kind === 'fee');
      live.settleFeeAmount = feeLine?.amount ?? null;
      live.settleFeeFrom = feeLine ? (feeLine.to === 'seller' ? 'buyer' : 'seller') : null;
      break;
    case 'settle_reject':
      live.offerOpen = false;
      live.offerProposal = null;
      live.settleFeeFrom = null;
      live.settleFeeAmount = null;
      live.state = book.base === 'unfunded' ? 'accepted' : book.base;
      break;
    case 'nopay_claim':
      live.state = 'nopay_claim';
      break;
    case 'nopay_refund':
      live.state = 'nopay_refund';
      break;
    case 'dispute':
      live.disputeOpen = true;
      live.disputeTime = time;
      live.offerOpen = false;
      break;
    case 'dispute_escalate':
      live.escalated = true;
      break;
    case 'statement':
      live.statements[record.role] = true;
      break;
    case 'resolved':
      live.resolvedTime = time;
      live.resolvedWinner = record.winner;
      live.resolvedReason = record.reason;
      break;
    case 'ruling_split':
      live.resolvedTime = time;
      live.resolvedWinner = record.winner;
      live.usdTo = record.usd_to;
      live.rulingArbiter = signer;
      break;
    default:
      break;
  }
}

function refresh(book: Book, time: number, _ctx: ComputeContext | null) {
  const live = book.live;
  if (live.terminal) return;
  const userBond = inbound(book, live.parties.user, BTS_ASSET, (t) => t <= live.orderTime + live.acceptSecs);
  if ((live.state === 'unfunded' || live.state === 'ordered') && userBond >= live.bond) live.state = 'ordered';
  if (live.state === 'accepted' && live.acceptTime != null && merchantBond(book) >= live.bond && coinIn(book) >= book.amount) {
    live.state = 'locked';
    live.lockTime = time;
    book.base = 'locked';
  } else if (live.state === 'negotiating' && book.base === 'accepted' && live.acceptTime != null && merchantBond(book) >= live.bond && coinIn(book) >= book.amount) {
    book.base = 'locked';
    if (live.lockTime == null) live.lockTime = time;
  }
  const released = outbound(book, live.parties.coinBuyer, USD_ASSET) >= book.amount;
  const bondsBack = outbound(book, live.parties.user, BTS_ASSET) >= live.bond && outbound(book, live.parties.merchant, BTS_ASSET) >= live.bond;
  if ((live.state === 'paid' || (live.state === 'negotiating' && book.base === 'paid')) && released && bondsBack) {
    finish(live, 'done');
    return;
  }
  const rulingOpen = !!live.resolvedWinner && !!live.rulingArbiter;
  if (!live.terminal && rulingPaid(book)) {
    finish(live, 'ruled');
    return;
  }
  if (!rulingOpen && ['accepted', 'locked', 'paid', 'negotiating', 'nopay'].includes(live.state) && returned(book) && !released) {
    finish(live, 'settled');
    return;
  }
  if (live.state === 'nopay_claim' && penaltyPaid(book, book.foundation)) {
    finish(live, 'nopay_dispute');
    return;
  }
  if (live.state === 'nopay_refund' && returned(book) && !released) {
    live.terminal = true;
    return;
  }
  if (live.state === 'negotiating' && live.offerOpen && returned(book) && !released) finish(live, 'settled');
}

function closeByTime(book: Book, now: number) {
  const live = book.live;
  if (live.terminal) return;
  if (live.state === 'ordered' && isLate(now, live.orderTime, live.acceptSecs)) {
    live.state = 'expired';
    live.terminal = true;
    if (live.endedTime == null) live.endedTime = live.orderTime + live.acceptSecs;
    return;
  }
  if (live.state === 'locked' && live.lockTime != null && isLate(now, live.lockTime, live.paySecs)) live.state = 'nopay';
}

function finish(live: OrderLive, state: OrderState) {
  live.state = state;
  live.terminal = true;
}

function merchantBond(book: Book): bigint {
  const live = book.live;
  if (live.acceptTime == null) return 0n;
  const end = live.acceptTime + live.transferSecs;
  return inbound(book, live.parties.merchant, BTS_ASSET, (t) => t <= end);
}

function coinIn(book: Book): bigint {
  const live = book.live;
  if (live.acceptTime == null) return 0n;
  const end = live.acceptTime + live.transferSecs;
  return inbound(book, live.parties.coinSeller, USD_ASSET, (t) => t <= end);
}

function creditsOf(book: Book): { from: string; asset: string; amount: string }[] {
  return grouped(book.inn.map((flow) => [flow.account, flow.asset, flow.amount])).map(([from, asset, amount]) => ({ from, asset, amount }));
}

function payoutsOf(book: Book): { to: string; asset: string; amount: string }[] {
  return grouped(book.out.map((flow) => [flow.account, flow.asset, flow.amount])).map(([to, asset, amount]) => ({ to, asset, amount }));
}

function grouped(rows: [string, string, bigint][]): [string, string, string][] {
  const sums = new Map<string, bigint>();
  for (const [account, asset, amount] of rows) {
    const key = `${account}\n${asset}`;
    sums.set(key, (sums.get(key) ?? 0n) + amount);
  }
  return [...sums.entries()].map(([key, amount]) => {
    const [account, asset] = key.split('\n') as [string, string];
    return [account, asset, amount.toString()];
  });
}

function inbound(book: Book, account: string, asset: string, pred: (t: number) => boolean): bigint {
  return book.inn.reduce((sum, flow) => sum + (flow.account === account && flow.asset === asset && pred(flow.t) ? flow.amount : 0n), 0n);
}

function outbound(book: Book, account: string, asset: string): bigint {
  return book.out.reduce((sum, flow) => sum + (flow.account === account && flow.asset === asset ? flow.amount : 0n), 0n);
}

function returned(book: Book): boolean {
  const live = book.live;
  const userIn = inbound(book, live.parties.user, BTS_ASSET, () => true);
  if (userIn < live.bond || outbound(book, live.parties.user, BTS_ASSET) < live.bond) return false;
  const merchantIn = inbound(book, live.parties.merchant, BTS_ASSET, () => true);
  if (merchantIn > 0n && outbound(book, live.parties.merchant, BTS_ASSET) < (merchantIn < live.bond ? merchantIn : live.bond)) return false;
  const coin = inbound(book, live.parties.coinSeller, USD_ASSET, () => true);
  if (coin > 0n && outbound(book, live.parties.coinSeller, USD_ASSET) < (coin < book.amount ? coin : book.amount)) return false;
  if (outbound(book, live.parties.coinBuyer, USD_ASSET) >= book.amount) return false;
  return true;
}

function penaltyPaid(book: Book, foundation: string | null): boolean {
  const live = book.live;
  if (live.bond % 10n !== 0n) return false;
  const half = live.bond / 2n;
  const fee = live.bond / 10n;
  if (outbound(book, live.parties.coinSeller, BTS_ASSET) < live.bond + half) return false;
  if (outbound(book, live.parties.fiatPayer, BTS_ASSET) >= fee) return false;
  const arbiter = live.escalated && live.order.backup_arbiter ? live.order.backup_arbiter : live.order.arbiter;
  if (outbound(book, arbiter, BTS_ASSET) < fee) return false;
  const coin = inbound(book, live.parties.coinSeller, USD_ASSET, () => true);
  if (coin >= book.amount && outbound(book, live.parties.coinSeller, USD_ASSET) < book.amount) return false;
  if (foundation) return outbound(book, foundation, BTS_ASSET) >= foundationAmount(live);
  return foundationReceived(book, foundationAmount(live), arbiter);
}

function rulingPaid(book: Book): boolean {
  const live = book.live;
  if (!live.resolvedWinner || !live.rulingArbiter) return false;
  const winnerId = live.resolvedWinner === 'buyer' ? live.parties.coinBuyer : live.parties.coinSeller;
  if (outbound(book, winnerId, BTS_ASSET) < live.bond + live.bond / 2n) return false;
  if (outbound(book, live.rulingArbiter, BTS_ASSET) < live.bond / 10n) return false;
  const need = (live.bond * 2n) / 5n;
  if (book.foundation) {
    if (outbound(book, book.foundation, BTS_ASSET) < need) return false;
  } else if (!foundationReceived(book, need, live.rulingArbiter)) return false;
  const coin = inbound(book, live.parties.coinSeller, USD_ASSET, () => true);
  if (coin >= book.amount) {
    if (live.usdTo !== 'buyer' && live.usdTo !== 'seller') return false;
    const dest = live.usdTo === 'buyer' ? live.parties.coinBuyer : live.parties.coinSeller;
    if (outbound(book, dest, USD_ASSET) < book.amount) return false;
  }
  return true;
}

function foundationAmount(live: OrderLive): bigint {
  return (live.bond * 2n) / 5n;
}

function foundationReceived(book: Book, need: bigint, arbiter: string): boolean {
  const skip = new Set([book.live.parties.user, book.live.parties.merchant, arbiter, book.live.order.escrow]);
  const byAccount = new Map<string, bigint>();
  for (const flow of book.out) {
    if (flow.asset !== BTS_ASSET || skip.has(flow.account)) continue;
    byAccount.set(flow.account, (byAccount.get(flow.account) ?? 0n) + flow.amount);
  }
  for (const amount of byAccount.values()) if (amount >= need) return true;
  return false;
}

function toView(book: Book): OrderView {
  const live = book.live;
  return {
    id: live.id,
    state: live.state,
    parties: live.parties,
    order: live.order,
    orderTime: live.orderTime,
    acceptTime: live.acceptTime,
    lockTime: live.lockTime,
    paidTime: live.paidTime,
    settleStarted: live.settleStarted,
    offerBy: live.offerBy,
    settleSecs: live.settleSecs,
    fundsSettled: live.terminal && (live.state === 'done' || live.state === 'settled' || live.state === 'ruled' || live.state === 'nopay_dispute' || live.state === 'nopay_refund'),
    terminal: live.terminal,
    userBond: inbound(book, live.parties.user, BTS_ASSET, () => true).toString(),
    merchantBond: inbound(book, live.parties.merchant, BTS_ASSET, () => true).toString(),
    coinIn: inbound(book, live.parties.coinSeller, USD_ASSET, () => true).toString(),
    userBondOut: outbound(book, live.parties.user, BTS_ASSET).toString(),
    credits: creditsOf(book),
    stray: book.stray,
    payouts: payoutsOf(book),
    settleFeeFrom: live.settleFeeFrom,
    settleFeeAmount: live.settleFeeAmount,
    usdTo: live.usdTo,
    rulingArbiter: live.rulingArbiter,
    foundation: book.foundation,
    blockNum: live.blockNum,
    trxInBlock: live.trxInBlock,
    opInTrx: live.opInTrx,
    ended: live.ended,
    endedTime: live.endedTime,
    disputeTime: live.disputeTime,
    resolvedTime: live.resolvedTime,
    resolvedWinner: live.resolvedWinner,
    resolvedReason: live.resolvedReason,
    acceptSecs: live.acceptSecs,
    transferSecs: live.transferSecs,
    paySecs: live.paySecs,
    releaseSecs: live.releaseSecs,
    ignored: book.ignored,
  };
}

function asRecord(op: ChainOp, ctx: ComputeContext): { record: P2pRecord } | { error: string } | null {
  if (op.op.type !== 'custom') return null;
  const decoded = decodeRecord(op.op.data, { foundation: ctx.foundation, arbiters: ctx.arbiters, limits: ctx.limits });
  if (decoded.ok) return { record: decoded.record };
  if (decoded.errors.some((item) => item.path === 'v')) return { error: 'bad_version' };
  if (decoded.errors.some((item) => item.path === 't')) return { error: 'bad_type' };
  return { error: 'bad_record' };
}

function parseAmount(amount: string): bigint | null {
  if (!/^(0|[1-9]\d*)$/.test(amount)) return null;
  return BigInt(amount);
}

export function orderWasTaken(ops: readonly ChainOp[], ctx: ComputeContext, orderId: string): boolean {
  const result = analyze(ops, ctx);
  if (result.orders.some((order) => order.id === orderId)) return false;
  return result.ignored.some((item) => item.reason === 'escrow_taken' && ops.some((op) => op.trxId === orderId && opKey(op) === item.key));
}

export type { OrderState };
