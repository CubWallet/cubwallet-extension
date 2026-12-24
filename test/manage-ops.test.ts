import { describe, expect, it } from 'vitest';
import { namedOp } from '../apps/manage/src/lib/wallet';
import { wrapAsProposal } from '../apps/manage/src/lib/propose';
import { applyTicketShare } from '../apps/manage/src/lib/holdings';
import {
  buildAccountWhitelist, buildAssetGlobalSettle, buildCommitteeMemberCreate, buildCommitteeMemberUpdate, buildCustomAuthorityCreate,
  buildCustomAuthorityUpdate, buildOverrideTransfer, buildVestingBalanceCreate, buildWithdrawPermissionCreate, buildWorkerCreate,
  displayResolvedList, firstAuthAccount, vestingPolicy, workerInitializer,
} from '../apps/manage/src/lib/ops-build';
import { borrowerCapText, collateralPerUnitText, sameBorrowerRows, sameCollateralRows } from '../apps/manage/src/lib/credit-lists';
import { buildAssetUpdate, defaultCoreRate } from '../src/lib/asset-ops';
import { buildBlackholeTransfer } from '../src/lib/holder-ops';
import { OPS_BY_NAME, normalizeOperations, serializeTransaction, deserializeTransaction, type Operation } from '../src/lib/ops';
import { describeTransaction } from '../src/lib/describe';
import { parseManageLocation } from '../apps/manage/src/lib/router';
import { NULL_ACCOUNT_ID } from '../src/lib/account-control';

const FEE = { amount: 0, asset_id: '1.3.0' };
const mkTx = (operations: Operation[]) => ({ ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations, extensions: [] });

function roundTrip(op: [string, Record<string, unknown>] | Operation) {
  const named = Array.isArray(op) && typeof op[0] === 'string' ? namedOp(op as [string, Record<string, unknown>]) : namedOp(op as Operation);
  expect(OPS_BY_NAME.get(named[0])?.id).toBeTypeOf('number');
  const norm = normalizeOperations([named]);
  const bytes = serializeTransaction(mkTx(norm));
  const back = deserializeTransaction(bytes);
  expect(back.operations[0]![0]).toBe(OPS_BY_NAME.get(named[0])!.id);
  const desc = describeTransaction(back, { accounts: {}, assets: {}, myAccounts: ['1.2.9'] });
  expect(desc.ops[0]!.summary.length).toBeGreaterThan(0);
  return named;
}

describe('manage operation builders', () => {
  it('keeps asset whitelist lists and current fees when updating options', () => {
    const updated = buildAssetUpdate({
      issuer: '1.2.9', assetId: '1.3.50', previousPermissions: 0x01 | 0x02, previousFlags: 0x02, mpa: false,
      options: {
        maxSupply: 1_000_000n, marketFeePercent: 25, maxMarketFee: 5000n, issuerPermissions: 0x01 | 0x02, flags: 0x02,
        description: 'keep', coreExchangeRate: defaultCoreRate(4, '1.3.50'),
        whitelistAuthorities: ['1.2.10'], blacklistAuthorities: ['1.2.11'],
        whitelistMarkets: ['1.3.0'], blacklistMarkets: ['1.3.1'],
      },
    });
    const opts = (updated[1] as { new_options: Record<string, unknown> }).new_options;
    expect(opts.market_fee_percent).toBe(25);
    expect(opts.max_market_fee).toBe('5000');
    expect(opts.whitelist_authorities).toEqual(['1.2.10']);
    expect(opts.blacklist_markets).toEqual(['1.3.1']);
    expect(namedOp(updated)[0]).toBe('asset_update');
  });

  it('builds black-hole, override, listing, vesting, worker and withdraw operations with the chain field names', () => {
    const hole = namedOp(buildBlackholeTransfer('1.2.9', '1.3.0', 1000n));
    expect(hole[0]).toBe('transfer');
    expect(hole[1].to).toBe(NULL_ACCOUNT_ID);
    roundTrip(buildAccountWhitelist('1.2.9', '1.2.10', 1));
    roundTrip(buildOverrideTransfer('1.2.9', '1.2.10', '1.2.11', '1.3.50', 10n));
    roundTrip(buildAssetGlobalSettle('1.2.9', '1.3.113', { base: { amount: '10000', asset_id: '1.3.113' }, quote: { amount: '100000', asset_id: '1.3.0' } }));
    const vest = vestingPolicy('cdd', { startClaim: '2030-01-01T00:00:00', vestingSec: 86400 });
    expect(vest[0]).toBe(1);
    expect(vest[1]).toEqual({ start_claim: '2030-01-01T00:00:00', vesting_seconds: 86400 });
    roundTrip(buildVestingBalanceCreate({ creator: '1.2.9', owner: '1.2.10', assetId: '1.3.0', amount: 100000n, policy: vest }));
    expect(vestingPolicy('linear', { begin: '2030-01-01T00:00:00', cliffSec: 0, durationSec: 86400 })[0]).toBe(0);
    expect(vestingPolicy('instant', {})).toEqual([2, {}]);
    expect(workerInitializer('vesting', 7)).toEqual([1, { pay_vesting_period_days: 7 }]);
    expect(workerInitializer('refund')).toEqual([0, {}]);
    expect(workerInitializer('burn')).toEqual([2, {}]);
    roundTrip(buildWorkerCreate({
      owner: '1.2.9', begin: '2030-01-01T00:00:00', end: '2030-12-31T00:00:00', dailyPay: 100000n,
      name: 'docs', url: 'https://example.com', initializer: workerInitializer('vesting', 7),
    }));
    roundTrip(buildCommitteeMemberCreate('1.2.9', 'https://example.com'));
    roundTrip(buildCommitteeMemberUpdate('1.2.9', '1.5.10', 'https://example.org'));
    roundTrip(buildWithdrawPermissionCreate({
      from: '1.2.9', authorized: '1.2.10', assetId: '1.3.0', limit: 100000n, periodSec: 86400, periods: 30, start: '2030-01-01T00:00:00',
    }));
    roundTrip(buildCustomAuthorityCreate({
      account: '1.2.9', enabled: true, validFrom: '2026-01-01T00:00:00', validTo: '2030-01-01T00:00:00', operationType: 0,
      auth: { weight_threshold: 1, account_auths: [['1.2.10', 1]], key_auths: [], address_auths: [] },
    }));
    expect(OPS_BY_NAME.get('withdraw_permission_create')!.id).toBe(25);
    expect(OPS_BY_NAME.get('vesting_balance_create')!.id).toBe(32);
    expect(OPS_BY_NAME.get('override_transfer')!.id).toBe(38);
    expect(OPS_BY_NAME.get('custom_authority_create')!.id).toBe(54);
    expect(OPS_BY_NAME.get('asset_update_bitasset')!.id).toBe(12);
    expect(OPS_BY_NAME.get('asset_global_settle')!.id).toBe(18);
  });

  it('wraps a manage-page operation as proposal_create for the extension', () => {
    const wrapped = wrapAsProposal({
      operations: [['transfer', { fee: FEE, from: '1.2.9', to: '1.2.10', amount: { amount: '1000', asset_id: '1.3.0' }, extensions: [] }]],
      feePayingAccount: '1.2.9', days: '3', review: '3600', maxLifetime: 28 * 86400, headTime: '2026-12-23T00:00:00',
    });
    expect(wrapped[0]).toBe('proposal_create');
    expect((wrapped[1].proposed_ops as Array<{ op: [number, unknown] }>)[0]!.op[0]).toBe(0);
    expect(() => wrapAsProposal({
      operations: [wrapped], feePayingAccount: '1.2.9', days: '3', review: '', maxLifetime: 28 * 86400, headTime: '2026-12-23T00:00:00',
    })).toThrow(/不能再包装/);
    roundTrip(wrapped);
  });

  it('aligns holding shares with ticket BTS in the denominator', () => {
    const rows = [
      { id: '1.3.0', symbol: 'BTS', precision: 5, amount: '6000000', units: 60, fiat: 60, share: 1 },
    ];
    const aligned = applyTicketShare(rows, 40, '4000000', '锁仓票');
    expect(aligned.total).toBe(100);
    expect(aligned.rows.find((r) => r.id === '1.3.0')?.share).toBeCloseTo(0.6);
    expect(aligned.rows.find((r) => r.id === 'tickets')?.share).toBeCloseTo(0.4);
  });

  it('falls back unknown withdraw routes to overview', () => {
    expect(parseManageLocation('#/withdraw/clone?network=mainnet', '')).toMatchObject({ section: 'overview', account: 'clone' });
  });

  it('shows readable credit collateral and borrower caps, and treats unchanged lists as the same', () => {
    expect(collateralPerUnitText('10000', '150000', 4, 5)).toBe('1.5');
    expect(borrowerCapText('25000', 4)).toBe('2.5');
    const cols = [{ asset: { id: '1.3.0', symbol: 'BTS', precision: 5 }, perUnit: '1.5' }];
    expect(sameCollateralRows(cols, [{ asset: { id: '1.3.0', symbol: 'BTS', precision: 5 }, perUnit: '1.5' }])).toBe(true);
    expect(sameCollateralRows(cols, [{ asset: { id: '1.3.0', symbol: 'BTS', precision: 5 }, perUnit: '2' }])).toBe(false);
    expect(sameBorrowerRows([{ name: 'alice', max: '2.5' }], [{ name: 'Alice', max: '2.5' }])).toBe(true);
  });

  it('displays resolved whitelist labels and updates only changed custom-authority fields', () => {
    expect(displayResolvedList(['1.2.3', '1.2.9'], { '1.2.3': 'null-account' })).toBe('null-account, 1.2.9');
    expect(firstAuthAccount({ account_auths: [['1.2.10', 1]] })).toBe('1.2.10');
    const updated = buildCustomAuthorityUpdate({
      account: '1.2.9', authorityId: '1.17.5', validTo: '2031-01-01T00:00:00',
      auth: { weight_threshold: 1, account_auths: [['1.2.10', 1]], key_auths: [], address_auths: [] },
    });
    expect(updated[1].new_enabled).toBeUndefined();
    expect(updated[1].new_valid_from).toBeUndefined();
    expect(updated[1].new_valid_to).toBe('2031-01-01T00:00:00');
    expect(updated[1].new_auth).toBeTruthy();
    expect(updated[1]).not.toHaveProperty('operation_type');
    expect(() => buildCustomAuthorityUpdate({ account: '1.2.9', authorityId: '1.17.5' })).toThrow(/没有要修改/);
  });
});
