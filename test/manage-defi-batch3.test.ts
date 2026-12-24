import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  attachPoolMarketMetrics, estimatePoolApr, filterEmptyPools, formatPoolApr, isAnchorAsset, isEmptyPool,
  parsePoolStats24h, poolFeeFraction, poolReserveTvl, poolVolumeFiat, resolvePoolUnitPrices, sortPoolMarketRows,
  type PoolMarketRow,
} from '../apps/manage/src/lib/pool-metrics';
import {
  classifyHealthTone, creditCoverageRatio, mapCreditHealthBar, mapHealthBar, mapSmartcoinHealthBar,
} from '../apps/manage/src/lib/health-bar';
import {
  activityDateLabel, groupActivityByDate, groupActivityByTx, summarizeActivityGroup,
} from '../apps/manage/src/lib/activity-group';
import { formatDisplayPrice } from '../apps/manage/src/lib/pool-add';
import type { ActivityRow } from '../apps/manage/src/lib/activity';
import type { PoolChoice } from '../apps/manage/src/lib/data';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

const pool = (over: Partial<PoolChoice> & Pick<PoolChoice, 'id'>): PoolChoice => ({
  assetA: { id: '1.3.0', symbol: 'BTS', precision: 5 },
  assetB: { id: '1.3.113', symbol: 'CNY', precision: 4 },
  share: { id: '1.3.9', symbol: 'LP', precision: 8 },
  owner: '1.2.1',
  balanceA: '10000000',
  balanceB: '400000',
  takerFeePercent: 20,
  ...over,
});

function activity(over: Partial<ActivityRow> & Pick<ActivityRow, 'id'>): ActivityRow {
  return {
    blockNum: 100,
    trxInBlock: 1,
    opInTrx: 0,
    time: '2026-12-24T04:00:00',
    localTime: '2026-12-24 12:00:00',
    kind: 'trade',
    opName: 'fill_order',
    typeLabelZh: '限价单成交',
    typeLabelEn: 'Limit order filled',
    summaryZh: '成交',
    summaryEn: 'fill',
    memo: { present: false, encrypted: false, text: '' },
    ...over,
  };
}

describe('manage DeFi batch 3 pool metrics', () => {
  it('values both reserves, estimates one priced side, and blanks empty or unpriced pools', () => {
    expect(poolReserveTvl({
      balanceA: '10000000', balanceB: '400000', precisionA: 5, precisionB: 4, unitPriceA: 0.02, unitPriceB: 0.14,
      anchorA: true, anchorB: true, reliableA: true, reliableB: true,
    })).toEqual({ tvl: 100 * 0.02 + 40 * 0.14, estimatedFromOneSide: false });
    expect(poolReserveTvl({
      balanceA: '10000000', balanceB: '400000', precisionA: 5, precisionB: 4, unitPriceA: 0.02, unitPriceB: null,
      anchorA: true, reliableA: true,
    })).toEqual({ tvl: 4, estimatedFromOneSide: true });
    expect(poolReserveTvl({
      balanceA: '0', balanceB: '0', precisionA: 5, precisionB: 4, unitPriceA: 0.02, unitPriceB: 0.14,
    })).toEqual({ tvl: null, estimatedFromOneSide: false });
    expect(poolReserveTvl({
      balanceA: '10000000', balanceB: '400000', precisionA: 5, precisionB: 4, unitPriceA: null, unitPriceB: null,
    })).toEqual({ tvl: null, estimatedFromOneSide: false });
  });

  it('reads 24h pool statistics and never invents volume or APR', () => {
    const stats = parsePoolStats24h({
      _24h_exchange_a2b_amount_a: '500000',
      _24h_exchange_a2b_amount_b: '20000',
      _24h_exchange_b2a_amount_a: '0',
      _24h_exchange_b2a_amount_b: '0',
    });
    expect(stats).not.toBeNull();
    expect(poolVolumeFiat({
      stats, precisionA: 5, precisionB: 4, unitPriceA: 0.02, unitPriceB: 0.14,
    }).volume).toBeCloseTo((5 * 0.02 + 2 * 0.14) / 2);
    expect(poolVolumeFiat({
      stats: parsePoolStats24h({
        _24h_exchange_a2b_amount_a: '0', _24h_exchange_a2b_amount_b: '0',
        _24h_exchange_b2a_amount_a: '0', _24h_exchange_b2a_amount_b: '0',
      }),
      precisionA: 5, precisionB: 4, unitPriceA: 0.02, unitPriceB: 0.14,
    }).volume).toBeNull();
    expect(poolVolumeFiat({
      stats: null, precisionA: 5, precisionB: 4, unitPriceA: 0.02, unitPriceB: 0.14,
    }).volume).toBeNull();
    expect(poolFeeFraction(20)).toBeCloseTo(0.002);
    expect(estimatePoolApr(10, 100, 20)).toBeCloseTo((10 * 0.002 * 365) / 100);
    expect(estimatePoolApr(null, 100, 20)).toBeNull();
    expect(estimatePoolApr(10, null, 20)).toBeNull();
    expect(formatPoolApr(null)).toBe('—');
    expect(formatPoolApr(0.1234)).toBe('12.34%');
  });

  it('sorts by TVL, volume, APR and fee, and hides empty pools by default helpers', () => {
    expect(isEmptyPool({ balanceA: '0', balanceB: '0' })).toBe(true);
    expect(isEmptyPool({ balanceA: '1', balanceB: '0' })).toBe(false);
    const rows = attachPoolMarketMetrics([
      pool({ id: '1.19.1', balanceA: '0', balanceB: '0' }),
      pool({ id: '1.19.2', balanceA: '20000000', balanceB: '800000', takerFeePercent: 10 }),
      pool({ id: '1.19.3', balanceA: '10000000', balanceB: '400000', takerFeePercent: 30 }),
    ], new Map([['1.3.0', 0.02], ['1.3.113', 0.14]]));
    expect(filterEmptyPools(rows, true).map((r) => r.id)).toEqual(['1.19.2', '1.19.3']);
    expect(filterEmptyPools(rows, false)).toHaveLength(3);
    const ranked = sortPoolMarketRows(rows.filter((r) => r.tvl != null) as PoolMarketRow[], 'tvl', 'desc');
    expect(ranked.map((r) => r.id)).toEqual(['1.19.2', '1.19.3']);
    expect(sortPoolMarketRows(ranked, 'fee', 'desc').map((r) => r.id)).toEqual(['1.19.3', '1.19.2']);
    const poolsPage = read('../apps/manage/src/pages/Pools.tsx');
    expect(poolsPage).toContain('pool-hide-empty');
    expect(poolsPage).toContain('pool-sort-${key}');
    expect(poolsPage).toContain("['tvl', t('TVL', 'TVL')]");
    expect(poolsPage).toContain('估算 APR');
    expect(poolsPage).toContain('loadPoolMarketRows');
    const wizard = read('../apps/manage/src/pages/PoolAddWizard.tsx');
    expect(wizard).toContain('filterEmptyPools');
  });

  it('anchors BTS/NIUSHI TVL to the BTS side when the NIUSHI ticker is stale', () => {
    expect(isAnchorAsset({ id: '1.3.0', symbol: 'BTS' })).toBe(true);
    expect(isAnchorAsset({ id: '1.3.113', symbol: 'CNY' })).toBe(true);
    expect(isAnchorAsset({ id: '1.3.6009', symbol: 'NIUSHI' })).toBe(false);
    const btsUsd = 0.00025;
    const niushiTicker = 0.000015 * btsUsd;
    const btsNiushi = pool({
      id: '1.19.118',
      assetA: { id: '1.3.0', symbol: 'BTS', precision: 5 },
      assetB: { id: '1.3.6009', symbol: 'NIUSHI', precision: 1 },
      balanceA: '495307477',
      balanceB: '283379623926148',
    });
    const niushiUnits = 283379623926148 / 10;
    const btsUnits = 495307477 / 1e5;
    expect(btsUnits * btsUsd).toBeCloseTo(1.238, 2);
    expect(niushiUnits * niushiTicker).toBeGreaterThan(100000);
    const distorted = poolReserveTvl({
      balanceA: btsNiushi.balanceA!, balanceB: btsNiushi.balanceB!,
      precisionA: 5, precisionB: 1,
      unitPriceA: btsUsd, unitPriceB: niushiTicker,
      anchorA: true, anchorB: false, reliableA: true, reliableB: false,
    });
    expect(distorted.tvl).toBeCloseTo(btsUnits * btsUsd * 2, 5);
    expect(distorted.tvl!).toBeLessThan(10);
    expect(distorted.estimatedFromOneSide).toBe(true);

    const rows = attachPoolMarketMetrics([btsNiushi], new Map([
      ['1.3.0', btsUsd],
      ['1.3.6009', niushiTicker],
    ]));
    expect(rows[0]?.tvl).toBeCloseTo(btsUnits * btsUsd * 2, 5);
    const resolved = resolvePoolUnitPrices([btsNiushi], new Map([['1.3.0', btsUsd], ['1.3.6009', niushiTicker]]));
    expect(resolved.get('1.3.6009')?.reliable).toBe(true);
    expect(resolved.get('1.3.6009')!.price!).toBeLessThan(niushiTicker / 1000);
  });

  it('does not let NIUSHI/NSNFT inherit a stale ticker TVL of $120k', () => {
    const btsUsd = 0.00025;
    const niushiTicker = 0.000015 * btsUsd;
    const nsnftTicker = 8;
    const btsNiushi = pool({
      id: '1.19.118',
      assetA: { id: '1.3.0', symbol: 'BTS', precision: 5 },
      assetB: { id: '1.3.6009', symbol: 'NIUSHI', precision: 1 },
      balanceA: '495307477',
      balanceB: '283379623926148',
    });
    const niushiNsnft = pool({
      id: '1.19.127',
      assetA: { id: '1.3.6009', symbol: 'NIUSHI', precision: 1 },
      assetB: { id: '1.3.6018', symbol: 'NSNFT', precision: 0 },
      balanceA: '160160886243647',
      balanceB: '6203064',
    });
    const naiveNiushi = (160160886243647 / 10) * niushiTicker;
    const naiveNsnft = 6203064 * nsnftTicker;
    expect(naiveNiushi + naiveNsnft).toBeGreaterThan(100000);

    const rows = attachPoolMarketMetrics([btsNiushi, niushiNsnft], new Map([
      ['1.3.0', btsUsd],
      ['1.3.6009', niushiTicker],
      ['1.3.6018', nsnftTicker],
    ]));
    const meme = rows.find((r) => r.id === '1.19.127')!;
    expect(meme.tvl == null || meme.tvl < 10).toBe(true);
    expect(meme.tvl ?? 0).toBeLessThan(1000);
  });

  it('keeps a balanced BTS/CNY pool on top of distorted meme pools', () => {
    const btsUsd = 0.00025;
    const cnyUsd = 0.14;
    const niushiTicker = 0.000015 * btsUsd;
    const main = pool({
      id: '1.19.10',
      assetA: { id: '1.3.0', symbol: 'BTS', precision: 5 },
      assetB: { id: '1.3.113', symbol: 'CNY', precision: 4 },
      balanceA: '20000000000',
      balanceB: '3571400',
    });
    const meme = pool({
      id: '1.19.118',
      assetA: { id: '1.3.0', symbol: 'BTS', precision: 5 },
      assetB: { id: '1.3.6009', symbol: 'NIUSHI', precision: 1 },
      balanceA: '495307477',
      balanceB: '283379623926148',
    });
    const rows = attachPoolMarketMetrics([meme, main], new Map([
      ['1.3.0', btsUsd],
      ['1.3.113', cnyUsd],
      ['1.3.6009', niushiTicker],
    ]));
    const ranked = sortPoolMarketRows(rows, 'tvl', 'desc');
    expect(ranked[0]?.id).toBe('1.19.10');
    expect(ranked[0]?.tvl).toBeGreaterThan(50);
    expect(ranked[1]?.id).toBe('1.19.118');
    expect(ranked[1]?.tvl!).toBeLessThan(10);
    const mainTvl = poolReserveTvl({
      balanceA: main.balanceA!, balanceB: main.balanceB!,
      precisionA: 5, precisionB: 4,
      unitPriceA: btsUsd, unitPriceB: cnyUsd,
      anchorA: true, anchorB: true, reliableA: true, reliableB: true,
    });
    expect(mainTvl.estimatedFromOneSide).toBe(false);
    expect(mainTvl.tvl).toBeCloseTo((20000000000 / 1e5) * btsUsd + (3571400 / 1e4) * cnyUsd, 6);
  });
});

describe('manage DeFi batch 3 health bars', () => {
  it('maps smartcoin and credit ratios onto danger, warn and safe segments', () => {
    expect(classifyHealthTone(1700, 1750, 1925)).toBe('danger');
    expect(classifyHealthTone(1800, 1750, 1925)).toBe('warn');
    expect(classifyHealthTone(3000, 1750, 1925)).toBe('safe');
    const smart = mapSmartcoinHealthBar({ crX1000: 3000, mcr: 1750 });
    expect(smart.tone).toBe('safe');
    expect(smart.liquidationPct).toBeGreaterThan(0);
    expect(smart.liquidationPct).toBeLessThan(smart.valuePct);
    const tight = mapSmartcoinHealthBar({ crX1000: 1002, mcr: 1003 });
    expect(tight.tone).toBe('danger');
    expect(tight.liquidationPct).toBeGreaterThan(8);
    expect(tight.valuePct).toBeGreaterThan(5);
    expect(tight.valuePct).toBeLessThan(tight.liquidationPct + 1);
    expect(smart.dangerWidth + smart.warnWidth + smart.safeWidth).toBeCloseTo(100);
    expect(creditCoverageRatio(150n, 100n)).toBeCloseTo(1.5);
    expect(mapCreditHealthBar({ posted: 90n, required: 100n }).tone).toBe('danger');
    expect(mapCreditHealthBar({ posted: 105n, required: 100n }).tone).toBe('warn');
    expect(mapCreditHealthBar({ posted: 150n, required: 100n }).tone).toBe('safe');
    const mid = mapHealthBar({ value: 2, liquidation: 1, warnAt: 1.1, scaleMin: 0, scaleMax: 4 });
    expect(mid.valuePct).toBeCloseTo(50);
    expect(mid.liquidationPct).toBeCloseTo(25);
    const stable = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(stable).toContain('smartcoin-health');
    expect(stable).toContain('mapSmartcoinHealthBar');
    const credit = read('../apps/manage/src/pages/Credit.tsx');
    expect(credit).toContain('credit-health');
    expect(credit).toContain('credit-deal-health');
  });
});

describe('manage DeFi batch 3 activity grouping', () => {
  it('groups the same block and trx index, then splits by local date', () => {
    const rows = [
      activity({ id: '1.11.3', opInTrx: 2, summaryZh: '第三笔' }),
      activity({ id: '1.11.2', opInTrx: 1, summaryZh: '第二笔' }),
      activity({ id: '1.11.1', opInTrx: 0, summaryZh: '第一笔' }),
      activity({ id: '1.11.4', blockNum: 99, trxInBlock: 0, localTime: '2026-12-23 09:00:00', time: '2026-12-23T01:00:00', opName: 'transfer', typeLabelZh: '转账', kind: 'transfer' }),
    ];
    const txs = groupActivityByTx(rows);
    expect(txs).toHaveLength(2);
    expect(txs[0]?.rows.map((r) => r.id)).toEqual(['1.11.1', '1.11.2', '1.11.3']);
    expect(summarizeActivityGroup(txs[0]!, true)).toEqual({ type: '限价单成交', summary: '限价单成交 · 共 3 笔成交' });
    const days = groupActivityByDate(txs, { now: new Date('2026-12-24T12:00:00Z'), timeZone: 'UTC' });
    expect(days.map((d) => d.labelZh)).toEqual(['今天', '昨天']);
    expect(activityDateLabel('2026-12-20', '2026-12-24', true).zh).toBe('2026-12-20');
    const page = read('../apps/manage/src/pages/Activity.tsx');
    expect(page).toContain('activity-day');
    expect(page).toContain('activity-detail-row');
    expect(page).toContain('groupActivityByTx');
  });
});

describe('manage DeFi batch 3 order price format', () => {
  it('compacts the reference market price and keeps the full value on hover', () => {
    expect(formatDisplayPrice('25.654182248935')).toBe('25.6542');
    const orders = read('../apps/manage/src/pages/Orders.tsx');
    expect(orders).toContain('formatDisplayPrice(marketPrice)');
    expect(orders).toContain('title={marketPrice || undefined}');
    expect(orders).toContain('当前参考市价');
  });
});
