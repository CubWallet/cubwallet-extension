import { describe, expect, it } from 'vitest';
import { simulateLimitSell, takeLimitSell, type LimitOrderLevel } from '../src/lib/order-fill';

const order = (forSale: string, base: string, quote: string): LimitOrderLevel => ({
  for_sale: forSale,
  sell_price: {
    base: { amount: base, asset_id: '1.3.0' },
    quote: { amount: quote, asset_id: '1.3.121' },
  },
});

describe('simulateLimitSell', () => {
  it('fills a USD sell across more than one BTS bid', () => {
    const filled = simulateLimitSell([
      order('100000', '100000', '50'),
      order('200000', '200000', '120'),
    ], 100n, '1.3.121', '1.3.0');
    // 50 USD takes the first bid (100000 BTS). The remaining 50 USD takes
    // 50 * 200000 / 120 = 83333 BTS from the second bid.
    expect(filled).toBe(183_333n);
  });

  it('returns null when the visible book cannot fill the sell', () => {
    expect(simulateLimitSell([order('1000', '1000', '10')], 20n, '1.3.121', '1.3.0')).toBeNull();
  });

  it('lets a later hop see the book left by an earlier fill', () => {
    const book = [order('100000', '100000', '50')];
    expect(takeLimitSell(book, 20n, '1.3.121', '1.3.0')).toBe(40_000n);
    expect(takeLimitSell(book, 30n, '1.3.121', '1.3.0')).toBe(60_000n);
  });
});
