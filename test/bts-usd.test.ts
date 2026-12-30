import { describe, expect, it } from 'vitest';
import {
  bitusdFeedExpired,
  btsUsdFromBitusdTicker,
  btsUsdFromFeed,
  btsUsdFromInvertedTicker,
  fetchBtsUsdPrice,
  resolveBtsUsd,
  type BitassetFeed,
  type ChainDb,
} from '../src/lib/bts-usd';

const USD = { id: '1.3.121', precision: 4 };
const BTS = { id: '1.3.0', precision: 5 };
const NOW = Date.parse('2026-12-30T18:00:00Z');

function feed(partial: Partial<BitassetFeed> & { price?: BitassetFeed['current_feed'] }): BitassetFeed {
  return {
    current_feed: partial.current_feed ?? partial.price ?? {
      settlement_price: {
        base: { amount: 887, asset_id: USD.id },
        quote: { amount: 98747726, asset_id: BTS.id },
      },
    },
    current_feed_publication_time: partial.current_feed_publication_time ?? '2026-12-30T17:26:54',
    options: partial.options ?? { feed_lifetime_sec: 86400 },
  };
}

describe('btsUsdFromFeed', () => {
  it('converts a debt-base feed with each asset precision', () => {
    // 0.0887 USD / 987.47726 BTS
    expect(btsUsdFromFeed(feed({}), USD, BTS, NOW)).toBeCloseTo(0.0887 / 987.47726, 12);
  });

  it('converts the opposite settlement_price direction by asset id', () => {
    const ba = feed({
      current_feed: {
        settlement_price: {
          base: { amount: 98747726, asset_id: BTS.id },
          quote: { amount: 887, asset_id: USD.id },
        },
      },
    });
    expect(btsUsdFromFeed(ba, USD, BTS, NOW)).toBeCloseTo(0.0887 / 987.47726, 12);
  });

  it('uses the precisions it is given, including a non-default USD precision', () => {
    const usd8 = { id: '1.3.121', precision: 8 };
    const ba = feed({
      current_feed: {
        settlement_price: {
          base: { amount: 50000000, asset_id: usd8.id }, // 0.5 USD at precision 8
          quote: { amount: 10000000, asset_id: BTS.id }, // 100 BTS at precision 5
        },
      },
    });
    expect(btsUsdFromFeed(ba, usd8, BTS, NOW)).toBeCloseTo(0.005, 12);

    const bts2 = { id: '1.3.0', precision: 2 };
    const flipped = feed({
      current_feed: {
        settlement_price: {
          base: { amount: 2500, asset_id: bts2.id }, // 25 BTS
          quote: { amount: 1250, asset_id: USD.id }, // 0.125 USD at precision 4
        },
      },
    });
    expect(btsUsdFromFeed(flipped, USD, bts2, NOW)).toBeCloseTo(0.005, 12);
  });

  it('rejects a missing, zero, expired, or unrelated feed', () => {
    expect(btsUsdFromFeed(null, USD, BTS, NOW)).toBeNull();
    expect(btsUsdFromFeed(feed({
      current_feed: { settlement_price: { base: { amount: 0, asset_id: USD.id }, quote: { amount: 100000, asset_id: BTS.id } } },
    }), USD, BTS, NOW)).toBeNull();
    expect(btsUsdFromFeed(feed({
      current_feed: { settlement_price: { base: { amount: 100, asset_id: USD.id }, quote: { amount: 0, asset_id: BTS.id } } },
    }), USD, BTS, NOW)).toBeNull();
    expect(btsUsdFromFeed(feed({ current_feed_publication_time: '2026-12-29T17:59:59' }), USD, BTS, NOW)).toBeNull();
    expect(bitusdFeedExpired(feed({ current_feed_publication_time: '2026-12-29T18:00:00' }), NOW)).toBe(false);
    expect(btsUsdFromFeed(feed({
      current_feed: { settlement_price: { base: { amount: 100, asset_id: '1.3.999' }, quote: { amount: 100000, asset_id: BTS.id } } },
    }), USD, BTS, NOW)).toBeNull();
    expect(btsUsdFromFeed(feed({ current_feed_publication_time: '' }), USD, BTS, NOW)).toBeNull();
  });
});

describe('bitUSD market fallback', () => {
  it('prefers the last trade, then the bid/ask mid', () => {
    expect(btsUsdFromBitusdTicker({ latest: '0.005', highest_bid: '0.004', lowest_ask: '0.006' })).toBe(0.005);
    expect(btsUsdFromBitusdTicker({ latest: '0', highest_bid: '0.004', lowest_ask: '0.006' })).toBeCloseTo(0.005);
    expect(btsUsdFromBitusdTicker({ latest: '0', highest_bid: '0.004', lowest_ask: '0' })).toBeNull();
    expect(btsUsdFromBitusdTicker({ latest: '0', highest_bid: '0', lowest_ask: '0.006' })).toBeNull();
    expect(btsUsdFromInvertedTicker({ latest: '200' })).toBeCloseTo(0.005);
  });

  it('keeps a usable feed ahead of the market', () => {
    expect(resolveBtsUsd(0.00009, 0.005)).toBe(0.00009);
    expect(resolveBtsUsd(null, 0.005)).toBe(0.005);
    expect(resolveBtsUsd(0, 0.005)).toBe(0.005);
    expect(resolveBtsUsd(null, null)).toBeNull();
  });
});

describe('fetchBtsUsdPrice', () => {
  it('uses the feed when it is fresh, and the market when the feed is expired', async () => {
    const calls: string[] = [];
    const fresh: ChainDb = async (method, ...params) => {
      calls.push(method);
      if (method === 'lookup_asset_symbols') {
        return [
          { id: USD.id, symbol: 'USD', precision: 4, bitasset_data_id: '2.4.21' },
          { id: BTS.id, symbol: 'BTS', precision: 5 },
        ];
      }
      if (method === 'get_objects') return [feed({})];
      if (method === 'get_dynamic_global_properties') return { time: '2026-12-30T18:00:00' };
      if (method === 'get_ticker') return { latest: '0.005' };
      throw new Error(`unexpected ${method} ${params.join(',')}`);
    };
    await expect(fetchBtsUsdPrice(fresh, NOW)).resolves.toBeCloseTo(0.0887 / 987.47726, 12);
    expect(calls).not.toContain('get_ticker');

    const expired: ChainDb = async (method) => {
      if (method === 'lookup_asset_symbols') {
        return [
          { id: USD.id, symbol: 'USD', precision: 4, bitasset_data_id: '2.4.21' },
          { id: BTS.id, symbol: 'BTS', precision: 5 },
        ];
      }
      if (method === 'get_objects') return [feed({ current_feed_publication_time: '2026-12-28T00:00:00' })];
      if (method === 'get_dynamic_global_properties') return { time: '2026-12-30T18:00:00' };
      if (method === 'get_ticker') return { latest: '0', highest_bid: '0.0049', lowest_ask: '0.0051' };
      return null;
    };
    await expect(fetchBtsUsdPrice(expired, NOW)).resolves.toBeCloseTo(0.005);
  });
});
