/**
 * 读取某个账户参与的订单：先取 custom_operation，再取相关托管账户的转账，交给状态机。
 * 只读，不签名。
 */
import type { P2pConfig } from './config';
import { p2pConfig } from './config';
import type { ChainOp } from './events';
import { type AuthorityView, parseEscrowPool, platformStillControls, transfersOf, updatesOf, ESCROW_CATALOG, type AuthorityUpdate, type ParsedTransfer } from './flow';
import { BOND_SETTLED_STATES } from './events';
import { analyze, type ComputeContext, type OrderView } from './machine';
import { ACCOUNT_RE, BTS_ASSET, USD_ASSET } from './protocol';
import { chainOpFromRaw, chainTime, customOpsFromNodeHistory, esSearchUrl, loadAccounts, monthIndexes, nodeCall, parseEsHit, rpc, type FetchLike, type NodeHistoryItem, type Snapshot } from './reader';

/**
 * 用快照里的全部 custom 事件还原订单，再补上托管账户的转账。
 * 下单事件只出现在下单用户的账户历史里，接受事件只出现在商家的账户历史里，
 * 所以不能只查其中一方。不把当前广告表传给状态机，避免广告后来被修改后把旧订单丢掉。
 * ES 没有扫到事件时返回空数组，调用方再退回账户历史。
 */
export async function ordersFromSnapshot(snap: Pick<Snapshot, 'customOps'> & { ads?: { ref: string; ad: import('./protocol').AdRecord }[] }, ctx: ComputeContext, config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date()): Promise<OrderView[]> {
  if (!snap.customOps.length) return [];
  const transfers = await loadEscrowTransfers(config, escrowsOf(snap.customOps), fetchFn, now);
  const foundationAds = snap.ads?.length ? new Map(snap.ads.map((row) => [row.ref, row.ad])) : undefined;
  const orders = analyze([...snap.customOps, ...transfers.ops], { ...withoutAds(ctx), ...(foundationAds ? { foundationAds } : {}) }).orders;
  if (!transfers.gaps.size) return orders;
  return orders.map((order) => transfers.gaps.has(order.order.escrow) ? { ...order, transferGap: true } : order);
}

export function escrowsOf(ops: readonly ChainOp[]): string[] {
  const ids = new Set<string>();
  for (const op of ops) {
    if (op.op.type !== 'custom' || !op.op.data || typeof op.op.data !== 'object') continue;
    const data = op.op.data as { t?: unknown; escrow?: unknown };
    if (data.t === 'order' && typeof data.escrow === 'string') ids.add(data.escrow);
  }
  return [...ids];
}

export interface LoadedOrders {
  orders: OrderView[];
  /** 有账户的自定义记录没读全。只写在这些账户上的订单可能不在 orders 里。 */
  partyGap: boolean;
}

export async function loadOrdersFor(accounts: readonly string[], ctx: ComputeContext, config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date()): Promise<LoadedOrders> {
  const ids = [...new Set(accounts.filter(Boolean))];
  const custom: ChainOp[] = [];
  const seen = new Set<string>();
  const failed = new Set<string>();
  const pull = async (account: string) => {
    if (seen.has(account)) return;
    seen.add(account);
    try {
      custom.push(...await loadCustom(config, account, fetchFn));
    } catch {
      failed.add(account);
    }
  };
  await Promise.all(ids.map((account) => pull(account)));
  if (ids.length && ids.every((account) => failed.has(account))) throw new Error('history failed');
  await Promise.all(counterpartiesOf(custom).map((account) => pull(account)));
  const transfers = await loadEscrowTransfers(config, escrowsOf(custom), fetchFn, now);
  const wanted = new Set(ids);
  const orders = analyze([...custom, ...transfers.ops], withoutAds(ctx)).orders.filter((order) => wanted.has(order.parties.user) || wanted.has(order.parties.merchant)).map((order) => {
    const gap = transfers.gaps.has(order.order.escrow) || orderPartiesFailed(order, failed);
    return gap ? { ...order, transferGap: true } : order;
  });
  return { orders, partyGap: failed.size > 0 };
}

/** 自定义记录失败会影响这笔订单的状态：用户、商家、卖家或广告账户没读到，都要标出来。 */
function orderPartiesFailed(order: OrderView, failed: ReadonlySet<string>): boolean {
  const ad = order.order.ad.split('/')[0] ?? '';
  return failed.has(order.parties.user) || failed.has(order.parties.merchant) || failed.has(order.parties.coinSeller) || failed.has(order.parties.coinBuyer) || failed.has(order.order.seller) || (ad !== '' && failed.has(ad));
}

/**
 * 快照里已有记录就用快照。ES 失败、快照是空的，就改向节点读。
 * ES 成功而且确实没有记录，才是空。
 */
export function snapshotOrderRead(snap: { customOps: readonly unknown[]; esError?: string }): 'ready' | 'empty' | 'node' {
  if (snap.customOps.length) return 'ready';
  if (snap.esError) return 'node';
  return 'empty';
}

/** 节点读完且没有缺口，才采用。失败或不完整都不能当成没有订单。 */
export function nodeDeskOrders(result: { ok: false } | { ok: true; partyGap: boolean; orders: readonly unknown[] }): 'failed' | 'empty' | 'ready' {
  if (!result.ok || result.partyGap) return 'failed';
  if (!result.orders.length) return 'empty';
  return 'ready';
}

export async function ordersForDesk(snap: Pick<Snapshot, 'customOps' | 'esError'> & { ads?: { ref: string; ad: import('./protocol').AdRecord }[] }, ctx: ComputeContext, account: string, config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date()): Promise<{ orders: OrderView[]; failed: boolean }> {
  const plan = snapshotOrderRead(snap);
  if (plan === 'empty') return { orders: [], failed: false };
  if (plan === 'ready') return { orders: await ordersFromSnapshot(snap, ctx, config, fetchFn, now), failed: false };
  try {
    const loaded = await loadAllOrders(account, ctx, config, fetchFn, now);
    if (nodeDeskOrders({ ok: true, partyGap: loaded.partyGap, orders: loaded.orders }) === 'failed') return { orders: [], failed: true };
    return { orders: loaded.orders, failed: false };
  } catch {
    return { orders: [], failed: true };
  }
}

/**
 * 存档账户和登记账户不是订单当事方。从引用它们的托管账户出发，再读转账对方的自定义记录。
 * 不按登录账户筛选订单。任一页历史失败或不完整就抛出。
 */
export async function loadAllOrders(account: string, ctx: ComputeContext, config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date()): Promise<LoadedOrders> {
  const api = config.apiUrls[0];
  if (!api || !ACCOUNT_RE.test(account)) throw new Error('history failed');
  const refs = await accountReferences(api, account, fetchFn);
  const transfers: ChainOp[] = [];
  const parties = new Set<string>();
  for (const escrow of refs) {
    const ops = await loadTransfers(config, escrow, fetchFn, now);
    transfers.push(...ops);
    for (const op of ops) {
      if (op.op.type !== 'transfer') continue;
      if (op.op.from !== escrow && ACCOUNT_RE.test(op.op.from)) parties.add(op.op.from);
      if (op.op.to !== escrow && ACCOUNT_RE.test(op.op.to)) parties.add(op.op.to);
    }
  }
  const custom: ChainOp[] = [];
  const seen = new Set<string>();
  const pull = async (id: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    custom.push(...await loadCustom(config, id, fetchFn));
  };
  for (const id of [...parties, ...refs]) await pull(id);
  for (const id of counterpartiesOf(custom)) await pull(id);
  return { orders: analyze([...custom, ...transfers], withoutAds(ctx)).orders, partyGap: false };
}

async function accountReferences(api: string, account: string, fetchFn: FetchLike): Promise<string[]> {
  const rows = await rpc(api, 'database', 'get_account_references', [account], fetchFn);
  if (!Array.isArray(rows)) throw new Error('history failed');
  return rows.filter((id): id is string => typeof id === 'string' && ACCOUNT_RE.test(id));
}

/** 下单记录里的对方账户。节点历史里一方看不到另一方签的事件，所以要再读这些账户。 */
export function counterpartiesOf(ops: readonly ChainOp[]): string[] {
  const ids = new Set<string>();
  for (const op of ops) {
    if (op.op.type !== 'custom' || !op.op.data || typeof op.op.data !== 'object') continue;
    const data = op.op.data as { t?: unknown; seller?: unknown; ad?: unknown };
    if (data.t !== 'order') continue;
    if (typeof data.seller === 'string') ids.add(data.seller);
    if (typeof data.ad === 'string') {
      const account = data.ad.split('/')[0] ?? '';
      if (account) ids.add(account);
    }
  }
  return [...ids];
}

export interface EscrowProposal {
  id: string;
  expiration: string;
  transfers: ParsedTransfer[];
  updates: AuthorityUpdate[];
  operations: unknown[];
  approved: string[];
}

export async function loadAccountTransfers(account: string, fetchFn: FetchLike = fetch): Promise<ChainOp[]> {
  return loadTransfers(p2pConfig, account, fetchFn, new Date());
}

export async function loadHeadBlock(apiUrl: string, fetchFn: FetchLike = fetch): Promise<{ block: number; time: number } | null> {
  const head = await nodeCall(apiUrl, 'database', 'get_dynamic_global_properties', [], fetchFn) as { head_block_number?: number; time?: string };
  const time = chainTime(head?.time);
  if (!head?.head_block_number || time == null) return null;
  return { block: Number(head.head_block_number), time };
}

export async function loadEscrowProposals(apiUrl: string, escrow: string, fetchFn: FetchLike = fetch): Promise<EscrowProposal[]> {
  const rows = await nodeCall(apiUrl, 'database', 'get_proposed_transactions', [escrow], fetchFn) as {
    id?: string;
    expiration_time?: string;
    proposed_transaction?: { operations?: unknown[] };
    available_active_approvals?: string[];
  }[];
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    if (!row?.id || !/^1\.10\.\d+$/.test(row.id)) return [];
    return [{
      id: row.id,
      expiration: row.expiration_time ?? '',
      transfers: transfersOf(row.proposed_transaction?.operations ?? []),
      updates: updatesOf(row.proposed_transaction?.operations ?? []),
      operations: row.proposed_transaction?.operations ?? [],
      approved: row.available_active_approvals ?? [],
    }];
  });
}

export async function lookupAccountNames(apiUrl: string, names: readonly string[], fetchFn: FetchLike = fetch): Promise<(string | null)[]> {
  if (!names.length) return [];
  const rows = await nodeCall(apiUrl, 'database', 'lookup_account_names', [names], fetchFn) as ({ id?: string } | null)[] | null;
  return names.map((_, index) => {
    const id = rows?.[index]?.id;
    return typeof id === 'string' && ACCOUNT_RE.test(id) ? id : null;
  });
}

export const ESCROW_COOLDOWN_SECS = 10 * 60;

export async function loadEscrowCatalog(registrar: string, apiUrl: string, fetchFn: FetchLike = fetch): Promise<string[]> {
  const ids: string[] = [];
  let start: string | null = null;
  for (let page = 0; page < 50; page++) {
    const rows = await nodeCall(apiUrl, 'custom_operations', 'get_storage_info', [registrar, ESCROW_CATALOG, null, 100, start], fetchFn) as { id?: string; key?: string; value?: unknown }[];
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      if (row?.id && row.id === start) continue;
      ids.push(...parseEscrowPool(row?.value, row?.key));
    }
    if (rows.length < 100) break;
    const last = rows[rows.length - 1]?.id;
    if (!last) break;
    start = nextStorageId(last);
  }
  return [...new Set(ids)];
}

export function nextStorageId(id: string): string {
  const parts = id.split('.');
  return `${parts[0]}.${parts[1]}.${BigInt(parts[2] ?? '0') + 1n}`;
}

export async function pickEscrow(registrar: string | null, apiUrl: string, orders: readonly OrderView[], fetchFn: FetchLike = fetch, now = Math.floor(Date.now() / 1000), random: () => number = Math.random, exclude?: ReadonlySet<string>): Promise<{ id: string; controlled: boolean } | null> {
  if (!registrar) return null;
  const blocked = blockedEscrows(orders, now);
  const free = (await loadEscrowCatalog(registrar, apiUrl, fetchFn)).filter((id) => !blocked.has(id) && !exclude?.has(id));
  if (!free.length) return null;
  const accounts = await loadAccounts(apiUrl, free, fetchFn);
  const ready = free.filter((id) => {
    const account = accounts.get(id);
    return platformStillControls(account?.owner as AuthorityView | undefined, registrar) && platformStillControls(account?.active as AuthorityView | undefined, registrar);
  });
  if (!ready.length) return null;
  const index = Math.min(ready.length - 1, Math.floor(random() * ready.length));
  return { id: ready[index]!, controlled: true };
}

/** 和状态机同一套：订单已结束且保证金已按结果处理完，就不再占用。最近 10 分钟被引用过的也不选。 */
export function escrowReusable(order: OrderView): boolean {
  if (!order.terminal) return false;
  if ((BOND_SETTLED_STATES as readonly string[]).includes(order.state)) return true;
  if (BigInt(order.userBond || '0') > BigInt(order.userBondOut || '0')) return false;
  const merchantOut = (order.payouts ?? []).reduce((sum, row) => sum + (row.to === order.parties.merchant && row.asset === BTS_ASSET ? BigInt(row.amount) : 0n), 0n);
  return BigInt(order.merchantBond || '0') <= merchantOut;
}

export function blockedEscrows(orders: readonly OrderView[], now: number): Set<string> {
  const blocked = new Set<string>();
  for (const order of orders) {
    const id = order.order.escrow;
    if (!escrowReusable(order)) blocked.add(id);
    if (now - order.orderTime < ESCROW_COOLDOWN_SECS) blocked.add(id);
  }
  return blocked;
}

export interface LiveBond {
  id: string;
  user: string;
  bond: string;
  blockNum?: number;
  trxInBlock?: number;
  registrar?: string | null;
}

/**
 * 还有未结束订单时，不退这笔订单自己的保证金，只退其他人转入的净额。
 * 没有未结束订单时，退全部净额。订单读取失败时不要退，避免把进行中的保证金退掉。
 */
export function refundsForHeld(orders: readonly { order: { escrow: string; bond: string }; parties: { user: string }; id: string; terminal: boolean; blockNum?: number; trxInBlock?: number }[] | null, ops: readonly ChainOp[], escrow: string, registrar: string | null): { ok: true; rows: { from: string; asset: string; amount: string }[] } | { ok: false } {
  if (!orders) return { ok: false };
  const live = orders.find((order) => order.order.escrow === escrow && !order.terminal);
  return { ok: true, rows: refundsForEscrow(ops, escrow, live ? { id: live.id, user: live.parties.user, bond: live.order.bond, blockNum: live.blockNum, trxInBlock: live.trxInBlock, registrar } : null, registrar) };
}

export function refundsForEscrow(ops: readonly ChainOp[], escrow: string, live: LiveBond | null, registrar: string | null = null): { from: string; asset: string; amount: string }[] {
  if (!live) return netStranded(ops, escrow, registrar);
  const net = new Map<string, bigint>();
  for (const op of ops) {
    if (op.op.type !== 'transfer') continue;
    const inbound = op.op.to === escrow;
    const outbound = op.op.from === escrow;
    if (!inbound && !outbound) continue;
    if (inbound && live.registrar && op.op.from === live.registrar) continue;
    if (isLiveBond(op, escrow, live)) continue;
    const account = inbound ? op.op.from : op.op.to;
    const key = `${account}\n${op.op.asset}`;
    net.set(key, (net.get(key) ?? 0n) + (inbound ? BigInt(op.op.amount) : -BigInt(op.op.amount)));
  }
  return [...net.entries()].flatMap(([key, amount]) => {
    if (amount <= 0n) return [];
    const [from, asset] = key.split('\n') as [string, string];
    if (from === escrow) return [];
    return [{ from, asset, amount: amount.toString() }];
  });
}

function isLiveBond(op: ChainOp, escrow: string, live: LiveBond): boolean {
  if (op.op.type !== 'transfer' || op.op.to !== escrow) return false;
  if (op.op.from !== live.user || op.op.asset !== BTS_ASSET || op.op.amount !== live.bond) return false;
  if (op.trxId && op.trxId === live.id) return true;
  const fromId = /^b(\d+)\.(\d+)$/.exec(live.id);
  const blockNum = live.blockNum ?? (fromId ? Number(fromId[1]) : undefined);
  const trxInBlock = live.trxInBlock ?? (fromId ? Number(fromId[2]) : undefined);
  return blockNum != null && trxInBlock != null && op.blockNum === blockNum && op.trxInBlock === trxInBlock;
}

export interface ArchiveRow { to: string; amount: string; asset: string; kind: 'refund' | 'reserve' }
export interface ArchiveShort { to: string; amount: string; asset: string }

/**
 * 第三方净额里，还在当前余额中的才列为可退。已经不在账户里的单独标出，不拿去减剩余储备。
 * 已结算订单双方在订单期间的保证金和交易币进出不算第三方退回。扣减按链上顺序从旧到新，订单结束后的转入仍按原路退。
 * 剩余储备按扣掉实际可退的 BTS 之后的余额，再留出一笔转账费。存档账户会先垫付各笔链上费用，所以退回的费用不从余额里扣。
 * 结果不大于 0 时不列出收回。BTS 余额读不到时整份不列出。
 */
export function archiveLedger(input: {
  ops: readonly ChainOp[];
  escrow: string;
  registrar: string | null;
  archive: string;
  balance: string | null;
  transferFee: string | null;
  balances?: readonly { asset: string; amount: string }[];
  orders?: readonly OrderView[];
}): { ok: true; rows: ArchiveRow[]; short: ArchiveShort[] } | { ok: false } {
  if (input.balance == null || !/^(0|[1-9]\d*)$/.test(input.balance)) return { ok: false };
  const candidates = archiveNets(input.ops, input.escrow, input.registrar, input.orders).filter((row) => row.from !== input.archive);
  const rows: ArchiveRow[] = [];
  const short: ArchiveShort[] = [];
  const left = new Map<string, bigint>([[BTS_ASSET, BigInt(input.balance)]]);
  for (const row of input.balances ?? []) {
    if (row.asset === BTS_ASSET || !/^(0|[1-9]\d*)$/.test(row.amount)) continue;
    left.set(row.asset, BigInt(row.amount));
  }
  for (const row of candidates) {
    const amount = BigInt(row.amount);
    const have = left.get(row.asset) ?? 0n;
    if (amount <= have) {
      left.set(row.asset, have - amount);
      rows.push({ to: row.from, amount: row.amount, asset: row.asset, kind: 'refund' });
    } else short.push({ to: row.from, amount: row.amount, asset: row.asset });
  }
  if (input.transferFee != null && /^[1-9]\d*$/.test(input.transferFee)) {
    const sweep = (left.get(BTS_ASSET) ?? 0n) - BigInt(input.transferFee);
    if (sweep > 0n) rows.push({ to: input.archive, amount: sweep.toString(), asset: BTS_ASSET, kind: 'reserve' });
  }
  return { ok: true, rows, short };
}

/** 签名前再对一遍：每一项资产的转出合计不超过当前余额。费用由签名账户垫付，不计入这里。 */
export function archiveSignShort(rows: readonly { amount: string; asset: string }[], balances: readonly { asset_id: string; amount: string }[] | null): 'short' | 'unknown' | null {
  if (!balances) return 'unknown';
  const need = new Map<string, bigint>();
  for (const row of rows) {
    if (!/^(0|[1-9]\d*)$/.test(row.amount)) return 'unknown';
    need.set(row.asset, (need.get(row.asset) ?? 0n) + BigInt(row.amount));
  }
  for (const [asset, amount] of need) {
    const have = balances.find((row) => row.asset_id === asset)?.amount ?? '0';
    if (!/^(0|[1-9]\d*)$/.test(have) || BigInt(have) < amount) return 'short';
  }
  return null;
}

interface SkipWindow { order: OrderView; skipIn: Map<string, bigint>; skipOut: Map<string, bigint> }

function archiveNets(ops: readonly ChainOp[], escrow: string, registrar: string | null, orders: readonly OrderView[] | undefined): { from: string; asset: string; amount: string }[] {
  const windows: SkipWindow[] = [];
  for (const order of orders ?? []) {
    if (order.order.escrow !== escrow || !escrowReusable(order)) continue;
    const skipIn = new Map<string, bigint>();
    const skipOut = new Map<string, bigint>();
    const bond = /^(0|[1-9]\d*)$/.test(order.order.bond) ? BigInt(order.order.bond) : 0n;
    addSkip(skipIn, order.parties.user, BTS_ASSET, minBig(BigInt(order.userBond || '0'), bond));
    addSkip(skipOut, order.parties.user, BTS_ASSET, minBig(BigInt(order.userBondOut || '0'), bond));
    const merchantOut = (order.payouts ?? []).reduce((sum, row) => sum + (row.to === order.parties.merchant && row.asset === BTS_ASSET ? BigInt(row.amount) : 0n), 0n);
    addSkip(skipIn, order.parties.merchant, BTS_ASSET, minBig(BigInt(order.merchantBond || '0'), bond));
    addSkip(skipOut, order.parties.merchant, BTS_ASSET, minBig(merchantOut, bond));
    const usdCap = /^(0|[1-9]\d*)$/.test(order.order.amount.amount) ? BigInt(order.order.amount.amount) : 0n;
    const coinIn = minBig(BigInt(order.coinIn || '0'), usdCap);
    addSkip(skipIn, order.parties.coinSeller, USD_ASSET, coinIn);
    for (const row of order.payouts ?? []) {
      if (row.asset !== USD_ASSET || !/^(0|[1-9]\d*)$/.test(row.amount)) continue;
      if (row.to !== order.parties.coinBuyer && row.to !== order.parties.coinSeller) continue;
      addSkip(skipOut, row.to, USD_ASSET, minBig(BigInt(row.amount), usdCap));
    }
    windows.push({ order, skipIn, skipOut });
  }
  const nextStart = nextOrderStart(orders);
  const net = new Map<string, bigint>();
  const sorted = [...ops].sort((a, b) => a.blockNum - b.blockNum || a.trxInBlock - b.trxInBlock || a.opInTrx - b.opInTrx);
  for (const op of sorted) {
    if (op.op.type !== 'transfer') continue;
    if (registrar && op.op.to === escrow && op.op.from === registrar) continue;
    if (op.op.to === escrow) addCounted(net, op.op.from, op.op.asset, BigInt(op.op.amount), windows, op, 1n, nextStart);
    if (op.op.from === escrow) addCounted(net, op.op.to, op.op.asset, BigInt(op.op.amount), windows, op, -1n, nextStart);
  }
  return [...net.entries()].flatMap(([key, amount]) => {
    if (amount <= 0n) return [];
    const [from, asset] = key.split('\n') as [string, string];
    if (from === escrow) return [];
    return [{ from, asset, amount: amount.toString() }];
  });
}

function addSkip(map: Map<string, bigint>, account: string, asset: string, amount: bigint) {
  if (amount <= 0n) return;
  const key = `${account}\n${asset}`;
  map.set(key, (map.get(key) ?? 0n) + amount);
}

function orderStart(order: OrderView): { blockNum: number; trxInBlock: number; opInTrx: number } | null {
  if (order.blockNum == null || order.trxInBlock == null) return null;
  return { blockNum: order.blockNum, trxInBlock: order.trxInBlock, opInTrx: order.opInTrx ?? 0 };
}

function posCmp(a: { blockNum: number; trxInBlock: number; opInTrx: number }, b: { blockNum: number; trxInBlock: number; opInTrx: number }): number {
  return a.blockNum - b.blockNum || a.trxInBlock - b.trxInBlock || a.opInTrx - b.opInTrx;
}

/** 同一托管账户上，按链上位置排在后面的下一笔订单。 */
function nextOrderStart(orders: readonly OrderView[] | undefined): Map<string, { blockNum: number; trxInBlock: number; opInTrx: number }> {
  const groups = new Map<string, OrderView[]>();
  for (const order of orders ?? []) {
    if (!orderStart(order)) continue;
    const rows = groups.get(order.order.escrow) ?? [];
    rows.push(order);
    groups.set(order.order.escrow, rows);
  }
  const out = new Map<string, { blockNum: number; trxInBlock: number; opInTrx: number }>();
  for (const rows of groups.values()) {
    rows.sort((a, b) => posCmp(orderStart(a)!, orderStart(b)!));
    for (let index = 0; index < rows.length - 1; index += 1) {
      const next = orderStart(rows[index + 1]!);
      if (next) out.set(rows[index]!.id, next);
    }
  }
  return out;
}

/**
 * 下单操作之前的转账不算这笔订单。
 * 截止时刻只限制转入托管的转账。托管转出的退回和结算仍归这笔订单，直到下一笔订单开始或终态位置。
 * 没有任何结束边界时，不把之后的转入算进这笔订单。
 */
function inOrder(op: ChainOp, order: OrderView, nextStart: { blockNum: number; trxInBlock: number; opInTrx: number } | undefined, inbound: boolean): boolean {
  const here = { blockNum: op.blockNum, trxInBlock: op.trxInBlock, opInTrx: op.opInTrx };
  const start = orderStart(order);
  if (start && posCmp(here, start) < 0) return false;
  const before = order.endedBefore ?? nextStart;
  if (!order.ended && !before && order.endedTime == null) return false;
  if (order.ended && posCmp(here, order.ended) > 0) return false;
  if (before && posCmp(here, before) >= 0) return false;
  if (inbound && order.endedTime != null && op.blockTime > order.endedTime) return false;
  return true;
}

function addCounted(net: Map<string, bigint>, account: string, asset: string, amount: bigint, windows: readonly SkipWindow[], op: ChainOp, sign: 1n | -1n, nextStart: Map<string, { blockNum: number; trxInBlock: number; opInTrx: number }>) {
  const key = `${account}\n${asset}`;
  let remain = amount;
  for (const window of windows) {
    if (remain <= 0n || !inOrder(op, window.order, nextStart.get(window.order.id), sign > 0n)) continue;
    const skip = sign > 0n ? window.skipIn : window.skipOut;
    const budget = skip.get(key) ?? 0n;
    const used = budget < remain ? budget : remain;
    if (used > 0n) skip.set(key, budget - used);
    remain -= used;
  }
  if (remain > 0n) net.set(key, (net.get(key) ?? 0n) + sign * remain);
}

function minBig(left: bigint, right: bigint): bigint {
  return left < right ? left : right;
}

export function netStranded(ops: readonly ChainOp[], escrow: string, registrar: string | null = null): { from: string; asset: string; amount: string }[] {
  const net = new Map<string, bigint>();
  for (const op of ops) {
    if (op.op.type !== 'transfer') continue;
    if (registrar && op.op.to === escrow && op.op.from === registrar) continue;
    const key = `${op.op.from}\n${op.op.asset}`;
    const back = `${op.op.to}\n${op.op.asset}`;
    if (op.op.to === escrow) net.set(key, (net.get(key) ?? 0n) + BigInt(op.op.amount));
    if (op.op.from === escrow) net.set(back, (net.get(back) ?? 0n) - BigInt(op.op.amount));
  }
  return [...net.entries()].flatMap(([key, amount]) => {
    if (amount <= 0n) return [];
    const [from, asset] = key.split('\n') as [string, string];
    if (from === escrow) return [];
    return [{ from, asset, amount: amount.toString() }];
  });
}

export function feeFromGlobal(props: unknown, opIndex: number): string | null {
  if (!props || typeof props !== 'object') return null;
  const fees = (props as { parameters?: { current_fees?: { scale?: unknown; parameters?: unknown } } }).parameters?.current_fees;
  if (!fees || !Array.isArray(fees.parameters)) return null;
  const scale = Number(fees.scale ?? 10000);
  if (!Number.isFinite(scale) || scale < 0) return null;
  for (const item of fees.parameters) {
    if (!Array.isArray(item) || item[0] !== opIndex || !item[1] || typeof item[1] !== 'object') continue;
    const body = item[1] as { fee?: unknown; basic_fee?: unknown };
    const raw = Number(body.fee ?? body.basic_fee);
    if (!Number.isFinite(raw) || raw < 0) return null;
    return String(Math.ceil((raw * scale) / 10000));
  }
  return null;
}

export async function loadOperationFee(apiUrl: string, opIndex: number, fetchFn: FetchLike = fetch): Promise<string | null> {
  const props = await nodeCall(apiUrl, 'database', 'get_global_properties', [], fetchFn);
  return feeFromGlobal(props, opIndex);
}

async function loadEscrowTransfers(config: P2pConfig, escrows: readonly string[], fetchFn: FetchLike, now: Date): Promise<{ ops: ChainOp[]; gaps: Set<string> }> {
  const ops: ChainOp[] = [];
  const gaps = new Set<string>();
  await Promise.all(escrows.map(async (escrow) => {
    try {
      ops.push(...await loadTransfers(config, escrow, fetchFn, now));
    } catch {
      gaps.add(escrow);
    }
  }));
  return { ops, gaps };
}

async function loadCustom(config: P2pConfig, account: string, fetchFn: FetchLike): Promise<ChainOp[]> {
  try {
    const found = await esSearch(config.esUrl, account, 35, monthIndexes(new Date(), config.esLookbackMonths), fetchFn);
    if (!found.complete) throw new Error('incomplete history');
    return found.hits.flatMap((hit) => {
      const raw = parseEsHit(hit);
      return raw ? [chainOpFromRaw(raw)] : [];
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'incomplete history') throw error;
    const api = config.apiUrls[0];
    if (!api) throw new Error('history failed');
    const rows = await readPagedHistory((start) => rpc(api, 'history', 'get_account_history_operations', [account, 35, start, '1.11.0', HISTORY_PAGE_SIZE], fetchFn), NODE_HISTORY_MAX_PAGES);
    return customOpsFromNodeHistory(rows as NodeHistoryItem[], (apiName, method, params) => rpc(api, apiName, method, params, fetchFn));
  }
}

export const HISTORY_PAGE_SIZE = 100;
export const HISTORY_MAX_PAGES = 5;
/** 节点历史一直翻到不满页。超过这么多满页仍没有结束，就当作没读全。 */
export const NODE_HISTORY_MAX_PAGES = 50;

/** 最后一页不满，才说明后面没有了。满页时历史可能被截断。 */
export function historyPageComplete(lastPageSize: number, pageSize = HISTORY_PAGE_SIZE): boolean {
  return lastPageSize >= 0 && lastPageSize < pageSize;
}

/**
 * ES 满页就继续。第 5 页也满时再请求一页：下一页为空或不满，说明正好到头；下一页仍满，才是不完整。
 * pageIndex 从 0 起。
 */
export function esReadDecision(pageIndex: number, hitCount: number, maxPages = HISTORY_MAX_PAGES): 'done' | 'continue' | 'truncated' {
  if (historyPageComplete(hitCount)) return 'done';
  if (pageIndex >= maxPages) return 'truncated';
  return 'continue';
}

/** 下一页从这条历史的前一个序号开始。1.11.0 表示最新，不能当作更早的游标。 */
export function historyStartBefore(id: string): string | null {
  const match = /^1\.11\.(\d+)$/.exec(id);
  if (!match) return null;
  const n = BigInt(match[1] ?? '0');
  if (n <= 1n) return null;
  return `1.11.${n - 1n}`;
}

/** 节点历史按页读到不满页。满页却没有更早的序号，或超过页数上限，都是没读全。 */
export async function readPagedHistory(readPage: (start: string) => Promise<unknown>, maxFullPages = NODE_HISTORY_MAX_PAGES): Promise<unknown[]> {
  const out: unknown[] = [];
  let start = '1.11.0';
  for (let page = 0; page < maxFullPages + 1; page++) {
    const list = nodeHistoryList(await readPage(start));
    out.push(...list);
    if (historyPageComplete(list.length)) return out;
    const lastId = (list[list.length - 1] as { id?: unknown } | undefined)?.id;
    const next = typeof lastId === 'string' ? historyStartBefore(lastId) : null;
    if (!next || page === maxFullPages) throw new Error('incomplete history');
    start = next;
  }
  throw new Error('incomplete history');
}

/** 成功的空数组是确实没有记录。null、缺 account_history 或不是数组，都是读取失败。 */
export function nodeHistoryList(rows: unknown): unknown[] {
  if (Array.isArray(rows)) return rows;
  if (rows && typeof rows === 'object' && 'account_history' in rows) {
    const history = (rows as { account_history?: unknown }).account_history;
    if (Array.isArray(history)) return history;
  }
  throw new Error('history failed');
}

async function loadTransfers(config: P2pConfig, account: string, fetchFn: FetchLike, now: Date): Promise<ChainOp[]> {
  try {
    const found = await esSearch(config.esUrl, account, 0, monthIndexes(now, config.esLookbackMonths), fetchFn);
    if (!found.complete) throw new Error('incomplete history');
    return found.hits.flatMap((hit) => {
      const op = transferOp(hit);
      return op ? [op] : [];
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'incomplete history') throw error;
    const api = config.apiUrls[0];
    if (!api) throw new Error('history failed');
    const rows = await readPagedHistory((start) => rpc(api, 'history', 'get_account_history_operations', [account, 0, start, '1.11.0', HISTORY_PAGE_SIZE], fetchFn), NODE_HISTORY_MAX_PAGES);
    return rows.flatMap((item) => {
      const row = item as NodeHistoryItem;
      const body = row.op?.[1] as { from?: string; to?: string; amount?: { amount?: string | number; asset_id?: string } } | undefined;
      if (!body?.from || !body.to || !body.amount?.asset_id) return [];
      return [{ blockNum: row.block_num, trxInBlock: row.trx_in_block, opInTrx: row.op_in_trx, blockTime: chainTime(row.block_time) ?? 0, op: { type: 'transfer' as const, from: body.from, to: body.to, amount: String(body.amount.amount ?? '0'), asset: body.amount.asset_id } }];
    });
  }
}

async function esSearch(esUrl: string, account: string, opType: number, indexes: readonly string[], fetchFn: FetchLike): Promise<{ hits: Parameters<typeof parseEsHit>[0][]; complete: boolean }> {
  const out: Parameters<typeof parseEsHit>[0][] = [];
  let searchAfter: unknown[] | undefined;
  let complete = true;
  for (let page = 0; page < HISTORY_MAX_PAGES + 1; page++) {
    const body: Record<string, unknown> = {
      size: HISTORY_PAGE_SIZE, track_total_hits: false, timeout: '8s', sort: [{ operation_id_num: 'desc' }],
      query: { bool: { filter: [{ term: { 'account_history.account.keyword': account } }, { term: { operation_type: opType } }] } },
      _source: ['operation_history.op', 'operation_history.trx_in_block', 'operation_history.op_in_trx', 'operation_history.is_virtual', 'operation_history.virtual_op', 'block_data'],
    };
    if (searchAfter) body.search_after = searchAfter;
    const json = await postEsSearch(esUrl, indexes, body, fetchFn);
    const hits = json.hits?.hits ?? [];
    for (const hit of hits) if (hit._source) out.push(hit._source);
    const decision = esReadDecision(page, hits.length);
    if (decision === 'done') { complete = true; break; }
    complete = false;
    if (decision === 'truncated') break;
    searchAfter = hits[hits.length - 1]?.sort;
    if (!searchAfter) break;
  }
  return { hits: out, complete };
}

async function postEsSearch(esUrl: string, indexes: readonly string[], body: Record<string, unknown>, fetchFn: FetchLike): Promise<{ hits?: { hits?: { sort?: unknown[]; _source?: Parameters<typeof parseEsHit>[0] }[] } }> {
  const attempt = async (url: string) => {
    const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`ES HTTP ${res.status}`);
    return await res.json() as { hits?: { hits?: { sort?: unknown[]; _source?: Parameters<typeof parseEsHit>[0] }[] } };
  };
  try {
    return await attempt(esSearchUrl(esUrl, indexes, true));
  } catch (error) {
    if (indexes.length <= 1) {
      if (error instanceof Error && /ES HTTP 404/.test(error.message)) return { hits: { hits: [] } };
      throw error;
    }
    const pages = await Promise.all(indexes.map(async (index) => {
      try {
        return await attempt(esSearchUrl(esUrl, [index], true));
      } catch (inner) {
        if (inner instanceof Error && /ES HTTP 404/.test(inner.message)) return { hits: { hits: [] } };
        throw inner;
      }
    }));
    return { hits: { hits: pages.flatMap((page) => page.hits?.hits ?? []) } };
  }
}

function withoutAds(ctx: ComputeContext): ComputeContext {
  return { now: ctx.now, platform: ctx.platform, foundation: ctx.foundation, arbiters: ctx.arbiters, ratingPublisher: ctx.ratingPublisher, limits: ctx.limits };
}

function transferOp(source: Parameters<typeof parseEsHit>[0]): ChainOp | null {
  if (!source) return null;
  const text = source.operation_history?.op;
  const op = typeof text === 'string' ? JSON.parse(text) as unknown : text;
  if (!Array.isArray(op) || op[0] !== 0) return null;
  const body = op[1] as { from?: string; to?: string; amount?: { amount?: string | number; asset_id?: string } };
  if (!body?.from || !body.to || !body.amount?.asset_id) return null;
  return {
    blockNum: Number(source.block_data?.block_num ?? 0),
    trxInBlock: Number(source.operation_history?.trx_in_block ?? 0),
    opInTrx: Number(source.operation_history?.op_in_trx ?? 0),
    blockTime: chainTime(source.block_data?.block_time) ?? 0,
    trxId: typeof source.block_data?.trx_id === 'string' ? source.block_data.trx_id.toLowerCase() : undefined,
    op: { type: 'transfer', from: body.from, to: body.to, amount: String(body.amount.amount ?? '0'), asset: body.amount.asset_id },
  };
}
