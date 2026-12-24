import { describe, expect, it } from 'vitest';
import type { PoolObject } from '../src/lib/swap';
import { LIVE_REFRESH_MS, formatLocalHms, preserveFormDraft, shouldAutoRefresh } from '../apps/manage/src/lib/live-refresh';
import {
  canonicalFromDisplay, displayFromCanonical, findPoolForPair, gridSideCounts, invertPriceText, invertRoundTrip,
  nudgePrice, percentAmountText, rangeFromPreset, v2ApplyPercent, v2Insufficient, v2OtherAmount, v2SyncAfterRefresh,
  v3ApplyPercent, v3LinkedDeposit, v3SyncAfterRefresh,
} from '../apps/manage/src/lib/pool-add';

const bts = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const cny = { id: '1.3.113', symbol: 'CNY', precision: 4 };

const pool: PoolObject = {
  id: '1.19.0',
  asset_a: '1.3.0',
  asset_b: '1.3.113',
  balance_a: '100000000',
  balance_b: '4000000',
  share_asset: '1.3.999',
  taker_fee_percent: 20,
  withdrawal_fee_percent: 0,
  virtual_value: '0',
};

describe('live refresh helpers', () => {
  it('refreshes every 8 seconds only while the page is visible and auto refresh is on', () => {
    expect(LIVE_REFRESH_MS).toBe(8000);
    expect(shouldAutoRefresh({ enabled: true, hidden: false })).toBe(true);
    expect(shouldAutoRefresh({ enabled: true, hidden: true })).toBe(false);
    expect(shouldAutoRefresh({ enabled: false, hidden: false })).toBe(false);
    expect(formatLocalHms(0, new Date(2026, 11, 24, 9, 5, 7))).toBe('09:05:07');
  });

  it('keeps typed amounts and the price range when chain data refreshes', () => {
    const draft = { amountA: '12.5', amountB: '0.48', minPrice: '0.0312', maxPrice: '0.0468', exactField: 'A' as const };
    expect(preserveFormDraft(draft, 9)).toEqual(draft);
    expect(preserveFormDraft(draft, 10).amountA).toBe('12.5');
    expect(preserveFormDraft(draft, 10).minPrice).toBe('0.0312');
  });
});

describe('V2 two-way deposit maths', () => {
  it('computes the other asset from the live reserve ratio', () => {
    expect(v2OtherAmount({ pool, userA: bts, userB: cny, exactField: 'A', exactAmount: '10' })).toBe('4');
    expect(v2OtherAmount({ pool, userA: bts, userB: cny, exactField: 'B', exactAmount: '4' })).toBe('10');
  });

  it('fills 25/50/75/100 percent of one side and links the other side', () => {
    const halfA = v2ApplyPercent({
      pool, userA: bts, userB: cny, field: 'A', percent: 50,
      balanceA: '20000000', balanceB: '800000',
    });
    expect(halfA.amountA).toBe(percentAmountText('20000000', 5, 50));
    expect(halfA.amountB).toBe('40');
    expect(halfA.exactField).toBe('A');
    const allB = v2ApplyPercent({
      pool, userA: bts, userB: cny, field: 'B', percent: 100,
      balanceA: '20000000', balanceB: '800000',
    });
    expect(allB.amountB).toBe('80');
    expect(allB.amountA).toBe('200');
    const quarter = v2ApplyPercent({
      pool, userA: bts, userB: cny, field: 'A', percent: 25,
      balanceA: '20000000', balanceB: '800000',
    });
    expect(quarter.amountA).toBe('50');
    const three = v2ApplyPercent({
      pool, userA: bts, userB: cny, field: 'A', percent: 75,
      balanceA: '20000000', balanceB: '800000',
    });
    expect(three.amountA).toBe('150');
  });

  it('flags insufficient balance and resyncs the dependent side after a reserve refresh', () => {
    expect(v2Insufficient({
      amountA: '10', amountB: '4', balanceA: '500000', balanceB: '4000000', userA: bts, userB: cny,
    })).toBe(true);
    expect(v2Insufficient({
      amountA: '10', amountB: '4', balanceA: '2000000', balanceB: '4000000', userA: bts, userB: cny,
    })).toBe(false);
    const refreshed: PoolObject = { ...pool, balance_b: '8000000' };
    const synced = v2SyncAfterRefresh({
      pool: refreshed, userA: bts, userB: cny, amountA: '10', amountB: '4', exactField: 'A',
    });
    expect(synced.amountA).toBe('10');
    expect(synced.amountB).toBe('8');
  });

  it('finds a native pool for a pair in either asset order', () => {
    const pools = [
      { id: '1.19.1', assetA: { id: '1.3.113' }, assetB: { id: '1.3.0' }, balanceA: '1', balanceB: '1' },
      { id: '1.19.2', assetA: { id: '1.3.0' }, assetB: { id: '1.3.121' }, balanceA: '9', balanceB: '9' },
    ];
    expect(findPoolForPair(pools, '1.3.0', '1.3.113')?.id).toBe('1.19.1');
  });
});

describe('V3 range helpers', () => {
  it('builds ±5/10/20/50 presets from the live price and nudges by about 1%', () => {
    expect(rangeFromPreset('0.04', 5)).toEqual({ min: '0.038', max: '0.042' });
    expect(rangeFromPreset('0.04', 10)).toEqual({ min: '0.036', max: '0.044' });
    expect(rangeFromPreset('0.04', 20)).toEqual({ min: '0.032', max: '0.048' });
    expect(rangeFromPreset('0.04', 50)).toEqual({ min: '0.02', max: '0.06' });
    expect(Number(nudgePrice('0.04', 1))).toBeCloseTo(0.0404, 8);
    expect(Number(nudgePrice('0.04', -1))).toBeCloseTo(0.0396, 8);
  });

  it('inverts display prices and converts them back to quote_per_base without drift', () => {
    const canonical = '0.039';
    expect(Number(invertPriceText(canonical))).toBeCloseTo(1 / 0.039, 8);
    expect(Number(invertRoundTrip(canonical))).toBeCloseTo(0.039, 10);
    expect(displayFromCanonical(canonical, false)).toBe(canonical);
    expect(canonicalFromDisplay(displayFromCanonical(canonical, true), true)).toBe(invertRoundTrip(canonical));
    expect(Number(canonicalFromDisplay(displayFromCanonical('0.04', true), true))).toBeCloseTo(0.04, 10);
  });

  it('links both deposits inside the range and switches to one-sided deposits outside it', () => {
    const inside = gridSideCounts('0.032', '0.048', '0.04', 12);
    expect(inside.side).toBe('inside');
    expect(inside.buy).toBeGreaterThan(0);
    expect(inside.sell).toBeGreaterThan(0);
    const linkedA = v3LinkedDeposit({
      minPrice: '0.032', maxPrice: '0.048', currentPrice: '0.04', gridN: 12,
      exactField: 'A', exactAmount: '1000', assetA: bts, assetB: cny, linked: true,
    });
    expect(Number(linkedA.amountB)).toBeGreaterThan(0);
    const linkedB = v3LinkedDeposit({
      minPrice: '0.032', maxPrice: '0.048', currentPrice: '0.04', gridN: 12,
      exactField: 'B', exactAmount: linkedA.amountB, assetA: bts, assetB: cny, linked: true,
    });
    expect(Number(linkedB.amountA)).toBeGreaterThan(0);

    const below = v3LinkedDeposit({
      minPrice: '0.05', maxPrice: '0.06', currentPrice: '0.04', gridN: 12,
      exactField: 'A', exactAmount: '800', assetA: bts, assetB: cny, linked: true,
    });
    expect(below.side).toBe('below');
    expect(below.amountA).toBe('800');
    expect(below.amountB).toBe('');
    expect(below.lockB).toBe(true);

    const above = v3LinkedDeposit({
      minPrice: '0.02', maxPrice: '0.03', currentPrice: '0.04', gridN: 12,
      exactField: 'B', exactAmount: '25', assetA: bts, assetB: cny, linked: true,
    });
    expect(above.side).toBe('above');
    expect(above.amountB).toBe('25');
    expect(above.amountA).toBe('');
    expect(above.lockA).toBe(true);

    const pct = v3ApplyPercent({
      minPrice: '0.032', maxPrice: '0.048', currentPrice: '0.04', gridN: 12,
      field: 'A', percent: 25, balanceA: '200000000', balanceB: '8000000',
      assetA: bts, assetB: cny, linked: true,
    });
    expect(pct.amountA).toBe('500');
    expect(Number(pct.amountB)).toBeGreaterThan(0);

    const synced = v3SyncAfterRefresh({
      minPrice: '0.032', maxPrice: '0.048', currentPrice: '0.041', gridN: 12,
      amountA: '1000', amountB: linkedA.amountB, exactField: 'A',
      assetA: bts, assetB: cny, linked: true,
    });
    expect(synced.amountA).toBe('1000');
    expect(synced.amountB).not.toBe('');
  });
});
