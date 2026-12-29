import { PRICE_CACHE_MS } from './prices';

export const PRICE_SESSION_KEY = 'cwPriceCache';

export interface CachedAssetPrice {
  /** null means the markets were read and no usable price was found. */
  bts: number | null;
  at: number;
}

export interface PriceCacheState {
  network: string;
  at: number;
  btsCny: number | null;
  btsUsd: number | null;
  btsEur: number | null;
  perAsset: Record<string, CachedAssetPrice>;
}

export function emptyPriceCache(network = ''): PriceCacheState {
  return { network, at: 0, btsCny: null, btsUsd: null, btsEur: null, perAsset: {} };
}

export function priceCacheFresh(cache: PriceCacheState, network: string, now: number, ttl = PRICE_CACHE_MS): boolean {
  return cache.network === network && cache.at > 0 && now - cache.at <= ttl;
}

/** undefined = miss or stale; null = cached absence of a market price; number = cached price. */
export function cachedAssetBts(cache: PriceCacheState, network: string, assetId: string, now: number, ttl = PRICE_CACHE_MS): number | null | undefined {
  if (cache.network !== network) return undefined;
  const hit = cache.perAsset[assetId];
  if (!hit || now - hit.at > ttl) return undefined;
  return hit.bts;
}

export function rememberAssetPrice(cache: PriceCacheState, assetId: string, bts: number | null, now: number): void {
  cache.perAsset[assetId] = { bts, at: now };
}

export function normalizePriceCache(raw: unknown, network: string): PriceCacheState | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as PriceCacheState;
  if (o.network !== network || typeof o.at !== 'number' || !o.perAsset || typeof o.perAsset !== 'object') return null;
  const perAsset: Record<string, CachedAssetPrice> = {};
  for (const [id, row] of Object.entries(o.perAsset)) {
    if (!row || typeof row !== 'object') continue;
    const bts = row.bts;
    if (bts != null && (typeof bts !== 'number' || !Number.isFinite(bts) || bts <= 0)) continue;
    if (typeof row.at !== 'number') continue;
    perAsset[id] = { bts: bts == null ? null : bts, at: row.at };
  }
  return {
    network,
    at: o.at,
    btsCny: typeof o.btsCny === 'number' && o.btsCny > 0 ? o.btsCny : null,
    btsUsd: typeof o.btsUsd === 'number' && o.btsUsd > 0 ? o.btsUsd : null,
    btsEur: typeof o.btsEur === 'number' && o.btsEur > 0 ? o.btsEur : null,
    perAsset,
  };
}
