import { describe, expect, it } from 'vitest';
import { compactOpLine } from '../src/lib/describe';
import type { Operation } from '../src/lib/ops';

const r = {
  accounts: { '1.2.0': 'committee-account', '1.2.1': 'alice', '1.2.2': 'bob' },
  assets: { '1.3.0': { symbol: 'BTS', precision: 5 }, '1.3.113': { symbol: 'CNY', precision: 4 } },
  myAccounts: ['1.2.1'],
};

describe('compactOpLine', () => {
  it('transfer out / in', () => {
    const out: Operation = [0, { from: '1.2.1', to: '1.2.2', amount: { amount: '1000000', asset_id: '1.3.0' } }];
    const inn: Operation = [0, { from: '1.2.2', to: '1.2.1', amount: { amount: '1000000', asset_id: '1.3.0' } }];
    expect(compactOpLine(out, r, '1.2.1')).toBe('转出 10 BTS → bob');
    expect(compactOpLine(inn, r, '1.2.1')).toBe('转入 10 BTS ← bob');
  });

  it('liquidity pool swap', () => {
    const op: Operation = [63, { account: '1.2.1', pool: '1.19.5', amount_to_sell: { amount: '100000', asset_id: '1.3.0' }, min_to_receive: { amount: '50000', asset_id: '1.3.113' } }];
    expect(compactOpLine(op, r, '1.2.1')).toBe('兑换 1 BTS → 5 CNY');
  });

  it('other ops use the Chinese name', () => {
    const op: Operation = [2, { fee_paying_account: '1.2.1', order: '1.7.9' }];
    expect(compactOpLine(op, r, '1.2.1')).toBe('撤单 1.7.9');
    const upd: Operation = [6, { account: '1.2.1' }];
    expect(compactOpLine(upd, r, '1.2.1')).toBe('更新账户');
  });
});
