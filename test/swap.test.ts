import { describe, it, expect } from 'vitest';
import { quoteExchange, marketFee, minToReceive, preExchangeState, rankPools, sortPair, marketRestriction, SwapAsset, PoolObject } from '../src/lib/swap';
import { popupBounds } from '../src/lib/popup-position';
import { validateExplorerUrl, explorerLink, defaultSettings, normalizeSettings, applyNodeEdit } from '../src/lib/settings';

// Real mainnet data (read-only snapshot 2026-11-29): pool 1.19.253 XBTSX.USDT/XBTSX.ETC and its two latest exchanges.
const USDT: SwapAsset = { id: '1.3.5589', symbol: 'XBTSX.USDT', precision: 6, options: { flags: 71, market_fee_percent: 8, max_market_fee: '10000000000000', extensions: { reward_percent: 500, whitelist_market_fee_sharing: [] } as any } };
const ETC: SwapAsset = { id: '1.3.6241', symbol: 'XBTSX.ETC', precision: 7, options: { flags: 1, market_fee_percent: 10, max_market_fee: '10000000000000', extensions: { reward_percent: 0, whitelist_market_fee_sharing: [] } as any } };
const ASSETS = { [USDT.id]: USDT, [ETC.id]: ETC };
const POST: PoolObject = { id: '1.19.253', asset_a: '1.3.5589', asset_b: '1.3.6241', balance_a: 569389628, balance_b: 989685860, share_asset: '1.3.6242', taker_fee_percent: 30, withdrawal_fee_percent: 10, virtual_value: '563516863662260080' };
// op 1.11.1402912983 (latest) and 1.11.1402911702 (previous): sell ETC, receive USDT; fees [maker ETC, taker market USDT, pool taker USDT]
const OPS = [
  { sell: 987709n, received: 566092n, fees: [987n, 453n, 1704n] as [bigint, bigint, bigint] },
  { sell: 986725n, received: 566656n, fees: [986n, 453n, 1706n] as [bigint, bigint, bigint] },
];

describe('liquidity pool exchange quote (bitshares-core formula)', () => {
  it('current state is a*b', () => {
    expect(BigInt(POST.balance_a) * BigInt(POST.balance_b)).toBe(BigInt(POST.virtual_value));
  });
  it('reproduces two real consecutive mainnet exchanges exactly (received + all 3 fees)', () => {
    let state = POST;
    for (const op of OPS) {
      const pre = preExchangeState(state, ETC.id, op.sell, op.received, op.fees);
      const q = quoteExchange(pre, ETC.id, op.sell, ASSETS);
      expect(q.receiveAsset).toBe(USDT.id);
      expect(q.receive).toBe(op.received);
      expect([q.makerMarketFee, q.takerMarketFee, q.poolTakerFee]).toEqual(op.fees);
      // applying the result to pre gives the post state again
      expect(BigInt(pre.balance_b) + q.poolReceives).toBe(BigInt(state.balance_b));
      expect(BigInt(pre.balance_a) - q.poolPays).toBe(BigInt(state.balance_a));
      state = pre;
    }
  });
  it('rounds the new counter balance up (pool never loses to rounding)', () => {
    const pool: PoolObject = { ...POST, balance_a: 1000, balance_b: 1000, virtual_value: '1000000', taker_fee_percent: 0 };
    const plain: SwapAsset = { id: '1.3.5589', symbol: 'A', precision: 0, options: { flags: 0, market_fee_percent: 0, max_market_fee: 0 } };
    const q = quoteExchange(pool, POST.asset_a, 3n, { '1.3.5589': plain, '1.3.6241': { ...plain, id: '1.3.6241', symbol: 'B' } });
    // new_a = 1003, new_b = ceil(1e6/1003) = 998 -> 2 out (floor would give 3)
    expect(q.delta).toBe(2n);
    expect(q.receive).toBe(2n);
  });
  it('market fee: flag off -> 0; taker_fee_percent extension; max_market_fee cap', () => {
    const a: SwapAsset = { id: '1.3.1', symbol: 'X', precision: 0, options: { flags: 0, market_fee_percent: 100, max_market_fee: 1000 } };
    expect(marketFee(a, 10000n, true)).toBe(0n);
    a.options.flags = 1;
    expect(marketFee(a, 10000n, true)).toBe(100n);
    expect(marketFee(a, 10000n, false)).toBe(100n); // no extension -> maker percent
    a.options.extensions = { taker_fee_percent: 25 };
    expect(marketFee(a, 10000n, false)).toBe(25n);
    a.options.extensions = { taker_fee_percent: 0 };
    expect(marketFee(a, 10000n, false)).toBe(0n);
    a.options.market_fee_percent = 0;
    expect(marketFee(a, 10000n, true)).toBe(0n);
    a.options.market_fee_percent = 5000;
    expect(marketFee(a, 10000n, true)).toBe(1000n); // capped
    expect(marketFee(a, 1999n, true)).toBe(999n); // floor
  });
  it('rejects bad inputs like the evaluator', () => {
    expect(() => quoteExchange(POST, '1.3.0', 1n, ASSETS)).toThrow(/不包含/);
    expect(() => quoteExchange(POST, ETC.id, 0n, ASSETS)).toThrow();
    expect(() => quoteExchange({ ...POST, balance_a: 0 }, ETC.id, 1n, ASSETS)).toThrow(/注资/);
  });
  it('price impact grows with size; slippage -> min_to_receive', () => {
    const small = quoteExchange(POST, ETC.id, 1000n, ASSETS), big = quoteExchange(POST, ETC.id, 500000000n, ASSETS);
    expect(small.priceImpactBps).toBeLessThan(1);
    expect(big.priceImpactBps).toBeGreaterThan(3000);
    expect(big.totalCostBps).toBeGreaterThan(big.priceImpactBps);
    expect(minToReceive(566092n, 50)).toBe(563261n); // 0.5%
    expect(minToReceive(1n, 50)).toBe(1n);
    expect(() => minToReceive(100n, 6000)).toThrow();
  });
  it('rankPools picks the largest output; sortPair orders by instance', () => {
    const deeper = { ...POST, id: '1.19.999', balance_a: 5693896280, balance_b: 9896858600, virtual_value: (5693896280n * 9896858600n).toString() };
    const r = rankPools([POST, { ...POST, id: '1.19.1', balance_a: 0 }, deeper], ETC.id, 100000000n, ASSETS);
    expect(r[0]!.pool.id).toBe('1.19.999');
    expect(r[2]!.error).toBeTruthy();
    expect(sortPair('1.3.10', '1.3.9')).toEqual(['1.3.9', '1.3.10']);
  });
  it('market white/black lists', () => {
    expect(marketRestriction(USDT, ETC)).toBeNull();
    expect(marketRestriction({ ...USDT, options: { ...USDT.options, blacklist_markets: [ETC.id] } }, ETC)).toMatch(/黑名单/);
    expect(marketRestriction(USDT, { ...ETC, options: { ...ETC.options, whitelist_markets: ['1.3.0'] } })).toMatch(/白名单/);
  });
});

describe('approval popup placement', () => {
  it('top-right under the toolbar', () => {
    expect(popupBounds({ left: 100, top: 50, width: 1200, height: 900 })).toEqual({ left: 100 + 1200 - 360 - 16, top: 130, width: 360, height: 620 });
  });
  it('clamped inside small windows; no window -> size only', () => {
    expect(popupBounds({ left: 0, top: 0, width: 300, height: 500 })).toEqual({ left: 0, top: 0, width: 360, height: 620 });
    expect(popupBounds({ left: -1920, top: 0, width: 1920, height: 1080 }).left).toBe(-1920 + 1920 - 360 - 16);
    expect(popupBounds(null)).toEqual({ width: 360, height: 620 });
  });
});

describe('explorer (BitSharesScan)', () => {
  it('defaults and routes', () => {
    const d = defaultSettings();
    expect(d.networks.mainnet.explorer).toBe('https://bitsharescan.github.io/');
    expect(d.networks.testnet.explorer).toBe('https://bitsharescan.github.io/?network=testnet');
    expect(explorerLink(d.networks.mainnet.explorer, 'tx', 'a306bcfe')).toBe('https://bitsharescan.github.io/#/tx/a306bcfe');
    expect(explorerLink(d.networks.testnet.explorer, 'account', 'init0')).toBe('https://bitsharescan.github.io/?network=testnet#/account/init0');
    expect(explorerLink('https://bitsharescan.github.io/#/', 'tx', 'a306bcfe')).toBe('https://bitsharescan.github.io/#/tx/a306bcfe');
    expect(explorerLink('', 'tx', 'x')).toBeNull();
  });
  it('validation + setExplorer + normalize', () => {
    expect(validateExplorerUrl('https://bitsharescan.github.io/#/')).toBe('https://bitsharescan.github.io/');
    expect(() => validateExplorerUrl('http://x.io')).toThrow(/https/);
    expect(() => validateExplorerUrl('https://x.io/#/tx/1')).toThrow(/#/);
    expect(validateExplorerUrl('')).toBe('');
    const n = applyNodeEdit(defaultSettings().networks.mainnet, { op: 'setExplorer', url: 'https://my.scan/' }, 'mainnet');
    expect(n.explorer).toBe('https://my.scan/');
    const old = normalizeSettings({ version: 1, networks: { mainnet: { nodes: [], active: null, es: '' } } });
    expect(old.networks.mainnet.explorer).toBe('https://bitsharescan.github.io/');
    expect(normalizeSettings({ version: 1, networks: { mainnet: { nodes: [], active: null, es: '', explorer: 'javascript:alert(1)' } } }).networks.mainnet.explorer).toBe('https://bitsharescan.github.io/');
  });
  it('migrates previous BitSharesScan defaults and keeps a custom explorer', () => {
    const migrated = normalizeSettings({
      version: 1,
      networks: {
        mainnet: { nodes: [], active: null, es: '', explorer: 'https://bitsharescan.deed.page/' },
        testnet: { nodes: [], active: null, es: '', explorer: 'https://bitsharescan.deed.page/?network=testnet' },
      },
    });
    expect(migrated.networks.mainnet.explorer).toBe('https://bitsharescan.github.io/');
    expect(migrated.networks.testnet.explorer).toBe('https://bitsharescan.github.io/?network=testnet');
    expect(explorerLink(migrated.networks.mainnet.explorer, 'tx', 'abc')).toBe('https://bitsharescan.github.io/#/tx/abc');
    const hashed = normalizeSettings({
      version: 1,
      networks: { mainnet: { nodes: [], active: null, es: '', explorer: 'https://bitsharescan.deed.page/#/' } },
    });
    expect(hashed.networks.mainnet.explorer).toBe('https://bitsharescan.github.io/');
    const custom = normalizeSettings({
      version: 1,
      networks: {
        mainnet: { nodes: [], active: null, es: '', explorer: 'https://my-explorer.example/' },
        testnet: { nodes: [], active: null, es: '', explorer: '' },
      },
    });
    expect(custom.networks.mainnet.explorer).toBe('https://my-explorer.example/');
    expect(custom.networks.testnet.explorer).toBe('');
  });
});
