/** Pair candles for the Swap / Limit chart. Reuses get_market_history and bucketToPairCandle. */
import { chain } from './chain';
import { fromChainTime, groupCandles, TIMEFRAMES, toChainTime, type Timeframe } from './market';
import { bucketToPairCandle, type MarketBucket, type MarketCandle } from '../../../../src/lib/market-candles';

export const SWAP_CHART_RANGE_KEYS = ['1D', '1W', '1M'] as const;
export type SwapChartRange = typeof SWAP_CHART_RANGE_KEYS[number];

export const SWAP_CHART_RANGES: Timeframe[] = TIMEFRAMES.filter((tf) => (SWAP_CHART_RANGE_KEYS as readonly string[]).includes(tf.key));

export function swapChartRange(key: SwapChartRange): Timeframe {
  return SWAP_CHART_RANGES.find((tf) => tf.key === key) ?? SWAP_CHART_RANGES[1]!;
}

export interface PairAsset {
  id: string;
  precision: number;
}

/** Load order-book candles for `sell` priced in `receive`, paging when a range needs more than 200 buckets. */
export async function loadPairMarketCandles(sell: PairAsset, receive: PairAsset, range: SwapChartRange): Promise<MarketCandle[]> {
  if (!sell.id || !receive.id || sell.id === receive.id) return [];
  const tf = swapChartRange(range);
  const end = Date.now();
  let start = end - tf.span * 1000;
  const precision = { [sell.id]: sell.precision, [receive.id]: receive.precision };
  const out: MarketCandle[] = [];
  for (let i = 0; i < 5 && start < end; i++) {
    const page = await chain.history<MarketBucket[]>('get_market_history', sell.id, receive.id, tf.bucket, toChainTime(start), toChainTime(end)).catch(() => [] as MarketBucket[]);
    if (!page.length) break;
    for (const b of page) {
      const c = bucketToPairCandle(b, sell.id, receive.id, precision);
      if (c && !out.some((x) => x.t === c.t)) out.push(c);
    }
    if (page.length < 200) break;
    start = fromChainTime(page[page.length - 1]!.key.open) + tf.bucket * 1000;
  }
  out.sort((a, b) => a.t - b.t);
  return groupCandles(out, tf.group, tf.bucket);
}

export function pairChartChange(candles: MarketCandle[]): { price: number | null; changePct: number | null } {
  if (!candles.length) return { price: null, changePct: null };
  const first = candles[0]!;
  const last = candles[candles.length - 1]!;
  const price = last.close > 0 ? last.close : null;
  if (!(first.open > 0) || price == null) return { price, changePct: null };
  return { price, changePct: ((price - first.open) / first.open) * 100 };
}
