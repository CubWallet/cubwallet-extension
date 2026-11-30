import { describe, it, expect } from 'vitest';
import { historyIcon, GENERIC_ICON, MAPPED_OPS } from '../src/lib/history-icons';
import { ALL_OPS } from '../src/lib/ops';
import { readFileSync } from 'fs';
import { join } from 'path';

const OP_NAMES = ALL_OPS.map((d) => d.name);
const PATHS_SRC = readFileSync(join(__dirname, '../src/ui/icon-paths.ts'), 'utf8');

describe('history icon mapping', () => {
  it('transfers by direction', () => {
    expect(historyIcon({ name: 'transfer', direction: 'in' })).toMatchObject({ icon: 'receive', category: 'transfer-in' });
    expect(historyIcon({ name: 'transfer', direction: 'out' })).toMatchObject({ icon: 'send', category: 'transfer-out' });
    expect(historyIcon({ name: 'transfer', direction: 'self' })).toMatchObject({ icon: 'loop', category: 'transfer-self' });
  });
  it('trading ops', () => {
    expect(historyIcon({ name: 'liquidity_pool_exchange' }).icon).toBe('swap');
    expect(historyIcon({ name: 'limit_order_create' }).icon).toBe('order');
    expect(historyIcon({ name: 'fill_order' }).icon).toBe('filled');
    expect(historyIcon({ name: 'limit_order_cancel' }).icon).toBe('cancel');
    expect(historyIcon({ name: 'call_order_update' }).icon).toBe('coins');
    expect(historyIcon({ name: 'bid_collateral' }).icon).toBe('gavel');
    expect(historyIcon({ name: 'asset_settle' }).icon).toBe('scale');
    expect(historyIcon({ name: 'liquidity_pool_deposit' }).icon).toBe('pool-in');
    expect(historyIcon({ name: 'liquidity_pool_withdraw' }).icon).toBe('pool-out');
    expect(historyIcon({ name: 'samet_fund_borrow' }).icon).toBe('bolt');
    expect(historyIcon({ name: 'samet_fund_repay' }).icon).toBe('bolt');
  });
  it('account_update: authority / vote / memo key', () => {
    const au = (d: object) => historyIcon({ name: 'account_update', op: [6, d as any] });
    expect(au({ owner: { weight_threshold: 1 } })).toMatchObject({ icon: 'shield-key', category: 'authority', tint: 'red' });
    expect(au({ active: { weight_threshold: 1 }, new_options: { votes: ['1:0'] } }).category).toBe('authority');
    expect(au({ extensions: { owner_special_authority: [1, {}] } }).category).toBe('authority');
    expect(au({ new_options: { memo_key: 'BTS1', voting_account: '1.2.5', votes: ['1:22', '0:91'] } })).toMatchObject({ icon: 'ballot', category: 'vote' });
    expect(au({ new_options: { memo_key: 'BTS1', voting_account: '1.2.1234', votes: [] } }).category).toBe('vote');
    expect(au({ new_options: { memo_key: 'BTS1', voting_account: '1.2.5', votes: [] } })).toMatchObject({ icon: 'key', category: 'memo-key' });
  });
  it('other categories', () => {
    expect(historyIcon({ name: 'ticket_create' }).icon).toBe('lock');
    expect(historyIcon({ name: 'ticket_update' }).icon).toBe('lock');
    expect(historyIcon({ name: 'proposal_create' }).icon).toBe('doc-plus');
    expect(historyIcon({ name: 'proposal_update' }).icon).toBe('doc-sign');
    expect(historyIcon({ name: 'proposal_delete' }).icon).toBe('doc-x');
    expect(historyIcon({ name: 'account_upgrade' }).icon).toBe('star');
    expect(historyIcon({ name: 'account_create' }).icon).toBe('user-plus');
    expect(historyIcon({ name: 'balance_claim' }).icon).toBe('gift');
    expect(historyIcon({ name: 'asset_issue' }).icon).toBe('coin-plus');
    expect(historyIcon({ name: 'asset_reserve' }).icon).toBe('flame');
    expect(historyIcon({ name: 'worker_create' }).icon).toBe('briefcase');
    expect(historyIcon({ name: 'witness_update' }).icon).toBe('badge');
  });
  it('unknown op falls back to generic', () => {
    expect(historyIcon({ name: 'something_new' })).toEqual(GENERIC_ICON);
  });
  it('categories get distinct tints for the main groups', () => {
    const t = (n: string, dir?: 'in' | 'out' | 'self') => historyIcon({ name: n, direction: dir }).tint;
    const tints = new Set([t('transfer', 'in'), t('transfer', 'out'), t('limit_order_create'), t('call_order_update'), t('ticket_create'), t('proposal_create'), t('account_upgrade'), t('liquidity_pool_deposit'), t('samet_fund_borrow'), t('asset_issue'), t('worker_create')]);
    expect(tints.size).toBeGreaterThanOrEqual(10);
  });
  it('every mapped icon exists in the Icon set', () => {
    const names = new Set<string>();
    for (const n of MAPPED_OPS) for (const dir of ['in', 'out', 'self'] as const) names.add(historyIcon({ name: n, direction: dir }).icon);
    for (const d of [{ owner: {} }, { new_options: { votes: ['1:1'] } }, { new_options: { votes: [] , voting_account: '1.2.5' } }, {}]) names.add(historyIcon({ name: 'account_update', op: [6, d] }).icon);
    names.add(GENERIC_ICON.icon);
    for (const n of names) expect(PATHS_SRC, n).toMatch(new RegExp(`^\\s+'?${n}'?: '`, 'm'));
  });
  it('every chain operation has a dedicated mapping', () => {
    const missing = OP_NAMES.filter((n) => !MAPPED_OPS.includes(n) && !['custom', 'assert', 'fba_distribute'].includes(n));
    expect(missing).toEqual([]);
  });
});
