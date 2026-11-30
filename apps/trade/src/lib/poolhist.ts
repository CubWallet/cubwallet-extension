import { chain } from './chain';
import { fromChainTime, toChainTime, type Candle } from './market';
import type { PoolObject } from '../../../../src/lib/swap';

export interface PoolSwap { t: number; price: number; volQuote: number }

/**
 * Price point from one liquidity_pool_exchange result, as `token` priced in `quote`.
 * Uses the gross output (received + taker market fee + pool fee) so buy and sell swaps don't zig-zag by the fee.
 */
export function swapPrice(op: any, result: any, tokenId: string, quoteId: string, precision: Record<string, number>): PoolSwap | null {
  const r = Array.isArray(result) ? result[1] : null;
  const paid = r?.paid?.[0], recv = r?.received?.[0];
  if (!paid || !recv) return null;
  const fees: any[] = r.fees ?? [];
  const grossOut = Number(recv.amount) + fees.filter((f) => f?.asset_id === recv.asset_id).reduce((s, f) => s + Number(f.amount), 0);
  const inU = Number(paid.amount) / 10 ** (precision[paid.asset_id] ?? 0), outU = grossOut / 10 ** (precision[recv.asset_id] ?? 0);
  if (!(inU > 0) || !(outU > 0)) return null;
  let price: number, volQuote: number;
  if (paid.asset_id === tokenId && recv.asset_id === quoteId) { price = outU / inU; volQuote = outU; }
  else if (paid.asset_id === quoteId && recv.asset_id === tokenId) { price = inU / outU; volQuote = inU; }
  else return null;
  return { t: 0, price, volQuote };
}

/** Swaps in a pool since `sinceMs`, oldest first (paged backwards, at most maxPages × 100). */
export async function poolSwaps(poolId: string, sinceMs: number, tokenId: string, quoteId: string, precision: Record<string, number>, maxPages = 8): Promise<PoolSwap[]> {
  const out: PoolSwap[] = [];
  const seen = new Set<string>();
  let start: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const page: any[] = await chain.history('get_liquidity_pool_history', poolId, start, toChainTime(sinceMs), 100, 63);
    let fresh = 0;
    for (const h of page) {
      if (seen.has(h.id)) continue;
      seen.add(h.id); fresh++;
      const p = swapPrice(h.op?.op, h.op?.result, tokenId, quoteId, precision);
      if (p) out.push({ ...p, t: fromChainTime(h.time) });
    }
    if (page.length < 100 || !fresh) break;
    start = page[page.length - 1].time;
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Bucket swaps into candles of `sec` seconds. */
export function swapsToCandles(sw: PoolSwap[], sec: number): Candle[] {
  const size = sec * 1000;
  const out: Candle[] = [];
  for (const s of sw) {
    const t = Math.floor(s.t / size) * size;
    const last = out[out.length - 1];
    if (last && last.t === t) { last.high = Math.max(last.high, s.price); last.low = Math.min(last.low, s.price); last.close = s.price; last.volume += s.volQuote; }
    else out.push({ t, open: last ? last.close : s.price, high: Math.max(s.price, last?.close ?? s.price), low: Math.min(s.price, last?.close ?? s.price), close: s.price, volume: s.volQuote });
  }
  return out;
}

/** Deepest pool (by quote-side balance) between two assets. */
export function deepestPool(pools: PoolObject[], a: string, b: string): PoolObject | null {
  let best: PoolObject | null = null, depth = 0;
  for (const p of pools) {
    const side = p.asset_a === b && p.asset_b === a ? 'a' : p.asset_b === b && p.asset_a === a ? 'b' : null;
    if (!side) continue;
    const d = Number(side === 'a' ? p.balance_a : p.balance_b);
    if (d > depth) { depth = d; best = p; }
  }
  return best;
}
