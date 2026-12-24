import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseManageLocation } from '../apps/manage/src/lib/router';
import {
  filterVestingRows, sortVestingRows, toVestingBoardRow, vestingDaysLeft, vestingPolicyLabel,
} from '../apps/manage/src/lib/vesting-board';

const now = Date.parse('2026-12-23T00:00:00Z') / 1000;

describe('manage vesting board', () => {
  it('labels policy types and computes CDD coin-days, days left and withdrawable', () => {
    expect(vestingPolicyLabel([1, { vesting_seconds: 86400 }]).zh).toBe('币天锁仓');
    expect(vestingPolicyLabel([0, { vesting_duration_seconds: 10 }]).zh).toBe('线性锁仓');
    expect(vestingPolicyLabel([2, {}]).zh).toBe('即时锁仓');
    const cdd = toVestingBoardRow({
      id: '1.13.9', kind: 'witness', assetId: '1.3.0', symbol: 'BTS', precision: 5,
      total: '100000', withdrawable: '0',
      policy: [1, { vesting_seconds: 86400, start_claim: '2026-12-22T00:00:00', coin_seconds_earned: '0', coin_seconds_earned_last_update: '2026-12-22T00:00:00' }],
    }, now);
    expect(cdd.coinDaysRequired).toBe('1');
    expect(cdd.coinDaysEarned).toBe('1');
    expect(cdd.unlocked).toBe(true);
    const linear = toVestingBoardRow({
      id: '1.13.8', kind: 'worker', assetId: '1.3.0', symbol: 'BTS', precision: 5,
      total: '1000', withdrawable: '500',
      policy: [0, { begin_timestamp: '2026-12-20T00:00:00', vesting_cliff_seconds: 0, vesting_duration_seconds: 864000, begin_balance: '1000' }],
    }, now);
    expect(linear.coinDaysRequired).toBeNull();
    expect(linear.coinDaysEarned).toBeNull();
    expect(linear.daysLeft).toBeGreaterThan(0);
    expect(vestingDaysLeft([2, {}], 7n, now)).toEqual({ daysLeft: 0, unlocked: true });
  });

  it('filters by id, symbol or type and sorts by amount', () => {
    const rows = [
      toVestingBoardRow({ id: '1.13.2', kind: 'cashback', assetId: '1.3.0', symbol: 'BTS', precision: 5, total: '10', withdrawable: '1', policy: [1, { vesting_seconds: 100 }] }, now),
      toVestingBoardRow({ id: '1.13.10', kind: 'worker', assetId: '1.3.121', symbol: 'CNY', precision: 4, total: '90', withdrawable: '0', policy: [0, { begin_timestamp: '2026-01-01T00:00:00', vesting_cliff_seconds: 0, vesting_duration_seconds: 10, begin_balance: '90' }] }, now),
    ];
    expect(filterVestingRows(rows, 'cny').map((r) => r.id)).toEqual(['1.13.10']);
    expect(filterVestingRows(rows, '币天').map((r) => r.id)).toEqual(['1.13.2']);
    expect(filterVestingRows(rows, '1.13.2').map((r) => r.id)).toEqual(['1.13.2']);
    expect(sortVestingRows(rows, 'amount', 'desc').map((r) => r.id)).toEqual(['1.13.10', '1.13.2']);
  });

  it('redirects legacy governance vesting links and keeps a standalone vesting page', () => {
    expect(parseManageLocation('#/governance/abit?mode=vesting&network=mainnet', '')).toMatchObject({ section: 'vesting', account: 'abit' });
    const page = readFileSync(join(__dirname, '../apps/manage/src/pages/Vesting.tsx'), 'utf8');
    expect(page).toContain('data-testid="page-vesting"');
    expect(page).toContain("t('所需币天', 'Coin days required')");
    expect(page).toContain("t('提取', 'Claim')");
    const nav = readFileSync(join(__dirname, '../apps/manage/src/lib/nav.ts'), 'utf8');
    expect(nav).toContain("id: 'vesting'");
    const overview = readFileSync(join(__dirname, '../apps/manage/src/pages/Overview.tsx'), 'utf8');
    expect(overview).toContain("s.go('vesting')");
  });
});
