/** OHLC candles for a sell/receive pair. Prices are receive units per 1 sold unit. */

export interface MarketCandle {
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketBucket {
  key: { base: string; quote: string; seconds: number; open: string };
  high_base: string | number; high_quote: string | number; low_base: string | number; low_quote: string | number;
  open_base: string | number; open_quote: string | number; close_base: string | number; close_quote: string | number;
  base_volume: string | number; quote_volume: string | number;
}

const fromChainTime = (s: string) => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

export function bucketToPairCandle(
  b: MarketBucket,
  sellId: string,
  receiveId: string,
  precision: Record<string, number>,
): MarketCandle | null {
  const sellIsQuote = b.key.quote === sellId;
  if (!sellIsQuote && b.key.base !== sellId) return null;
  if (b.key.base !== receiveId && b.key.quote !== receiveId) return null;
  const pb = precision[b.key.base] ?? 0, pq = precision[b.key.quote] ?? 0;
  const px = (base: string | number, quote: string | number): number => {
    const vb = Number(base) / 10 ** pb, vq = Number(quote) / 10 ** pq;
    if (!(vb > 0) || !(vq > 0)) return NaN;
    // receive per 1 sold
    if (b.key.base === sellId) return vq / vb;
    return vb / vq;
  };
  const o = px(b.open_base, b.open_quote), c = px(b.close_base, b.close_quote);
  const h = px(b.high_base, b.high_quote), l = px(b.low_base, b.low_quote);
  const all = [o, c, h, l].filter((x) => Number.isFinite(x) && x > 0);
  if (!all.length) return null;
  const sellIsBase = b.key.base === sellId;
  const volume = Number(sellIsBase ? b.base_volume : b.quote_volume) / 10 ** (sellIsBase ? pb : pq);
  return {
    t: fromChainTime(b.key.open),
    open: Number.isFinite(o) ? o : all[0]!,
    close: Number.isFinite(c) ? c : all[all.length - 1]!,
    high: Math.max(...all),
    low: Math.min(...all),
    volume: Number.isFinite(volume) ? volume : 0,
  };
}

export function invertCandle(c: MarketCandle): MarketCandle {
  const inv = (v: number) => (v > 0 ? 1 / v : v);
  return { t: c.t, open: inv(c.open), close: inv(c.close), high: inv(c.low), low: inv(c.high), volume: c.volume };
}
