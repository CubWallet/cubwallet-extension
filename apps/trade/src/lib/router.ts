import { useEffect, useState } from 'react';
/** Hash routes (GitHub Pages friendly): #/  #/tokens  #/token/SYMBOL  #/portfolio  #/perps */
export type Route = { page: 'discover' } | { page: 'tokens' } | { page: 'token'; symbol: string; quote?: string } | { page: 'portfolio' } | { page: 'perps' };
export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  const [path = '', qs = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const q = new URLSearchParams(qs);
  if (parts[0] === 'tokens') return { page: 'tokens' };
  if (parts[0] === 'token' && parts[1]) return { page: 'token', symbol: parts[1].toUpperCase(), quote: q.get('quote')?.toUpperCase() || undefined };
  if (parts[0] === 'portfolio') return { page: 'portfolio' };
  if (parts[0] === 'perps') return { page: 'perps' };
  return { page: 'discover' };
}
export const href = (r: Route): string =>
  r.page === 'discover' ? '#/' : r.page === 'token' ? `#/token/${encodeURIComponent(r.symbol)}${r.quote ? `?quote=${encodeURIComponent(r.quote)}` : ''}` : `#/${r.page}`;
export function useRoute(): Route {
  const [r, setR] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const f = () => { setR(parseRoute(location.hash)); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return r;
}
