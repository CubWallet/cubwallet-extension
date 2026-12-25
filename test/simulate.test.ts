import { describe, expect, it } from 'vitest';
import { simulateOperations, formatSimulationLines, withoutEntireBalanceHighRisk, type SimulateCtx, type Operation } from '../src/lib/simulate';
import { OPS_BY_NAME } from '../src/lib/ops';

const BTS = '1.3.0';
const CNY = '1.3.113';

function ctx(over: Partial<SimulateCtx> = {}): SimulateCtx {
  return {
    accountId: '1.2.100',
    accountName: 'alice',
    myAccountIds: ['1.2.100'],
    accountNames: { '1.2.100': 'alice', '1.2.200': 'bob', '1.2.0': 'committee-account' },
    assets: {
      [BTS]: { symbol: 'BTS', precision: 5 },
      [CNY]: { symbol: 'CNY', precision: 4 },
    },
    balances: { [BTS]: 1_000_000n, [CNY]: 50_000n }, // 10 BTS, 5 CNY
    ...over,
  };
}

function op(name: string, payload: Record<string, unknown>): Operation {
  const def = OPS_BY_NAME.get(name);
  if (!def) throw new Error(`unknown op ${name}`);
  return [def.id, payload];
}

describe('simulateOperations', () => {
  it('summarizes a transfer plus fee in the same asset', () => {
    const s = simulateOperations([
      op('transfer', {
        fee: { amount: '50000', asset_id: BTS },
        from: '1.2.100',
        to: '1.2.200',
        amount: { amount: '10000000', asset_id: BTS }, // 100 BTS
      }),
    ], ctx({ balances: { [BTS]: 20_000_000n } }));
    expect(s.summaryZh).toBe('你将支出 100 BTS + 手续费 0.5 BTS');
    expect(s.summaryEn).toBe('You will spend 100 BTS + a fee of 0.5 BTS');
    expect(s.highRisk).toBe(false);
    expect(s.entireBalance).toBe(false);
  });

  it('includes expected receive (limit order: max sell / min receive)', () => {
    const s = simulateOperations([
      op('limit_order_create', {
        fee: { amount: '1000', asset_id: BTS },
        seller: '1.2.100',
        amount_to_sell: { amount: '1000000', asset_id: BTS }, // 10 BTS
        min_to_receive: { amount: '6000', asset_id: CNY }, // 0.6 CNY
      }),
    ], ctx());
    expect(s.summaryZh).toContain('最多 10 BTS');
    expect(s.summaryZh).toContain('手续费 0.01 BTS');
    expect(s.summaryZh).toContain('约 0.6 CNY');
    expect(s.summaryEn).toContain('up to 10 BTS');
    expect(s.summaryEn).toContain('about 0.6 CNY');
    expect(s.deltas.find((d) => d.assetId === BTS)?.max).toBe(true);
    expect(s.deltas.find((d) => d.assetId === CNY)?.estimated).toBe(true);
  });

  it('summarizes a pool exchange similarly', () => {
    const s = simulateOperations([
      op('liquidity_pool_exchange', {
        fee: { amount: '1227', asset_id: BTS },
        account: '1.2.100',
        amount_to_sell: { amount: '10000000', asset_id: BTS },
        min_to_receive: { amount: '63000', asset_id: CNY },
      }),
    ], ctx({ balances: { [BTS]: 50_000_000n } }));
    expect(s.summaryZh).toContain('最多 100 BTS');
    expect(s.summaryZh).toContain('约 6.3 CNY');
    expect(s.summaryZh).toContain('手续费 0.01227 BTS');
  });

  it('handles pool deposit as max spend of both assets plus unknown shares', () => {
    const s = simulateOperations([
      op('liquidity_pool_deposit', {
        fee: { amount: '1', asset_id: BTS },
        account: '1.2.100',
        amount_a: { amount: '100000', asset_id: BTS },
        amount_b: { amount: '10000', asset_id: CNY },
      }),
    ], ctx());
    expect(s.summaryZh).toContain('最多 1 BTS');
    expect(s.summaryZh).toContain('最多 1 CNY');
    expect(s.unknown.some((u) => u.name === 'liquidity_pool_deposit')).toBe(true);
    expect(s.summaryZh).toContain('无法确定');
  });

  it('handles pool withdraw as burning shares with unknown returned assets', () => {
    const s = simulateOperations([
      op('liquidity_pool_withdraw', {
        fee: { amount: '1', asset_id: BTS },
        account: '1.2.100',
        share_amount: { amount: '50000', asset_id: '1.3.99' },
      }),
    ], ctx({ assets: { [BTS]: { symbol: 'BTS', precision: 5 }, '1.3.99': { symbol: 'SHARE', precision: 5 } } }));
    expect(s.deltas.some((d) => d.symbol === 'SHARE' && d.amount < 0n)).toBe(true);
    expect(s.unknown.some((u) => u.name === 'liquidity_pool_withdraw')).toBe(true);
  });

  it('credits issued assets to the recipient and reserves from the payer', () => {
    const issued = simulateOperations([
      op('asset_issue', {
        fee: { amount: '100', asset_id: BTS },
        issuer: '1.2.200',
        asset_to_issue: { amount: '10000', asset_id: CNY },
        issue_to_account: '1.2.100',
      }),
    ], ctx());
    expect(issued.summaryZh).toContain('收到 1 CNY');
    expect(issued.fees).toHaveLength(0); // fee paid by issuer, not me

    const reserved = simulateOperations([
      op('asset_reserve', {
        fee: { amount: '100', asset_id: BTS },
        payer: '1.2.100',
        amount_to_reserve: { amount: '20000', asset_id: CNY },
      }),
    ], ctx());
    expect(reserved.summaryZh).toContain('支出 2 CNY');
    expect(reserved.summaryZh).toContain('手续费 0.001 BTS');
  });

  it('shows only the fee for account_create', () => {
    const s = simulateOperations([
      op('account_create', {
        fee: { amount: '500000', asset_id: BTS }, // 5 BTS
        registrar: '1.2.100',
        name: 'newacct',
      }),
    ], ctx());
    expect(s.summaryZh).toBe('你将支付手续费 5 BTS');
    expect(s.summaryEn).toBe('You will pay a fee of 5 BTS');
  });

  it('marks unknown ops whose effect cannot be determined', () => {
    const s = simulateOperations([
      op('custom', {
        fee: { amount: '100', asset_id: BTS },
        payer: '1.2.100',
        required_auths: [],
        id: 0,
        data: [],
      }),
    ], ctx());
    expect(s.unknown.some((u) => u.name === 'custom')).toBe(true);
    expect(s.summaryZh).toContain('无法确定');
    expect(s.summaryEn).toContain('cannot be determined');
  });

  it('flags authority-changing account_update as high risk', () => {
    const s = simulateOperations([
      op('account_update', {
        fee: { amount: '20', asset_id: BTS },
        account: '1.2.0',
        owner: { weight_threshold: 1, account_auths: [], key_auths: [], address_auths: [] },
      }),
    ], ctx());
    expect(s.highRisk).toBe(true);
    expect(s.confirmName).toBe('committee-account');
    expect(s.highRiskReasons.some((r) => /权限/.test(r.zh))).toBe(true);
  });

  it('does not treat a vote-only account_update as high risk', () => {
    const s = simulateOperations([
      op('account_update', {
        fee: { amount: '20', asset_id: BTS },
        account: '1.2.100',
        new_options: { memo_key: 'BTS6Y...', votes: ['0:1', '2:4'], voting_account: '1.2.5' },
      }),
    ], ctx());
    expect(s.highRisk).toBe(false);
    expect(s.risk).toBe('caution'); // base risk of account_update
  });

  it('treats account_upgrade as high risk', () => {
    const s = simulateOperations([
      op('account_upgrade', {
        fee: { amount: '8000000000', asset_id: BTS },
        account_to_upgrade: '1.2.100',
        upgrade_to_lifetime_member: true,
      }),
    ], ctx());
    expect(s.highRisk).toBe(true);
    expect(s.confirmName).toBe('alice');
  });

  it('flags asset_update_issuer, permission-changing asset_update, and custom authority', () => {
    const issuer = simulateOperations([op('asset_update_issuer', {
      fee: { amount: '1', asset_id: BTS }, issuer: '1.2.100', asset_to_update: '1.3.113', new_issuer: '1.2.200',
    })], ctx());
    expect(issuer.highRisk).toBe(true);

    const upd = simulateOperations([op('asset_update', {
      fee: { amount: '1', asset_id: BTS },
      issuer: '1.2.100',
      asset_to_update: '1.3.113',
      new_options: { flags: 2, issuer_permissions: 1 },
    })], ctx({ assetState: { '1.3.113': { flags: 0, issuer_permissions: 1 } } }));
    expect(upd.highRisk).toBe(true);

    const same = simulateOperations([op('asset_update', {
      fee: { amount: '1', asset_id: BTS },
      issuer: '1.2.100',
      asset_to_update: '1.3.113',
      new_options: { flags: 0, issuer_permissions: 1 },
    })], ctx({ assetState: { '1.3.113': { flags: 0, issuer_permissions: 1 } } }));
    expect(same.highRisk).toBe(false);

    const ca = simulateOperations([op('custom_authority_create', {
      fee: { amount: '1', asset_id: BTS }, account: '1.2.100',
    })], ctx());
    expect(ca.highRisk).toBe(true);
  });

  it('does not treat witness / committee / worker as high risk', () => {
    for (const name of ['witness_update', 'committee_member_update', 'worker_create'] as const) {
      const payload: Record<string, unknown> = { fee: { amount: '1', asset_id: BTS } };
      if (name === 'witness_update') payload.witness = '1.2.100';
      if (name === 'committee_member_update') payload.committee_member = '1.2.100';
      if (name === 'worker_create') payload.owner = '1.2.100';
      const s = simulateOperations([op(name, payload)], ctx());
      expect(s.highRisk, name).toBe(false);
    }
  });

  it('flags a transfer of the entire balance', () => {
    const s = simulateOperations([
      op('transfer', {
        fee: { amount: '50000', asset_id: BTS },
        from: '1.2.100',
        to: '1.2.200',
        amount: { amount: '950000', asset_id: BTS }, // 9.5 + 0.5 fee = 10 BTS balance
      }),
    ], ctx({ balances: { [BTS]: 1_000_000n } }));
    expect(s.entireBalance).toBe(true);
    expect(s.highRisk).toBe(true);
    expect(s.summaryZh).toContain('9.5 BTS');
    const soft = withoutEntireBalanceHighRisk(s);
    expect(soft.entireBalance).toBe(true);
    expect(soft.highRisk).toBe(false);
    expect(soft.risk).toBe('normal');
    expect(soft.highRiskReasons).toEqual([]);
    expect(soft.confirmName).toBe('');
  });

  it('withoutEntireBalanceHighRisk keeps other high-risk reasons', () => {
    const s = simulateOperations([
      op('account_update', {
        fee: { amount: '20', asset_id: BTS },
        account: '1.2.100',
        owner: { weight_threshold: 1, account_auths: [], key_auths: [], address_auths: [] },
      }),
      op('transfer', {
        fee: { amount: '50000', asset_id: BTS },
        from: '1.2.100',
        to: '1.2.200',
        amount: { amount: '950000', asset_id: BTS },
      }),
    ], ctx({ balances: { [BTS]: 1_000_000n } }));
    expect(s.entireBalance).toBe(true);
    expect(s.highRisk).toBe(true);
    const soft = withoutEntireBalanceHighRisk(s);
    expect(soft.highRisk).toBe(true);
    expect(soft.highRiskReasons.some((r) => /权限/.test(r.zh))).toBe(true);
    expect(soft.highRiskReasons.some((r) => /全部余额/.test(r.zh))).toBe(false);
  });

  it('flags a proposal that wraps a high-risk op', () => {
    const inner = op('account_update', {
      fee: { amount: '20', asset_id: BTS },
      account: '1.2.100',
      owner: { weight_threshold: 1, account_auths: [], key_auths: [], address_auths: [] },
    });
    const s = simulateOperations([
      op('proposal_create', {
        fee: { amount: '100', asset_id: BTS },
        fee_paying_account: '1.2.100',
        proposed_ops: [{ op: inner }],
      }),
    ], ctx());
    expect(s.highRisk).toBe(true);
    expect(s.highRiskReasons.some((r) => /提案/.test(r.zh))).toBe(true);
    expect(s.highRiskReasons.some((r) => /权限/.test(r.zh))).toBe(true);
  });

  it('does not debit when I am only the recipient', () => {
    const s = simulateOperations([
      op('transfer', {
        fee: { amount: '50000', asset_id: BTS },
        from: '1.2.200',
        to: '1.2.100',
        amount: { amount: '100000', asset_id: BTS },
      }),
    ], ctx());
    expect(s.fees).toHaveLength(0);
    expect(s.summaryZh).toBe('你将收到 1 BTS');
  });

  it('escalates proposal_update, withdraw_permission_create and override_transfer to high risk', () => {
    for (const name of ['proposal_update', 'withdraw_permission_create', 'override_transfer'] as const) {
      const s = simulateOperations([op(name, { fee: { amount: '20', asset_id: BTS } })], ctx());
      expect(s.highRisk, name).toBe(true);
      expect(s.risk, name).toBe('high');
    }
  });

  it('escalates a transaction with more than 5 operations to high risk', () => {
    const one = op('transfer', {
      fee: { amount: '1', asset_id: BTS }, from: '1.2.100', to: '1.2.200',
      amount: { amount: '1', asset_id: BTS },
    });
    const five = simulateOperations(Array.from({ length: 5 }, () => one), ctx());
    expect(five.highRisk).toBe(false);
    expect(five.opCount).toBe(5);
    const six = simulateOperations(Array.from({ length: 6 }, () => one), ctx());
    expect(six.highRisk).toBe(true);
    expect(six.opCount).toBe(6);
    expect(six.highRiskReasons.some((r) => /6 个操作/.test(r.zh))).toBe(true);
  });
});

describe('formatSimulationLines', () => {
  it('joins spend, fee and estimated receive', () => {
    const lines = formatSimulationLines({
      deltas: [
        { assetId: BTS, symbol: 'BTS', precision: 5, amount: -10_000_000n, max: true },
        { assetId: CNY, symbol: 'CNY', precision: 4, amount: 63_000n, estimated: true },
      ],
      fees: [{ assetId: BTS, symbol: 'BTS', precision: 5, amount: 50_000n }],
      unknown: [],
      highRisk: false,
      risk: 'normal',
      highRiskReasons: [],
      confirmName: 'alice',
      entireBalance: false,
      opCount: 1,
    });
    expect(lines.zh).toBe('你将支出 最多 100 BTS + 手续费 0.5 BTS，收到约 6.3 CNY');
  });
});
