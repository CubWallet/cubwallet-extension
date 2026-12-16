/**
 * 读取某个账户参与的订单：先取 custom_operation，再取相关托管账户的转账，交给状态机。
 * 只读，不签名。
 */
import type { P2pConfig } from './config';
import { p2pConfig } from './config';
import type { ChainOp } from './events';
import { type AuthorityView, parseEscrowPool, platformStillControls, transfersOf, ESCROW_CATALOG, type ParsedTransfer } from './flow';
import { analyze, type ComputeContext, type OrderView } from './machine';
import { ACCOUNT_RE } from './protocol';
import { chainOpFromRaw, chainTime, customOpsFromNodeHistory, loadAccounts, monthIndexes, nodeCall, parseEsHit, rpc, type FetchLike, type NodeHistoryItem, type Snapshot } from './reader';

/**
 * 用快照里的全部 custom 事件还原订单，再补上托管账户的转账。
 * 下单事件只出现在下单用户的账户历史里，接受事件只出现在商家的账户历史里，
 * 所以不能只查其中一方。不把当前广告表传给状态机，避免广告后来被修改后把旧订单丢掉。
 * ES 没有扫到事件时返回空数组，调用方再退回账户历史。
 */
export async function ordersFromSnapshot(snap: Pick<Snapshot, 'customOps'>, ctx: ComputeContext, config: P2pConfig = p2pConfig, fetchFn: FetchLike = fetch, now = new Date()): Promise<OrderView[]> {
  if (!snap.customOps.length) return [];
  const transfers = await loadEscrowTransfers(config, escrowsOf(snap.customOps), fetchFn, now);
  return analyze([...snap.customOps, ...transfers], withoutAds(ctx)).orders;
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

export async function loadEscrowCatalog(registrar: string, apiUrl: string, fetchFn: FetchLike = fetch): Promise<string[]> {
  const rows = await nodeCall(apiUrl, 'custom_operations', 'get_storage_info', [registrar, ESCROW_CATALOG, null, 100, null], fetchFn) as { key?: string; value?: unknown }[];
  if (!Array.isArray(rows)) return [];
  return [...new Set(rows.flatMap((row) => parseEscrowPool(row?.value, row?.key)))];
}

export async function pickEscrow(registrar: string | null, apiUrl: string, orders: readonly OrderView[], fetchFn: FetchLike = fetch): Promise<{ id: string; controlled: boolean } | null> {
  if (!registrar) return null;
  const free = (await loadEscrowCatalog(registrar, apiUrl, fetchFn)).filter((id) => !usedEscrow(orders).has(id));
  if (!free.length) return null;
  const accounts = await loadAccounts(apiUrl, free.slice(0, 8), fetchFn);
  for (const id of free) {
    const account = accounts.get(id);
    const owner = account?.owner as AuthorityView | undefined;
    const active = account?.active as AuthorityView | undefined;
    if (platformStillControls(owner, registrar) && platformStillControls(active, registrar)) return { id, controlled: true };
  }
  return { id: free[0]!, controlled: false };
}

function usedEscrow(orders: readonly OrderView[]): Set<string> {
  return new Set(orders.filter((order) => !['done', 'expired', 'settled', 'nopay_dispute', 'nopay_refund'].includes(order.state)).map((order) => order.order.escrow));
}

async function loadEscrowTransfers(config: P2pConfig, escrows: readonly string[], fetchFn: FetchLike, now: Date): Promise<ChainOp[]> {
  const transfers: ChainOp[] = [];
  for (const escrow of escrows) transfers.push(...await loadTransfers(config, escrow, fetchFn, now));
  return transfers;
}

async function loadCustom(config: P2pConfig, account: string, fetchFn: FetchLike): Promise<ChainOp[]> {
  try {
    return (await esSearch(config.esUrl, account, 35, monthIndexes(new Date(), config.esLookbackMonths), fetchFn)).flatMap((hit) => {
      const raw = parseEsHit(hit);
      return raw ? [chainOpFromRaw(raw)] : [];
    });
  } catch {
    const api = config.apiUrls[0];
    if (!api) return [];
    const rows = await rpc(api, 'history', 'get_account_history_operations', [account, 35, '1.11.0', '1.11.0', 100], fetchFn);
    return customOpsFromNodeHistory((rows ?? []) as NodeHistoryItem[], (apiName, method, params) => rpc(api, apiName, method, params, fetchFn));
  }
}

async function loadTransfers(config: P2pConfig, account: string, fetchFn: FetchLike, now: Date): Promise<ChainOp[]> {
  try {
    return (await esSearch(config.esUrl, account, 0, monthIndexes(now, config.esLookbackMonths), fetchFn)).flatMap((hit) => {
      const op = transferOp(hit);
      return op ? [op] : [];
    });
  } catch {
    const api = config.apiUrls[0];
    if (!api) return [];
    const rows = await rpc(api, 'history', 'get_account_history_operations', [account, 0, '1.11.0', '1.11.0', 100], fetchFn) as NodeHistoryItem[];
    return (rows ?? []).flatMap((item) => {
      const body = item.op?.[1] as { from?: string; to?: string; amount?: { amount?: string | number; asset_id?: string } } | undefined;
      if (!body?.from || !body.to || !body.amount?.asset_id) return [];
      return [{ blockNum: item.block_num, trxInBlock: item.trx_in_block, opInTrx: item.op_in_trx, blockTime: chainTime(item.block_time) ?? 0, op: { type: 'transfer' as const, from: body.from, to: body.to, amount: String(body.amount.amount ?? '0'), asset: body.amount.asset_id } }];
    });
  }
}

async function esSearch(esUrl: string, account: string, opType: number, indexes: readonly string[], fetchFn: FetchLike): Promise<Parameters<typeof parseEsHit>[0][]> {
  const out: Parameters<typeof parseEsHit>[0][] = [];
  let searchAfter: unknown[] | undefined;
  for (let page = 0; page < 5; page++) {
    const body: Record<string, unknown> = {
      size: 100, track_total_hits: false, timeout: '8s', sort: [{ operation_id_num: 'desc' }],
      query: { bool: { filter: [{ term: { 'account_history.account.keyword': account } }, { term: { operation_type: opType } }] } },
      _source: ['operation_history.op', 'operation_history.trx_in_block', 'operation_history.op_in_trx', 'operation_history.is_virtual', 'operation_history.virtual_op', 'block_data'],
    };
    if (searchAfter) body.search_after = searchAfter;
    const res = await fetchFn(`${esUrl.replace(/\/+$/, '')}/${indexes.join(',')}/_search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`ES HTTP ${res.status}`);
    const json = await res.json() as { hits?: { hits?: { sort?: unknown[]; _source?: Parameters<typeof parseEsHit>[0] }[] } };
    const hits = json.hits?.hits ?? [];
    for (const hit of hits) if (hit._source) out.push(hit._source);
    if (hits.length < 100) break;
    searchAfter = hits[hits.length - 1]?.sort;
    if (!searchAfter) break;
  }
  return out;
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
