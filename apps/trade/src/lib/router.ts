import { useEffect, useState } from 'react';
/** Hash routes (GitHub Pages friendly): #/  #/aggregator  #/tokens  #/token/SYMBOL  #/portfolio  #/perps */
export type Route = { page: 'discover' } | { page: 'aggregator'; pay?: string; recv?: string } | { page: 'tokens' } | { page: 'token'; symbol: string; quote?: string } | { page: 'portfolio' } | { page: 'perps' };
export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  const [path = '', qs = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const q = new URLSearchParams(qs);
  if (parts[0] === 'tokens') return { page: 'tokens' };
  if (parts[0] === 'token' && parts[1]) return { page: 'token', symbol: parts[1].toUpperCase(), quote: q.get('quote')?.toUpperCase() || undefined };
  if (parts[0] === 'portfolio') return { page: 'portfolio' };
  if (parts[0] === 'perps') return { page: 'perps' };
  if (parts[0] === 'aggregator') return { page: 'aggregator', pay: q.get('pay')?.toUpperCase() || undefined, recv: q.get('recv')?.toUpperCase() || undefined };
  return { page: 'discover' };
}
export const href = (r: Route): string => {
  if (r.page === 'discover') return '#/';
  if (r.page === 'token') return `#/token/${encodeURIComponent(r.symbol)}${r.quote ? `?quote=${encodeURIComponent(r.quote)}` : ''}`;
  if (r.page === 'aggregator') {
    const q = new URLSearchParams();
    if (r.pay) q.set('pay', r.pay);
    if (r.recv) q.set('recv', r.recv);
    const qs = q.toString();
    return qs ? `#/aggregator?${qs}` : '#/aggregator';
  }
  return `#/${r.page}`;
};
export function useRoute(): Route {
  const [r, setR] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const f = () => { setR(parseRoute(location.hash)); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return r;
}
