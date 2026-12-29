import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { acceptAccountLookup } from '../src/lib/account-lookup';
import { CONNECT_TIMEOUT_MS, ChainClient } from '../src/lib/chain';
import { keyRoleLabel } from '../src/lib/key-role';
import { NETWORKS } from '../src/lib/networks';
import {
  cachedAssetBts, emptyPriceCache, normalizePriceCache, rememberAssetPrice,
} from '../src/lib/price-cache';
import { freezeSwapQuote, frozenSwapSubmit, swapQuoteChanged } from '../src/lib/swap-confirm';
import type { SwapRouteView, SwapRoutesView } from '../src/lib/messages';
import { homeCacheKey, readHomeBalances, resetHomeCache, writeHomeBalances } from '../src/ui/home-cache';
import { routeAfterPopupLoad } from '../src/ui/route';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const route = (over: Partial<SwapRouteView> = {}): SwapRouteView => ({
  id: '1.19.1',
  poolIds: ['1.19.1'],
  hops: [],
  fromAsset: '1.3.0',
  toAsset: '1.3.113',
  unverified: false,
  amountIn: '100000',
  expectedOut: '70000',
  minOut: '69650',
  priceImpactBps: 10,
  hop1ToleranceBps: 0,
  remainingSlippageBps: 50,
  intermediateDust: '0',
  ...over,
});

describe('swap confirmation freeze', () => {
  it('keeps the confirmed path, expected output and minimum even if a later quote differs', () => {
    const frozen = freezeSwapQuote({
      fromId: '1.3.0', toId: '1.3.113', amount: '100000', slippageBps: 50, route: route(), assets: {},
    });
    const live: SwapRoutesView = {
      from: '1.3.0', to: '1.3.113', amount: '100000', slippageBps: 50, reachable: ['1.3.113'], assets: {},
      routes: [route({ expectedOut: '68000', minOut: '67660' })],
    };
    expect(swapQuoteChanged(frozen, live)).toBe(true);
    expect(frozen.route.expectedOut).toBe('70000');
    expect(frozen.route.minOut).toBe('69650');
    expect(frozenSwapSubmit(frozen, '1.2.5', false)).toEqual({
      type: 'executeSwapRoute',
      account: '1.2.5',
      fromAsset: '1.3.0',
      toAsset: '1.3.113',
      amount: '100000',
      slippageBps: 50,
      pools: ['1.19.1'],
      minToReceive: '69650',
      allowUnverified: false,
      ackHighImpact: false,
    });
  });

  it('does not treat an unchanged live quote as a change', () => {
    const frozen = freezeSwapQuote({
      fromId: '1.3.0', toId: '1.3.113', amount: '100000', slippageBps: 50, route: route(), assets: {},
    });
    const live: SwapRoutesView = {
      from: '1.3.0', to: '1.3.113', amount: '100000', slippageBps: 50, reachable: [], assets: {},
      routes: [route()],
    };
    expect(swapQuoteChanged(frozen, live)).toBe(false);
    expect(swapQuoteChanged(frozen, null)).toBe(false);
  });
});

describe('recipient lookup race', () => {
  it('ignores a late failure or success from an older query', () => {
    expect(acceptAccountLookup('bob', 'alice', 1, 2, null)).toBe('stale');
    expect(acceptAccountLookup('bob', 'alice', 1, 2, { name: 'alice', id: '1.2.1' })).toBe('stale');
    expect(acceptAccountLookup('bob', 'bob', 2, 2, { name: 'bob', id: '1.2.2' })).toEqual({ name: 'bob', id: '1.2.2' });
    expect(acceptAccountLookup('1.2.2', '1.2.2', 2, 2, { name: 'bob', id: '1.2.2' })).toEqual({ name: 'bob', id: '1.2.2' });
    expect(acceptAccountLookup('bob', 'bob', 2, 2, null)).toBe('missing');
    expect(acceptAccountLookup('carol', 'bob', 2, 2, { name: 'bob', id: '1.2.2' })).toBe('stale');
  });

  it('send page drops stale resolveAccount results', () => {
    const src = read('src/ui/send.tsx');
    expect(src).toContain('acceptAccountLookup');
    expect(src).toContain('lookupGen.current');
  });
});

describe('home cache and failure state', () => {
  afterEach(() => resetHomeCache());

  it('keeps balances per account and network, and does not leak another account', () => {
    writeHomeBalances('mainnet', '1.2.5', [{ asset_id: '1.3.0', amount: '100000', symbol: 'BTS', precision: 5 }]);
    expect(readHomeBalances('mainnet', '1.2.5')?.[0]?.amount).toBe('100000');
    expect(readHomeBalances('mainnet', '1.2.9')).toBeNull();
    expect(readHomeBalances('testnet', '1.2.5')).toBeNull();
    expect(homeCacheKey('mainnet', '1.2.5')).toBe('mainnet:1.2.5');
  });

  it('shows a failed balance state with retry instead of a permanent ellipsis', () => {
    const src = read('src/ui/home.tsx');
    expect(src).toContain('readHomeBalances');
    expect(src).toContain('balance-retry');
    expect(src).toContain("t('读取失败', 'Could not load')");
    expect(src).not.toContain('setBalances(null);\n    setPrices(null);');
  });
});

describe('popup route restore', () => {
  it('restores settings and send before the wallet paints', () => {
    expect(routeAfterPopupLoad('', '#/settings')).toEqual([{ name: 'home' }, { name: 'settings' }]);
    expect(routeAfterPopupLoad('', '#/send')).toEqual([{ name: 'home' }, { name: 'send' }]);
    const popup = read('src/ui/popup.tsx');
    expect(popup).toContain('savedPopupRoute === undefined');
    expect(popup).toContain('routeAfterPopupLoad(location.hash, savedPopupRoute)');
    expect(popup).not.toContain('useState<Route[]>(() => parseHash(location.hash))');
  });
});

describe('missing price cache', () => {
  it('remembers a confirmed absence of price and ignores a mismatched network', () => {
    const cache = emptyPriceCache('mainnet');
    rememberAssetPrice(cache, '1.3.999', null, 1_000);
    expect(cachedAssetBts(cache, 'mainnet', '1.3.999', 1_500)).toBeNull();
    expect(cachedAssetBts(cache, 'testnet', '1.3.999', 1_500)).toBeUndefined();
    rememberAssetPrice(cache, '1.3.113', 3.2, 1_000);
    expect(cachedAssetBts(cache, 'mainnet', '1.3.113', 1_500)).toBe(3.2);
    expect(normalizePriceCache({ network: 'mainnet', at: 1, btsCny: 0.5, btsUsd: 0.07, perAsset: { '1.3.999': { bts: null, at: 1 } } }, 'mainnet')?.perAsset['1.3.999']?.bts).toBeNull();
  });

  it('looks up several assets in parallel and persists the session cache', () => {
    const src = read('src/background/index.ts');
    expect(src).toContain('Promise.all(assetIds.map');
    expect(src).toContain('PRICE_SESSION_KEY');
    expect(src).toContain('rememberAssetPrice(priceCache, id, found.bts');
    expect(src).toContain('if (!found.failed) rememberAssetPrice');
  });
});

describe('user-facing labels', () => {
  it('uses Chinese role names and hides leftover jargon on the listed screens', () => {
    expect(keyRoleLabel('owner')).toBe('所有者权限');
    expect(keyRoleLabel('active')).toBe('活跃权限');
    expect(keyRoleLabel('active', 'en')).toBe('Active authority');
    expect(keyRoleLabel('memo')).toBe('备注密钥');
    expect(read('src/ui/accounts.tsx')).toContain('keyRoleLabel(k.role, lang)');
    expect(read('src/ui/accounts.tsx')).not.toContain('<span className="tag">{k.role}</span>');
    expect(read('src/ui/approval.tsx')).not.toContain('{c.id}{c.watchOnly');
    expect(read('src/ui/approval.tsx')).toContain('引用区块');
    expect(read('src/ui/approval.tsx')).not.toContain('ref_block {tx.ref_block_num}');
    expect(read('src/ui/networks.tsx')).toContain('每次连接都校验链标识');
    expect(read('src/ui/networks.tsx')).not.toContain('每次连接都校验 chain_id');
    expect(read('src/ui/accounts.tsx')).not.toContain("{a.id}{a.watchOnly");
  });
});

type Listener = (ev?: any) => void;

class FakeSocket {
  readyState = 0;
  onopen: Listener | null = null;
  onerror: Listener | null = null;
  onclose: Listener | null = null;
  onmessage: Listener | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private sawChainId = false;
  constructor(readonly url: string, private readonly plan: Record<string, { delayMs?: number; chainId?: string; fail?: boolean; hang?: boolean; failCalls?: boolean }>) {
    const spec = plan[url] ?? {};
    if (spec.hang) return;
    setTimeout(() => {
      if (spec.fail) {
        this.readyState = 3;
        this.onerror?.({});
        this.emit('close');
        return;
      }
      this.readyState = 1;
      this.onopen?.({});
    }, spec.delayMs ?? 0);
  }
  addEventListener(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }
  send(raw: string) {
    const msg = JSON.parse(raw);
    const spec = this.plan[this.url] ?? {};
    const method = Array.isArray(msg.params) ? msg.params[1] : '';
    if (this.sawChainId && spec.failCalls) return;
    if (method === 'get_chain_id') this.sawChainId = true;
    queueMicrotask(() => {
      const payload = { id: msg.id, result: method === 'get_chain_id' ? (spec.chainId ?? NETWORKS.mainnet.chainId) : { head_block_number: 1 } };
      this.onmessage?.({ data: JSON.stringify(payload) });
      this.emit('message', { data: JSON.stringify(payload) });
    });
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
    this.emit('close');
  }
  private emit(type: string, ev?: any) {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

describe('parallel node failover', () => {
  const Original = globalThis.WebSocket;

  afterEach(() => {
    globalThis.WebSocket = Original;
    vi.useRealTimers();
  });

  it('uses a shorter connect timeout than the request timeout', () => {
    expect(CONNECT_TIMEOUT_MS).toBeLessThan(10_000);
    expect(read('src/lib/chain.ts')).toContain('private readonly timeoutMs = 10_000');
  });

  it('keeps an earlier healthy node even when a later node answers faster', async () => {
    const plan = {
      'wss://first.example/ws': { delayMs: 80, chainId: NETWORKS.mainnet.chainId },
      'wss://fast.example/ws': { delayMs: 10, chainId: NETWORKS.mainnet.chainId },
    };
    const Mock = class extends FakeSocket {
      static OPEN = 1;
      constructor(url: string) { super(url, plan); }
    };
    globalThis.WebSocket = Mock as unknown as typeof WebSocket;
    const client = new ChainClient(NETWORKS.mainnet, 10_000, ['wss://first.example/ws', 'wss://fast.example/ws'], 400);
    await client.connect();
    expect(client.connectedUrl).toBe('wss://first.example/ws');
  });

  it('falls forward to a later node when the earlier node stays hung past the handshake timeout', async () => {
    const plan = {
      'wss://hung.example/ws': { hang: true, chainId: NETWORKS.mainnet.chainId },
      'wss://ready.example/ws': { delayMs: 10, chainId: NETWORKS.mainnet.chainId },
    };
    const Mock = class extends FakeSocket {
      static OPEN = 1;
      constructor(url: string) { super(url, plan); }
    };
    globalThis.WebSocket = Mock as unknown as typeof WebSocket;
    const client = new ChainClient(NETWORKS.mainnet, 10_000, ['wss://hung.example/ws', 'wss://ready.example/ws'], 180);
    const started = Date.now();
    await client.connect();
    const elapsed = Date.now() - started;
    expect(client.connectedUrl).toBe('wss://ready.example/ws');
    expect(elapsed).toBeGreaterThanOrEqual(160);
    expect(elapsed).toBeLessThan(360);
  });

  it('does not reconnect to the node that just failed during this failover', async () => {
    const plan = {
      'wss://first.example/ws': { delayMs: 5, chainId: NETWORKS.mainnet.chainId, failCalls: true },
      'wss://second.example/ws': { delayMs: 30, chainId: NETWORKS.mainnet.chainId },
    };
    const Mock = class extends FakeSocket {
      static OPEN = 1;
      constructor(url: string) { super(url, plan); }
    };
    globalThis.WebSocket = Mock as unknown as typeof WebSocket;
    const client = new ChainClient(NETWORKS.mainnet, 60, ['wss://first.example/ws', 'wss://second.example/ws'], 400);
    await client.connect();
    expect(client.connectedUrl).toBe('wss://first.example/ws');
    await client.call('database', 'get_dynamic_global_properties');
    expect(client.connectedUrl).toBe('wss://second.example/ws');
  });

  it('never keeps a node whose chain id does not match', async () => {
    const plan = {
      'wss://wrong.example/ws': { delayMs: 5, chainId: '00'.repeat(32) },
      'wss://right.example/ws': { delayMs: 20, chainId: NETWORKS.mainnet.chainId },
    };
    const Mock = class extends FakeSocket {
      static OPEN = 1;
      constructor(url: string) { super(url, plan); }
    };
    globalThis.WebSocket = Mock as unknown as typeof WebSocket;
    const client = new ChainClient(NETWORKS.mainnet, 10_000, ['wss://wrong.example/ws', 'wss://right.example/ws'], 400);
    await client.connect();
    expect(client.connectedUrl).toBe('wss://right.example/ws');
  });
});
