/** 浏览器本地轻量缓存。只给账户名等展示数据用，不缓存订单。 */

export interface CacheStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function browserCacheStore(): CacheStore | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const probe = '__cwp2p_cache_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}

export function memoryCacheStore(seed?: Record<string, string>): CacheStore {
  const data = new Map<string, string>(Object.entries(seed ?? {}));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}
