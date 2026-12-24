import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NETWORKS } from '../src/lib/networks';
import { Chain } from '../apps/manage/src/lib/chain';
import { RpcCache, STATIC_TTL_MS, TICKER_CACHE_TTL_MS } from '../apps/manage/src/lib/rpc-cache';
import { nodePrefKey, readPinnedNode, writePinnedNode, normalizeManageNodeUrl, httpsPageBlocksPlainWs, HTTPS_PLAIN_WS_HINT } from '../apps/manage/src/lib/node-pref';
import { chainInfo, type Provider } from '../apps/manage/src/lib/wallet';
import { TICKER_TTL_MS } from '../apps/manage/src/lib/valuation';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Handler = (msg: { id: number; method: string; params: unknown[] }, socket: FakeSocket) => void;

class FakeSocket {
  readyState = 0;
  onopen: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  closed = false;
  sent: Array<{ id: number; method: string; params: unknown[] }> = [];
  constructor(
    readonly url: string,
    private readonly delayMs: number,
    private readonly handler: Handler,
    private readonly fail = false,
  ) {
    queueMicrotask(() => {
      setTimeout(() => {
        if (this.closed) return;
        if (this.fail) {
          this.onerror?.();
          this.onclose?.();
          return;
        }
        this.readyState = 1;
        this.onopen?.();
      }, this.delayMs);
    });
  }
  send(data: string) {
    const msg = JSON.parse(data) as { id: number; method: string; params: unknown[] };
    this.sent.push(msg);
    this.handler(msg, this);
  }
  reply(id: number, result: unknown) {
    this.onmessage?.({ data: JSON.stringify({ id, result }) });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
}

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

const MAIN = NETWORKS.mainnet.chainId;
const TEST = NETWORKS.testnet.chainId;

describe('manage node preference', () => {
  beforeEach(() => {
    (globalThis as { localStorage: Storage }).localStorage = memoryStorage();
  });

  it('stores pinned nodes per network and clears auto mode', () => {
    writePinnedNode('mainnet', 'wss://api.bitshares.dev');
    writePinnedNode('testnet', 'wss://testnet.dex.trading/');
    expect(readPinnedNode('mainnet')).toBe('wss://api.bitshares.dev');
    expect(readPinnedNode('testnet')).toBe('wss://testnet.dex.trading/');
    writePinnedNode('mainnet', null);
    expect(readPinnedNode('mainnet')).toBeNull();
    expect(localStorage.getItem(nodePrefKey('testnet'))).toBe('wss://testnet.dex.trading/');
  });

  it('accepts custom ws and wss node urls', () => {
    expect(normalizeManageNodeUrl('wss://example.com/ws')).toBe('wss://example.com/ws');
    expect(normalizeManageNodeUrl('ws://127.0.0.1:8090')).toBe('ws://127.0.0.1:8090');
    expect(normalizeManageNodeUrl('ws://192.168.68.179:8090')).toBe('ws://192.168.68.179:8090');
    expect(normalizeManageNodeUrl('ws://10.0.0.2:8090')).toBe('ws://10.0.0.2:8090');
    expect(normalizeManageNodeUrl('ws://172.16.0.10:8090')).toBe('ws://172.16.0.10:8090');
    expect(normalizeManageNodeUrl('ws://bitshares.local:8090')).toBe('ws://bitshares.local:8090');
    expect(normalizeManageNodeUrl('ws://node.local:8090')).toBe('ws://node.local:8090');
    expect(() => normalizeManageNodeUrl('https://example.com')).toThrow(/ws/);
    expect(() => normalizeManageNodeUrl('ftp://192.168.1.10:8090')).toThrow(/ws/);
    expect(() => normalizeManageNodeUrl('ws://user:pass@192.168.1.10:8090')).toThrow(/用户名/);
  });

  it('warns when an HTTPS page tries a non-local plaintext ws:// node', () => {
    expect(httpsPageBlocksPlainWs('ws://192.168.68.179:8090', { protocol: 'https:' })).toBe(true);
    expect(httpsPageBlocksPlainWs('ws://10.0.0.2:8090', { protocol: 'https:' })).toBe(true);
    expect(httpsPageBlocksPlainWs('ws://node.local:8090', { protocol: 'https:' })).toBe(true);
    expect(httpsPageBlocksPlainWs('ws://127.0.0.1:8090', { protocol: 'https:' })).toBe(false);
    expect(httpsPageBlocksPlainWs('ws://localhost:8090', { protocol: 'https:' })).toBe(false);
    expect(httpsPageBlocksPlainWs('wss://api.bitshares.dev', { protocol: 'https:' })).toBe(false);
    expect(httpsPageBlocksPlainWs('ws://192.168.68.179:8090', { protocol: 'chrome-extension:' })).toBe(false);
    expect(httpsPageBlocksPlainWs('ws://192.168.68.179:8090', { protocol: 'moz-extension:' })).toBe(false);
    expect(HTTPS_PLAIN_WS_HINT).toMatch(/HTTPS 网页无法直连非本机明文 ws:\/\//);
    expect(HTTPS_PLAIN_WS_HINT).toMatch(/扩展内置管理页/);
    expect(HTTPS_PLAIN_WS_HINT).toMatch(/wss:\/\//);
    expect(HTTPS_PLAIN_WS_HINT).toMatch(/本机端口转发/);
  });

  it('reads an optional wallet node from chainInfo', async () => {
    const provider = {
      request: async () => ({ chainId: MAIN, network: 'mainnet', node: 'wss://api.bts.mobi/ws' }),
    } as unknown as Provider;
    await expect(chainInfo(provider)).resolves.toMatchObject({ network: 'mainnet', node: 'wss://api.bts.mobi/ws' });
  });

  it('exposes the wallet node from bts_chainId', () => {
    const bg = readFileSync(join(__dirname, '../src/background/index.ts'), 'utf8');
    expect(bg).toContain("case 'bts_chainId':");
    expect(bg).toContain('walletRpcNodeUrl(clients[n]?.connectedUrl ?? null, settings.networks[n])');
    expect(bg).toContain('return node ? { chainId: NETWORKS[n].chainId, network: n, node }');
  });
});

describe('manage rpc cache', () => {
  it('dedupes in-flight identical calls', async () => {
    const cache = new RpcCache();
    let hits = 0;
    const fetcher = async () => {
      hits += 1;
      await new Promise((r) => setTimeout(r, 20));
      return { latest: '1' };
    };
    const [a, b] = await Promise.all([
      cache.wrap('database', 'get_ticker', ['BTS', 'CNY'], fetcher),
      cache.wrap('database', 'get_ticker', ['BTS', 'CNY'], fetcher),
    ]);
    expect(a).toEqual(b);
    expect(hits).toBe(1);
  });

  it('expires ticker cache after 7 seconds so the 8 second refresh can see new prices', async () => {
    expect(TICKER_CACHE_TTL_MS).toBe(7000);
    expect(TICKER_TTL_MS).toBe(7000);
    let now = 1_000;
    const cache = new RpcCache(() => now);
    await cache.wrap('database', 'get_ticker', ['BTS', 'CNY'], async () => ({ latest: '25' }));
    now += 6999;
    expect(cache.peek('database', 'get_ticker', ['BTS', 'CNY'])).toEqual({ latest: '25' });
    now += 2;
    expect(cache.peek('database', 'get_ticker', ['BTS', 'CNY'])).toBeUndefined();
  });

  it('keeps static assets longer than tickers and clears volatile data on refresh', async () => {
    let now = 1_000;
    const cache = new RpcCache(() => now);
    await cache.wrap('database', 'get_assets', [['1.3.0']], async () => [{ id: '1.3.0', symbol: 'BTS' }]);
    await cache.wrap('database', 'get_ticker', ['BTS', 'CNY'], async () => ({ latest: '25' }));
    now += TICKER_CACHE_TTL_MS + 1;
    expect(cache.peek('database', 'get_ticker', ['BTS', 'CNY'])).toBeUndefined();
    expect(cache.peek('database', 'get_assets', [['1.3.0']])).toEqual([{ id: '1.3.0', symbol: 'BTS' }]);
    now += STATIC_TTL_MS;
    expect(cache.peek('database', 'get_assets', [['1.3.0']])).toBeUndefined();
    await cache.wrap('database', 'get_ticker', ['BTS', 'CNY'], async () => ({ latest: '26' }));
    cache.invalidateVolatile();
    expect(cache.peek('database', 'get_ticker', ['BTS', 'CNY'])).toBeUndefined();
  });

  it('splits get_objects so cached 1.3 assets are not fetched again', async () => {
    const cache = new RpcCache();
    cache.rememberObjects([{ id: '1.3.0', symbol: 'BTS' }, { id: '1.3.113', symbol: 'CNY' }]);
    const fetcher = vi.fn(async (params: unknown[]) => {
      const ids = params[0] as string[];
      return ids.map((id) => ({ id, symbol: id }));
    });
    const rows = await cache.wrap('database', 'get_objects', [['1.3.0', '1.3.121', '1.3.113'], false], fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toEqual([['1.3.121'], false]);
    expect(rows).toEqual([{ id: '1.3.0', symbol: 'BTS' }, { id: '1.3.121', symbol: '1.3.121' }, { id: '1.3.113', symbol: 'CNY' }]);
  });

  it('clears everything when the network or node changes', async () => {
    const cache = new RpcCache();
    await cache.wrap('database', 'get_assets', [['1.3.0']], async () => [{ id: '1.3.0' }]);
    cache.clearAll();
    expect(cache.peek('database', 'get_assets', [['1.3.0']])).toBeUndefined();
  });
});

describe('manage chain connections', () => {
  const sockets: FakeSocket[] = [];
  let chain: Chain;

  function makeChain(opts: {
    delay?: Record<string, number>;
    fail?: Set<string>;
    hang?: Set<string>;
    chainId?: Record<string, string>;
    heartbeatMs?: number;
    rpcTimeoutMs?: number;
    hangHeartbeat?: boolean;
  } = {}) {
    sockets.length = 0;
    let verified = 0;
    chain = new Chain({
      heartbeatMs: opts.heartbeatMs ?? 0,
      rpcTimeoutMs: opts.rpcTimeoutMs ?? 80,
      createSocket: (url) => {
        const socket = new FakeSocket(
          url,
          opts.delay?.[url] ?? 5,
          (msg, sock) => {
            const method = msg.params[1];
            if (method === 'get_chain_id') {
              verified += 1;
              if (opts.hangHeartbeat && verified === 2) return;
              sock.reply(msg.id, opts.chainId?.[url] ?? MAIN);
              return;
            }
            if (opts.hang?.has(String(method))) return;
            sock.reply(msg.id, { method, echo: msg.params[2] });
          },
          opts.fail?.has(url) ?? false,
        );
        sockets.push(socket);
        return socket;
      },
    });
    return chain;
  }

  beforeEach(() => {
    (globalThis as { localStorage: Storage }).localStorage = memoryStorage();
  });

  afterEach(() => {
    for (const s of sockets) s.close();
  });

  it('races nodes and keeps the fastest verified connection', async () => {
    const c = makeChain({
      delay: {
        'wss://api.bitshares.dev': 40,
        'wss://api.bts.mobi/ws': 5,
        'wss://dex.iobanker.com/ws': 50,
        'wss://api.dex.trading/': 50,
        'ws://127.0.0.1:8090': 60,
      },
    });
    await c.db('get_dynamic_global_properties');
    expect(c.node).toBe('wss://api.bts.mobi/ws');
    expect(sockets.filter((s) => s.url !== 'wss://api.bts.mobi/ws').every((s) => s.closed)).toBe(true);
  });

  it('prefers the wallet node and falls back to racing when it fails', async () => {
    const preferred = makeChain({
      delay: { 'wss://api.bitshares.dev': 5, 'wss://dex.iobanker.com/ws': 5 },
    });
    preferred.setWalletNode('wss://dex.iobanker.com/ws', 'mainnet');
    await preferred.db('get_chain_id');
    expect(preferred.node).toBe('wss://dex.iobanker.com/ws');

    const fallback = makeChain({
      fail: new Set(['wss://dex.iobanker.com/ws']),
      delay: { 'wss://api.bitshares.dev': 5 },
    });
    fallback.setWalletNode('wss://dex.iobanker.com/ws', 'mainnet');
    await fallback.db('get_dynamic_global_properties');
    expect(fallback.node).toBe('wss://api.bitshares.dev');
  });

  it('switches to a wallet node discovered after the first race, unless a node is pinned', async () => {
    const c = makeChain({
      delay: {
        'wss://api.bitshares.dev': 5,
        'wss://api.bts.mobi/ws': 40,
        'wss://dex.iobanker.com/ws': 8,
      },
    });
    await c.db('get_dynamic_global_properties');
    expect(c.node).toBe('wss://api.bitshares.dev');
    await c.syncWalletNode('wss://dex.iobanker.com/ws', 'mainnet');
    expect(c.node).toBe('wss://dex.iobanker.com/ws');

    writePinnedNode('mainnet', 'wss://api.bitshares.dev');
    await c.usePinnedNode('wss://api.bitshares.dev');
    await c.syncWalletNode('wss://dex.iobanker.com/ws', 'mainnet');
    expect(c.node).toBe('wss://api.bitshares.dev');
  });

  it('uses a pinned custom node and can return to auto selection', async () => {
    const c = makeChain({ delay: { 'wss://custom.example/ws': 5, 'wss://api.bitshares.dev': 8 } });
    await c.usePinnedNode('wss://custom.example/ws');
    expect(readPinnedNode('mainnet')).toBe('wss://custom.example/ws');
    expect(c.node).toBe('wss://custom.example/ws');
    await c.usePinnedNode(null);
    expect(readPinnedNode('mainnet')).toBeNull();
    expect(c.node).toBeTruthy();
  });

  it('connects to a LAN ws:// node on the extension manage page', async () => {
    const lan = 'ws://192.168.68.179:8090';
    const c = makeChain({ delay: { [lan]: 5, 'wss://api.bitshares.dev': 20 } });
    await c.usePinnedNode(lan);
    expect(readPinnedNode('mainnet')).toBe(lan);
    expect(c.node).toBe(lan);
    await c.syncWalletNode(lan, 'mainnet');
    expect(c.node).toBe(lan);
  });

  it('refuses a non-local ws:// node on an HTTPS manage page with a clear hint', async () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'https:' } });
    try {
      const c = makeChain({ delay: { 'wss://api.bitshares.dev': 5 } });
      await expect(c.usePinnedNode('ws://192.168.68.179:8090')).rejects.toThrow(HTTPS_PLAIN_WS_HINT);
      expect(readPinnedNode('mainnet')).toBeNull();
    } finally {
      if (previous) Object.defineProperty(globalThis, 'location', previous);
      else delete (globalThis as { location?: unknown }).location;
    }
  });

  it('resets to the matching network node list after a network switch', async () => {
    const c = makeChain({
      chainId: {
        'wss://api.bitshares.dev': MAIN,
        'wss://testnet.dex.trading/': TEST,
        'ws://127.0.0.1:8090': TEST,
      },
      delay: { 'wss://testnet.dex.trading/': 5, 'ws://127.0.0.1:8090': 20 },
    });
    await c.db('get_chain_id');
    c.setNetwork('testnet');
    await c.db('get_chain_id');
    expect(c.network).toBe('testnet');
    expect(['wss://testnet.dex.trading/', 'ws://127.0.0.1:8090']).toContain(c.node);
  });

  it('does not close the socket when a single RPC times out', async () => {
    const c = makeChain({ hang: new Set(['get_objects']), rpcTimeoutMs: 40 });
    const slow = c.db('get_objects', ['1.3.0']);
    const fast = c.db('get_dynamic_global_properties');
    await expect(fast).resolves.toMatchObject({ method: 'get_dynamic_global_properties' });
    await expect(slow).rejects.toThrow(/timeout/);
    expect(sockets.some((s) => !s.closed && s.url === c.node)).toBe(true);
    await expect(c.db('get_ticker', 'BTS', 'CNY')).resolves.toMatchObject({ method: 'get_ticker' });
  });

  it('reconnects after heartbeat failure and reports status', async () => {
    const statuses: Array<{ node: string; connected: boolean }> = [];
    const c = makeChain({ heartbeatMs: 40, hangHeartbeat: true, rpcTimeoutMs: 30 });
    c.onStatus = (s) => statuses.push(s);
    await c.db('get_dynamic_global_properties');
    const firstNode = c.node;
    expect(firstNode).toBeTruthy();
    await new Promise((r) => setTimeout(r, 180));
    expect(statuses.some((s) => !s.connected) || sockets.filter((s) => s.closed).length > 0).toBe(true);
    await c.db('get_dynamic_global_properties');
    expect(c.node).toBeTruthy();
  });

  it('reuses cached get_ticker calls through chain.db', async () => {
    const c = makeChain();
    await c.db('get_ticker', 'BTS', 'CNY');
    await c.db('get_ticker', 'BTS', 'CNY');
    const tickerSends = sockets.flatMap((s) => s.sent).filter((m) => m.params[1] === 'get_ticker');
    expect(tickerSends).toHaveLength(1);
    c.invalidateVolatile();
    await c.db('get_ticker', 'BTS', 'CNY');
    expect(sockets.flatMap((s) => s.sent).filter((m) => m.params[1] === 'get_ticker')).toHaveLength(2);
  });
});
