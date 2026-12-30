// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PoolObject } from '../src/lib/swap';
import { poolDetailPhase, poolListPhase, poolPositionsPhase } from '../apps/trade/src/lib/pool-load';
import {
  cachedPoolViews, hydratePools, invalidateHydratedPools, peekHydratedPools, poolHydrateKey,
} from '../apps/trade/src/lib/pool-chain';
import { LangProvider } from '../apps/trade/src/lib/i18n';
import { ToastProvider } from '../apps/trade/src/components/ui';
import { PoolDetail } from '../apps/trade/src/pages/PoolDetail';
import { PoolsPage } from '../apps/trade/src/pages/Pools';

const ctx = vi.hoisted(() => ({
  market: {
    ready: false,
    error: null as string | null,
    updatedAt: 0,
    tokens: [] as Array<{ id: string; symbol: string; priceBts: number | null }>,
    btsUsd: 0.01 as number | null,
    assets: new Map<string, { id: string; symbol: string; precision: number }>(),
    pools: [] as PoolObject[],
    liquidity: new Map(),
    node: '',
    connected: false,
    customNode: '',
    loadAssets: async () => [],
    refresh: () => {},
    setCustomNode: () => {},
  },
  wallet: {
    status: 'none' as const,
    provider: null,
    account: null as { id: string; name: string } | null,
    wrongNetwork: null,
    networkUnknown: false,
    signBlocked: false,
    connecting: false,
    balances: [] as Array<{ asset_id: string; amount: bigint }>,
    orders: [],
    error: null,
    connect: async () => {},
    disconnect: () => {},
    refresh: async () => {},
    recheckNetwork: async () => {},
    sign: async () => ({ txid: '', broadcasted: false }),
    signActive: async () => ({ signatures: [] }),
    balanceOf: () => 0n,
  },
  db: vi.fn(),
}));

vi.mock('../apps/trade/src/lib/chain', () => ({
  chain: { db: (...args: unknown[]) => ctx.db(...args), onStatus: () => {} },
  readCustomTradeNode: () => '',
  tradeNodeList: () => [],
  writeCustomTradeNode: (url: string) => url,
}));

vi.mock('../apps/trade/src/lib/data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/trade/src/lib/data')>();
  return { ...actual, useMarket: () => ctx.market };
});

vi.mock('../apps/trade/src/lib/wallet-ctx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/trade/src/lib/wallet-ctx')>();
  return { ...actual, useWallet: () => ctx.wallet };
});

const pool: PoolObject = {
  id: '1.19.57',
  asset_a: '1.3.0',
  asset_b: '1.3.113',
  balance_a: '10000000',
  balance_b: '200000',
  share_asset: '1.3.9000',
  taker_fee_percent: 20,
  withdrawal_fee_percent: 0,
  virtual_value: '0',
};
const wdPool: PoolObject = { ...pool, id: '1.19.58', share_asset: '1.3.9001', withdrawal_fee_percent: 50 };

const assets: Record<string, Record<string, unknown>> = {
  '1.3.0': { id: '1.3.0', symbol: 'BTS', precision: 5, issuer: '1.2.3' },
  '1.3.113': { id: '1.3.113', symbol: 'CNY', precision: 4, issuer: '1.2.3' },
  '1.3.9000': { id: '1.3.9000', symbol: 'LPTOKEN.1', precision: 5, issuer: '1.2.3', dynamic_asset_data_id: '2.3.1', options: { max_supply: '1000000000' } },
  '1.3.9001': { id: '1.3.9001', symbol: 'LPTOKEN.2', precision: 5, issuer: '1.2.3', dynamic_asset_data_id: '2.3.2', options: { max_supply: '1000000000' } },
};

function stubDb(delay?: Promise<void>) {
  ctx.db.mockImplementation(async (method: string, ...params: unknown[]) => {
    if (delay) await delay;
    if (method === 'get_assets') {
      const ids = params[0] as string[];
      return ids.map((id) => assets[id] ?? null);
    }
    if (method === 'get_objects') {
      const ids = params[0] as string[];
      return ids.map((id) => ({ id, current_supply: '100000' }));
    }
    if (method === 'get_liquidity_pools_by_share_asset') {
      const ids = params[0] as string[];
      return ids.map((id) => (id === pool.share_asset ? pool : id === wdPool.share_asset ? wdPool : null));
    }
    return [];
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('pool page load phases', () => {
  it('keeps the detail page in loading until market pools and hydrate finish', () => {
    expect(poolDetailPhase({
      hasView: false, created: false, syncing: false, marketReady: true, marketError: false, hydrateDone: false, hydrateError: false,
    })).toBe('loading');
    expect(poolDetailPhase({
      hasView: false, created: false, syncing: false, marketReady: false, marketError: false, hydrateDone: false, hydrateError: false,
    })).toBe('loading');
    expect(poolDetailPhase({
      hasView: false, created: false, syncing: false, marketReady: true, marketError: false, hydrateDone: true, hydrateError: false,
    })).toBe('missing');
  });

  it('shows a retryable error when hydrate or the market fails, and keeps created=1 syncing', () => {
    expect(poolDetailPhase({
      hasView: false, created: false, syncing: false, marketReady: true, marketError: false, hydrateDone: true, hydrateError: true,
    })).toBe('error');
    expect(poolDetailPhase({
      hasView: false, created: false, syncing: false, marketReady: false, marketError: true, hydrateDone: false, hydrateError: false,
    })).toBe('error');
    expect(poolDetailPhase({
      hasView: false, created: true, syncing: true, marketReady: true, marketError: false, hydrateDone: true, hydrateError: false,
    })).toBe('syncing');
    expect(poolDetailPhase({
      hasView: true, created: true, syncing: true, marketReady: true, marketError: false, hydrateDone: true, hydrateError: false,
    })).toBe('ready');
  });

  it('does not treat an unfinished pool list or positions fetch as empty', () => {
    expect(poolListPhase({ hasRows: false, marketReady: true, marketError: false, hydrateDone: false, hydrateError: false })).toBe('loading');
    expect(poolListPhase({ hasRows: false, marketReady: true, marketError: false, hydrateDone: true, hydrateError: false })).toBe('empty');
    expect(poolPositionsPhase({ hasAccount: true, hasRows: false, loaded: false, error: false, justCreated: false })).toBe('loading');
    expect(poolPositionsPhase({ hasAccount: true, hasRows: false, loaded: true, error: false, justCreated: false })).toBe('empty');
    expect(poolPositionsPhase({ hasAccount: true, hasRows: false, loaded: true, error: true, justCreated: false })).toBe('error');
    expect(poolPositionsPhase({ hasAccount: true, hasRows: false, loaded: true, error: false, justCreated: true })).toBe('syncing');
  });
});

describe('hydrated pool cache', () => {
  beforeEach(() => {
    invalidateHydratedPools();
    ctx.db.mockReset();
    stubDb();
  });

  it('reuses hydrated views for the same pool set and fingerprints balance changes', async () => {
    const first = await hydratePools([pool]);
    expect(first).toHaveLength(1);
    expect(peekHydratedPools([pool])?.[0]?.assetA.symbol).toBe('BTS');
    expect(cachedPoolViews()).toHaveLength(1);
    ctx.db.mockClear();
    const second = await hydratePools([pool]);
    expect(second[0]?.pool.id).toBe(pool.id);
    expect(ctx.db).not.toHaveBeenCalled();
    expect(poolHydrateKey([pool])).not.toBe(poolHydrateKey([{ ...pool, balance_a: '2' }]));
    expect(peekHydratedPools([{ ...pool, balance_a: '2' }])).toBeNull();
  });
});

describe('pool detail and positions loading UI', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    invalidateHydratedPools();
    ctx.db.mockReset();
    ctx.market.ready = true;
    ctx.market.error = null;
    ctx.market.pools = [pool];
    ctx.market.assets = new Map([
      ['1.3.0', { id: '1.3.0', symbol: 'BTS', precision: 5 }],
      ['1.3.113', { id: '1.3.113', symbol: 'CNY', precision: 4 }],
    ]);
    ctx.market.tokens = [{ id: '1.3.0', symbol: 'BTS', priceBts: 1 }, { id: '1.3.113', symbol: 'CNY', priceBts: 0.1 }];
    ctx.wallet.account = null;
    ctx.wallet.balances = [];
    ctx.wallet.status = 'none';
    localStorage.removeItem('bts-trade-lang');
  });

  afterEach(() => {
    act(() => { root?.unmount(); });
    host?.remove();
    root = null;
    host = null;
    document.body.innerHTML = '';
    invalidateHydratedPools();
  });

  function mount(node: ReturnType<typeof createElement>) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root!.render(createElement(LangProvider, null, createElement(ToastProvider, null, node))); });
    return host;
  }

  it('shows the detail skeleton instead of 找不到这个流动池 while hydrate is in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    stubDb(gate);
    mount(createElement(PoolDetail, { left: 'BTS', right: 'CNY', fee: '0.2', index: 1 }));
    expect(document.querySelector('[data-testid="pool-detail-skeleton"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-missing"]')).toBeNull();
    expect(document.body.textContent).not.toContain('找不到这个流动池。');
    expect(document.body.textContent).toContain('我的仓位');
    release();
    await flush();
    await flush();
    expect(document.querySelector('[data-testid="pool-detail"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-title"]')?.textContent).toContain('BTS / CNY');
    expect(document.querySelector('[data-testid="pool-missing"]')).toBeNull();
  });

  it('renders the detail page immediately from the list hydrate cache', async () => {
    stubDb();
    await hydratePools([pool]);
    ctx.db.mockClear();
    mount(createElement(PoolDetail, { left: 'BTS', right: 'CNY', fee: '0.2', index: 1 }));
    expect(document.querySelector('[data-testid="pool-detail"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-detail-skeleton"]')).toBeNull();
    expect(document.querySelector('[data-testid="pool-missing"]')).toBeNull();
    expect(document.querySelector('[data-testid="pool-title"]')?.textContent).toContain('BTS / CNY');
  });

  it('matches wd and n routes after load, and only then reports a missing pool', async () => {
    ctx.market.pools = [pool, wdPool];
    stubDb();
    mount(createElement(PoolDetail, { left: 'BTS', right: 'CNY', fee: '0.2', wd: '0.5', index: 1 }));
    expect(document.querySelector('[data-testid="pool-missing"]')).toBeNull();
    await flush();
    await flush();
    expect(document.querySelector('[data-testid="pool-detail"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-withdrawal-tag"]')?.textContent).toContain('撤资费');
    act(() => { root?.unmount(); });
    mount(createElement(PoolDetail, { left: 'BTS', right: 'CNY', fee: '0.2', wd: '0.5', index: 2 }));
    await flush();
    expect(document.querySelector('[data-testid="pool-detail"]')).toBeTruthy();
    act(() => { root?.unmount(); });
    mount(createElement(PoolDetail, { left: 'BTS', right: 'GOLD', fee: '0.2', index: 1 }));
    await flush();
    await flush();
    expect(document.querySelector('[data-testid="pool-missing"]')).toBeTruthy();
    expect(document.body.textContent).toContain('找不到这个流动池。');
  });

  it('keeps the just-created syncing state instead of 找不到这个流动池', async () => {
    ctx.market.pools = [];
    stubDb();
    mount(createElement(PoolDetail, { left: 'BTS', right: 'CNY', fee: '0.2', index: 1, created: true }));
    expect(document.querySelector('[data-testid="pool-created-syncing"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-missing"]')).toBeNull();
    await flush();
    expect(document.querySelector('[data-testid="pool-created-syncing"]')).toBeTruthy();
    expect(document.body.textContent).toContain('刚创建，数据同步中');
  });

  it('shows a retry action when hydrate fails', async () => {
    ctx.db.mockImplementation(async () => { throw new Error('offline'); });
    mount(createElement(PoolDetail, { left: 'BTS', right: 'CNY', fee: '0.2', index: 1 }));
    await flush();
    await flush();
    expect(document.querySelector('[data-testid="pool-detail-error"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-detail-retry"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-missing"]')).toBeNull();
    stubDb();
    await act(async () => {
      (document.querySelector('[data-testid="pool-detail-retry"]') as HTMLButtonElement).click();
    });
    await flush();
    await flush();
    expect(document.querySelector('[data-testid="pool-detail"]')).toBeTruthy();
  });

  it('shows the positions skeleton before the empty state', async () => {
    ctx.wallet.account = { id: '1.2.9', name: 'alice' };
    ctx.wallet.status = 'none';
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    stubDb(gate);
    ctx.wallet.balances = [{ asset_id: pool.share_asset, amount: 10n }];
    mount(createElement(PoolsPage, { route: { page: 'pools', tab: 'positions' } }));
    expect(document.querySelector('[data-testid="pool-positions-skeleton"]')).toBeTruthy();
    expect(document.body.textContent).not.toContain('当前账户还没有流动池仓位。');
    release();
    await flush();
    await flush();
    expect(document.querySelector('[data-testid="pool-positions-list"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="pool-position-row"]')).toBeTruthy();
  });
});
