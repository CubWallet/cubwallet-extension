import React from 'react';

export type PageId = 'ads' | 'orders' | 'merchant' | 'arbiter' | 'platform';

export function parseHash(hash = ''): PageId {
  const name = hash.replace(/^#\/?/, '').split('?')[0] ?? '';
  if (name === 'orders' || name === 'merchant' || name === 'arbiter' || name === 'platform') return name;
  return 'ads';
}

export function useHashPage(): PageId {
  const [page, setPage] = React.useState<PageId>(() => parseHash(location.hash));
  React.useEffect(() => {
    const onHash = () => setPage(parseHash(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return page;
}
