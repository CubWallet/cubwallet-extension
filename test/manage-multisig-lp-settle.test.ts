import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  classifyClosedProposal, classifyOpenProposal, filterProposalList, innerOpsLookExecuted,
  needsCurrentAccountSignature, proposalIdFromOp, proposalIdFromResult,
  PROPOSAL_LIST_FILTERS,
} from '../apps/manage/src/lib/proposal-status';
import { groupClosedProposalHints, parseProposalHistoryHits, proposalHistoryQuery } from '../apps/manage/src/lib/proposal-history';
import { combineLpFiat, formatPoolShareAmounts, poolShareUnderlying } from '../apps/manage/src/lib/pool-value';
import { fillAllAvailableAmount } from '../apps/manage/src/lib/smartcoin-form';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('multi-sig list status filters', () => {
  it('exposes the five required filters', () => {
    expect(PROPOSAL_LIST_FILTERS.map((f) => f.zh)).toEqual(['全部', '待签名', '已签名（待执行）', '失败', '成功']);
  });

  it('marks an open proposal pending until the current account has signed every required role', () => {
    expect(needsCurrentAccountSignature({
      canApproveActive: true, canApproveOwner: false, approvedActive: false, approvedOwner: false,
    })).toBe(true);
    expect(classifyOpenProposal({
      canApproveActive: true, canApproveOwner: true, approvedActive: true, approvedOwner: false,
    })).toBe('pending');
    expect(classifyOpenProposal({
      canApproveActive: true, canApproveOwner: false, approvedActive: true, approvedOwner: false,
    })).toBe('signed');
    expect(classifyOpenProposal({
      canApproveActive: false, canApproveOwner: false, approvedActive: false, approvedOwner: false,
    })).toBe('signed');
  });

  it('classifies deleted, expired and failed execution as failed, and executed proposals as success', () => {
    const now = Date.parse('2026-12-24T00:00:00Z');
    expect(classifyClosedProposal({ deleted: true, expiration: '2026-12-31T00:00:00', nowMs: now })).toEqual({ status: 'failed', reason: 'deleted' });
    expect(classifyClosedProposal({ deleted: false, expiration: '2026-12-01T00:00:00', nowMs: now, executed: false })).toEqual({ status: 'failed', reason: 'expired' });
    expect(classifyClosedProposal({ deleted: false, expiration: '2026-12-31T00:00:00', nowMs: now, executed: false })).toEqual({ status: 'failed', reason: 'execute_failed' });
    expect(classifyClosedProposal({ deleted: false, expiration: '2026-12-31T00:00:00', nowMs: now, executed: true })).toEqual({ status: 'success' });
    expect(classifyClosedProposal({ deleted: false, expiration: '2026-12-01T00:00:00', nowMs: now })).toEqual({ status: 'failed', reason: 'expired' });
    expect(classifyClosedProposal({ deleted: false, expiration: '2026-12-31T00:00:00', nowMs: now })).toEqual({ status: 'success' });
  });

  it('reads proposal ids from create results and later update or delete ops', () => {
    expect(proposalIdFromResult('[1,"1.10.91825"]')).toBe('1.10.91825');
    expect(proposalIdFromResult([1, '1.10.7'])).toBe('1.10.7');
    expect(proposalIdFromOp([24, { proposal: '1.10.91823' }])).toBe('1.10.91823');
    expect(proposalIdFromOp('[23,{"proposal":"1.10.9"}]')).toBe('1.10.9');
  });

  it('groups history into closed hints and ignores still-open ids', () => {
    const events = parseProposalHistoryHits({
      hits: {
        hits: [
          { _source: { operation_id_num: 3, operation_history: { op: '[22,{"fee_paying_account":"1.2.9","expiration_time":"2026-12-31T00:00:00","proposed_ops":[{"op":[0,{"from":"1.2.9"}]}]}]', operation_result: '[1,"1.10.5"]' }, block_data: { trx_id: 'aa'.repeat(20) } } },
          { _source: { operation_id_num: 4, operation_history: { op: '[23,{"proposal":"1.10.5"}]', operation_result: '[0,{}]' }, block_data: { trx_id: 'bb'.repeat(20) } } },
          { _source: { operation_id_num: 5, operation_history: { op: '[24,{"proposal":"1.10.8"}]', operation_result: '[0,{}]' } } },
        ],
      },
    });
    const closed = groupClosedProposalHints(events, ['1.10.5']);
    expect(closed.map((r) => r.id)).toEqual(['1.10.8']);
    expect(closed[0]?.deleted).toBe(true);
    const all = groupClosedProposalHints(events, []);
    expect(all.find((r) => r.id === '1.10.5')?.innerOps[0]?.[0]).toBe(0);
    expect(all.find((r) => r.id === '1.10.5')?.lastUpdate?.trxId).toBe('bb'.repeat(20));
  });

  it('treats sibling inner operations in the approving transaction as successful execution', () => {
    expect(innerOpsLookExecuted([[0, { from: '1.2.9' }]], [[23, { proposal: '1.10.5' }], [0, { from: '1.2.9' }]])).toBe(true);
    expect(innerOpsLookExecuted([[0, { from: '1.2.9' }]], [[23, { proposal: '1.10.5' }]])).toBe(false);
  });

  it('filters the combined list by status', () => {
    const rows = [
      { id: '1', listStatus: 'pending' as const },
      { id: '2', listStatus: 'signed' as const },
      { id: '3', listStatus: 'failed' as const },
      { id: '4', listStatus: 'success' as const },
    ];
    expect(filterProposalList(rows, 'all')).toHaveLength(4);
    expect(filterProposalList(rows, 'pending').map((r) => r.id)).toEqual(['1']);
    expect(filterProposalList(rows, 'signed').map((r) => r.id)).toEqual(['2']);
    expect(filterProposalList(rows, 'failed').map((r) => r.id)).toEqual(['3']);
    expect(filterProposalList(rows, 'success').map((r) => r.id)).toEqual(['4']);
  });

  it('builds an ES query for proposal create, update and delete', () => {
    const query = proposalHistoryQuery(['1.2.9', '1.2.8']);
    expect(JSON.stringify(query)).toContain('operation_type');
    expect(JSON.stringify(query)).toContain('1.2.9');
    const page = read('../apps/manage/src/pages/Proposals.tsx');
    expect(page).toContain("t('多签交易列表', 'Multi-sig list')");
    expect(page).toContain("t('发起多签交易', 'New multi-sig')");
    expect(page).toContain('proposal-status-tabs');
    expect(page).toContain('proposal-approve');
    expect(page).toContain('proposal-delete');
    expect(page).toContain('loadProposalBoard');
  });
});

describe('V2 LP valuation from assets A and B', () => {
  it('converts shares by reserve ratio and prices both sides', () => {
    expect(poolShareUnderlying({ shares: 50n, supply: 100n, balanceA: 1000n, balanceB: 4000n })).toEqual({ amountA: 500n, amountB: 2000n });
    expect(combineLpFiat({ fiatA: 10, fiatB: 12, amountA: 500n, amountB: 2000n })).toEqual({ fiat: 22, estimatedFromOneSide: false });
  });

  it('doubles the priced side when the other asset has no market price', () => {
    expect(combineLpFiat({ fiatA: 10, fiatB: null, amountA: 500n, amountB: 2000n })).toEqual({ fiat: 20, estimatedFromOneSide: true });
    expect(combineLpFiat({ fiatA: null, fiatB: 7, amountA: 500n, amountB: 2000n })).toEqual({ fiat: 14, estimatedFromOneSide: true });
    expect(combineLpFiat({ fiatA: 10, fiatB: null, amountA: 500n, amountB: 0n })).toEqual({ fiat: 10, estimatedFromOneSide: false });
    expect(combineLpFiat({ fiatA: null, fiatB: null, amountA: 500n, amountB: 2000n })).toEqual({ fiat: null, estimatedFromOneSide: false });
  });

  it('shows the underlying A/B amounts on pool and overview positions', () => {
    expect(formatPoolShareAmounts({
      amountA: '150000', amountB: '25000',
      assetA: { id: '1.3.0', symbol: 'BTS', precision: 5 },
      assetB: { id: '1.3.113', symbol: 'CNY', precision: 4 },
    })).toBe('1.5 BTS + 2.5 CNY');
    const pools = read('../apps/manage/src/pages/Pools.tsx');
    expect(pools).toContain('loadPoolShareValuations');
    expect(pools).toContain('pool-v2-underlying');
    expect(pools).toContain('pool-v2-detail-value');
    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain('overview-pool-underlying');
    expect(overview).toContain('loadPoolShareValuations');
    const allocation = read('../apps/manage/src/lib/allocation.ts');
    expect(allocation).toContain('loadPoolShareValuations');
  });
});

describe('smartcoin force-settle all shortcut', () => {
  it('fills the available balance using the asset precision and without thousand separators', () => {
    expect(fillAllAvailableAmount('123456789', 5)).toBe('1234.56789');
    expect(fillAllAvailableAmount('100000', 5)).toBe('1');
    expect(fillAllAvailableAmount('0', 4)).toBe('');
    expect(fillAllAvailableAmount('1', 4)).toBe('0.0001');
  });

  it('adds an All button that marks the settle form dirty', () => {
    const page = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(page).toContain('settle-amount-all');
    expect(page).toContain('fillAllAvailableAmount');
    expect(page).toContain('markDirty()');
    expect(page).toContain("t('全部', 'All')");
  });
});
