import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vestingWithdrawable } from '../src/lib/vesting';
import { namedOp } from '../apps/manage/src/lib/wallet';
import { OPS_BY_NAME, normalizeOperations, serializeTransaction, deserializeTransaction, type Operation } from '../src/lib/ops';
import {
  buildVestingWithdrawOp,
  maxVestingAmountText,
  parseVestingWithdrawAmount,
  vestingAmountIssue,
  vestingPolicyLabel,
  vestingProgress,
  vestingSubmitDisabled,
  vestingTypeLine,
  vestingWithdrawBlockedReason,
  visibleVestingRows,
} from '../apps/manage/src/lib/vesting-ui';
import type { VestingRowView } from '../src/background/extra-data';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
const begin = Math.floor(Date.parse('2020-01-01T00:00:00Z') / 1000);
const linear = [0, { begin_timestamp: '2020-01-01T00:00:00', vesting_cliff_seconds: 0, vesting_duration_seconds: 100, begin_balance: '1000' }];
const cdd = [1, {
  vesting_seconds: 10, start_claim: '2020-01-01T00:00:00',
  coin_seconds_earned: '0', coin_seconds_earned_last_update: '2020-01-01T00:00:00',
}];
const instant = [2, {}];

describe('manage vesting withdrawable policies', () => {
  it('computes linear, CCD and instant withdrawable amounts with the shared chain rules', () => {
    expect(vestingWithdrawable(linear, 1000n, begin)).toBe(0n);
    expect(vestingWithdrawable(linear, 1000n, begin + 50)).toBe(500n);
    expect(vestingWithdrawable(linear, 800n, begin + 100)).toBe(800n);
    expect(vestingWithdrawable(cdd, 100n, begin)).toBe(0n);
    expect(vestingWithdrawable(cdd, 100n, begin + 4)).toBe(40n);
    expect(vestingWithdrawable(cdd, 100n, begin + 10)).toBe(100n);
    expect(vestingWithdrawable(instant, 7n, begin)).toBe(7n);
  });

  it('describes policy, kind and unlock progress in plain language', () => {
    expect(vestingPolicyLabel(linear)).toEqual({ zh: '线性解锁（Linear）', en: 'Linear vesting' });
    expect(vestingPolicyLabel(cdd)).toEqual({ zh: '币天解锁（CCD）', en: 'Coin-days (CCD)' });
    expect(vestingPolicyLabel(instant)).toEqual({ zh: '立即可取（Instant）', en: 'Instant' });
    expect(vestingTypeLine('cashback', cdd).zh).toContain('币天解锁');
    expect(vestingTypeLine('worker', linear).en).toContain('Linear');
    expect(vestingTypeLine('other', instant).zh).toBe('立即可取（Instant）');
    expect(vestingProgress(linear, 1000n, 0n, begin).zh).toBe('尚未开始解锁');
    expect(vestingProgress(linear, 1000n, 500n, begin + 50).ratio).toBeCloseTo(0.5);
    expect(vestingProgress(cdd, 100n, 40n, begin + 4).zh).toContain('40%');
    expect(vestingProgress(instant, 7n, 7n, begin).ratio).toBe(1);
    expect(vestingWithdrawBlockedReason(0n, linear, 1000n, begin)?.zh).toContain('当前可提取为 0');
    expect(vestingWithdrawBlockedReason(500n, linear, 1000n, begin + 50)).toBeNull();
  });
});

describe('manage vesting withdraw operations', () => {
  it('builds vesting_balance_withdraw with chain field names and round-trips the serializer', () => {
    const op = buildVestingWithdrawOp('1.2.9', '1.13.42', '150000', '1.3.0');
    expect(op[0]).toBe('vesting_balance_withdraw');
    expect(op[1]).toMatchObject({
      vesting_balance: '1.13.42',
      owner: '1.2.9',
      amount: { amount: '150000', asset_id: '1.3.0' },
    });
    const named = namedOp(op);
    expect(OPS_BY_NAME.get(named[0])?.id).toBe(33);
    const mkTx = (operations: Operation[]) => ({ ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations, extensions: [] });
    const bytes = serializeTransaction(mkTx(normalizeOperations([named])));
    const back = deserializeTransaction(bytes);
    expect(back.operations[0]![0]).toBe(33);
  });

  it('defaults to the current maximum, enforces precision and the withdrawable cap', () => {
    expect(maxVestingAmountText('150000', 5)).toBe('1.5');
    expect(parseVestingWithdrawAmount('1.5', 5, 150000n)).toBe(150000n);
    expect(() => parseVestingWithdrawAmount('1.500001', 5, 200000n)).toThrow(/小数/);
    expect(() => parseVestingWithdrawAmount('1.6', 5, 150000n)).toThrow(/超过当前可提取数量/);
    expect(vestingAmountIssue('', 5, 150000n)?.zh).toContain('请填写提取数量');
    expect(vestingSubmitDisabled({ canSign: true, busy: false, withdrawable: 0n, amount: '1', precision: 5 })).toBe(true);
    expect(vestingSubmitDisabled({ canSign: false, busy: false, withdrawable: 150000n, amount: '1.5', precision: 5 })).toBe(true);
    expect(vestingSubmitDisabled({ canSign: true, busy: false, withdrawable: 150000n, amount: '1.5', precision: 5 })).toBe(false);
    expect(vestingSubmitDisabled({ canSign: true, busy: false, withdrawable: 150000n, amount: '1.6', precision: 5 })).toBe(true);
  });

  it('hides empty vesting rows and keeps positive balances', () => {
    const rows = [
      { id: '1.13.1', total: '0' },
      { id: '1.13.2', total: '12' },
    ] as VestingRowView[];
    expect(visibleVestingRows(rows).map((r) => r.id)).toEqual(['1.13.2']);
  });
});

describe('manage overview vesting card', () => {
  it('loads shared vesting data and exposes withdraw, max, proposal and readonly guards', () => {
    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain('VestingBalancesCard');
    expect(overview).toContain("row.id === 'vesting'");
    expect(overview).not.toContain("s.go('vesting'");
    const card = read('../apps/manage/src/components/VestingBalances.tsx');
    expect(card).toContain('loadVestingBalances');
    expect(card).toContain('overview-vesting');
    expect(card).toContain('overview-vesting-amount');
    expect(card).toContain('overview-vesting-max');
    expect(card).toContain('overview-vesting-submit');
    expect(card).toContain('ProposeToggle');
    expect(card).toContain('ConnectSubmit');
    expect(card).toContain('ActionDrawer');
    expect(card).toContain('buildVestingWithdrawOp');
    expect(card).toContain('vestingSubmitDisabled');
    expect(card).toContain('PercentRow');
    expect(card).toContain('overview-vesting-max');
    expect(card).toContain('s.refreshKey');
    const helper = read('../apps/manage/src/lib/vesting-ui.ts');
    expect(helper).toContain('parseVestingPolicy');
    expect(helper).toContain('vesting_balance_withdraw');
    const extra = read('../src/background/extra-data.ts');
    expect(extra).toContain('vestingWithdrawable');
    const css = read('../apps/manage/src/styles.css');
    expect(css).toContain('.vesting-hit');
    expect(css).toContain('grid-column: 1 / -1');
    expect(css).toContain('@media (max-width: 520px)');
  });
});
