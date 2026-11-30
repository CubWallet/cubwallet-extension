/** Trade/transaction activity for the Portfolio page: wallet history source (ES first, node fallback) + pure row parsing. */
import { fetchHistory, type HistoryItem, type HistoryPage } from '../../../../src/lib/history';
import { chain } from './chain';
import { fromChainTime } from './market';

export const ES_URL = 'https://es.bitshares.dev';
export const OP = { transfer: 0, limit_order_create: 1, limit_order_cancel: 2, fill_order: 4, liquidity_pool_exchange: 63 } as const;
export type ActivityFilter = 'all' | 'swaps' | 'fills' | 'orders' | 'transfers';
export const FILTER_OPS: Record<ActivityFilter, number[]> = {
  all: [OP.transfer, OP.limit_order_create, OP.limit_order_cancel, OP.fill_order, OP.liquidity_pool_exchange],
  swaps: [OP.liquidity_pool_exchange],
  fills: [OP.fill_order],
  orders: [OP.limit_order_create, OP.limit_order_cancel],
  transfers: [OP.transfer],
};
const OP_NAME: Record<number, string> = { 0: 'transfer', 1: 'limit_order_create', 2: 'limit_order_cancel', 4: 'fill_order', 63: 'liquidity_pool_exchange' };

export interface AssetMeta { symbol: string; precision: number }
export type Lookup = (id: string) => AssetMeta | undefined;
export interface Amt { v: number; id: string }
export type Kind = 'swap' | 'fill' | 'order' | 'cancel' | 'transfer';
export interface ActivityRow {
  id: string; // 1.11.N
  time: number | null;
  kind: Kind;
  name: string; // operation name (for the wallet's icon mapping)
  direction?: 'in' | 'out' | 'self';
  token?: string; quote?: string; // asset ids of the pair (token/quote)
  side?: 'buy' | 'sell';
  amount?: Amt; // token side (or the transferred asset)
  total?: Amt; // quote side
  price?: number; // quote per token
  fee?: Amt;
  status: 'done' | 'open' | 'closed' | 'cancelled' | 'maker' | 'taker' | 'fok';
  orderId?: string;
  counterparty?: string; // account id (transfers)
  trx_id?: string;
  block_num: number;
}

/** Quote preference when orienting a pair (left = more "quote-like"); unknowns: lower asset instance is the quote. */
const QUOTE_PREF = ['CNY', 'USD', 'XBTSX.USDT', 'GDEX.USDT', 'IOB.XRP', 'BTC', 'XBTSX.BTC', 'GDEX.BTC', 'BTS'];
export function orient(a: string, b: string, look: Lookup): { token: string; quote: string } {
  const r = (id: string) => { const i = QUOTE_PREF.indexOf(look(id)?.symbol ?? ''); return i < 0 ? Infinity : i; };
  const ra = r(a), rb = r(b);
  if (ra !== rb) return ra < rb ? { token: b, quote: a } : { token: a, quote: b };
  return Number(a.split('.')[2]) < Number(b.split('.')[2]) ? { token: b, quote: a } : { token: a, quote: b };
}

const units = (x: { amount: string | number; asset_id: string } | undefined, look: Lookup): Amt | undefined => {
  if (!x) return undefined;
  const p = look(x.asset_id)?.precision;
  if (p == null) return undefined;
  return { v: Number(x.amount) / 10 ** p, id: x.asset_id };
};
const parseResult = (r: unknown): any => (Array.isArray(r) ? r[1] : undefined);

/** The ids of every asset a history item refers to (to load symbols/precisions first). */
export function assetIds(it: HistoryItem): string[] {
  const d = it.op[1] ?? {};
  const ids = [d.fee?.asset_id, d.amount?.asset_id, d.amount_to_sell?.asset_id, d.min_to_receive?.asset_id, d.pays?.asset_id, d.receives?.asset_id];
  const res = parseResult(it.result);
  if (res && typeof res === 'object') {
    if (res.asset_id) ids.push(res.asset_id);
    for (const k of ['paid', 'received', 'fees']) for (const x of res[k] ?? []) ids.push(x?.asset_id);
  }
  return [...new Set(ids.filter((x): x is string => typeof x === 'string'))];
}

/** One history item → one table row (or null for ops we do not show / cannot price yet). */
export function toRow(it: HistoryItem, accountId: string, look: Lookup, openOrders: Set<string> = new Set()): ActivityRow | null {
  const [type, d] = it.op;
  const base = { id: it.id, time: it.time ? fromChainTime(it.time) : null, name: OP_NAME[type] ?? String(type), trx_id: it.trx_id, block_num: it.block_num, fee: units(d.fee, look) };
  const trade = (give: Amt | undefined, get: Amt | undefined) => {
    if (!give || !get) return null;
    const { token, quote } = orient(give.id, get.id, look);
    const tokAmt = give.id === token ? give : get, qAmt = give.id === token ? get : give;
    return { token, quote, side: (give.id === token ? 'sell' : 'buy') as 'buy' | 'sell', amount: tokAmt, total: qAmt, price: tokAmt.v > 0 ? qAmt.v / tokAmt.v : undefined };
  };
  switch (type) {
    case OP.transfer: {
      const a = units(d.amount, look);
      if (!a) return null;
      const direction = d.from === d.to ? 'self' : d.to === accountId ? 'in' : 'out';
      return { ...base, kind: 'transfer', direction, amount: a, status: 'done', counterparty: direction === 'in' ? d.from : d.to, fee: direction === 'in' ? undefined : base.fee };
    }
    case OP.liquidity_pool_exchange: {
      const res = parseResult(it.result);
      const paid = units(res?.paid?.[0] ?? d.amount_to_sell, look);
      const got = units(res?.received?.[0] ?? d.min_to_receive, look);
      const t = trade(paid, got);
      return t ? { ...base, kind: 'swap', ...t, status: 'done' } : null;
    }
    case OP.fill_order: {
      const t = trade(units(d.pays, look), units(d.receives, look));
      // fill fee is the market fee, charged in the received asset
      return t ? { ...base, kind: 'fill', ...t, status: d.is_maker ? 'maker' : 'taker', orderId: d.order_id } : null;
    }
    case OP.limit_order_create: {
      const t = trade(units(d.amount_to_sell, look), units(d.min_to_receive, look));
      const oid = typeof parseResult(it.result) === 'string' ? parseResult(it.result) as string : undefined;
      const status = oid && openOrders.has(oid) ? 'open' : d.fill_or_kill ? 'fok' : 'closed';
      return t ? { ...base, kind: 'order', ...t, status, orderId: oid } : null;
    }
    case OP.limit_order_cancel: {
      const refund = units(parseResult(it.result), look);
      return { ...base, kind: 'cancel', amount: refund, status: 'cancelled', orderId: d.order };
    }
    default: return null;
  }
}

/** Fetch at least `want` matching items (node fallback pages may come back short after filtering). */
export async function fetchActivity(accountId: string, filter: ActivityFilter, before: number | null, want = 25): Promise<HistoryPage> {
  const opTypes = FILTER_OPS[filter];
  const call = (api: 'database' | 'history', method: string, params: unknown[]) => chain.call(api, method, params);
  let page = await fetchHistory({ esUrl: ES_URL, call, esTimeoutMs: 10000 }, { accountId, limit: want, before, opTypes });
  let items = page.items;
  for (let i = 0; i < 4 && page.source === 'node' && items.length < want && page.next != null; i++) {
    const more = await fetchHistory({ esUrl: '', call }, { accountId, limit: 100, before: page.next, opTypes });
    items = items.concat(more.items);
    page = { ...more, esError: page.esError };
  }
  return { ...page, items };
}
