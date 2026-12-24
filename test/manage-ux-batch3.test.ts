import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatDisplayAmount } from '../apps/manage/src/lib/display';
import { isZeroAllocationSlice, splitZeroAllocation } from '../apps/manage/src/lib/allocation';
import {
  groupVestingByAsset, isDustVestingRow, splitDustVestingRows, vestingBarVisible,
} from '../apps/manage/src/lib/vesting-ui';
import { activityFlow, formatSignedAmount, toActivityRow } from '../apps/manage/src/lib/activity';
import { groupActivityByTx, timelineActivityGroup } from '../apps/manage/src/lib/activity-group';
import { healthMeterFill, mapSmartcoinHealthBar } from '../apps/manage/src/lib/health-bar';
import type { VestingRowView } from '../src/background/extra-data';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('manage batch 3 number formatting', () => {
  it('keeps thousands separators and only collapses true dust below 0.0001', () => {
    expect(formatDisplayAmount('123456789', 5)).toBe('1,234.56789');
    expect(formatDisplayAmount('11', 4)).toBe('0.0011');
    expect(formatDisplayAmount('72', 4)).toBe('0.0072');
    expect(formatDisplayAmount('12700', 8)).toBe('0.000127');
    expect(formatDisplayAmount('435', 8)).toBe('<0.0001');
    expect(formatDisplayAmount('5', 5)).toBe('<0.0001');
    expect(formatDisplayAmount('0', 5)).toBe('0');
    expect(formatDisplayAmount('100', 2)).toBe('1');
  });
});

describe('manage batch 3 overview allocation', () => {
  it('hides zero-value categories until the user asks to show all', () => {
    const slices = [
      { id: 'available', fiat: 1.88, share: 0.514 },
      { id: 'pools', fiat: 0, share: 0 },
      { id: 'orders', fiat: 0, share: 0 },
      { id: 'vesting', fiat: 0.52, share: 0.144 },
    ];
    expect(isZeroAllocationSlice(slices[1]!)).toBe(true);
    expect(isZeroAllocationSlice(slices[0]!)).toBe(false);
    expect(splitZeroAllocation(slices, false).visible.map((row) => row.id)).toEqual(['available', 'vesting']);
    expect(splitZeroAllocation(slices, false).hidden).toHaveLength(2);
    expect(splitZeroAllocation(slices, true).visible).toHaveLength(4);
    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain('overview-alloc-zeros');
    expect(overview).toContain('overview-alloc-list');
    expect(overview).toContain('splitZeroAllocation');
    expect(overview).toContain('显示全部');
  });
});

describe('manage batch 3 vesting presentation', () => {
  const row = (over: Partial<VestingRowView> & Pick<VestingRowView, 'id'>): VestingRowView => ({
    assetId: '1.3.0',
    symbol: 'BTS',
    precision: 5,
    total: '100000',
    withdrawable: '100000',
    policy: [2, {}],
    kind: 'other',
    ...over,
  });

  it('groups the same asset, hides dust rows, and skips a full bar when unlocked', () => {
    const rows = [
      row({ id: '1.13.1', total: '208193589', withdrawable: '75635038' }),
      row({ id: '1.13.2', assetId: '1.3.0', total: '500', withdrawable: '500' }),
      row({ id: '1.13.3', assetId: '1.3.8', symbol: 'BTC', precision: 8, total: '435', withdrawable: '435' }),
    ];
    expect(isDustVestingRow(rows[2]!)).toBe(true);
    expect(splitDustVestingRows(rows, false).visible.map((item) => item.id)).toEqual(['1.13.1']);
    expect(splitDustVestingRows(rows, false).dust.map((item) => item.id)).toEqual(['1.13.2', '1.13.3']);
    const grouped = groupVestingByAsset(rows.slice(0, 2));
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.rows).toHaveLength(2);
    expect(grouped[0]?.total).toBe('208194089');
    expect(vestingBarVisible(1)).toBe(false);
    expect(vestingBarVisible(0.36)).toBe(true);
    const card = read('../apps/manage/src/components/VestingBalances.tsx');
    expect(card).toContain('overview-vesting-dust');
    expect(card).toContain('groupVestingByAsset');
    expect(card).toContain('vestingBarVisible');
    expect(card).toContain('ActionDrawer');
  });
});

describe('manage batch 3 activity timeline', () => {
  const lookups = {
    accounts: { '1.2.9': { id: '1.2.9', name: 'clone' }, '1.2.8': { id: '1.2.8', name: 'bob' } },
    assets: { '1.3.0': { id: '1.3.0', symbol: 'BTS', precision: 5 } },
  };

  it('builds signed amounts and keeps block / tx ids in the expandable detail', () => {
    const incoming = activityFlow([0, { from: '1.2.8', to: '1.2.9', amount: { amount: '150000', asset_id: '1.3.0' } }], lookups, '1.2.9');
    expect(incoming).toMatchObject({ direction: 'in', amountText: '1.5', amountSymbol: 'BTS', counterparty: 'bob' });
    expect(formatSignedAmount(incoming)).toBe('+1.5 BTS');
    const outgoing = activityFlow([0, { from: '1.2.9', to: '1.2.8', amount: { amount: '200000', asset_id: '1.3.0' } }], lookups, '1.2.9');
    expect(formatSignedAmount(outgoing)).toBe('−2 BTS');
    const row = toActivityRow({
      id: '1.11.9', block_num: 12, time: '2026-01-01T00:00:00', trx_in_block: 0, op_in_trx: 0,
      op: [0, { from: '1.2.8', to: '1.2.9', amount: { amount: '150000', asset_id: '1.3.0' } }],
    }, lookups, 'UTC', '1.2.9');
    const view = timelineActivityGroup(groupActivityByTx([row])[0]!, true);
    expect(view.type).toBe('转账');
    expect(view.amount).toBe('+1.5 BTS');
    expect(view.counterparty).toBe('bob');
    const page = read('../apps/manage/src/pages/Activity.tsx');
    expect(page).toContain('activity-timeline');
    expect(page).toContain('timelineActivityGroup');
    expect(page).toContain('activity-detail-row');
    expect(page).toContain('explorerBlockUrl');
    expect(page).toContain('activity-csv');
    expect(page).toContain('activity-filters');
    expect(page).not.toContain('<th>{t(\'时间\'');
  });
});

describe('manage batch 3 pools and smartcoin wiring', () => {
  it('keeps pool metrics in the list and moves reserves into details', () => {
    const pools = read('../apps/manage/src/pages/Pools.tsx');
    expect(pools).toContain('pool-tvl');
    expect(pools).toContain('pool-volume');
    expect(pools).toContain('pool-apr');
    expect(pools).toContain('pool-detail-reserves');
    expect(pools).toContain('pool-list-mobile');
    expect(pools).toContain('pools-held-empty');
    expect(pools).not.toContain('pool-reserve-desktop');
    expect(pools).not.toContain("t('储备', 'Reserves')}</th>");
    expect(pools).not.toContain("t('创建者', 'Creator')}</th>");
    const css = read('../apps/manage/src/pages/pools.css');
    expect(css).toContain('white-space: nowrap');
    expect(css).toContain('.pool-card-list');
    expect(css).toContain('@media (max-width: 520px)');
  });

  it('uses a single health meter and collapses advanced smartcoin settings', () => {
    const meter = mapSmartcoinHealthBar({ crX1000: 3000, mcr: 1750 });
    expect(healthMeterFill(meter)).toBeGreaterThan(0);
    const stable = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(stable).toContain('HealthMeter');
    expect(stable).toContain('smartcoin-position');
    expect(stable).toContain('smartcoin-advanced');
    expect(stable).toContain('smartcoin-health');
    expect(stable).not.toContain('<HealthBar');
    const health = read('../apps/manage/src/components/HealthBar.tsx');
    expect(health).toContain('health-meter-fill');
  });
});
