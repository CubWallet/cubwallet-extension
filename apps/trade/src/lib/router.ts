import { useEffect, useState } from 'react';
import { SHOW_DISCOVER, SHOW_TOKENS } from './pages';

/** Hash routes (GitHub Pages friendly): #/  #/swap  #/tokens  #/token/SYMBOL  #/portfolio  #/perps  #/pools  #/pool/A/B */
export type PoolTab = 'all' | 'positions' | 'create';
export type Route =
  | { page: 'discover' }
  | { page: 'swap'; pay?: string; recv?: string }
  | { page: 'tokens' }
  | { page: 'token'; symbol: string; quote?: string }
  | { page: 'portfolio' }
  | { page: 'perps' }
  | { page: 'pools'; tab?: PoolTab }
  | { page: 'pool'; left: string; right: string; fee: string; index: number; wd?: string; created?: boolean };

function swapParams(q: URLSearchParams): { pay?: string; recv?: string } {
  return { pay: q.get('pay')?.toUpperCase() || undefined, recv: q.get('recv')?.toUpperCase() || undefined };
}

function hiddenHomeOrTokens(parts: string[]): boolean {
  if (!SHOW_TOKENS && parts[0] === 'tokens') return true;
  if (!SHOW_DISCOVER && parts.length === 0) return true;
  return false;
}

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  const [path = '', qs = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const q = new URLSearchParams(qs);
  if (parts[0] === 'tokens') return SHOW_TOKENS ? { page: 'tokens' } : { page: 'swap' };
  if (parts[0] === 'token' && parts[1]) return { page: 'token', symbol: parts[1].toUpperCase(), quote: q.get('quote')?.toUpperCase() || undefined };
  if (parts[0] === 'portfolio') return { page: 'portfolio' };
  if (parts[0] === 'perps') return { page: 'perps' };
  if (parts[0] === 'swap' || parts[0] === 'aggregator') return { page: 'swap', ...swapParams(q) };
  if (parts[0] === 'pools') {
    const tab = parts[1] === 'positions' || parts[1] === 'create' ? parts[1] : 'all';
    return { page: 'pools', tab };
  }
  if (parts[0] === 'pool' && parts[1] && parts[2]) {
    const n = Number(q.get('n') || '1');
    const created = q.get('created') === '1';
    const wd = q.get('wd');
    return {
      page: 'pool', left: parts[1].toUpperCase(), right: parts[2].toUpperCase(), fee: q.get('fee') || '0.2',
      index: Number.isInteger(n) && n > 0 ? n : 1,
      ...(wd ? { wd } : {}),
      ...(created ? { created: true } : {}),
    };
  }
  return SHOW_DISCOVER ? { page: 'discover' } : { page: 'swap' };
}

/** Old #/aggregator links rewrite to #/swap and keep pay/recv query params. Hidden #/ and #/tokens rewrite to #/swap. */
export function canonicalHash(hash: string): string {
  const raw = hash.startsWith('#') ? hash : `#${hash}`;
  const h = raw.replace(/^#\/?/, '');
  const qIndex = h.indexOf('?');
  const path = qIndex >= 0 ? h.slice(0, qIndex) : h;
  const qs = qIndex >= 0 ? h.slice(qIndex) : '';
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'aggregator') return `#/swap${qs}`;
  if (hiddenHomeOrTokens(parts)) return '#/swap';
  return raw.startsWith('#/') || raw === '#' || raw === '' ? (raw || '#/') : `#/${h}`;
}

export const href = (r: Route): string => {
  if (r.page === 'discover') return '#/';
  if (r.page === 'token') return `#/token/${encodeURIComponent(r.symbol)}${r.quote ? `?quote=${encodeURIComponent(r.quote)}` : ''}`;
  if (r.page === 'swap') {
    const q = new URLSearchParams();
    if (r.pay) q.set('pay', r.pay);
    if (r.recv) q.set('recv', r.recv);
    const qs = q.toString();
    return qs ? `#/swap?${qs}` : '#/swap';
  }
  if (r.page === 'pools') {
    if (r.tab === 'positions') return '#/pools/positions';
    if (r.tab === 'create') return '#/pools/create';
    return '#/pools';
  }
  if (r.page === 'pool') {
    const q = new URLSearchParams();
    q.set('fee', r.fee);
    if (r.wd) q.set('wd', r.wd);
    if (r.index > 1) q.set('n', String(r.index));
    if (r.created) q.set('created', '1');
    return `#/pool/${encodeURIComponent(r.left)}/${encodeURIComponent(r.right)}?${q.toString()}`;
  }
  return `#/${r.page}`;
};

function applyCanonicalHash(): void {
  if (typeof location === 'undefined' || typeof history === 'undefined') return;
  const next = canonicalHash(location.hash || '#/');
  if (next !== location.hash) history.replaceState(null, '', `${location.pathname}${location.search}${next}`);
}

export function useRoute(): Route {
  const [r, setR] = useState(() => {
    applyCanonicalHash();
    return parseRoute(typeof location === 'undefined' ? '#/' : location.hash);
  });
  useEffect(() => {
    const f = () => {
      applyCanonicalHash();
      setR(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    f();
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return r;
}
