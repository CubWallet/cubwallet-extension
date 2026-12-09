/**
 * Build one or more limit_order_cancel transactions for the trade page.
 * The page never broadcasts: each batch is handed to the wallet's existing sign-and-broadcast flow.
 * Above CANCELS_PER_TX the orders are split so a single confirmation stays readable and the
 * transaction stays well under the wallet's operation cap.
 */
import { orient, type Lookup } from './activity';
import { cancelOrderOp, type Operation } from './wallet';

/** Orders per signed transaction. One wallet confirmation per batch. */
export const CANCELS_PER_TX = 50;

export interface OpenOrderLike {
  id: string;
  for_sale: string | number;
  sell_price: {
    base: { amount: string | number; asset_id: string };
    quote: { amount: string | number; asset_id: string };
  };
}

const ACCOUNT = /^1\.2\.\d+$/;
const ORDER = /^1\.7\.\d+$/;
const ASSET = /^1\.3\.\d+$/;

export function asRaw(v: string | number): bigint {
  const s = typeof v === 'number' ? (Number.isSafeInteger(v) ? String(v) : '') : String(v).trim();
  if (!/^\d+$/.test(s)) throw new Error('bad amount');
  return BigInt(s);
}

export function chunkList<T>(items: T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('bad chunk size');
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface CancelMarket { token: string; quote: string; count: number }
export interface CancelReturn { assetId: string; raw: bigint }
export interface CancelPlan {
  orderIds: string[];
  ops: Operation[];
  batches: Operation[][];
  /** Unfilled balance returned to the account, summed per asset (the order's sell asset). */
  returned: CancelReturn[];
  markets: CancelMarket[];
}

const cmpId = (a: string, b: string) => Number(a.split('.')[2]) - Number(b.split('.')[2]) || a.localeCompare(b);

/** One plan: deduped cancel ops, markets, and the amounts the account gets back. */
export function planCancels(accountId: string, orders: OpenOrderLike[], look: Lookup, perTx = CANCELS_PER_TX): CancelPlan {
  if (!ACCOUNT.test(accountId)) throw new Error('bad account');
  if (!Number.isInteger(perTx) || perTx < 1) throw new Error('bad chunk size');
  const seen = new Set<string>();
  const unique: OpenOrderLike[] = [];
  for (const o of orders) {
    if (!ORDER.test(o.id)) throw new Error('bad order');
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    unique.push(o);
  }
  if (!unique.length) throw new Error('no orders');
  const ops = unique.map((o) => cancelOrderOp(accountId, o.id));
  const returned = new Map<string, bigint>();
  const markets = new Map<string, CancelMarket>();
  for (const o of unique) {
    const assetId = o.sell_price.base.asset_id;
    const other = o.sell_price.quote.asset_id;
    if (!ASSET.test(assetId) || !ASSET.test(other)) throw new Error('bad asset');
    returned.set(assetId, (returned.get(assetId) ?? 0n) + asRaw(o.for_sale));
    const pair = orient(assetId, other, look);
    const key = `${pair.token}/${pair.quote}`;
    const cur = markets.get(key);
    if (cur) cur.count += 1;
    else markets.set(key, { token: pair.token, quote: pair.quote, count: 1 });
  }
  return {
    orderIds: unique.map((o) => o.id),
    ops,
    batches: chunkList(ops, perTx),
    returned: [...returned.entries()].map(([assetId, raw]) => ({ assetId, raw })).sort((a, b) => cmpId(a.assetId, b.assetId)),
    markets: [...markets.values()].sort((a, b) => b.count - a.count || cmpId(a.token, b.token) || cmpId(a.quote, b.quote)),
  };
}

export interface CancelSendResult {
  txids: string[];
  cancelled: number;
  failed: number;
  error?: string;
}

/**
 * Sign batches in order. Stops on the first rejection or error and reports how many orders
 * were already submitted. Does not retry and does not touch the network itself.
 */
export async function sendCancelPlan(
  batches: Operation[][],
  sign: (ops: Operation[]) => Promise<{ txid: string }>,
  onBatch?: (index: number, total: number) => void,
): Promise<CancelSendResult> {
  const totalOps = batches.reduce((n, b) => n + b.length, 0);
  const txids: string[] = [];
  let cancelled = 0;
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i]!;
    onBatch?.(i, batches.length);
    try {
      const r = await sign(batch);
      if (!r?.txid) throw new Error('missing txid');
      txids.push(r.txid);
      cancelled += batch.length;
    } catch (e) {
      return { txids, cancelled, failed: totalOps - cancelled, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { txids, cancelled, failed: 0 };
}
