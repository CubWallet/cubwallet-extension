/**
 * BTS priced in USD from bitUSD (symbol USD).
 *
 * Prefer the smartcoin's current median feed (`current_feed.settlement_price`).
 * The feed price is a ratio of two assets; which side is bitUSD and which is
 * BTS is decided by asset id, not by field order. Amounts are converted with
 * each asset's precision, then quoted as USD per 1 BTS.
 *
 * If the feed is missing, zero, or older than `feed_lifetime_sec`, fall back
 * to the bitUSD/BTS market: last trade, otherwise the mid of bid and ask.
 * HONEST.USD is not a source.
 */

export const BITUSD_SYMBOL = 'USD';
export const BTS_CORE_ID = '1.3.0';

export interface PriceAmount {
  amount?: string | number | null;
  asset_id?: string | null;
}

export interface SettlementPrice {
  base?: PriceAmount | null;
  quote?: PriceAmount | null;
}

export interface BitassetFeed {
  current_feed?: { settlement_price?: SettlementPrice | null } | null;
  current_feed_publication_time?: string | null;
  options?: { feed_lifetime_sec?: string | number | null } | null;
  feed_lifetime_sec?: string | number | null;
}

export interface AssetRef {
  id: string;
  precision: number;
}

export interface BitusdTicker {
  latest?: string | number | null;
  highest_bid?: string | number | null;
  lowest_ask?: string | number | null;
}

export type ChainDb = (method: string, ...params: unknown[]) => Promise<unknown>;

function positiveNumber(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Chain timestamps are UTC and often omit the trailing Z. */
export function parseFeedTimeMs(raw: string | null | undefined): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(ms) ? ms : null;
}

function feedLifetimeSec(ba: BitassetFeed | null | undefined): number | null {
  const raw = ba?.options?.feed_lifetime_sec ?? ba?.feed_lifetime_sec;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * True when the feed has a publication time and a positive lifetime, and
 * `nowMs` is more than `feed_lifetime_sec` after that publication.
 * A missing publication time or lifetime is treated as unusable by the caller.
 */
export function bitusdFeedExpired(ba: BitassetFeed | null | undefined, nowMs: number): boolean {
  const published = parseFeedTimeMs(ba?.current_feed_publication_time ?? null);
  const life = feedLifetimeSec(ba);
  if (published == null || life == null || !Number.isFinite(nowMs)) return true;
  return nowMs - published > life * 1000;
}

function sideAmount(side: PriceAmount | null | undefined, assetId: string, precision: number): number | null {
  if (!side || String(side.asset_id ?? '') !== assetId) return null;
  const raw = positiveNumber(side.amount);
  if (raw == null) return null;
  const prec = Number(precision);
  if (!Number.isInteger(prec) || prec < 0 || prec > 18) return null;
  const human = raw / 10 ** prec;
  return Number.isFinite(human) && human > 0 ? human : null;
}

/**
 * USD per 1 BTS from a bitUSD feed, or null when the feed cannot be used.
 * `usd` and `bts` supply the asset ids and precisions used for the conversion.
 */
export function btsUsdFromFeed(
  ba: BitassetFeed | null | undefined,
  usd: AssetRef,
  bts: AssetRef,
  nowMs: number,
): number | null {
  if (!ba || !usd?.id || !bts?.id || usd.id === bts.id) return null;
  if (bitusdFeedExpired(ba, nowMs)) return null;
  const price = ba.current_feed?.settlement_price;
  if (!price?.base || !price?.quote) return null;
  const baseId = String(price.base.asset_id ?? '');
  const quoteId = String(price.quote.asset_id ?? '');
  let usdHuman: number | null = null;
  let btsHuman: number | null = null;
  if (baseId === usd.id && quoteId === bts.id) {
    usdHuman = sideAmount(price.base, usd.id, usd.precision);
    btsHuman = sideAmount(price.quote, bts.id, bts.precision);
  } else if (baseId === bts.id && quoteId === usd.id) {
    btsHuman = sideAmount(price.base, bts.id, bts.precision);
    usdHuman = sideAmount(price.quote, usd.id, usd.precision);
  } else {
    return null;
  }
  if (usdHuman == null || btsHuman == null) return null;
  const px = usdHuman / btsHuman;
  return Number.isFinite(px) && px > 0 ? px : null;
}

/**
 * USD per 1 BTS from a ticker already quoted as bitUSD per 1 BTS
 * (`get_ticker('USD', 'BTS')`). Last trade wins; otherwise the mid of bid and ask.
 */
export function btsUsdFromBitusdTicker(ticker: BitusdTicker | null | undefined): number | null {
  if (!ticker) return null;
  const last = positiveNumber(ticker.latest);
  if (last != null) return last;
  const bid = positiveNumber(ticker.highest_bid);
  const ask = positiveNumber(ticker.lowest_ask);
  if (bid == null || ask == null) return null;
  const mid = (bid + ask) / 2;
  return Number.isFinite(mid) && mid > 0 ? mid : null;
}

/** Invert a ticker quoted as BTS per 1 bitUSD (`get_ticker('BTS', 'USD')`). */
export function btsUsdFromInvertedTicker(ticker: BitusdTicker | null | undefined): number | null {
  const inverted = btsUsdFromBitusdTicker(ticker);
  if (inverted == null) return null;
  const px = 1 / inverted;
  return Number.isFinite(px) && px > 0 ? px : null;
}

/** Feed first; otherwise the bitUSD market. */
export function resolveBtsUsd(feedUsd: number | null | undefined, marketUsd: number | null | undefined): number | null {
  const feed = positiveNumber(feedUsd);
  if (feed != null) return feed;
  return positiveNumber(marketUsd);
}

function asAsset(row: unknown): (AssetRef & { bitasset_data_id?: string; symbol?: string }) | null {
  if (!row || typeof row !== 'object') return null;
  const o = row as { id?: unknown; precision?: unknown; bitasset_data_id?: unknown; symbol?: unknown };
  const id = String(o.id ?? '');
  const precision = Number(o.precision);
  if (!/^1\.3\.\d+$/.test(id) || !Number.isInteger(precision) || precision < 0) return null;
  const bitasset = o.bitasset_data_id != null ? String(o.bitasset_data_id) : undefined;
  return { id, precision, bitasset_data_id: bitasset, symbol: o.symbol != null ? String(o.symbol) : undefined };
}

async function readNowMs(db: ChainDb, fallback: number): Promise<number> {
  try {
    const dgp = await db('get_dynamic_global_properties') as { time?: string } | null;
    const ms = parseFeedTimeMs(dgp?.time ?? null);
    if (ms != null) return ms;
  } catch { /* use the caller clock */ }
  return fallback;
}

/**
 * Load BTS/USD from the chain: bitUSD feed, then the bitUSD/BTS market.
 * `db(method, ...params)` is a database API call.
 */
export async function fetchBtsUsdPrice(db: ChainDb, nowMs = Date.now()): Promise<number | null> {
  let feedUsd: number | null = null;
  try {
    const looked = await db('lookup_asset_symbols', [BITUSD_SYMBOL, 'BTS']) as unknown[];
    const usd = asAsset(Array.isArray(looked) ? looked[0] : null);
    const bts = asAsset(Array.isArray(looked) ? looked[1] : null) ?? { id: BTS_CORE_ID, precision: 5 };
    if (usd?.bitasset_data_id) {
      const objects = await db('get_objects', [usd.bitasset_data_id]) as unknown[];
      const ba = (Array.isArray(objects) ? objects[0] : null) as BitassetFeed | null;
      const at = await readNowMs(db, nowMs);
      feedUsd = btsUsdFromFeed(ba, usd, bts, at);
    }
  } catch { /* fall back to the market */ }

  let marketUsd: number | null = null;
  if (feedUsd == null) {
    try {
      marketUsd = btsUsdFromBitusdTicker(await db('get_ticker', BITUSD_SYMBOL, 'BTS') as BitusdTicker);
    } catch { /* try the inverse market */ }
    if (marketUsd == null) {
      try {
        marketUsd = btsUsdFromInvertedTicker(await db('get_ticker', 'BTS', BITUSD_SYMBOL) as BitusdTicker);
      } catch { /* no market price */ }
    }
  }
  return resolveBtsUsd(feedUsd, marketUsd);
}
