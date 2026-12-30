import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalHash, href, parseRoute } from '../apps/trade/src/lib/router';
import {
  amountUsdOf, assetFullName, assetMatchesQuery, filterAndSortPickerAssets, listedAssetName, pickerBalanceView,
  priceBtsOf, sortPickerAssets, usdValueOf, visiblePickerRange, type PickerAsset,
} from '../apps/trade/src/lib/swap-picker';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const row = (partial: Partial<PickerAsset> & Pick<PickerAsset, 'id' | 'symbol'>): PickerAsset => ({
  name: partial.name ?? partial.symbol,
  precision: partial.precision ?? 5,
  balanceRaw: partial.balanceRaw ?? 0n,
  units: partial.units ?? 0,
  usd: partial.usd ?? null,
  ...partial,
});

describe('trade swap routes', () => {
  it('uses #/swap and rewrites old aggregator links while keeping the pair', () => {
    expect(parseRoute('#/swap?pay=bts&recv=usd')).toEqual({ page: 'swap', pay: 'BTS', recv: 'USD' });
    expect(href({ page: 'swap' })).toBe('#/swap');
    expect(canonicalHash('#/aggregator?pay=CNY&recv=BTS')).toBe('#/swap?pay=CNY&recv=BTS');
    expect(canonicalHash('#/swap?pay=BTS')).toBe('#/swap?pay=BTS');
    expect(canonicalHash('#/tokens')).toBe('#/tokens');
  });

  it('renames the trade UI to Swap and keeps picker search wiring', () => {
    const header = read('apps/trade/src/components/Header.tsx');
    const page = read('apps/trade/src/pages/Swap.tsx');
    const form = read('apps/trade/src/components/SwapForm.tsx');
    const picker = read('apps/trade/src/components/TokenPicker.tsx');
    expect(header).toContain("label: 'Swap'");
    expect(header).not.toMatch(/聚合/);
    expect(page).not.toMatch(/聚合/);
    expect(form).not.toMatch(/聚合/);
    expect(picker).not.toMatch(/聚合/);
    expect(picker).toContain('搜索代号、名称或 1.3.x');
    expect(picker).toContain('选择卖出资产');
    expect(picker).toContain('选择买入资产');
    expect(picker).toContain('已验证(白名单)');
    expect(picker).toContain('picker-name');
    expect(page).toContain("t('限价', 'Limit')");
    expect(read('apps/trade/src/components/SwapLimitForm.tsx')).toContain('order-continue');
    expect(picker).toContain('SWAP_QUICK_SYMBOLS');
    expect(form).toContain('fetchAggregatorAssets');
    expect(form).toContain('AGGREGATOR_QUOTE_REFRESH_MS');
    expect(form).toContain('流动池');
    expect(form).not.toContain('formatAggregatorRoute');
  });
});

describe('trade swap token picker', () => {
  it('resolves full names from curated labels, then a short chain name, then the symbol', () => {
    expect(assetFullName({ symbol: 'CNY', description: '{"main":"1 Chinese Yuan, 1元人民币","short_name":"Yuan"}' })).toBe('人民币 / Chinese Yuan');
    expect(assetFullName({ symbol: 'CNY', description: '{"short_name":"Yuan"}' })).toBe('人民币 / Chinese Yuan');
    expect(assetFullName({ symbol: 'USD' })).toBe('美元 / US Dollar');
    expect(assetFullName({ symbol: 'GOLD' })).toBe('黄金 / Gold');
    expect(assetFullName({ symbol: 'DEFI', description: 'BTSDAO是一个去中心化自治组织，致力于推动 BitShares 生态发展与社区治理。', siteName: 'DEFI (DAOswap governance token)' })).toBe('DEFI (DAOswap governance token)');
    expect(assetFullName({ symbol: 'BOND.CNY', description: '用于池子和网格的交易媒介，这段链上描述明显超过可读名称长度，因此界面应改用资产缩写而不是整段说明文字。' })).toBe('BOND.CNY');
    expect(assetFullName({ symbol: 'BOND.CNY', description: '{"main":"用于池子和网格的交易媒介，相当于稳定币。","short_name":"Bond CNY"}' })).toBe('Bond CNY');
    expect(assetFullName({ symbol: 'CNC', description: 'Global China Cash(CNC) 1 CNC = 1 CNY.' })).toBe('CNC');
    expect(assetFullName({ symbol: 'HONEST.CNYSHORT', description: '{"main":"HONEST.CNYSHORT is a longer description that should not be shown as the asset name"' })).toBe('HONEST.CNYSHORT');
    expect(assetFullName({ symbol: 'HONEST.CNYSHORT', description: '{"main":"Honest CNY Short","short_name":"CNYS"}' })).toBe('Honest CNY Short');
    expect(assetFullName({ symbol: 'FOO.BAR', description: '1 Foo Bar token' })).toBe('FOO.BAR');
    expect(assetFullName({ symbol: 'BTS', description: '', siteName: 'BitShares' })).toBe('BitShares');
    expect(assetFullName({ symbol: 'FOO.BAR' })).toBe('FOO.BAR');
    expect(listedAssetName('CNY', 'bitCNY (smartcoin)')).toBe('人民币 / Chinese Yuan');
    expect(listedAssetName('USD', 'bitUSD (smartcoin)')).toBe('美元 / US Dollar');
    expect(listedAssetName('EUR', 'bitEUR (smartcoin)')).toBe('欧元 / Euro');
    expect(listedAssetName('FOO.BAR', '1 Foo Bar token')).toBe('FOO.BAR');
  });

  it('searches by name, symbol or 1.3.x id', () => {
    const assets = [
      row({ id: '1.3.0', symbol: 'BTS', name: 'BitShares' }),
      row({ id: '1.3.113', symbol: 'CNY', name: '人民币 / Chinese Yuan', searchText: '人民币 Chinese Yuan 1 Chinese Yuan, 1元人民币 Yuan' }),
      row({ id: '1.3.121', symbol: 'USD', name: 'bitUSD (smartcoin)' }),
    ];
    expect(assets.filter((a) => assetMatchesQuery(a, 'yuan')).map((a) => a.symbol)).toEqual(['CNY']);
    expect(assets.filter((a) => assetMatchesQuery(a, 'bts')).map((a) => a.symbol)).toEqual(['BTS']);
    expect(assets.filter((a) => assetMatchesQuery(a, '1.3.121')).map((a) => a.symbol)).toEqual(['USD']);
    expect(filterAndSortPickerAssets(assets, 'smartcoin').map((a) => a.id)).toEqual(['1.3.121']);
    expect(assetMatchesQuery({ id: '1.3.200', symbol: 'CNC', name: 'CNC', searchText: 'Global China Cash(CNC) 1 CNC = 1 CNY.' }, 'cny')).toBe(true);
  });

  it('sorts assets with a balance first by USD value, then leaves the rest in place', () => {
    const assets = [
      row({ id: '1.3.121', symbol: 'USD', name: 'bitUSD', balanceRaw: 0n, usd: null }),
      row({ id: '1.3.0', symbol: 'BTS', name: 'BitShares', balanceRaw: 100000n, units: 1, usd: 0.02 }),
      row({ id: '1.3.113', symbol: 'CNY', name: 'Yuan', balanceRaw: 20000n, units: 2, usd: 0.28 }),
      row({ id: '1.3.5925', symbol: 'DEFI', name: 'DEFI', balanceRaw: 0n, usd: null }),
    ];
    expect(sortPickerAssets(assets).map((a) => a.symbol)).toEqual(['CNY', 'BTS', 'USD', 'DEFI']);
    expect(filterAndSortPickerAssets(assets, 's').map((a) => a.symbol)).toEqual(['BTS', 'USD']);
  });

  it('uses the same BTS/USD pricing as the rest of the trade site and shows — when price is missing', () => {
    const tokens = [{ id: '1.3.113', priceBts: 8 }];
    const liquidity = new Map([['1.3.999', { price_bts: 2 }]]);
    expect(priceBtsOf('1.3.0', tokens, liquidity)).toBe(1);
    expect(priceBtsOf('1.3.113', tokens, liquidity)).toBe(8);
    expect(priceBtsOf('1.3.999', tokens, liquidity)).toBe(2);
    expect(priceBtsOf('1.3.1', tokens, liquidity)).toBeNull();
    expect(usdValueOf(2, 8, 0.01)).toBeCloseTo(0.16);
    expect(usdValueOf(2, null, 0.01)).toBeNull();
    expect(amountUsdOf('1.5', 8, 0.01)).toBeCloseTo(0.12);
    expect(pickerBalanceView(false, 100000n, 5, 1)).toBeNull();
    expect(pickerBalanceView(true, 0n, 5, 0)).toBeNull();
    expect(pickerBalanceView(true, 100000n, 5, null)).toEqual({ usdText: '—', amountText: '1' });
    expect(pickerBalanceView(true, 100000n, 5, 1.2)).toEqual({ usdText: '$1.20', amountText: '1' });
  });

  it('windows a long picker list so only nearby rows render', () => {
    expect(visiblePickerRange(0, 360, 200)).toEqual({ start: 0, end: 15 });
    const mid = visiblePickerRange(580, 360, 200);
    expect(mid.start).toBeGreaterThan(0);
    expect(mid.end - mid.start).toBeLessThan(30);
    expect(visiblePickerRange(0, 360, 0)).toEqual({ start: 0, end: 0 });
  });
});
