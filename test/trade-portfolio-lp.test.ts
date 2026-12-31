// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolObject } from '../src/lib/swap';
import { quoteWithdraw } from '../src/lib/swap';
import { lpShareTitle, proportionalAmounts, redeemableAmounts } from '../apps/trade/src/lib/pool-display';
import {
  buildLpHolding, chunkIds, isLpShareAsset, lpDisplayHidesSecrets, lpPoolHref, lpRouteIndex,
  missingLpHolding, pendingLpHolding, poolIdOfShareAsset, portfolioPriceBts, uniquePoolIds,
  valueLpUnderlying,
} from '../apps/trade/src/lib/portfolio-lp';
import { invalidateHydratedPools, loadPoolsByObjectIds } from '../apps/trade/src/lib/pool-chain';
import type { PoolView } from '../apps/trade/src/lib/pool-display';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const pool: PoolObject = {
  id: '1.19.541',
  asset_a: '1.3.0',
  asset_b: '1.3.121',
  balance_a: '10000000',
  balance_b: '200000',
  share_asset: '1.3.6642',
  taker_fee_percent: 100,
  withdrawal_fee_percent: 0,
  virtual_value: '0',
};
const bts = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const usd = { id: '1.3.121', symbol: 'USD', precision: 4 };

function view(over: Partial<PoolView> = {}): PoolView {
  return {
    pool,
    assetA: bts,
    assetB: usd,
    sharePrecision: 5,
    shareSupply: 100_00000n,
    maxSupply: 10n ** 15n,
    verify: { verified: true, factoryShare: true, risks: [], assetRisks: [] },
    ...over,
  };
}

const db = vi.hoisted(() => vi.fn());
vi.mock('../apps/trade/src/lib/chain', () => ({
  chain: { db: (...args: unknown[]) => db(...args), onStatus: () => {} },
  readCustomTradeNode: () => '',
  tradeNodeList: () => [],
  writeCustomTradeNode: (url: string) => url,
}));

afterEach(() => {
  db.mockReset();
  invalidateHydratedPools();
});

describe('portfolio LP shares', () => {
  it('detects factory and other share assets from for_liquidity_pool', () => {
    expect(isLpShareAsset({ for_liquidity_pool: '1.19.541' })).toBe(true);
    expect(poolIdOfShareAsset({ for_liquidity_pool: '1.19.2' })).toBe('1.19.2');
    expect(isLpShareAsset({ for_liquidity_pool: undefined })).toBe(false);
    expect(isLpShareAsset({ for_liquidity_pool: '1.3.0' })).toBe(false);
    expect(isLpShareAsset(null)).toBe(false);
  });

  it('names a share by the pool pair and taker fee, without share symbols or ids', () => {
    expect(lpShareTitle(bts, usd, 100, 'zh')).toBe('BTS/USD LPTOKEN · 1%');
    expect(lpShareTitle(usd, bts, 20, 'en')).toBe('BTS/USD LPTOKEN · 0.2%');
    const holding = buildLpHolding(view(), 25_00000n, [pool]);
    expect(holding.titleZh).toBe('BTS/USD LPTOKEN · 1%');
    expect(holding.titleEn).toBe('BTS/USD LPTOKEN · 1%');
    expect(holding.href).toBe('#/pool/BTS/USD?fee=1');
    expect(lpDisplayHidesSecrets(holding)).toBe(true);
    expect(holding.titleZh).toContain('LPTOKEN');
    expect(holding.titleZh).not.toMatch(/LPTOKEN\.\d|1\.(2|3|19)\./);
    expect(holding.href).not.toMatch(/1\.(2|3|19)\./);
  });

  it('values the pre-fee proportional reserves and keeps after-fee redeemable separate', () => {
    const shares = 25_00000n;
    const supply = 100_00000n;
    const prop = proportionalAmounts(pool, shares, supply);
    expect(prop).toEqual({ a: 2_500_000n, b: 50_000n });
    const feePool = { ...pool, withdrawal_fee_percent: 50 };
    const redeem = redeemableAmounts(feePool, shares, supply);
    const quoted = quoteWithdraw(feePool, shares, supply);
    expect(redeem.a).toBe(quoted.receiveA);
    expect(redeem.a).toBeLessThan(prop.a);
    const holding = buildLpHolding(view({ pool: feePool }), shares, [feePool]);
    expect(holding.breakdown).toBe('≈ 25 BTS + 5 USD');
    expect(holding.redeemBreakdown).toBe('≈ 24.875 BTS + 4.975 USD');
    expect(holding.withdrawalFeeTagZh).toBe('撤资费 0.5%');
    expect(holding.href).toContain('wd=0.5');
    const usdValue = valueLpUnderlying(holding.underlying, (id) => (id === '1.3.0' ? 1 : 100), 0.01);
    // 25 BTS * 0.01 + 5 USD * 100 BTS * 0.01
    expect(usdValue).toBeCloseTo(5.25);
  });

  it('uses the same portfolio price path and leaves unpriced underlyings without a value', () => {
    const tokens = [{ id: '1.3.121', priceBts: 80 }];
    const liquidity = new Map([['1.3.999', { price_bts: 3 }]]);
    expect(portfolioPriceBts('1.3.0', tokens, liquidity)).toBe(1);
    expect(portfolioPriceBts('1.3.121', tokens, liquidity)).toBe(80);
    expect(portfolioPriceBts('1.3.999', tokens, liquidity)).toBe(3);
    expect(portfolioPriceBts('1.3.111', tokens, liquidity)).toBeNull();
    const holding = buildLpHolding(view(), 25_00000n, [pool]);
    expect(valueLpUnderlying(holding.underlying, (id) => portfolioPriceBts(id, tokens, liquidity), 0.02)).toBeCloseTo(8.5);
    expect(valueLpUnderlying(holding.underlying, (id) => (id === '1.3.0' ? 1 : null), 0.02)).toBeNull();
  });

  it('handles empty pools, missing pools and loading placeholders', () => {
    const empty = buildLpHolding(view({ pool: { ...pool, balance_a: '0', balance_b: '0' }, shareSupply: 0n }), 10n, [pool]);
    expect(empty.empty).toBe(true);
    expect(empty.breakdown).toBe('≈ 0 BTS + 0 USD');
    expect(valueLpUnderlying(empty.underlying, () => 1, 0.01)).toBeCloseTo(0);
    const pending = pendingLpHolding(5, 10n);
    expect(pending.status).toBe('loading');
    expect(pending.titleZh).toBe('LPTOKEN');
    expect(pending.titleEn).toBe('LPTOKEN');
    const missing = missingLpHolding(5, 10n);
    expect(missing.status).toBe('missing');
    expect(lpDisplayHidesSecrets(missing)).toBe(true);
  });

  it('batches pool object ids and links with the pools-page href helper', () => {
    expect(uniquePoolIds(['1.19.2', '1.19.2', '1.3.0', null, '1.19.9'])).toEqual(['1.19.2', '1.19.9']);
    expect(chunkIds(Array.from({ length: 101 }, (_, i) => `1.19.${i}`), 100)).toHaveLength(2);
    const other = { ...pool, id: '1.19.600', balance_a: '1', balance_b: '1' };
    expect(lpRouteIndex(pool, [other, pool])).toBe(1);
    expect(lpPoolHref(view(), [other, pool])).toBe('#/pool/BTS/USD?fee=1');
    expect(read('apps/trade/src/lib/pool-chain.ts')).toContain("chain.db<Array<Record<string, unknown> | null>>('get_objects', chunk)");
    expect(read('apps/trade/src/lib/portfolio.ts')).toContain('loadPoolsByObjectIds');
    expect(read('apps/trade/src/pages/Portfolio.tsx')).toContain('lp-holdings');
    expect(read('apps/trade/src/pages/Portfolio.tsx')).toContain("t('LPTOKEN', 'LPTOKEN')");
    expect(read('apps/trade/src/pages/Portfolio.tsx')).not.toContain('流动池份额');
    const portfolio = read('apps/trade/src/pages/Portfolio.tsx');
    const lpRow = portfolio.slice(portfolio.indexOf('function LpShareRow'), portfolio.indexOf('export function PortfolioPage'));
    expect(lpRow).toContain("t('池子', 'Pool')");
    expect(lpRow).not.toContain('holding-transfer');
    expect(lpRow).not.toContain("t('转账', 'Transfer')");
    expect(lpRow).toContain('lp-col-a');
    expect(lpRow).toContain('lp-col-b');
    expect(lpRow).toContain('lp-col-shares');
    expect(lpRow).toContain('lp-col-pool');
    expect(lpRow).toContain('lp-col-portfolio');
    expect(lpRow).toContain('lp-hold-mobile');
    expect(portfolio).toContain("t('资产 A', 'Asset A')");
    expect(portfolio).toContain("t('资产 B', 'Asset B')");
    expect(portfolio).toContain("t('占池', 'Pool share')");
    expect(portfolio).toContain("t('占总资产', 'Of portfolio')");
    const css = read('apps/trade/src/styles.css');
    expect(css).toContain('.lp-hold-list { display: flex; flex-direction: column; gap: 4px; }');
    expect(css).toContain('padding: 6px 8px;');
    expect(css).not.toContain('.lp-hold { flex-wrap: wrap; }');
    expect(css).toContain('.lp-hold { flex-wrap: nowrap;');
    expect(css).toContain('.lp-hold-mobile { display: none; }');
    expect(css).toContain('.lp-hold-head, .lp-hold-cols, .lp-hold-port { display: none; }');
    expect(read('apps/trade/src/pages/Discover.tsx')).toContain('holding-mini-lp');
    expect(read('apps/trade/src/pages/Discover.tsx')).toContain("t('LPTOKEN', 'LPTOKEN')");
    expect(read('apps/trade/src/components/Activity.tsx')).toContain("t('LPTOKEN', 'LPTOKEN')");
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain("t('LPTOKEN', 'LPTOKEN')");
  });

  it('loads pools with batched get_objects instead of one call per share', async () => {
    const pools = [
      { ...pool, id: '1.19.541' },
      { ...pool, id: '1.19.542', share_asset: '1.3.6643', asset_b: '1.3.113' },
    ];
    db.mockImplementation(async (method: string, ids: string[]) => {
      if (method === 'get_objects' && ids[0]?.startsWith('1.19.')) return ids.map((id) => pools.find((p) => p.id === id) ?? null);
      if (method === 'get_assets') {
        return ids.map((id) => {
          if (id === '1.3.0') return { id, symbol: 'BTS', precision: 5, issuer: '1.2.3' };
          if (id === '1.3.121') return { id, symbol: 'USD', precision: 4, issuer: '1.2.0' };
          if (id === '1.3.113') return { id, symbol: 'CNY', precision: 4, issuer: '1.2.0' };
          if (id === '1.3.6642') return { id, symbol: 'LPTOKEN.1', precision: 5, issuer: '1.2.3', dynamic_asset_data_id: '2.3.6642', for_liquidity_pool: '1.19.541' };
          if (id === '1.3.6643') return { id, symbol: 'LPTOKEN.2', precision: 5, issuer: '1.2.3', dynamic_asset_data_id: '2.3.6643', for_liquidity_pool: '1.19.542' };
          return null;
        });
      }
      if (method === 'get_objects') return ids.map((id) => ({ id, current_supply: '10000000' }));
      throw new Error(method);
    });
    const views = await loadPoolsByObjectIds(['1.19.541', '1.19.542', '1.19.541']);
    expect(views).toHaveLength(2);
    expect(views.map((v) => v.assetB.symbol).sort()).toEqual(['CNY', 'USD']);
    const poolGets = db.mock.calls.filter((c) => c[0] === 'get_objects' && Array.isArray(c[1]) && String(c[1][0]).startsWith('1.19.'));
    expect(poolGets).toHaveLength(1);
    expect(poolGets[0]![1]).toEqual(['1.19.541', '1.19.542']);
  });
});
