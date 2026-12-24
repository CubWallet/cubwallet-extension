import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RpcCache } from '../apps/manage/src/lib/rpc-cache';
import {
  HEAD_BLOCK_REFRESH_MS,
  applyHeadBlockOffline,
  applyHeadBlockSuccess,
  emptyHeadBlockView,
  fetchLatestHeadBlock,
  formatHeadBlockDigits,
  formatHeadBlockLabel,
  headBlockExplorerUrl,
  headBlockHoverTitle,
  parseHeadBlock,
  shouldPollHeadBlock,
  shouldResetHeadBlock,
  visibleHeadBlockView,
} from '../apps/manage/src/lib/head-block';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('manage head block helpers', () => {
  it('reads head_block_number and optional time from dynamic global properties', () => {
    expect(parseHeadBlock({ head_block_number: 109123456, time: '2026-12-24T05:18:00' })).toEqual({
      number: 109123456,
      time: '2026-12-24T05:18:00',
    });
    expect(parseHeadBlock({ head_block_number: '42' })).toEqual({ number: 42, time: null });
    expect(parseHeadBlock({ head_block_number: 0 })).toBeNull();
    expect(parseHeadBlock(null)).toBeNull();
    expect(parseHeadBlock({ id: '2.1.0' })).toBeNull();
  });

  it('formats a compact tabular label in Chinese and English', () => {
    expect(HEAD_BLOCK_REFRESH_MS).toBe(3000);
    expect(formatHeadBlockDigits(109123456)).toBe('109,123,456');
    expect(formatHeadBlockLabel(109123456, true)).toBe('区块 #109,123,456');
    expect(formatHeadBlockLabel(109123456, false)).toBe('Block #109,123,456');
    expect(formatHeadBlockLabel(null, true)).toBe('区块 —');
    expect(formatHeadBlockLabel(null, false)).toBe('Block —');
  });

  it('builds explorer links for mainnet and testnet and rejects invalid heights', () => {
    expect(headBlockExplorerUrl('mainnet', 109123456)).toBe('https://bitsharescan.github.io/#/block/109123456');
    expect(headBlockExplorerUrl('testnet', 88)).toBe('https://bitsharescan.github.io/?network=testnet#/block/88');
    expect(headBlockExplorerUrl('mainnet', null)).toBeNull();
    expect(headBlockExplorerUrl('mainnet', 0)).toBeNull();
  });

  it('shows local block time on hover and marks an offline node', () => {
    expect(headBlockHoverTitle({
      time: '2026-12-24T05:18:00',
      stale: false,
      zh: true,
      timeZone: 'UTC',
    })).toBe('最新区块时间 2026-12-24 05:18:00');
    expect(headBlockHoverTitle({
      time: '2026-12-24T05:18:00',
      stale: true,
      zh: false,
      timeZone: 'UTC',
    })).toBe('Latest block time 2026-12-24 05:18:00 (node offline)');
    expect(headBlockHoverTitle({ time: null, stale: true, zh: true })).toBe('节点未连接');
    expect(headBlockHoverTitle({ time: null, stale: false, zh: false })).toBe('Latest block number');
  });

  it('polls only while the node is connected and the page is visible', () => {
    expect(shouldPollHeadBlock({ connected: true, hidden: false })).toBe(true);
    expect(shouldPollHeadBlock({ connected: true, hidden: true })).toBe(false);
    expect(shouldPollHeadBlock({ connected: false, hidden: false })).toBe(false);
  });

  it('resets on network or node switch and keeps the last height while offline', () => {
    expect(shouldResetHeadBlock(
      { network: 'mainnet', node: 'wss://api.bitshares.dev' },
      { network: 'testnet', node: '' },
    )).toBe(true);
    expect(shouldResetHeadBlock(
      { network: 'mainnet', node: 'wss://api.bitshares.dev' },
      { network: 'mainnet', node: 'wss://dex.iobanker.com/ws' },
    )).toBe(true);
    expect(shouldResetHeadBlock(
      { network: 'mainnet', node: 'wss://api.bitshares.dev' },
      { network: 'mainnet', node: '' },
    )).toBe(false);

    const live = applyHeadBlockSuccess(
      emptyHeadBlockView({ network: 'mainnet', node: 'wss://api.bitshares.dev' }),
      { number: 100, time: '2026-12-24T05:18:00' },
      { network: 'mainnet', node: 'wss://api.bitshares.dev' },
    );
    expect(live).toMatchObject({ number: 100, stale: false });
    expect(applyHeadBlockOffline(live)).toMatchObject({ number: 100, stale: true });
    expect(applyHeadBlockSuccess(live, { number: 9, time: null }, { network: 'testnet', node: 'wss://testnet.dex.trading/' }))
      .toEqual(live);
    expect(visibleHeadBlockView(live, { network: 'testnet', node: '' })).toEqual(
      emptyHeadBlockView({ network: 'testnet', node: '' }),
    );
    expect(visibleHeadBlockView(live, { network: 'mainnet', node: 'wss://dex.iobanker.com/ws' }).number).toBeNull();
    expect(visibleHeadBlockView(live, { network: 'mainnet', node: '' }).number).toBe(100);
  });
});

describe('manage head block fetch', () => {
  it('calls get_dynamic_global_properties and reuses a fresh cache entry', async () => {
    let now = 1_000;
    const cache = new RpcCache(() => now);
    const db = vi.fn(async () => ({ head_block_number: 77, time: '2026-12-24T01:00:00' }));
    await cache.wrap('database', 'get_dynamic_global_properties', [], db);
    expect(db).toHaveBeenCalledTimes(1);

    now = 1_000 + HEAD_BLOCK_REFRESH_MS - 1;
    const client = {
      cache,
      db: <T,>(method: string, ...params: unknown[]) => cache.wrap('database', method, params, () => db()) as Promise<T>,
    };
    await expect(fetchLatestHeadBlock(client)).resolves.toEqual({ number: 77, time: '2026-12-24T01:00:00' });
    expect(db).toHaveBeenCalledTimes(1);
  });

  it('drops a dynamic-global cache entry older than the poll interval', async () => {
    let now = 5_000;
    const cache = new RpcCache(() => now);
    const db = vi.fn()
      .mockResolvedValueOnce({ head_block_number: 10, time: '2026-12-24T01:00:00' })
      .mockResolvedValueOnce({ head_block_number: 11, time: '2026-12-24T01:00:03' });
    await cache.wrap('database', 'get_dynamic_global_properties', [], db);

    now = 5_000 + HEAD_BLOCK_REFRESH_MS;
    const client = {
      cache,
      db: <T,>(method: string, ...params: unknown[]) => cache.wrap('database', method, params, () => db()) as Promise<T>,
    };
    await expect(fetchLatestHeadBlock(client)).resolves.toEqual({ number: 11, time: '2026-12-24T01:00:03' });
    expect(db).toHaveBeenCalledTimes(2);
  });

  it('returns null on disconnect or RPC failure without throwing', async () => {
    const cache = new RpcCache();
    const client = {
      cache,
      db: async () => { throw new Error('connection closed'); },
    };
    await expect(fetchLatestHeadBlock(client)).resolves.toBeNull();
  });
});

describe('manage head block UI wiring', () => {
  it('places the merged chain capsule on both manage builds', () => {
    const app = read('../apps/manage/src/App.tsx');
    expect(app).toContain('<ChainStatus />');
    const chain = read('../apps/manage/src/components/ChainStatus.tsx');
    expect(chain).toContain('data-testid="head-block"');
    expect(chain).toContain('data-testid="chain-status"');
    expect(chain).toContain('<NodePanel');
    const ui = read('../apps/manage/src/components/HeadBlockCapsule.tsx');
    expect(ui).toContain('data-testid="head-block"');
    expect(ui).toContain('fetchLatestHeadBlock');
    expect(ui).toContain('HEAD_BLOCK_REFRESH_MS');
    expect(ui).toContain('shouldResetHeadBlock');
    expect(ui).toContain('visibleHeadBlockView');
    expect(ui).toContain('chain.network === s.network');
    expect(ui).toContain('visibilitychange');
    const css = read('../apps/manage/src/styles.css');
    expect(css).toContain('.head-block-num');
    expect(css).toContain('tabular-nums');
    expect(css).toContain('var(--card)');
    expect(css).toContain('var(--ink)');
    expect(css).toContain('.chain-capsule');
    expect(css).toContain('max-width: 1360px');
  });
});
