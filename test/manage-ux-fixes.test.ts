import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shouldApplyRefreshDraft, shouldReloadDraft } from '../apps/manage/src/lib/draft-guard';
import { shouldWrapOpsAsProposal, wrapAsProposal } from '../apps/manage/src/lib/propose';
import { overviewAssetHoldings } from '../apps/manage/src/lib/holdings';
import { percentAmountText } from '../apps/manage/src/lib/pool-add';
import { previewDecrease } from '../apps/manage/src/lib/grid-v3';
import { explorerTxUrl, mergeActivityRefresh } from '../apps/manage/src/lib/activity';
import {
  activityEsSearchUrl, activityTxidQuery, attachTxids, clearTxidCache, lookupActivityTxids,
  parseActivityTxidHits, shortTxid,
} from '../apps/manage/src/lib/activity-es';
import { FEE } from '../apps/manage/src/lib/wallet';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

afterEach(() => {
  clearTxidCache();
});

describe('manage UX refresh drafts', () => {
  it('keeps a dirty draft even if the user edits while the refresh is in flight', () => {
    expect(shouldReloadDraft({ dirty: true, accountChanged: false })).toBe(false);
    expect(shouldApplyRefreshDraft({ dirtyAtStart: false, dirtyNow: true, accountChanged: false })).toBe(false);
    expect(shouldApplyRefreshDraft({ dirtyAtStart: true, dirtyNow: true, accountChanged: false })).toBe(false);
    expect(shouldApplyRefreshDraft({ dirtyAtStart: false, dirtyNow: false, accountChanged: false })).toBe(true);
    expect(shouldApplyRefreshDraft({ dirtyAtStart: true, dirtyNow: true, accountChanged: true })).toBe(true);
    expect(shouldApplyRefreshDraft({ dirtyAtStart: true, dirtyNow: true, accountChanged: false, force: true })).toBe(true);
  });

  it('guards smartcoin and governance drafts on the manage pages', () => {
    const smart = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(smart).toContain('shouldApplyRefreshDraft');
    expect(smart).toContain('dirtyRef');
    expect(smart).toContain('markDirty');
    const gov = read('../apps/manage/src/pages/Governance.tsx');
    expect(gov).toContain('shouldApplyRefreshDraft');
    expect(gov).toContain('dirtyNow: dirtyRef.current');
  });
});

describe('proposal mode vs pending proposals', () => {
  it('does not wrap proposal_update or proposal_delete as a new proposal', () => {
    expect(shouldWrapOpsAsProposal([['proposal_update', { proposal: '1.10.0' }]])).toBe(false);
    expect(shouldWrapOpsAsProposal([['proposal_delete', { proposal: '1.10.0' }]])).toBe(false);
    expect(shouldWrapOpsAsProposal([[23, { proposal: '1.10.0' }]])).toBe(false);
    expect(shouldWrapOpsAsProposal([['transfer', { from: '1.2.9' }]])).toBe(true);
    expect(() => wrapAsProposal({
      operations: [['proposal_update', {
        fee: FEE, fee_paying_account: '1.2.9', proposal: '1.10.0',
        active_approvals_to_add: ['1.2.9'], active_approvals_to_remove: [],
        owner_approvals_to_add: [], owner_approvals_to_remove: [],
        key_approvals_to_add: [], key_approvals_to_remove: [], extensions: [],
      }]],
      feePayingAccount: '1.2.9', days: '3', review: '', maxLifetime: 28 * 86400, headTime: '2026-12-23T00:00:00',
    })).toThrow(/不能再包装成新提案/);
  });

  it('turns proposal mode off on the pending proposals page', () => {
    const session = read('../apps/manage/src/lib/session.tsx');
    expect(session).toContain("route.section === 'proposals'");
    expect(session).toContain('shouldWrapOpsAsProposal');
    const proposals = read('../apps/manage/src/pages/Proposals.tsx');
    expect(proposals).toContain('proposal_update');
    expect(proposals).toContain('proposal_delete');
  });
});

describe('pool withdraw shortcuts and grid NFT exit', () => {
  it('fills 25/50/75/100 percent of V2 shares with asset precision', () => {
    expect(percentAmountText('100000000', 8, 25)).toBe('0.25');
    expect(percentAmountText('100000000', 8, 100)).toBe('1');
    expect(percentAmountText('1', 8, 100)).toBe('0.00000001');
    const pools = read('../apps/manage/src/pages/Pools.tsx');
    expect(pools).toContain('pool-shares-pct-');
    expect(pools).toContain('fillSharePct');
  });

  it('treats a 100% grid withdraw as a full exit and hides order details by default', () => {
    const full = previewDecrease('1000', '2000', 100);
    expect(full).toEqual({ withdrawA: '1000', withdrawB: '2000', remainA: '0', remainB: '0' });
    const grid = read('../apps/manage/src/pages/PoolGrid.tsx');
    expect(grid).toContain('useState(false)');
    expect(grid).toContain('grid-orders-toggle');
    expect(grid).toContain('提取 100%（全部）将撤销本仓位全部活跃限价单');
    expect(grid).not.toContain("['delete', t('删除 NFT', 'Delete NFT')]");
    expect(grid).toContain('全部提取并删除 NFT');
  });
});

describe('orders default filter and overview positions', () => {
  it('defaults the orders board to ordinary orders', () => {
    const orders = read('../apps/manage/src/pages/Orders.tsx');
    expect(orders).toContain("useState<OrderKindFilter>('plain')");
  });

  it('moves tickets and LP shares out of the asset list', () => {
    const rows = [
      { id: '1.3.0', symbol: 'BTS' },
      { id: '1.3.999', symbol: 'POOL' },
      { id: 'tickets', symbol: '锁仓票' },
    ];
    expect(overviewAssetHoldings(rows, ['1.3.999']).map((r) => r.id)).toEqual(['1.3.0']);
    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain('overviewAssetHoldings');
    expect(overview).toContain('overview-tickets');
    expect(overview).toContain("t('锁仓票', 'Lock tickets')");
  });
});

describe('activity txid lookup', () => {
  it('builds an ES terms query and reads block_data.trx_id', () => {
    expect(activityEsSearchUrl('mainnet')).toBe('https://es.bitshares.dev/bitshares-*/_search?ignore_unavailable=true');
    expect(activityEsSearchUrl('testnet')).toContain('testnet-*');
    const query = activityTxidQuery(['1.11.9', '1.11.10']);
    expect(JSON.stringify(query)).toContain('operation_id_num');
    expect(JSON.stringify(query)).toContain('account_history.operation_id');
    expect(query.size).toBe(10);
    expect(query.collapse).toEqual({ field: 'operation_id_num' });
    const html = read('../apps/manage/index.html');
    expect(html).toContain('https://es.bitshares.dev');
    expect(parseActivityTxidHits({
      hits: { hits: [{ _source: { operation_id_num: 9, block_data: { trx_id: 'aa'.repeat(20) } } }] },
    })).toEqual({ '1.11.9': 'aa'.repeat(20) });
    expect(shortTxid('aa'.repeat(20))).toBe(`${'aa'.repeat(4)}…${'aa'.repeat(3)}`);
    expect(explorerTxUrl('mainnet', 'abcd')).toBe('https://bitsharescan.github.io/#/tx/abcd');
  });

  it('caches hits and degrades when ES fails', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ hits: { hits: [{ _source: { operation_id_num: 11, account_history: { operation_id: '1.11.11' }, block_data: { trx_id: 'bb'.repeat(20) } } }] } }),
      text: async () => '',
    }));
    const first = await lookupActivityTxids({ network: 'mainnet', opIds: ['1.11.11'], fetchFn });
    expect(first['1.11.11']).toBe('bb'.repeat(20));
    const second = await lookupActivityTxids({ network: 'mainnet', opIds: ['1.11.11'], fetchFn });
    expect(second['1.11.11']).toBe('bb'.repeat(20));
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const failing = vi.fn(async () => { throw new Error('offline'); });
    await expect(lookupActivityTxids({ network: 'testnet', opIds: ['1.11.12'], fetchFn: failing })).resolves.toEqual({});
    expect(attachTxids([{ id: '1.11.11' }], first)[0]).toMatchObject({ trxId: 'bb'.repeat(20) });
  });

  it('keeps a previously resolved txid when activity refreshes', () => {
    const merged = mergeActivityRefresh(
      [{ id: '1.11.2', trxId: 'cc' }, { id: '1.11.1' }],
      [{ id: '1.11.3' }, { id: '1.11.2' }],
    );
    expect(merged.find((r) => r.id === '1.11.2')?.trxId).toBe('cc');
    const activity = read('../apps/manage/src/pages/Activity.tsx');
    expect(activity).toContain('lookupActivityTxids');
    expect(activity).toContain('activity-txid');
  });
});
