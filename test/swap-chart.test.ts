import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pairChartChange, SWAP_CHART_RANGE_KEYS, swapChartRange } from '../apps/trade/src/lib/pair-candles';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('swap pair chart', () => {
  it('offers 1 day, 1 week and 1 month from the existing market timeframes', () => {
    expect([...SWAP_CHART_RANGE_KEYS]).toEqual(['1D', '1W', '1M']);
    expect(swapChartRange('1D')).toMatchObject({ bucket: 300, span: 86400, group: 3 });
    expect(swapChartRange('1W')).toMatchObject({ bucket: 3600, span: 7 * 86400, group: 1 });
    expect(swapChartRange('1M')).toMatchObject({ bucket: 3600, span: 30 * 86400, group: 4 });
  });

  it('reads the last close and the change from the first open', () => {
    expect(pairChartChange([])).toEqual({ price: null, changePct: null });
    const change = pairChartChange([
      { t: 1, open: 2, high: 2, low: 2, close: 2, volume: 1 },
      { t: 2, open: 2, high: 2.2, low: 2, close: 2.2, volume: 1 },
    ]);
    expect(change.price).toBe(2.2);
    expect(change.changePct).toBeCloseTo(10);
  });

  it('opens the chart to the left of Swap and Limit, collapsed by default, without touching quote timing', () => {
    const page = read('apps/trade/src/pages/Swap.tsx');
    const swap = read('apps/trade/src/components/SwapForm.tsx');
    const limit = read('apps/trade/src/components/SwapLimitForm.tsx');
    const chart = read('apps/trade/src/components/PairPriceChart.tsx');
    const css = read('apps/trade/src/styles.css');
    expect(page).toContain('useState(false)');
    expect(page).toContain('showChart={showChart}');
    expect(page).toContain("showChart ? ' chart-open'");
    expect(swap).toContain('data-testid="agg-chart"');
    expect(swap).toContain('{showChart ? (');
    expect(swap).toContain('PairPriceChart');
    expect(swap).toContain('AGGREGATOR_QUOTE_DEBOUNCE_MS');
    expect(limit).toContain('PairPriceChart');
    expect(limit).toContain('{showChart ? (');
    expect(limit).toContain('onToggleChart');
    expect(limit).not.toContain('setShowChart');
    const orders = read('src/ui/orders.tsx');
    expect(orders).toContain('const [showChart, setShowChart] = useState(false)');
    expect(orders).toContain('{showChart ? (');
    expect(chart).toContain('loadPairMarketCandles');
    expect(chart).toContain('PriceChart');
    expect(chart).toContain('swap-chart-empty');
    expect(chart).toContain("t('1天', '1D')");
    expect(css).toContain('.swap-stage.chart-open');
    expect(css).toContain('grid-template-columns: minmax(0, 1.35fr) minmax(0, 480px)');
    expect(css).toContain('@media (max-width: 899px)');
    expect(css).toContain('.swap-limit-card .limit-card-row .asset-pick');
    expect(css).toContain('width: max-content');
    expect(css).toContain('.swap-card .ab-asset');
  });
});
