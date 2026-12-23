import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VoteCandidate, WorkerVoteRow } from '../src/lib/messages';
import { PROXY_TO_SELF } from '../src/lib/voting';
import {
  allocateWorkerBudget, buildVoteAccountUpdate, defaultCandidateSort, filterCandidates, filterWorkers,
  isLegacyWorker, nextSort, proxyNotice, resolveVotingAccount, savedProxyName, sortCandidates, sortWorkers,
  toggleVoteId, votingDraftDirty, workerVoteThreshold,
} from '../apps/manage/src/lib/governance';
import { buildCommitteeMemberUpdate } from '../apps/manage/src/lib/ops-build';

const cand = (partial: Partial<VoteCandidate> & Pick<VoteCandidate, 'name' | 'voteId' | 'totalVotes'>): VoteCandidate => ({
  id: partial.id ?? '1.6.1',
  accountId: partial.accountId ?? '1.2.9',
  url: partial.url,
  active: partial.active ?? false,
  ...partial,
});

const worker = (partial: Partial<WorkerVoteRow> & Pick<WorkerVoteRow, 'id' | 'name'>): WorkerVoteRow => ({
  url: '',
  accountId: '1.2.9',
  accountName: 'alice',
  dailyPay: '100000',
  begin: '2026-01-01T00:00:00',
  end: '2027-01-01T00:00:00',
  votesFor: '0',
  votesAgainst: '0',
  voteFor: '2:1',
  voteAgainst: '2:2',
  netVotes: '0',
  phase: 'active',
  funded: false,
  ...partial,
});

describe('manage governance voting draft', () => {
  it('treats proxy or vote changes as dirty and ignores vote order', () => {
    expect(votingDraftDirty({ savedProxy: '', draftProxy: '', savedVotes: ['1:2', '0:3'], draftVotes: ['0:3', '1:2'] })).toBe(false);
    expect(votingDraftDirty({ savedProxy: '', draftProxy: 'bob', savedVotes: ['1:2'], draftVotes: ['1:2'] })).toBe(true);
    expect(votingDraftDirty({ savedProxy: 'bob', draftProxy: 'bob', savedVotes: ['1:2'], draftVotes: ['1:2', '1:3'] })).toBe(true);
    expect(toggleVoteId(['1:2'], '1:3')).toEqual(['1:2', '1:3']);
    expect(toggleVoteId(['1:2', '1:3'], '1:2')).toEqual(['1:3']);
  });

  it('maps self voting to an empty proxy field and explains an active proxy', () => {
    expect(savedProxyName(PROXY_TO_SELF, '1.2.9', 'proxy-to-self')).toBe('');
    expect(savedProxyName('1.2.8', '1.2.9', 'bob')).toBe('bob');
    expect(proxyNotice(true, 'bob', 'bob')).toBe('active');
    expect(proxyNotice(false, 'carol', '')).toBe('pending');
    expect(resolveVotingAccount('', null, '1.2.9')).toBe(PROXY_TO_SELF);
    expect(resolveVotingAccount('bob', '1.2.8', '1.2.9')).toBe('1.2.8');
    expect(() => resolveVotingAccount('missing', null, '1.2.9')).toThrow(/代理/);
  });

  it('builds a voting-only account_update that keeps memo_key and skips authorities', () => {
    const current = {
      memo_key: 'BTS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV',
      voting_account: PROXY_TO_SELF,
      num_witness: 1,
      num_committee: 0,
      votes: ['1:2'],
      extensions: [],
    };
    const op = buildVoteAccountUpdate('1.2.9', current, '1.2.8', ['1:2', '0:7', '2:4']);
    expect(op[0]).toBe('account_update');
    expect(op[1].account).toBe('1.2.9');
    expect(op[1].owner).toBeUndefined();
    expect(op[1].active).toBeUndefined();
    const opts = op[1].new_options as typeof current;
    expect(opts.memo_key).toBe(current.memo_key);
    expect(opts.voting_account).toBe('1.2.8');
    expect(opts.num_witness).toBe(1);
    expect(opts.num_committee).toBe(1);
    expect(opts.votes).toEqual(['0:7', '1:2', '2:4']);
  });
});

describe('manage governance lists', () => {
  const rows = [
    cand({ name: 'zeta', voteId: '1:1', totalVotes: '100', active: false }),
    cand({ name: 'abit', voteId: '1:2', totalVotes: '900', active: true, url: 'https://example.com' }),
    cand({ name: 'beta', voteId: '1:3', totalVotes: '900', active: true }),
  ];

  it('filters witnesses by name or id and sorts by votes descending by default', () => {
    expect(filterCandidates(rows, 'ab').map((r) => r.name)).toEqual(['abit']);
    expect(filterCandidates(rows, '1:3').map((r) => r.name)).toEqual(['beta']);
    const sorted = sortCandidates(rows, defaultCandidateSort().key, defaultCandidateSort().dir, ['1:1']);
    expect(sorted.map((r) => r.name)).toEqual(['abit', 'beta', 'zeta']);
    expect(sortCandidates(rows, 'supported', 'desc', ['1:1'])[0]?.name).toBe('zeta');
    expect(nextSort({ key: 'votes', dir: 'desc' }, 'votes')).toEqual({ key: 'votes', dir: 'asc' });
    expect(nextSort({ key: 'votes', dir: 'desc' }, 'name', 'asc')).toEqual({ key: 'name', dir: 'asc' });
  });

  it('splits proposed and active workers, hides legacy rows, and sorts by daily pay', () => {
    const now = Date.parse('2026-12-23T00:00:00Z');
    const list = [
      worker({ id: '1.14.1', name: 'old-refund', begin: '2015-10-20T00:00:00', end: '2038-12-30T00:00:00', netVotes: '100', votesFor: '100', dailyPay: '40000000000', phase: 'active' }),
      worker({ id: '1.14.2', name: 'future-ui', begin: '2027-01-01T00:00:00', end: '2027-12-31T00:00:00', netVotes: '50', votesFor: '50', phase: 'upcoming', funded: false }),
      worker({ id: '1.14.3', name: 'paid-docs', begin: '2026-12-01T00:00:00', end: '2027-01-01T00:00:00', netVotes: '800', votesFor: '800', dailyPay: '50000', phase: 'active' }),
      worker({ id: '1.14.4', name: 'ended-old', begin: '2020-01-01T00:00:00', end: '2021-01-01T00:00:00', phase: 'ended', netVotes: '9', votesFor: '9' }),
    ];
    const allocated = allocateWorkerBudget(list, '100000');
    expect(allocated.find((r) => r.id === '1.14.3')?.funded).toBe(true);
    expect(allocated.find((r) => r.id === '1.14.3')?.rest).toBe('100000');
    expect(allocated.find((r) => r.id === '1.14.1')?.funded).toBe(true);
    expect(allocated.find((r) => r.id === '1.14.1')?.rest).toBe('50000');
    expect(workerVoteThreshold(allocated, '100000')).toBe('100');
    expect(isLegacyWorker(list[0]!, now, list)).toBe(true);
    expect(filterWorkers(allocated, '', 'active', true, now).map((r) => r.id)).toEqual(['1.14.1', '1.14.3']);
    expect(filterWorkers(allocated, 'future', 'proposed', true, now).map((r) => r.id)).toEqual(['1.14.2']);
    expect(filterWorkers(allocated, '', 'active', false, now).some((r) => r.id === '1.14.4')).toBe(true);
    expect(sortWorkers(allocated, 'dailyPay', 'desc')[0]?.id).toBe('1.14.1');
  });

  it('builds a committee member url update', () => {
    expect(buildCommitteeMemberUpdate('1.2.9', '1.5.10', ' https://example.org ')).toEqual([
      'committee_member_update',
      { fee: { amount: 0, asset_id: '1.3.0' }, committee_member: '1.5.10', committee_member_account: '1.2.9', new_url: 'https://example.org' },
    ]);
  });

  it('keeps the rewritten governance page on the light manage layout', () => {
    const gov = readFileSync(join(__dirname, '../apps/manage/src/pages/Governance.tsx'), 'utf8');
    expect(gov).toContain("t('见证人', 'Witnesses')");
    expect(gov).toContain("t('理事会', 'Committee')");
    expect(gov).toContain("t('预算项目', 'Workers')");
    expect(gov).toContain("t('锁仓票', 'Lock tickets')");
    expect(gov).not.toContain("['vesting', t('锁仓余额', 'Vesting balances')]");
    expect(gov).toContain('witness-key-full');
    expect(gov).toContain('mono-secret');
    expect(gov).not.toContain('slice(0, 12)');
  });
});
