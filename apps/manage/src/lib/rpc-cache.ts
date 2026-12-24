/** Read-only RPC cache: in-flight dedupe, tiered TTL, and split hits for static objects. */

export const STATIC_TTL_MS = 8 * 60 * 1000;
export const TICKER_CACHE_TTL_MS = 7_000;
export const MARKET_TTL_MS = 15_000;
export const DYNAMIC_TTL_MS = 5_000;

export type CacheTier = 'static' | 'market' | 'dynamic' | 'dedupe';

const STATIC_METHODS = new Set([
  'get_chain_id',
  'get_global_properties',
  'get_assets',
  'lookup_asset_symbols',
  'list_assets',
]);

const MARKET_METHODS = new Set([
  'get_ticker',
  'get_order_book',
  'get_trade_history',
  'get_fill_order_history',
  'list_liquidity_pools',
  'get_liquidity_pools',
  'get_liquidity_pools_by_share_asset',
  'get_liquidity_pools_by_one_asset',
  'get_required_fees',
  'get_limit_orders',
]);

const DYNAMIC_METHODS = new Set([
  'get_full_accounts',
  'get_accounts',
  'get_account_by_name',
  'get_account_balances',
  'get_dynamic_global_properties',
  'get_proposed_transactions',
  'get_account_references',
  'get_objects',
  'get_vesting_balances',
  'get_tickets_by_account',
  'get_htlc_by_from',
  'get_htlc_by_to',
  'get_withdraw_permissions_by_giver',
  'get_withdraw_permissions_by_recipient',
  'list_samet_funds',
  'get_credit_offers_by_owner',
  'get_credit_deals_by_borrower',
  'get_credit_deals_by_offer_owner',
  'list_credit_offers',
]);

export function rpcCacheKey(api: string, method: string, params: unknown[]): string {
  return `${api}\0${method}\0${JSON.stringify(params ?? [])}`;
}

export function cacheTier(method: string): CacheTier {
  if (STATIC_METHODS.has(method)) return 'static';
  if (MARKET_METHODS.has(method)) return 'market';
  if (DYNAMIC_METHODS.has(method)) return 'dynamic';
  return 'dedupe';
}

export function ttlFor(method: string): number {
  const tier = cacheTier(method);
  if (tier === 'static') return STATIC_TTL_MS;
  if (method === 'get_ticker') return TICKER_CACHE_TTL_MS;
  if (tier === 'market') return MARKET_TTL_MS;
  if (tier === 'dynamic') return DYNAMIC_TTL_MS;
  return 0;
}

export function isStaticObjectId(id: string): boolean {
  return /^1\.3\.\d+$/.test(id);
}

type Entry = { at: number; ttl: number; value: unknown };

export class RpcCache {
  private store = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();
  private objects = new Map<string, Entry>();

  constructor(private now: () => number = () => Date.now()) {}

  clearAll() {
    this.store.clear();
    this.inflight.clear();
    this.objects.clear();
  }

  /** Drop account/dynamic debounce entries. Keep ticker and static metadata. */
  invalidateDynamic() {
    for (const [key, entry] of this.store) {
      if (entry.ttl > 0 && entry.ttl <= DYNAMIC_TTL_MS) this.store.delete(key);
    }
  }

  /** Drop short-lived market and account data. Keep static asset metadata. */
  invalidateVolatile() {
    for (const [key, entry] of this.store) {
      if (entry.ttl < STATIC_TTL_MS) this.store.delete(key);
    }
    for (const [id, entry] of this.objects) {
      if (!isStaticObjectId(id) || entry.ttl < STATIC_TTL_MS) this.objects.delete(id);
    }
    this.inflight.clear();
  }

  peek(api: string, method: string, params: unknown[]): unknown | undefined {
    const hit = this.store.get(rpcCacheKey(api, method, params));
    if (!hit) return undefined;
    if (this.now() - hit.at >= hit.ttl) {
      this.store.delete(rpcCacheKey(api, method, params));
      return undefined;
    }
    return hit.value;
  }

  /** Age of a still-valid cache entry, or null when missing / expired. */
  entryAge(api: string, method: string, params: unknown[]): number | null {
    const key = rpcCacheKey(api, method, params);
    const hit = this.store.get(key);
    if (!hit) return null;
    const age = this.now() - hit.at;
    if (age >= hit.ttl) {
      this.store.delete(key);
      return null;
    }
    return age;
  }

  drop(api: string, method: string, params: unknown[]) {
    this.store.delete(rpcCacheKey(api, method, params));
  }

  rememberObjects(rows: unknown) {
    if (!Array.isArray(rows)) return;
    const at = this.now();
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const id = String((row as { id?: unknown }).id ?? '');
      if (!isStaticObjectId(id)) continue;
      this.objects.set(id, { at, ttl: STATIC_TTL_MS, value: row });
    }
  }

  async wrap<T>(api: string, method: string, params: unknown[], fetcher: (nextParams: unknown[]) => Promise<T>): Promise<T> {
    if (method === 'get_objects') return this.wrapGetObjects(api, params, fetcher) as Promise<T>;
    const key = rpcCacheKey(api, method, params);
    const ttl = ttlFor(method);
    if (ttl > 0) {
      const cached = this.peek(api, method, params);
      if (cached !== undefined) return cached as T;
    }
    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;
    const job = fetcher(params).then((value) => {
      if (ttl > 0) this.store.set(key, { at: this.now(), ttl, value });
      if (method === 'get_assets' || method === 'lookup_asset_symbols') this.rememberObjects(value);
      return value;
    }).finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, job);
    return job;
  }

  private cachedObject(id: string): unknown | undefined {
    const hit = this.objects.get(id);
    if (!hit) return undefined;
    if (this.now() - hit.at >= hit.ttl) {
      this.objects.delete(id);
      return undefined;
    }
    return hit.value;
  }

  private async wrapGetObjects<T>(api: string, params: unknown[], fetcher: (nextParams: unknown[]) => Promise<T>): Promise<T> {
    const ids = Array.isArray(params[0]) ? (params[0] as unknown[]).map((id) => String(id)) : [];
    if (!ids.length) {
      const key = rpcCacheKey(api, 'get_objects', params);
      const pending = this.inflight.get(key);
      if (pending) return pending as Promise<T>;
      const job = fetcher(params).finally(() => { this.inflight.delete(key); });
      this.inflight.set(key, job);
      return job;
    }
    const missing: string[] = [];
    const resolved: unknown[] = new Array(ids.length);
    ids.forEach((id, i) => {
      const hit = isStaticObjectId(id) ? this.cachedObject(id) : undefined;
      if (hit !== undefined) resolved[i] = hit;
      else missing.push(id);
    });
    if (!missing.length) return resolved as T;
    const rest = params.slice(1);
    const fetchParams = missing.length === ids.length ? params : [missing, ...rest];
    const key = rpcCacheKey(api, 'get_objects', fetchParams);
    let pending = this.inflight.get(key) as Promise<unknown[]> | undefined;
    if (!pending) {
      pending = fetcher(fetchParams).then((rows) => {
        const list = Array.isArray(rows) ? rows : [];
        this.rememberObjects(list);
        return list;
      }).finally(() => { this.inflight.delete(key); });
      this.inflight.set(key, pending);
    }
    const fetched = await pending;
    if (missing.length === ids.length) return fetched as T;
    const byId = new Map<string, unknown>();
    missing.forEach((id, i) => { byId.set(id, fetched[i] ?? null); });
    return ids.map((id, i) => (resolved[i] !== undefined ? resolved[i] : (byId.get(id) ?? null))) as T;
  }
}
