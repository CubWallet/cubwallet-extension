import { useEffect, useState } from 'react';
/** Hash routes (GitHub Pages friendly): #/  #/swap  #/tokens  #/token/SYMBOL  #/portfolio  #/perps */
export type Route = { page: 'discover' } | { page: 'swap'; pay?: string; recv?: string } | { page: 'tokens' } | { page: 'token'; symbol: string; quote?: string } | { page: 'portfolio' } | { page: 'perps' };

function swapParams(q: URLSearchParams): { pay?: string; recv?: string } {
  return { pay: q.get('pay')?.toUpperCase() || undefined, recv: q.get('recv')?.toUpperCase() || undefined };
}

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  const [path = '', qs = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const q = new URLSearchParams(qs);
  if (parts[0] === 'tokens') return { page: 'tokens' };
  if (parts[0] === 'token' && parts[1]) return { page: 'token', symbol: parts[1].toUpperCase(), quote: q.get('quote')?.toUpperCase() || undefined };
  if (parts[0] === 'portfolio') return { page: 'portfolio' };
  if (parts[0] === 'perps') return { page: 'perps' };
  if (parts[0] === 'swap' || parts[0] === 'aggregator') return { page: 'swap', ...swapParams(q) };
  return { page: 'discover' };
}

/** Old #/aggregator links rewrite to #/swap and keep pay/recv query params. */
export function canonicalHash(hash: string): string {
  const raw = hash.startsWith('#') ? hash : `#${hash}`;
  const h = raw.replace(/^#\/?/, '');
  const qIndex = h.indexOf('?');
  const path = qIndex >= 0 ? h.slice(0, qIndex) : h;
  const qs = qIndex >= 0 ? h.slice(qIndex) : '';
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'aggregator') return `#/swap${qs}`;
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
