import { describe, it, expect } from 'vitest';
import {
  assertFlashLoanPaired, assertWalletDefiOps, buildFlashLoanPair, fundFeeAmount, isLifetimeMember, TICKET_TYPES,
} from '../src/lib/defi-ops';
import { OPS_BY_NAME, type Operation } from '../src/lib/ops';
import { totalFiatValue } from '../src/lib/prices';

const acct = '1.2.100';
const fund = '1.20.3';
const asset = (amount: string, id = '1.3.0') => ({ amount, asset_id: id });

function op(name: string, data: Record<string, unknown>): Operation {
  return [OPS_BY_NAME.get(name)!.id, data];
}

describe('fundFeeAmount', () => {
  it('is millionths, floored', () => {
    expect(fundFeeAmount(1_000_000n, 10_000)).toBe(10_000n); // 1%
    expect(fundFeeAmount(100n, 1)).toBe(0n);
    expect(fundFeeAmount(1_000_000n, 0)).toBe(0n);
    expect(() => fundFeeAmount(1n, -1)).toThrow(/费率/);
  });
});

describe('flash loan pairing', () => {
  it('accepts borrow then repay of the same fund and amount', () => {
    const [b, r] = buildFlashLoanPair({ accountId: acct, fundId: fund, assetId: '1.3.0', amount: 5000n, feeRate: 10000 });
    expect((r[1] as any).fund_fee.amount).toBe('50');
    expect(() => assertFlashLoanPaired([b, r])).not.toThrow();
    expect(() => assertWalletDefiOps([b, r], acct)).not.toThrow();
  });
  it('rejects borrow without repay in the same tx', () => {
    const [b] = buildFlashLoanPair({ accountId: acct, fundId: fund, assetId: '1.3.0', amount: 100n, feeRate: 0 });
    expect(() => assertFlashLoanPaired([b])).toThrow(/同一笔交易/);
  });
  it('rejects repay that does not match the borrow', () => {
    const [b] = buildFlashLoanPair({ accountId: acct, fundId: fund, assetId: '1.3.0', amount: 100n, feeRate: 0 });
    const repay = op('samet_fund_repay', { account: acct, fund_id: fund, repay_amount: asset('99'), fund_fee: asset('0') });
    expect(() => assertFlashLoanPaired([b, repay])).toThrow(/还款必须对应/);
  });
  it('rejects ops outside the allowlist and foreign accounts', () => {
    const transfer = op('transfer', { from: acct, to: '1.2.1', amount: asset('1') });
    expect(() => assertWalletDefiOps([transfer], acct)).toThrow(/不支持/);
    const [b, r] = buildFlashLoanPair({ accountId: '1.2.9', fundId: fund, assetId: '1.3.0', amount: 1n, feeRate: 0 });
    expect(() => assertWalletDefiOps([b, r], acct)).toThrow(/当前钱包账户/);
  });
});

describe('ticket types and LTM flag', () => {
  it('has five lock types 0–4', () => {
    expect(TICKET_TYPES.map((t) => t.id)).toEqual([0, 1, 2, 3, 4]);
  });
  it('rejects invalid ticket type and non-LTM upgrade', () => {
    const bad = op('ticket_create', { account: acct, target_type: 9, amount: asset('1') });
    expect(() => assertWalletDefiOps([bad], acct)).toThrow(/锁仓类型/);
    const up = op('account_upgrade', { account_to_upgrade: acct, upgrade_to_lifetime_member: false });
    expect(() => assertWalletDefiOps([up], acct)).toThrow(/终身会员/);
    const ok = op('account_upgrade', { account_to_upgrade: acct, upgrade_to_lifetime_member: true });
    expect(() => assertWalletDefiOps([ok], acct)).not.toThrow();
  });
});

describe('totalFiatValue', () => {
  it('sums priced assets at two-decimal-ready numbers and skips unpriced', () => {
    const v = totalFiatValue(
      [
        { asset_id: '1.3.0', amount: '100000', precision: 5 }, // 1.0
        { asset_id: '1.3.113', amount: '20000', precision: 4 }, // 2.0
        { asset_id: '1.3.9', amount: '5', precision: 0 },
      ],
      { '1.3.0': { USD: 0.5 }, '1.3.113': { USD: 1.25 } },
      'USD',
    );
    expect(v).toBeCloseTo(0.5 + 2.5, 10);
    expect(totalFiatValue([], {}, 'USD')).toBeNull();
  });
});

describe('isLifetimeMember', () => {
  it('treats self-referrer or 2106 expiration as lifetime, not unix-epoch basic accounts', () => {
    expect(isLifetimeMember({ id: '1.2.1', lifetime_referrer: '1.2.1', membership_expiration_date: '2106-02-07T06:28:15' })).toBe(true);
    expect(isLifetimeMember({ id: '1.2.2', lifetime_referrer: '1.2.0', membership_expiration_date: '2106-02-07T06:28:15' })).toBe(true);
    expect(isLifetimeMember({ id: '1.2.3', lifetime_referrer: '1.2.0', membership_expiration_date: '1970-01-01T00:00:00' })).toBe(false);
    expect(isLifetimeMember({ id: '1.2.4', lifetime_referrer: '1.2.0', membership_expiration_date: '1969-12-31T23:59:59' })).toBe(false);
  });
});
