import React from 'react';

export type PageId = 'ads' | 'orders' | 'merchant' | 'arbiter' | 'platform';
export type Route = { page: Exclude<PageId, 'platform'> } | { page: 'platform'; id?: string } | { page: 'order'; id: string } | { page: 'shop'; id: string };

export function parseHash(hash = ''): Route {
  const name = hash.replace(/^#\/?/, '').split('?')[0] ?? '';
  const [head, id] = name.split('/');
  if (head === 'order' && id) return { page: 'order', id: decodeURIComponent(id) };
  if (head === 'm' && id) return { page: 'shop', id: decodeURIComponent(id) };
  if (head === 'platform') return { page: 'platform', ...(id ? { id: decodeURIComponent(id) } : {}) };
  if (head === 'orders' || head === 'merchant' || head === 'arbiter') return { page: head };
  return { page: 'ads' };
}

export function useHashPage(): Route {
  const [route, setRoute] = React.useState<Route>(() => parseHash(location.hash));
  React.useEffect(() => {
    const onHash = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return route;
}
