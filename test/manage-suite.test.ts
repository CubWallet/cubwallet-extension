import { describe, expect, it } from 'vitest';
import { namedOp } from '../apps/manage/src/lib/wallet';
import { wrapAsProposal } from '../apps/manage/src/lib/propose';
import { OPS_BY_NAME, normalizeOperations, serializeTransaction, deserializeTransaction, type Operation } from '../src/lib/ops';
import { describeTransaction } from '../src/lib/describe';
import { parseManageLocation } from '../apps/manage/src/lib/router';
import {
  activityCsv, classifyActivity, filterActivity, memoHint, toActivityRow, type ActivityRow,
} from '../apps/manage/src/lib/activity';
import {
  buildLimitOrderCancel, buildLimitOrderCancelBatch, buildLimitOrderUpdate, filterOrders, isGridStrategyOrder, type LiveOrder,
} from '../apps/manage/src/lib/orders-board';
import { buildBatchTransfers, parseBatchCsv, parseBatchText, validateBatchRows } from '../apps/manage/src/lib/batch-transfer';
import { poolShareUnderlying, splitAllocation } from '../apps/manage/src/lib/allocation';
import {
  buildStorageRemove, buildStorageStore, decodeStorageData, encodeStorageData, groupByCatalog, unpackStorage, hexToBytes,
} from '../apps/manage/src/lib/custom-storage';
import { buildCreditDealUpdate } from '../apps/manage/src/lib/credit-update';
import { emptyOp, exportTxJson, importTxJson, moveOp, validateOps } from '../apps/manage/src/lib/tx-builder';
import { buildCommitteeGlobalParameters, buildCommitteeParamsProposal, sanitizeChainParameters } from '../apps/manage/src/lib/committee-params';
import { GRID_MARK_ORIGIN } from '../apps/manage/src/lib/grid-v3';

const FEE = { amount: 0, asset_id: '1.3.0' };
const mkTx = (operations: Operation[]) => ({ ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations, extensions: [] });

function roundTrip(op: [string, Record<string, unknown>]) {
  const named = namedOp(op);
  expect(OPS_BY_NAME.get(named[0])?.id).toBeTypeOf('number');
  const norm = normalizeOperations([named]);
  const bytes = serializeTransaction(mkTx(norm));
  const back = deserializeTransaction(bytes);
  expect(back.operations[0]![0]).toBe(OPS_BY_NAME.get(named[0])!.id);
  const desc = describeTransaction(back, { accounts: {}, assets: {}, myAccounts: ['1.2.9'] });
  expect(desc.ops[0]!.summary.length).toBeGreaterThan(0);
  return named;
}

const SAMPLE_PARAMS = {
  current_fees: { parameters: [[0, { fee: 2000, price_per_kbyte: 100000 }]], scale: 10000 },
  block_interval: 3,
  maintenance_interval: 86400,
  maintenance_skip_slots: 3,
  committee_proposal_review_period: 1209600,
  maximum_transaction_size: 204800,
  maximum_block_size: 2048000000,
  maximum_time_until_expiration: 86400,
  maximum_proposal_lifetime: 2419200,
  maximum_asset_whitelist_authorities: 10,
  maximum_asset_feed_publishers: 10,
  maximum_witness_count: 1001,
  maximum_committee_count: 1001,
  maximum_authority_membership: 10,
  reserve_percent_of_fee: 2000,
  network_percent_of_fee: 2000,
  lifetime_referrer_percent_of_fee: 3000,
  cashback_vesting_period_seconds: 86400,
  cashback_vesting_threshold: 10000000,
  count_non_member_votes: true,
  allow_non_member_whitelists: false,
  witness_pay_per_block: 1000000,
  worker_budget_per_day: '5000000000',
  max_predicate_opcode: 1,
  fee_liquidation_threshold: 10000000,
  accounts_per_fee_scale: 1000,
  account_fee_scale_bitshifts: 4,
  max_authority_depth: 2,
  extensions: {},
};

describe('manage suite routes', () => {
  it('registers the new manage sections', () => {
    expect(parseManageLocation('#/activity/abit', '?network=mainnet')).toMatchObject({ section: 'activity', account: 'abit' });
    expect(parseManageLocation('#/orders/abit', '')).toMatchObject({ section: 'orders' });
    expect(parseManageLocation('#/batch-transfer/abit', '')).toMatchObject({ section: 'batch-transfer' });
    expect(parseManageLocation('#/custom-storage/abit', '')).toMatchObject({ section: 'custom-storage' });
    expect(parseManageLocation('#/tx-builder/abit', '')).toMatchObject({ section: 'tx-builder' });
  });
});

describe('activity history', () => {
  it('classifies operations and filters the loaded rows', () => {
    expect(classifyActivity('transfer')).toBe('transfer');
    expect(classifyActivity('fill_order')).toBe('trade');
    expect(classifyActivity('limit_order_update')).toBe('trade');
    expect(classifyActivity('liquidity_pool_deposit')).toBe('pool');
    expect(classifyActivity('credit_deal_update')).toBe('credit');
    expect(classifyActivity('call_order_update')).toBe('credit');
    expect(classifyActivity('proposal_create')).toBe('proposal');
    expect(classifyActivity('ticket_create')).toBe('governance');
    expect(classifyActivity('account_update')).toBe('governance');
    expect(classifyActivity('asset_issue')).toBe('other');
    const rows = [
      { kind: 'transfer' as const },
      { kind: 'trade' as const },
      { kind: 'other' as const },
    ];
    expect(filterActivity(rows, 'all')).toHaveLength(3);
    expect(filterActivity(rows, 'trade')).toEqual([{ kind: 'trade' }]);
  });

  it('marks encrypted memos without decrypting and exports UTF-8 BOM CSV', () => {
    expect(memoHint({ from: 'BTS111', to: 'BTS222', nonce: '1', message: 'aabbccdd00112233' }).encrypted).toBe(true);
    expect(memoHint({ message: 'hello' })).toMatchObject({ present: true, encrypted: false, text: 'hello' });
    const row = toActivityRow({
      id: '1.11.9', block_num: 12, time: '2026-01-01T00:00:00', trx_in_block: 0, op_in_trx: 0,
      op: [0, { from: '1.2.9', to: '1.2.8', amount: { amount: '100000', asset_id: '1.3.0' }, memo: { message: 'hello' } }],
    }, { accounts: { '1.2.9': { id: '1.2.9', name: 'abit' }, '1.2.8': { id: '1.2.8', name: 'bob' } }, assets: { '1.3.0': { id: '1.3.0', symbol: 'BTS', precision: 5 } } }, 'UTC');
    expect(row.kind).toBe('transfer');
    expect(row.summaryZh).toContain('abit');
    expect(row.localTime).toContain('2026-01-01');
    const csv = activityCsv([row as ActivityRow], true);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('转账');
    expect(csv).toContain('abit');
  });
});

describe('open orders', () => {
  const plain: LiveOrder = {
    id: '1.7.1', seller: '1.2.9', forSale: '100000', sellAsset: '1.3.0', sellSymbol: 'BTS', sellPrecision: 5,
    receiveAsset: '1.3.121', receiveSymbol: 'CNY', receivePrecision: 4, minReceive: '1000', priceBase: '100000', priceQuote: '1000', expiration: '2030-01-01T00:00:00',
    pair: 'BTS/CNY', grid: false, onFill: undefined,
  };
  const grid: LiveOrder = { ...plain, id: '1.7.2', grid: true, pair: 'BTS/CNY' };

  it('separates grid strategy orders from ordinary orders', () => {
    expect(isGridStrategyOrder({ on_fill: [[0, { expiration_seconds: GRID_MARK_ORIGIN, repeat: true }]] })).toBe(true);
    expect(isGridStrategyOrder({ on_fill: [[0, { expiration_seconds: 3600, repeat: false }]] })).toBe(true);
    expect(isGridStrategyOrder({})).toBe(false);
    expect(filterOrders([plain, grid], 'all', 'plain').map((r) => r.id)).toEqual(['1.7.1']);
    expect(filterOrders([plain, grid], 'BTS/CNY', 'grid').map((r) => r.id)).toEqual(['1.7.2']);
  });

  it('builds cancel batches and a serializable limit_order_update', () => {
    expect(buildLimitOrderCancel('1.2.9', '1.7.1')[0]).toBe('limit_order_cancel');
    expect(buildLimitOrderCancelBatch('1.2.9', ['1.7.1', '1.7.2'])).toHaveLength(2);
    const updated = buildLimitOrderUpdate({
      seller: '1.2.9', order: '1.7.1', sellAsset: '1.3.0', sellPrecision: 5, receiveAsset: '1.3.121', receivePrecision: 4,
      newSell: '2', newReceive: '1', deltaSell: '-0.5', newExpiration: '2031-01-01T00:00:00',
    });
    expect(updated[0]).toBe('limit_order_update');
    expect(updated[1].new_price).toEqual({
      base: { amount: '200000', asset_id: '1.3.0' },
      quote: { amount: '10000', asset_id: '1.3.121' },
    });
    expect(updated[1].delta_amount_to_sell).toEqual({ amount: '-50000', asset_id: '1.3.0' });
    expect(updated[1].new_expiration).toBe('2031-01-01T00:00:00');
    roundTrip(updated);
  });
});

describe('batch transfer', () => {
  it('parses pasted text and CSV, then packs transfers without memo', () => {
    expect(parseBatchText('abit,1.5\nbob 2')).toEqual([
      { account: 'abit', amount: '1.5', memo: undefined },
      { account: 'bob', amount: '2', memo: undefined },
    ]);
    expect(parseBatchCsv('account,amount\nalice,3\n')).toEqual([{ account: 'alice', amount: '3', memo: undefined }]);
    const resolved = { abit: { id: '1.2.9', name: 'abit' }, bob: { id: '1.2.8', name: 'bob' }, alice: { id: '1.2.7', name: 'alice' } };
    const bad = validateBatchRows([{ account: 'missing', amount: '1' }, { account: 'abit', amount: '1' }, { account: 'abit', amount: '1' }], resolved, 5, 100000n);
    expect(bad.rows[0]!.error).toBe('无效账户');
    expect(bad.rows[1]!.duplicate).toBe(true);
    expect(bad.problems.length).toBeGreaterThan(0);
    const ok = validateBatchRows([{ account: 'abit', amount: '1' }, { account: 'bob', amount: '2' }], resolved, 5, 10_000_000n);
    expect(ok.problems).toEqual([]);
    expect(ok.total).toBe(300000n);
    const ops = buildBatchTransfers({ from: '1.2.1', assetId: '1.3.0', rows: ok.rows.map((r) => ({ accountId: r.accountId!, amountRaw: r.amountRaw! })) });
    expect(ops).toHaveLength(2);
    expect(ops[0]![0]).toBe('transfer');
    expect(ops[0]![1].memo).toBeUndefined();
    roundTrip(ops[0]!);
    const over = validateBatchRows([{ account: 'abit', amount: '9' }], resolved, 5, 100n);
    expect(over.problems).toContain('总发送金额超过可用余额');
  });
});

describe('overview allocation', () => {
  it('splits category values and converts pool shares by reserve ratio', () => {
    const split = splitAllocation({ availableFiat: 50, poolFiat: 30, orderFiat: 10, smartcoinFiat: 5, vestingFiat: 3, ticketFiat: 2 });
    expect(split.total).toBe(100);
    expect(split.slices.find((s) => s.id === 'available')?.share).toBeCloseTo(0.5);
    expect(poolShareUnderlying({ shares: 50n, supply: 100n, balanceA: 1000n, balanceB: 4000n })).toEqual({ amountA: 500n, amountB: 2000n });
  });
});

describe('custom storage', () => {
  it('round-trips store/remove packs and groups the grid catalog', () => {
    const hex = encodeStorageData('demo.catalog', 'k1', '{"a":1}', false);
    const decoded = decodeStorageData(hex);
    expect(decoded).toMatchObject({ remove: false, catalog: 'demo.catalog' });
    expect(decoded?.entries[0]).toEqual({ key: 'k1', value: '{"a":1}' });
    const store = buildStorageStore('1.2.9', 'demo.catalog', 'k1', '{"a":1}');
    expect(store[0]).toBe('custom');
    expect(unpackStorage(hexToBytes(String(store[1].data))).catalog).toBe('demo.catalog');
    roundTrip(store);
    const remove = buildStorageRemove('1.2.9', 'cubwallet.grid.v1', ['pos1']);
    expect(decodeStorageData(String(remove[1].data))?.remove).toBe(true);
    roundTrip(remove);
    const grouped = groupByCatalog([
      { id: '1', catalog: 'cubwallet.grid.v1', key: 'pos1', value: '{}', json: {}, size: 2, grid: true },
      { id: '2', catalog: 'other', key: 'a', value: '{}', json: {}, size: 2, grid: false },
    ]);
    expect(grouped[0]?.catalog).toBe('cubwallet.grid.v1');
    expect(grouped.find((g) => g.grid)?.rows).toHaveLength(1);
  });
});

describe('credit deal update', () => {
  it('builds serializable credit_deal_update with auto_repay 0/1/2', () => {
    const op = buildCreditDealUpdate('1.2.9', '1.22.3', 2);
    expect(op[1]).toMatchObject({ account: '1.2.9', deal_id: '1.22.3', auto_repay: 2 });
    roundTrip(op);
    expect(() => buildCreditDealUpdate('1.2.9', '1.22.3', 3)).toThrow();
  });
});

describe('transaction builder', () => {
  it('validates ops, reorders them, and imports or exports JSON', () => {
    const ops = [emptyOp('transfer'), emptyOp('limit_order_cancel')];
    expect(validateOps(ops).ok).toBe(true);
    expect(validateOps([{ name: 'no_such_op', json: '{}' }]).ok).toBe(false);
    expect(validateOps([{ name: 'transfer', json: '{bad' }]).ok).toBe(false);
    expect(moveOp(ops, 0, 1).map((o) => o.name)).toEqual(['limit_order_cancel', 'transfer']);
    const exported = exportTxJson(ops);
    expect(JSON.parse(exported).operations).toHaveLength(2);
    const imported = importTxJson(exported);
    expect(imported.map((o) => o.name)).toEqual(['transfer', 'limit_order_cancel']);
    const wrapped = wrapAsProposal({
      operations: validateOps(ops).ok ? (validateOps(ops) as { ok: true; named: Array<[string, Record<string, unknown>]> }).named : [],
      feePayingAccount: '1.2.9', days: '7', review: '', maxLifetime: 28 * 86400, headTime: '2026-01-01T00:00:00',
    });
    expect(wrapped[0]).toBe('proposal_create');
    expect((wrapped[1].proposed_ops as unknown[]).length).toBe(2);
  });
});

describe('committee global parameters', () => {
  it('sanitizes chain parameters and wraps op 31 as a proposal', () => {
    const clean = sanitizeChainParameters({ ...SAMPLE_PARAMS, id: '2.0.0' });
    expect(clean.id).toBeUndefined();
    expect(clean.block_interval).toBe(3);
    const op = buildCommitteeGlobalParameters(SAMPLE_PARAMS);
    expect(op[0]).toBe('committee_member_update_global_parameters');
    roundTrip(op);
    const proposal = buildCommitteeParamsProposal({
      parameters: SAMPLE_PARAMS, feePayingAccount: '1.2.9', days: '7', review: '3600',
      maxLifetime: 28 * 86400, headTime: '2026-01-01T00:00:00',
    });
    expect(proposal[0]).toBe('proposal_create');
    const inner = (proposal[1].proposed_ops as Array<{ op: [string, Record<string, unknown>] }>)[0]!.op;
    expect(inner[0] === 'committee_member_update_global_parameters' || inner[0] === 31).toBe(true);
    roundTrip(proposal);
  });
});
