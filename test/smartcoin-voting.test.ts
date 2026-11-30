import { amountFromPrice } from '../src/lib/amount';
import { describe, it, expect } from 'vitest';
import {
  applyDeltas, callPrice, collateralRatioX1000, feedAsDebtPerCollateral, formatRatioPct,
  isGloballySettled, percentToRatio, quotePerBase, ratioLevel, ratioWarning, RATIO_DENOM,
} from '../src/lib/smartcoin';
import { quoteDeposit, quoteWithdraw, proportionalDeposit, PoolObject } from '../src/lib/swap';
import { assertVotingOnlyUpdate, buildVotingOptions, countVotes, isSelfVoting, PROXY_TO_SELF, votingPowerFromStats, voteKind } from '../src/lib/voting';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { OPS_BY_NAME, type Operation } from '../src/lib/ops';

const op = (name: string, data: Record<string, unknown>): Operation => [OPS_BY_NAME.get(name)!.id, data];
const acct = '1.2.100';
const fee = { amount: 0, asset_id: '1.3.0' };

// Live CNY feed snapshot 2026-11-30, api.bitshares.dev: settlement_price debt/collateral
const CNY_FEED = {
  base: { amount: '5998739290581', asset_id: '1.3.113' },
  quote: { amount: '901948558005050', asset_id: '1.3.0' },
};

describe('smartcoin ratio math', () => {
  it('detects global settlement only when both fund and price are set', () => {
    expect(isGloballySettled({ settlement_fund: 0, settlement_price: { base: { amount: 0, asset_id: '1.3.0' }, quote: { amount: 0, asset_id: '1.3.0' } } })).toBe(false);
    expect(isGloballySettled({ settlement_fund: '100', settlement_price: { base: { amount: '1', asset_id: '1.3.121' }, quote: { amount: '2', asset_id: '1.3.0' } } })).toBe(true);
    expect(isGloballySettled({ settlement_fund: '100', settlement_price: { base: { amount: 0, asset_id: '1.3.0' }, quote: { amount: 0, asset_id: '1.3.0' } } })).toBe(false);
  });

  it('computes CR and call price against a real CNY feed (1 CNY ≈ 15.04 BTS)', () => {
    const per = quotePerBase(CNY_FEED, 4, 5)!;
    expect(per).toBeGreaterThan(14);
    expect(per).toBeLessThan(16);
    // 30 BTS (3e6) of collateral, 1 CNY (1e4) of debt: CR ≈ 30/15.04 ≈ 199.5%
    const cr = collateralRatioX1000(3000000n, 10000n, CNY_FEED, '1.3.113')!;
    expect(Number(cr) / 10).toBeGreaterThan(190);
    expect(Number(cr) / 10).toBeLessThan(210);
    expect(formatRatioPct(1600)).toBe('160.0%');
    expect(ratioLevel(cr, 1600)).toBe('ok');
    // 20 BTS vs MCR 160% of 15.04 ≈ 24.06 needed -> under
    const low = collateralRatioX1000(2000000n, 10000n, CNY_FEED, '1.3.113')!;
    expect(ratioLevel(low, 1600)).toBe('danger');
    expect(ratioWarning(low, 1600)?.level).toBe('danger');
    const near = collateralRatioX1000(2450000n, 10000n, CNY_FEED, '1.3.113')!;
    expect(ratioLevel(near, 1600)).toBe('near');
    const cp = callPrice(3000000n, 10000n, 1600, '1.3.113', '1.3.0');
    const atCall = collateralRatioX1000(3000000n, 10000n, cp, '1.3.113')!;
    expect(Number(atCall)).toBe(1600);
  });

  it('applies signed deltas and rejects an inconsistent close', () => {
    expect(applyDeltas({ collateral: 100n, debt: 10n }, 50n, 5n)).toEqual({ collateral: 150n, debt: 15n });
    expect(applyDeltas({ collateral: 100n, debt: 10n }, -100n, -10n)).toEqual({ collateral: 0n, debt: 0n });
    expect(() => applyDeltas({ collateral: 100n, debt: 10n }, -100n, 0n)).toThrow(/还清/);
    expect(percentToRatio(200)).toBe(2000);
    expect(() => percentToRatio(50)).toThrow(/100/);
  });

  it('accepts an inverted feed and still reports the same CR', () => {
    const inv = { base: CNY_FEED.quote, quote: CNY_FEED.base };
    const a = collateralRatioX1000(300000n, 10000n, CNY_FEED, '1.3.113');
    const b = collateralRatioX1000(300000n, 10000n, inv, '1.3.113');
    expect(a).toBe(b);
    expect(feedAsDebtPerCollateral(inv, '1.3.113').debt).toBe('1.3.113');
  });
});

describe('pool deposit / withdraw quotes', () => {
  const pool: PoolObject = {
    id: '1.19.60', asset_a: '1.3.0', asset_b: '1.3.113',
    balance_a: '100000', balance_b: '200000', share_asset: '1.3.5937',
    taker_fee_percent: 20, withdrawal_fee_percent: 10, virtual_value: '20000000000',
  };
  it('mints min(supply*a/A, supply*b/B) shares and rounds paid amounts up', () => {
    const q = quoteDeposit(pool, 1000n, 2000n, 50000n, 100000000n);
    expect(q.shares).toBe(500n); // 50000*1000/100000
    expect(q.paidA).toBe(1000n);
    expect(q.paidB).toBe(2000n);
    expect(q.initial).toBe(false);
  });
  it('suggests the proportional other side (round up) and initial deposit uses max(a,b) shares', () => {
    expect(proportionalDeposit(pool, true, 1000n)).toBe(2000n);
    const empty = { ...pool, balance_a: 0, balance_b: 0 };
    const q = quoteDeposit(empty, 30n, 10n, 0n, 1000n);
    expect(q.shares).toBe(30n);
    expect(q.initial).toBe(true);
  });
  it('withdraws proportionally minus the withdrawal fee, and a full exit returns the whole pool', () => {
    const q = quoteWithdraw(pool, 10000n, 50000n); // 20% of pool
    // 20% of 100000/200000 = 20000/40000, fee 10/10000 = 0.1%
    expect(q.feeA).toBe(20n);
    expect(q.feeB).toBe(40n);
    expect(q.receiveA).toBe(19980n);
    expect(q.receiveB).toBe(39960n);
    const full = quoteWithdraw(pool, 50000n, 50000n);
    expect(full.fullExit).toBe(true);
    expect(full.receiveA).toBe(100000n);
    expect(full.feeA).toBe(0n);
  });
});

describe('voting options', () => {
  const current = {
    memo_key: 'BTS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV',
    voting_account: PROXY_TO_SELF,
    num_witness: 0,
    num_committee: 0,
    votes: [] as string[],
    extensions: [],
  };
  it('treats 1.2.5 and self as direct voting', () => {
    expect(isSelfVoting(PROXY_TO_SELF, acct)).toBe(true);
    expect(isSelfVoting(acct, acct)).toBe(true);
    expect(isSelfVoting('1.2.9', acct)).toBe(false);
    expect(voteKind('1:12')).toBe('witness');
    expect(voteKind('0:3')).toBe('committee');
  });
  it('preserves memo_key, fills num_* from the ballot, and rejects authority changes', () => {
    const opts = buildVotingOptions(current, { votingAccount: acct, votes: ['1:2', '0:7', '1:2'] });
    expect(opts.memo_key).toBe(current.memo_key);
    expect(opts.num_witness).toBe(1);
    expect(opts.num_committee).toBe(1);
    expect(opts.votes).toEqual(['0:7', '1:2']);
    const good = { account: acct, new_options: opts, extensions: [] };
    expect(() => assertVotingOnlyUpdate(good, acct, current)).not.toThrow();
    expect(() => assertVotingOnlyUpdate({ ...good, owner: { weight_threshold: 1, account_auths: [], key_auths: [] } }, acct, current)).toThrow(/owner/);
    expect(() => assertVotingOnlyUpdate({ ...good, new_options: { ...opts, memo_key: 'BTS1111111111111111111111111111111114T1Anm' } }, acct, current)).toThrow(/备注/);
  });
  it('sums ticket voting value', () => {
    const p = votingPowerFromStats({ core_in_balance: '100', total_core_in_orders: '20', total_pob_value: '8', total_pol_value: '4' });
    expect(p.total).toBe(132n);
    expect(p.tickets).toBe(12n);
  });
});

describe('wallet defi allowlist for 0.12 ops', () => {
  it('accepts a call_order_update and a voting-only account_update, rejects a transfer', () => {
    const call = op('call_order_update', {
      fee, funding_account: acct,
      delta_collateral: { amount: '100000', asset_id: '1.3.0' },
      delta_debt: { amount: '10000', asset_id: '1.3.113' },
      extensions: { target_collateral_ratio: 2000 },
    });
    expect(() => assertWalletDefiOps([call], acct)).not.toThrow();
    const vote = op('account_update', {
      fee, account: acct,
      new_options: { memo_key: 'x', voting_account: PROXY_TO_SELF, num_witness: 0, num_committee: 0, votes: [], extensions: [] },
    });
    expect(() => assertWalletDefiOps([vote], acct)).not.toThrow();
    const xfer = op('transfer', { fee, from: acct, to: '1.2.1', amount: { amount: '1', asset_id: '1.3.0' } });
    expect(() => assertWalletDefiOps([xfer], acct)).toThrow(/不支持/);
    const owner = op('account_update', { fee, account: acct, owner: { weight_threshold: 1 }, new_options: { memo_key: 'x', voting_account: acct, num_witness: 0, num_committee: 0, votes: [] } });
    expect(() => assertWalletDefiOps([owner], acct)).toThrow(/owner/);
  });
  it('accepts deposit, withdraw, limit create/cancel and bid', () => {
    expect(() => assertWalletDefiOps([op('liquidity_pool_deposit', { fee, account: acct, pool: '1.19.60', amount_a: { amount: '1', asset_id: '1.3.0' }, amount_b: { amount: '1', asset_id: '1.3.113' } })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('liquidity_pool_withdraw', { fee, account: acct, pool: '1.19.60', share_amount: { amount: '1', asset_id: '1.3.5937' } })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('limit_order_create', { fee, seller: acct, amount_to_sell: { amount: '1', asset_id: '1.3.0' }, min_to_receive: { amount: '1', asset_id: '1.3.113' }, expiration: '2027-01-01T00:00:00', fill_or_kill: false })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('limit_order_cancel', { fee, fee_paying_account: acct, order: '1.7.9' })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('bid_collateral', { fee, bidder: acct, additional_collateral: { amount: '1', asset_id: '1.3.0' }, debt_covered: { amount: '1', asset_id: '1.3.121' } })], acct)).not.toThrow();
  });
});

describe('limit-order price math', () => {
  it('converts a whole-unit price into the receive raw amount', () => {
    // sell 10.00000 BTS at 0.07 CNY / BTS (CNY precision 4) => 0.7000 CNY
    expect(amountFromPrice(1_000_000n, 5, 4, '0.07')).toBe(7000n);
    expect(amountFromPrice(1n, 5, 4, '1')).toBe(0n); // rounds down below 1 unit
  });
});
