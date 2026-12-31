import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bucketToCandle, groupCandles, bookSide, bookClickFill, displayedBookLevel, displayedBookRows, formatBookAmount, limitOrderAmounts, orderPrice, toChainTime, fromChainTime, fmtPrice, spread, TIMEFRAMES, expirationIn } from '../apps/trade/src/lib/market';
import { swapPrice, swapsToCandles, deepestPool } from '../apps/trade/src/lib/poolhist';
import { parseRoute, href, canonicalHash } from '../apps/trade/src/lib/router';
import { SHOW_DISCOVER } from '../apps/trade/src/lib/pages';
import { swapOp, limitOrderOp, cancelOrderOp } from '../apps/trade/src/lib/wallet';

const P = { '1.3.0': 5, '1.3.5925': 4, '1.3.5589': 6 };
const bucket = (base: string, quote: string, o: [number, number], c: [number, number], h: [number, number], l: [number, number]) => ({
  key: { base, quote, seconds: 3600, open: '2026-11-30T00:00:00' },
  open_base: o[0], open_quote: o[1], close_base: c[0], close_quote: c[1], high_base: h[0], high_quote: h[1], low_base: l[0], low_quote: l[1],
  base_volume: 500000, quote_volume: 1000000,
});

describe('trade: market math', () => {
  it('bucket → candle when the token is the quote side (price in base units)', () => {
    // base BTS (5), quote DEFI (4): 8000 sat BTS / 10000 sat DEFI = 0.08 BTS per 1 DEFI
    const c = bucketToCandle(bucket('1.3.0', '1.3.5925', [8000, 10000], [9000, 10000], [10000, 10000], [7000, 10000]), '1.3.5925', P)!;
    expect(c.open).toBeCloseTo(0.08); expect(c.close).toBeCloseTo(0.09); expect(c.high).toBeCloseTo(0.1); expect(c.low).toBeCloseTo(0.07);
    expect(c.volume).toBeCloseTo(5); // base volume in BTS
    expect(c.t).toBe(Date.UTC(2026, 10, 30));
  });
  it('bucket → candle when the token is the base side (inverted; high/low from all four)', () => {
    // base BTS is the token, quote USDT (6): 1e5 sat BTS (1 BTS) vs 900 sat USDT (0.0009) => 0.0009 USDT/BTS
    const c = bucketToCandle(bucket('1.3.0', '1.3.5589', [100000, 900], [100000, 1000], [100000, 800], [100000, 1100]), '1.3.0', P)!;
    expect(c.open).toBeCloseTo(0.0009); expect(c.close).toBeCloseTo(0.001);
    expect(c.high).toBeCloseTo(0.0011); expect(c.low).toBeCloseTo(0.0008);
    expect(c.volume).toBeCloseTo(1); // quote volume in USDT
  });
  it('unrelated bucket is ignored', () => {
    expect(bucketToCandle(bucket('1.3.0', '1.3.5589', [1, 1], [1, 1], [1, 1], [1, 1]), '1.3.5925', P)).toBeNull();
  });
  it('groups candles', () => {
    const cs = [0, 1, 2, 3, 4].map((i) => ({ t: i * 3600_000, open: i, high: i + 0.5, low: i - 0.5, close: i + 0.1, volume: 1 }));
    const g = groupCandles(cs, 4, 3600);
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ open: 0, close: 3.1, high: 3.5, low: -0.5, volume: 4 });
  });
  it('timeframes stay within the 200-bucket node limit per page window', () => {
    for (const tf of TIMEFRAMES) expect(tf.span / tf.bucket / tf.group).toBeLessThanOrEqual(200);
  });
  it('order book side with cumulative size', () => {
    const r = bookSide([{ price: '0.08', quote: '10', base: '0.8' }, { price: '0.079', quote: '5', base: '0.395' }]);
    expect(r[1]).toEqual({ price: 0.079, amount: 5, total: 0.395, cum: 15 });
    expect(spread(0.079, 0.08)!.pct).toBeCloseTo(1.25);
  });
  it('limit click on 卖1 / 卖3 fills that ask price and asks 1..N cumulative size', () => {
    // get_order_book asks are best-first: 卖1 cheapest, then 卖2, 卖3.
    const asks = bookSide([
      { price: '1.01', quote: '1.5', base: '1.515' },
      { price: '1.02', quote: '2.25', base: '2.295' },
      { price: '1.03', quote: '3', base: '3.09' },
      { price: '1.04', quote: '9', base: '9.36' },
    ]);
    const shown = displayedBookRows(asks, 'asks');
    expect(shown.map((r) => r.price)).toEqual([1.04, 1.03, 1.02, 1.01]);
    // 卖1 is the bottom visible ask (closest to mid); 卖3 is two rows above it.
    expect(displayedBookLevel('asks', shown.length - 1, shown.length)).toBe(1);
    expect(displayedBookLevel('asks', shown.length - 3, shown.length)).toBe(3);
    expect(shown[shown.length - 1]!.price).toBe(1.01);
    expect(shown[shown.length - 3]!.price).toBe(1.03);
    expect(bookClickFill(asks, 1, 5)).toEqual({ price: 1.01, amount: '1.5' });
    expect(bookClickFill(asks, 3, 5)).toEqual({ price: 1.03, amount: '6.75' }); // 1.5+2.25+3, not 卖3+卖4
    expect(bookClickFill(asks, 3, 5)!.amount).not.toBe('3');
  });
  it('limit click on 买1 / 买3 fills that bid price and bids 1..N cumulative size', () => {
    // get_order_book bids are best-first: 买1 highest, then 买2, 买3.
    const bids = bookSide([
      { price: '0.99', quote: '4', base: '3.96' },
      { price: '0.98', quote: '1.25', base: '1.225' },
      { price: '0.97', quote: '2.5', base: '2.425' },
      { price: '0.96', quote: '8', base: '7.68' },
    ]);
    const shown = displayedBookRows(bids, 'bids');
    expect(shown.map((r) => r.price)).toEqual([0.99, 0.98, 0.97, 0.96]);
    expect(displayedBookLevel('bids', 0, shown.length)).toBe(1);
    expect(displayedBookLevel('bids', 2, shown.length)).toBe(3);
    expect(shown[0]!.price).toBe(0.99);
    expect(shown[2]!.price).toBe(0.97);
    expect(bookClickFill(bids, 1, 5)).toEqual({ price: 0.99, amount: '4' });
    expect(bookClickFill(bids, 3, 5)).toEqual({ price: 0.97, amount: '7.75' }); // 4+1.25+2.5, not 买3+买4
    expect(bookClickFill(bids, 3, 5)!.amount).not.toBe('2.5');
  });
  it('book click amount formatting drops float tails and trailing zeros', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    const asks = bookSide([
      { price: '1', quote: '0.1', base: '0.1' },
      { price: '1.1', quote: '0.2', base: '0.22' },
      { price: '1.2', quote: '0.3', base: '0.36' },
    ]);
    expect(bookClickFill(asks, 2, 1)).toEqual({ price: 1.1, amount: '0.3' });
    expect(bookClickFill(asks, 3, 1)).toEqual({ price: 1.2, amount: '0.6' });
    expect(formatBookAmount(0.1 + 0.2, 1)).toBe('0.3');
    expect(formatBookAmount(1.23000, 5)).toBe('1.23');
    expect(formatBookAmount(10, 5)).toBe('10');
  });
  it('token page and limit form wire book clicks to price plus cumulative amount', () => {
    const page = readFileSync(join(__dirname, '../apps/trade/src/pages/Token.tsx'), 'utf8');
    const panel = readFileSync(join(__dirname, '../apps/trade/src/components/TradePanel.tsx'), 'utf8');
    expect(page).toContain("displayedBookRows(asks, 'asks')");
    expect(page).toContain("displayedBookLevel('asks', displayIndex, shownAsks.length)");
    expect(page).toContain("displayedBookLevel('bids', displayIndex, shownBids.length)");
    expect(page).toContain('setMode(\'limit\')');
    expect(panel).toContain('setAmount(pickedPrice.amount)');
    expect(panel).toContain('data-testid="limit-total"');
  });
  it('limit order amounts: sell floors the receive, buy rounds the payment up', () => {
    // sell 1.0001 DEFI at 0.0791 BTS
    expect(limitOrderAmounts('sell', 10001n, '0.0791', 4, 5)).toEqual({ sell: 10001n, receive: 7910n });
    // buy 3 DEFI at 0.033333 BTS: pay ceil(0.099999 BTS) = 10000 sat
    expect(limitOrderAmounts('buy', 30000n, '0.033333', 4, 5)).toEqual({ sell: 10000n, receive: 30000n });
    expect(() => limitOrderAmounts('buy', 1n, '0', 4, 5)).toThrow();
    expect(() => limitOrderAmounts('buy', 1n, '1e-5', 4, 5)).toThrow();
  });
  it('limit order price from sell_price', () => {
    const sell = { sell_price: { base: { amount: 1000000, asset_id: '1.3.5925' }, quote: { amount: 8000000, asset_id: '1.3.0' } } };
    expect(orderPrice(sell, '1.3.5925', P)).toEqual({ side: 'sell', price: 0.8 });
    const buy = { sell_price: { base: { amount: 65000, asset_id: '1.3.0' }, quote: { amount: 99990000, asset_id: '1.3.5925' } } };
    const b = orderPrice(buy, '1.3.5925', P);
    expect(b.side).toBe('buy'); expect(b.price).toBeCloseTo(0.0000650065, 9);
  });
  it('chain time helpers', () => {
    expect(toChainTime(Date.UTC(2026, 10, 30, 1, 2, 3, 999))).toBe('2026-11-30T01:02:03');
    expect(fromChainTime('2026-11-30T01:02:03')).toBe(Date.UTC(2026, 10, 30, 1, 2, 3));
    expect(expirationIn(28, Date.UTC(2026, 0, 1))).toBe('2026-01-29T00:00:00');
    expect(expirationIn(9999, Date.UTC(2026, 0, 1))).toBe('2027-01-01T00:00:00');
  });
  it('price formatting keeps significant digits', () => {
    expect(fmtPrice(0.000910719)).toBe('0.000910719');
    expect(fmtPrice(1801.8234)).toBe('1,801.82');
    expect(fmtPrice(null)).toBe('—');
  });
});

describe('trade: pool swap history', () => {
  const result = (paidAmt: number, paidId: string, recvAmt: number, recvId: string, fees: [number, string][]) => [4, { paid: [{ amount: paidAmt, asset_id: paidId }], received: [{ amount: recvAmt, asset_id: recvId }], fees: fees.map(([amount, asset_id]) => ({ amount, asset_id })) }];
  it('buy and sell swaps give the same fee-free price', () => {
    // buy: pay 10 BTS, receive 125.7964 DEFI (+0.1259 +0.2523 fees) -> gross 126.1746 DEFI
    const b = swapPrice(null, result(1000000, '1.3.0', 1257964, '1.3.5925', [[0, '1.3.0'], [1259, '1.3.5925'], [2523, '1.3.5925']]), '1.3.5925', '1.3.0', P)!;
    expect(b.price).toBeCloseTo(10 / 126.1746, 8); expect(b.volQuote).toBe(10);
    // sell: pay 125.7964 DEFI, receive 9.95008 BTS (+0.01994 fee) -> gross 9.97002 BTS
    const s = swapPrice(null, result(1257964, '1.3.5925', 995008, '1.3.0', [[0, '1.3.5925'], [0, '1.3.0'], [1994, '1.3.0']]), '1.3.5925', '1.3.0', P)!;
    expect(s.price).toBeCloseTo(9.97002 / 125.7964, 8);
    expect(Math.abs(s.price / b.price - 1)).toBeLessThan(0.01);
    expect(swapPrice(null, result(1, '1.3.1', 1, '1.3.2', []), '1.3.5925', '1.3.0', P)).toBeNull();
  });
  it('swaps → candles and deepest pool', () => {
    const c = swapsToCandles([{ t: 1000, price: 1, volQuote: 2 }, { t: 2000, price: 3, volQuote: 1 }, { t: 3_700_000, price: 2, volQuote: 1 }], 3600);
    expect(c).toHaveLength(2);
    expect(c[0]).toMatchObject({ open: 1, high: 3, low: 1, close: 3, volume: 3 });
    expect(c[1]).toMatchObject({ open: 3, close: 2, low: 2, high: 3 });
    const pools: any[] = [
      { id: '1.19.1', asset_a: '1.3.0', asset_b: '1.3.5925', balance_a: '100', balance_b: '1' },
      { id: '1.19.2', asset_a: '1.3.0', asset_b: '1.3.5925', balance_a: '900', balance_b: '1' },
      { id: '1.19.3', asset_a: '1.3.0', asset_b: '1.3.9', balance_a: '99999', balance_b: '1' },
    ];
    expect(deepestPool(pools, '1.3.5925', '1.3.0')!.id).toBe('1.19.2');
  });
});

describe('trade: routes and wallet operations', () => {
  it('parses hash routes', () => {
    expect(parseRoute('#/')).toEqual(SHOW_DISCOVER ? { page: 'discover' } : { page: 'swap' });
    expect(parseRoute('#/token/defi?quote=xbtsx.usdt')).toEqual({ page: 'token', symbol: 'DEFI', quote: 'XBTSX.USDT' });
    expect(parseRoute('#/perps')).toEqual({ page: 'perps' });
    expect(parseRoute('#/swap')).toEqual({ page: 'swap', pay: undefined, recv: undefined });
    expect(parseRoute('#/swap?pay=bts&recv=cny')).toEqual({ page: 'swap', pay: 'BTS', recv: 'CNY' });
    expect(parseRoute('#/aggregator')).toEqual({ page: 'swap', pay: undefined, recv: undefined });
    expect(parseRoute('#/aggregator?pay=bts&recv=cny')).toEqual({ page: 'swap', pay: 'BTS', recv: 'CNY' });
    expect(href({ page: 'swap', pay: 'BTS', recv: 'CNY' })).toBe('#/swap?pay=BTS&recv=CNY');
    expect(canonicalHash('#/aggregator')).toBe('#/swap');
    expect(canonicalHash('#/aggregator?pay=BTS&recv=CNY')).toBe('#/swap?pay=BTS&recv=CNY');
    expect(href({ page: 'token', symbol: 'IOB.XRP' })).toBe('#/token/IOB.XRP');
  });
  it('builds unsigned ops for the extension (no fee: wallet fills it; no keys in the page)', () => {
    expect(swapOp('1.2.1', '1.19.57', { amount: 1000n, asset_id: '1.3.0' }, { amount: 12n, asset_id: '1.3.5925' })).toEqual(['liquidity_pool_exchange',
      { account: '1.2.1', pool: '1.19.57', amount_to_sell: { amount: '1000', asset_id: '1.3.0' }, min_to_receive: { amount: '12', asset_id: '1.3.5925' }, extensions: [] }]);
    const lo = limitOrderOp('1.2.1', { amount: 5n, asset_id: '1.3.0' }, { amount: 7n, asset_id: '1.3.5925' }, '2026-12-28T00:00:00');
    expect(lo[0]).toBe('limit_order_create');
    expect(lo[1]).toMatchObject({ seller: '1.2.1', fill_or_kill: false, expiration: '2026-12-28T00:00:00' });
    expect('fee' in lo[1]).toBe(false);
    expect(cancelOrderOp('1.2.1', '1.7.9')).toEqual(['limit_order_cancel', { fee_paying_account: '1.2.1', order: '1.7.9', extensions: [] }]);
  });
});
