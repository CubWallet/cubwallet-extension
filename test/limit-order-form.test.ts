import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_LIMIT_RECV_SYMBOL, DEFAULT_LIMIT_SELL_SYMBOL, LIMIT_ORDER_DAY_CHIPS, LIMIT_ORDER_PCT_CHIPS,
  canPlaceLimitOrder, describeOpenLimitOrder, invertLimitPriceText, limitDaysFromInput, limitExpirationFromDays,
  openOrderMinReceive, resolveLimitPlaceAmounts, sellAmountFromReceive, typedLimitPrice,
} from '../src/lib/limit-order-form';
import { LIMIT_ORDER_EXPIRATION_MAX } from '../src/lib/limit-order';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('shared limit-order form helpers', () => {
  it('keeps the wallet Swap → Limit defaults and chips', () => {
    expect(DEFAULT_LIMIT_SELL_SYMBOL).toBe('BTS');
    expect(DEFAULT_LIMIT_RECV_SYMBOL).toBe('USD');
    expect([...LIMIT_ORDER_DAY_CHIPS]).toEqual(['1', '7', '28']);
    expect([...LIMIT_ORDER_PCT_CHIPS]).toEqual([1, 5, 10]);
  });

  it('inverts a typed price and rebuilds the sell amount from a receive amount', () => {
    expect(invertLimitPriceText('2', 4)).toBe('0.5');
    expect(typedLimitPrice('0.5', true, 5)).toBe('2');
    expect(sellAmountFromReceive(20000n, 5, 4, '2')).toBe(100000n);
    expect(resolveLimitPlaceAmounts({
      side: 'sell', sellAmount: '1', buyAmount: '', price: '2', sellPrecision: 5, receivePrecision: 4,
    })).toEqual({ sellAmt: 100000n, recvAmt: 20000n });
    expect(resolveLimitPlaceAmounts({
      side: 'buy', sellAmount: '', buyAmount: '2', price: '2', sellPrecision: 5, receivePrecision: 4,
    }).sellAmt).toBe(100000n);
  });

  it('enables place only when the pair, price and the edited side amount are present', () => {
    expect(canPlaceLimitOrder({ sellId: '1.3.0', receiveId: '1.3.121', price: '0.01', side: 'sell', sellAmount: '1', buyAmount: '' })).toBe(true);
    expect(canPlaceLimitOrder({ sellId: '1.3.0', receiveId: '1.3.121', price: '0.01', side: 'buy', sellAmount: '', buyAmount: '1' })).toBe(true);
    expect(canPlaceLimitOrder({ sellId: '1.3.0', receiveId: '1.3.121', price: '', side: 'sell', sellAmount: '1', buyAmount: '' })).toBe(false);
    expect(canPlaceLimitOrder({ sellId: '1.3.0', receiveId: '1.3.121', price: '0.01', side: 'sell', sellAmount: '', buyAmount: '1' })).toBe(false);
  });

  it('uses the same expiration and custom-day rule as the wallet form', () => {
    expect(limitDaysFromInput('  ')).toBe('forever');
    expect(limitDaysFromInput('14')).toBe('14');
    expect(limitExpirationFromDays('forever')).toBe(LIMIT_ORDER_EXPIRATION_MAX);
    expect(limitExpirationFromDays('abc')).toBe(limitExpirationFromDays('28'));
  });

  it('describes an open order with min receive, price, local expiry and take profit', () => {
    expect(openOrderMinReceive('100000', '100000', '7000')).toBe(7000n);
    const view = describeOpenLimitOrder({
      id: '1.7.1',
      expiration: LIMIT_ORDER_EXPIRATION_MAX,
      for_sale: '100000',
      sell_price: { base: { amount: '100000', asset_id: '1.3.0' }, quote: { amount: '7000', asset_id: '1.3.113' } },
      on_fill: [[0, { fee_asset_id: '1.3.0', spread_percent: 100, size_percent: 10000, expiration_seconds: 86400, repeat: false }]],
    }, { symbol: 'BTS', precision: 5 }, { symbol: 'CNY', precision: 4 }, 'zh');
    expect(view.sellText).toBe('1 BTS');
    expect(view.minReceiveText).toBe('0.7 CNY');
    expect(view.priceText).toContain('1 BTS');
    expect(view.priceText).toContain('CNY');
    expect(view.expirationLabel).toBe('永久');
    expect(view.takeProfitText).toContain('一次性止盈');
  });

  it('wires the wallet and the trade Swap limit form to the shared helpers', () => {
    const orders = read('src/ui/orders.tsx');
    const trade = read('apps/trade/src/components/SwapLimitForm.tsx');
    expect(orders).toContain("from '../lib/limit-order-form'");
    expect(orders).toContain('invertLimitPriceText as invertPriceText');
    expect(orders).toContain('sellAmountFromReceive');
    expect(trade).toContain("from '../../../../src/lib/limit-order-form'");
    expect(trade).toContain('describeOpenLimitOrder');
    expect(trade).toContain("t('至少买入', 'Min receive')");
    expect(trade).toContain('order-tp-days');
    expect(trade).toContain('HelpTip');
    expect(trade).toContain('wlById.get(a.id)');
    expect(trade).toContain('w.sign([op])');
    expect(trade).not.toContain('function invertPriceText');
    expect(trade).not.toContain('function sellAmountFromReceive');
    expect(orders).not.toContain('function invertPriceText');
    expect(orders).not.toContain('function sellAmountFromReceive');
  });
});
