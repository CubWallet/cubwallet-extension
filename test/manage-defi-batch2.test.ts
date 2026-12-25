import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetMonogram } from '../src/lib/asset-identicon';
import { isDustHolding, splitDustHoldings } from '../apps/manage/src/lib/holdings';
import { linkedOrderPriceAmounts, orderPriceMoved } from '../apps/manage/src/lib/orders-board';
import { creditBorrowSlice, creditFeeRiskTone, isHighCreditFee } from '../apps/manage/src/lib/credit-borrow';
import { proposeToggleVisible } from '../apps/manage/src/lib/propose';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('manage DeFi batch 2 helpers', () => {
  it('falls back to prefix letters when the suffix after the dot is numeric', () => {
    expect(assetMonogram('CNY1.0').text).toBe('CN');
    expect(assetMonogram('THUMBSUP.1').text).toBe('TH');
    expect(assetMonogram('ASSET.21').text).toBe('AS');
    expect(assetMonogram('XBTSX.HIVE')).toMatchObject({ text: 'HI', gateway: true });
    expect(assetMonogram('HONEST.USD')).toMatchObject({ text: 'US', gateway: true });
  });

  it('folds holdings below one cent, including zero and unpriced rows', () => {
    expect(isDustHolding(null)).toBe(true);
    expect(isDustHolding(0)).toBe(true);
    expect(isDustHolding(0.009)).toBe(true);
    expect(isDustHolding(0.01)).toBe(false);
    const split = splitDustHoldings([
      { symbol: 'BTS', fiat: 12 },
      { symbol: 'DUST', fiat: 0 },
      { symbol: 'NONE', fiat: null },
      { symbol: 'TINY', fiat: 0.004 },
    ]);
    expect(split.visible.map((r) => r.symbol)).toEqual(['BTS']);
    expect(split.dust).toHaveLength(3);
    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain('overview-dust-toggle');
    expect(overview).toContain('overview-alloc-stack');
    expect(overview).toContain('splitDustHoldings');
  });

  it('links a target order price to the receive amount and keeps sell quantity adjustable', () => {
    expect(linkedOrderPriceAmounts({
      sellAmount: '10', targetPrice: '0.04', sellPrecision: 5, receivePrecision: 4,
    })).toEqual({ newSell: '10', newReceive: '0.4' });
    expect(linkedOrderPriceAmounts({
      sellAmount: '2.5', targetPrice: '1.2', sellPrecision: 5, receivePrecision: 5,
    })).toEqual({ newSell: '2.5', newReceive: '3' });
    expect(orderPriceMoved(0.04, '0.05')).toBe(true);
    expect(orderPriceMoved(0.04, '0.04')).toBe(false);
    const orders = read('../apps/manage/src/pages/Orders.tsx');
    expect(orders).toContain('目标价格');
    expect(orders).toContain('当前参考市价');
    expect(orders).toContain('orders-target-price');
    expect(orders).not.toContain('新的卖出数量（改价）');
  });

  it('flags credit fees at or above 10 percent and slices borrow amounts', () => {
    expect(isHighCreditFee(10_000)).toBe(false);
    expect(isHighCreditFee(100_000)).toBe(true);
    expect(isHighCreditFee(900_000)).toBe(true);
    expect(creditFeeRiskTone(100_000)).toBe('warn');
    expect(creditFeeRiskTone(900_000)).toBe('danger');
    expect(creditBorrowSlice(1000n, 25)).toBe(250n);
    expect(creditBorrowSlice(1000n, 100)).toBe(1000n);
    const credit = read('../apps/manage/src/pages/Credit.tsx');
    expect(credit).toContain('credit-high-fee');
    expect(credit).toContain('credit-borrow-pct');
    expect(credit).toContain('credit-borrow-preview');
  });

  it('hides the compact propose toggle until a wallet is connected', () => {
    expect(proposeToggleVisible('none', false)).toBe(false);
    expect(proposeToggleVisible('detecting', false)).toBe(false);
    expect(proposeToggleVisible('ready', false)).toBe(false);
    expect(proposeToggleVisible('ready', true)).toBe(true);
    const app = read('../apps/manage/src/App.tsx');
    expect(app).not.toContain('<ProposeBar />');
    expect(app).toContain('menu-btn');
    expect(app).toContain('drawer-mask');
    const propose = read('../apps/manage/src/components/propose.tsx');
    expect(propose).toContain('改为提案');
    expect(propose).not.toContain('改为提案（批准足够后才执行）');
    const pools = read('../apps/manage/src/pages/Pools.tsx');
    expect(pools).toContain('pool-v2-inline');
    expect(pools).toContain('share-pill');
    const flash = read('../apps/manage/src/pages/Flash.tsx');
    expect(flash).toContain('flash-fund-card');
    expect(flash).toContain('radio-dot');
    expect(flash).not.toContain('setEditId(mine[0]!.id)');
    const css = read('../apps/manage/src/styles.css');
    expect(css).toContain('--side: #fafafa');
    expect(css).toContain('@media (max-width: 860px)');
    expect(css).toContain('.primary:disabled');
  });
});
