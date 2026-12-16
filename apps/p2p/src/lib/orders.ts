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
import { ACCOUNT_RE, BTS_ASSET } from './protocol';
import { chainOpFromRaw, chainTime, customOpsFromNodeHistory, loadAccounts, monthIndexes, nodeCall, parseEsHit, rpc, type FetchLike, type NodeHistoryItem, type Snapshot } from './reader';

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
  return analyze([...snap.customOps, ...transfers], { ...withoutAds(ctx), ...(foundationAds ? { foundationAds } : {}) }).orders;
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

export async function loadOrdersFor(accounts: readonly string[], ctx: ComputeContext, config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date()): Promise<OrderView[]> {
  const ids = [...new Set(accounts.filter(Boolean))];
  const custom: ChainOp[] = [];
  const seen = new Set<string>();
  const pull = async (account: string) => {
    if (seen.has(account)) return;
    seen.add(account);
    custom.push(...await loadCustom(config, account, fetchFn));
  };
  for (const account of ids) await pull(account);
  for (const account of counterpartiesOf(custom)) await pull(account);
  const transfers = await loadEscrowTransfers(config, escrowsOf(custom), fetchFn, now);
  const wanted = new Set(ids);
  return analyze([...custom, ...transfers], withoutAds(ctx)).orders.filter((order) => wanted.has(order.parties.user) || wanted.has(order.parties.merchant));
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

/**
 * 第三方净额退给原转出人。剩余储备按当前 BTS 余额计算，转给存档账户。
 * 存档账户会先按笔数垫付链上转账费，所以第三方退回的费用不从余额里扣。
 * 收回这一笔的费用仍从余额里留出：余额 − 待退第三方 BTS − 一笔转账费。结果不大于 0 时不列出。
 * 余额读不到时整份不列出。
 */
export function archiveLedger(input: { ops: readonly ChainOp[]; escrow: string; registrar: string | null; archive: string; balance: string | null; transferFee: string | null }): { ok: true; rows: ArchiveRow[] } | { ok: false } {
  if (input.balance == null || !/^(0|[1-9]\d*)$/.test(input.balance)) return { ok: false };
  const rows: ArchiveRow[] = netStranded(input.ops, input.escrow, input.registrar)
    .filter((row) => row.from !== input.archive)
    .map((row) => ({ to: row.from, amount: row.amount, asset: row.asset, kind: 'refund' }));
  if (input.transferFee == null || !/^[1-9]\d*$/.test(input.transferFee)) return { ok: true, rows };
  const thirdBts = rows.reduce((sum, row) => sum + (row.asset === BTS_ASSET ? BigInt(row.amount) : 0n), 0n);
  const sweep = BigInt(input.balance) - thirdBts - BigInt(input.transferFee);
  if (sweep > 0n) rows.push({ to: input.archive, amount: sweep.toString(), asset: BTS_ASSET, kind: 'reserve' });
  return { ok: true, rows };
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

async function loadEscrowTransfers(config: P2pConfig, escrows: readonly string[], fetchFn: FetchLike, now: Date): Promise<ChainOp[]> {
  const transfers: ChainOp[] = [];
  for (const escrow of escrows) transfers.push(...await loadTransfers(config, escrow, fetchFn, now));
  return transfers;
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
    const rows = await rpc(api, 'history', 'get_account_history_operations', [account, 35, '1.11.0', '1.11.0', 100], fetchFn);
    return customOpsFromNodeHistory(nodeHistoryList(rows) as NodeHistoryItem[], (apiName, method, params) => rpc(api, apiName, method, params, fetchFn));
  }
}

export const HISTORY_PAGE_SIZE = 100;
export const HISTORY_MAX_PAGES = 5;

/** 最后一页不满，才说明后面没有了。满页时历史可能被截断。 */
export function historyPageComplete(lastPageSize: number, pageSize = HISTORY_PAGE_SIZE): boolean {
  return lastPageSize >= 0 && lastPageSize < pageSize;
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
    const rows = await rpc(api, 'history', 'get_account_history_operations', [account, 0, '1.11.0', '1.11.0', 100], fetchFn);
    return nodeHistoryList(rows).flatMap((item) => {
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
  for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
    const body: Record<string, unknown> = {
      size: HISTORY_PAGE_SIZE, track_total_hits: false, timeout: '8s', sort: [{ operation_id_num: 'desc' }],
      query: { bool: { filter: [{ term: { 'account_history.account.keyword': account } }, { term: { operation_type: opType } }] } },
      _source: ['operation_history.op', 'operation_history.trx_in_block', 'operation_history.op_in_trx', 'operation_history.is_virtual', 'operation_history.virtual_op', 'block_data'],
    };
    if (searchAfter) body.search_after = searchAfter;
    const res = await fetchFn(`${esUrl.replace(/\/+$/, '')}/${indexes.join(',')}/_search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`ES HTTP ${res.status}`);
    const json = await res.json() as { hits?: { hits?: { sort?: unknown[]; _source?: Parameters<typeof parseEsHit>[0] }[] } };
    const hits = json.hits?.hits ?? [];
    for (const hit of hits) if (hit._source) out.push(hit._source);
    if (historyPageComplete(hits.length)) { complete = true; break; }
    complete = false;
    searchAfter = hits[hits.length - 1]?.sort;
    if (!searchAfter) break;
  }
  return { hits: out, complete };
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
