/** Loading vs empty/not-found decisions for trade pool pages. */

export type PoolDetailPhase = 'ready' | 'loading' | 'syncing' | 'error' | 'missing';

/** Detail page: keep the just-created syncing copy, and only report missing after load. */
export function poolDetailPhase(opts: {
  hasView: boolean;
  created: boolean;
  syncing: boolean;
  marketReady: boolean;
  marketError: boolean;
  hydrateDone: boolean;
  hydrateError: boolean;
}): PoolDetailPhase {
  if (opts.hasView) return 'ready';
  if (opts.created || opts.syncing) return 'syncing';
  if (!opts.marketReady) return opts.marketError ? 'error' : 'loading';
  if (!opts.hydrateDone) return 'loading';
  if (opts.hydrateError || opts.marketError) return 'error';
  return 'missing';
}

export type PoolListPhase = 'ready' | 'loading' | 'error' | 'empty';

export function poolListPhase(opts: {
  hasRows: boolean;
  marketReady: boolean;
  marketError: boolean;
  hydrateDone: boolean;
  hydrateError: boolean;
}): PoolListPhase {
  if (opts.hasRows) return 'ready';
  if (!opts.marketReady) return opts.marketError ? 'error' : 'loading';
  if (!opts.hydrateDone) return 'loading';
  if (opts.hydrateError || opts.marketError) return 'error';
  return 'empty';
}

export type PoolPositionsPhase = 'connect' | 'loading' | 'error' | 'syncing' | 'empty' | 'ready';

export function poolPositionsPhase(opts: {
  hasAccount: boolean;
  hasRows: boolean;
  loaded: boolean;
  error: boolean;
  justCreated: boolean;
}): PoolPositionsPhase {
  if (!opts.hasAccount) return 'connect';
  if (opts.hasRows) return 'ready';
  if (!opts.loaded) return 'loading';
  if (opts.justCreated) return 'syncing';
  if (opts.error) return 'error';
  return 'empty';
}
