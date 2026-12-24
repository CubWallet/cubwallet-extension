import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolChoice } from '../apps/manage/src/lib/data';
import {
  attachPoolMarketMetrics, filterEmptyPools, retainPoolMarketMetrics, samePoolChoices,
  sortPoolMarketRows, type PoolMarketRow,
} from '../apps/manage/src/lib/pool-metrics';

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

const prices = new Map<string, number | null>([['1.3.0', 0.02], ['1.3.113', 0.14]]);

function visibleIds(rows: PoolMarketRow[]): string[] {
  return sortPoolMarketRows(filterEmptyPools(rows, true), 'tvl', 'desc').map((row) => row.id);
}

describe('manage all-pools list refresh stability', () => {
  const choices = [
    pool({ id: '1.19.1', balanceA: '10000000', balanceB: '400000' }),
    pool({ id: '1.19.8', balanceA: '80000000', balanceB: '3200000' }),
    pool({ id: '1.19.3', balanceA: '30000000', balanceB: '1200000' }),
    pool({ id: '1.19.2', balanceA: '0', balanceB: '0' }),
  ];

  it('keeps TVL order when a silent refresh has not priced the pools yet', () => {
    const priced = attachPoolMarketMetrics(choices, prices);
    const before = visibleIds(priced);
    expect(before).toEqual(['1.19.8', '1.19.3', '1.19.1']);

    const wiped = attachPoolMarketMetrics(choices, new Map());
    expect(visibleIds(wiped)).toEqual(['1.19.1', '1.19.3', '1.19.8']);
    expect(visibleIds(wiped)).not.toEqual(before);

    const retained = retainPoolMarketMetrics(choices, priced);
    expect(visibleIds(retained)).toEqual(before);
    expect(retained.find((row) => row.id === '1.19.8')?.tvl).toBe(priced.find((row) => row.id === '1.19.8')?.tvl);
  });

  it('updates pool fields from the latest list while holding previous metrics', () => {
    const priced = attachPoolMarketMetrics(choices, prices);
    const refreshed = choices.map((row) => (
      row.id === '1.19.8' ? { ...row, balanceA: '81000000', takerFeePercent: 25 } : row
    ));
    const retained = retainPoolMarketMetrics(refreshed, priced);
    const top = retained.find((row) => row.id === '1.19.8')!;
    expect(top.balanceA).toBe('81000000');
    expect(top.takerFeePercent).toBe(25);
    expect(top.tvl).toBe(priced.find((row) => row.id === '1.19.8')?.tvl);
    expect(visibleIds(retained)).toEqual(['1.19.8', '1.19.3', '1.19.1']);
  });

  it('leaves a newly appeared pool blank until metrics arrive', () => {
    const priced = attachPoolMarketMetrics(choices, prices);
    const next = [...choices, pool({ id: '1.19.9', balanceA: '90000000', balanceB: '3600000' })];
    const retained = retainPoolMarketMetrics(next, priced);
    expect(retained.find((row) => row.id === '1.19.9')?.tvl).toBeNull();
    expect(visibleIds(retained).slice(0, 3)).toEqual(['1.19.8', '1.19.3', '1.19.1']);
    expect(visibleIds(retained).at(-1)).toBe('1.19.9');
  });

  it('treats an unchanged background reload as the same pool list', () => {
    const copy = choices.map((row) => ({ ...row, assetA: { ...row.assetA }, assetB: { ...row.assetB }, share: { ...row.share } }));
    expect(samePoolChoices(choices, copy)).toBe(true);
    expect(samePoolChoices(choices, choices.map((row) => (
      row.id === '1.19.3' ? { ...row, balanceB: '1200001' } : row
    )))).toBe(false);
  });

  it('does not wipe priced rows or flash a skeleton when the all-pools page refreshes', () => {
    const poolsPage = read('../apps/manage/src/pages/Pools.tsx');
    expect(poolsPage).toContain('retainPoolMarketMetrics(choices, prev)');
    expect(poolsPage).toContain('samePoolChoices(prev, rows)');
    expect(poolsPage).toContain('choicesRef.current.length');
    expect(poolsPage).not.toContain('setMarketRows(attachPoolMarketMetrics(choices, new Map()))');
    expect(poolsPage).toContain('Keep the last metrics so a failed refresh does not reshuffle the list.');
    expect(poolsPage).toContain('loadingPools && shown.length === 0');
    expect(poolsPage).toContain('pool-list-status');
    expect(poolsPage).toContain('pool-metrics-idle');
    const css = read('../apps/manage/src/pages/pools.css');
    expect(css).toContain('.pool-metrics-idle { visibility: hidden; }');
  });
});
