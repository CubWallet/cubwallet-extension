import { describe, it, expect } from 'vitest';
import { ALL_OPS, OPS_BY_NAME, normalizeOperations, Operation } from '../src/lib/ops';
import { describeTransaction, describeOperation, type Resolved } from '../src/lib/describe';
import { confirmVisual, headlineOf, isDangerWarning, txFeeSummary } from '../src/lib/confirm-visual';
import { sampleOp } from './fixtures/op-samples';

const r: Resolved = {
  accounts: {
    '1.2.5': 'alice',
    '1.2.17': 'bob',
    '1.2.18': 'carol',
  },
  assets: {
    '1.3.0': { symbol: 'BTS', precision: 5 },
    '1.3.113': { symbol: 'CNY', precision: 4 },
    '1.3.1000': { symbol: 'TESTCOIN', precision: 0 },
    '1.3.1': { symbol: 'USD', precision: 4 },
  },
  myAccounts: ['1.2.5'],
};

const rawOp = (name: string, account = '1.2.5'): Operation => {
  const [n, d] = sampleOp(name, account);
  return [OPS_BY_NAME.get(n)!.id, d] as Operation;
};
const op = (name: string, account = '1.2.5'): Operation => {
  const def = OPS_BY_NAME.get(name);
  if (def?.virtual) return rawOp(name, account);
  return normalizeOperations([sampleOp(name, account)])[0] as Operation;
};

describe('confirm headlines: every op has a non-empty plain-language line', () => {
  for (const d of ALL_OPS) {
    it(d.name, () => {
      const o = op(d.name);
      const v = confirmVisual(o, r);
      expect(v.headlineZh.length).toBeGreaterThan(0);
      expect(v.headlineEn.length).toBeGreaterThan(0);
      // no "name [1.2.x]" / "BTS [1.3.x]" style object ids in the headline
      expect(v.headlineZh).not.toMatch(/\[[0-9]+\.[0-9]+\.[0-9]+\]/);
      expect(v.headlineEn).not.toMatch(/\[[0-9]+\.[0-9]+\.[0-9]+\]/);
      const view = describeOperation(o, 0, r);
      expect(view.headline).toBe(v.headlineZh);
      expect(view.visual.headlineZh).toBe(v.headlineZh);
    });
  }
});

describe('confirm headlines: specific wording', () => {
  it('transfer', () => {
    const v = confirmVisual(op('transfer'), r);
    expect(v.headlineZh).toBe('转账 1 BTS 给 bob');
    expect(v.headlineEn).toBe('Send 1 BTS to bob');
    expect(v.send?.display).toBe('1 BTS');
    expect(v.send?.assetId).toBe('1.3.0');
    expect(v.to?.name).toBe('bob');
    expect(v.from?.name).toBe('alice');
  });

  it('describes a transfer to the null account as a burn lock', () => {
    const burn = normalizeOperations([['transfer', {
      fee: { amount: 0, asset_id: '1.3.0' }, from: '1.2.5', to: '1.2.3',
      amount: { amount: '1000', asset_id: '1.3.1000' }, extensions: [],
    }]])[0] as Operation;
    const v = confirmVisual(burn, r);
    expect(v.headlineZh).toBe('转账 1,000 TESTCOIN 给 空账户（销毁）');
    expect(v.headlineEn).toBe('Send 1,000 TESTCOIN to 空账户（销毁）');
    expect(v.to?.name).toBe('空账户（销毁）');
    const desc = describeTransaction({
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00',
      operations: [burn], extensions: [],
    }, r);
    expect(desc.ops[0]!.summary).toContain('空账户（销毁）');
    expect(desc.ops[0]!.warnings.join()).not.toContain('收款账户名无法解析');
  });

  it('liquidity_pool_exchange', () => {
    const v = confirmVisual(op('liquidity_pool_exchange'), r);
    expect(v.headlineZh).toBe('用 1 BTS 换 约 0.0001 CNY');
    expect(v.headlineEn).toBe('Swap 1 BTS for about 0.0001 CNY');
    expect(v.receive?.approx).toBe(true);
  });

  it('limit_order_create', () => {
    const v = confirmVisual(op('limit_order_create'), r);
    expect(v.headlineZh).toBe('挂单卖出 1 BTS，至少买入 0.0005 CNY');
    expect(v.headlineEn).toMatch(/Place order: sell 1 BTS/);
    expect(v.headlineEn).toMatch(/0\.0005 CNY/);
  });

  it('account_upgrade', () => {
    const v = confirmVisual(op('account_upgrade'), r);
    expect(v.headlineZh).toBe('升级终身会员');
    expect(v.headlineEn).toBe('Upgrade to lifetime member');
  });

  it('proposal_create', () => {
    const v = confirmVisual(op('proposal_create'), r);
    expect(v.headlineZh).toBe('创建提案（2 个操作）');
    expect(v.headlineEn).toBe('Create proposal (2 operations)');
  });

  it('proposal_update approves', () => {
    const v = confirmVisual(op('proposal_update'), r);
    expect(v.headlineZh).toBe('批准提案');
    expect(v.headlineEn).toBe('Approve proposal');
  });

  it('proposal_delete', () => {
    expect(confirmVisual(op('proposal_delete'), r).headlineZh).toBe('删除提案');
  });

  it('account_update options only', () => {
    const v = confirmVisual(op('account_update'), r);
    expect(v.headlineZh).toBe('修改 账户选项');
    expect(v.headlineEn).toBe('Update account options');
  });

  it('account_update owner', () => {
    const base = op('account_update');
    const d: any = { ...(base[1] as object), owner: { weight_threshold: 1, account_auths: [], key_auths: [], address_auths: [] }, new_options: undefined };
    const v = confirmVisual([base[0], d] as Operation, r);
    expect(v.headlineZh).toBe('修改 OWNER 权限');
  });

  it('limit_order_cancel / update', () => {
    expect(confirmVisual(op('limit_order_cancel'), r).headlineZh).toContain('撤单');
    expect(confirmVisual(op('limit_order_update'), r).headlineZh).toContain('改单');
  });

  it('asset_issue / reserve', () => {
    expect(confirmVisual(op('asset_issue'), r).headlineZh).toBe('发行 1,000 TESTCOIN 给 bob');
    expect(confirmVisual(op('asset_reserve'), r).headlineZh).toBe('销毁 1,000 TESTCOIN');
  });
});

describe('describeTransaction attaches headlines', () => {
  it('multi-op', () => {
    const ops = [op('transfer'), op('account_upgrade')];
    const desc = describeTransaction({
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: ops, extensions: [],
    }, r);
    expect(desc.ops.map((o) => o.headline)).toEqual(['转账 1 BTS 给 bob', '升级终身会员']);
  });

  it('english headlines follow lang', () => {
    const o = op('transfer');
    expect(headlineOf(o, { ...r, lang: 'en' })).toBe('Send 1 BTS to bob');
    expect(describeOperation(o, 0, { ...r, lang: 'en' }).headline).toBe('Send 1 BTS to bob');
  });
});

describe('txFeeSummary', () => {
  it('sums the BTS fee', () => {
    const tx = {
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00',
      operations: [op('transfer')], extensions: [],
    };
    const fee = txFeeSummary(tx, r);
    // sample fee is 1234 of precision-5 BTS
    expect(fee?.display).toBe('0.01234 BTS');
    expect(fee?.assetId).toBe('1.3.0');
  });
});

describe('isDangerWarning', () => {
  it('keeps critical warnings, hides soft notes', () => {
    expect(isDangerWarning('⚠️ 将修改账户 OWNER 权限:如果不是你本人发起,账户可能被永久夺走')).toBe(true);
    expect(isDangerWarning('收款账户名无法解析,请仔细核对账户 ID')).toBe(true);
    expect(isDangerWarning('升级终身会员需要支付较高手续费')).toBe(false);
    expect(isDangerWarning('创建提案本身不转移资产;提案在获得所需批准后才会执行下面的操作')).toBe(false);
  });
});

describe('virtual ops still describe, risk comes from describe.ts', () => {
  it('fill_order is virtual and still has a headline', () => {
    expect(OPS_BY_NAME.get('fill_order')?.virtual).toBe(true);
    const v = confirmVisual(op('fill_order'), r);
    expect(v.headlineZh).toMatch(/^成交 /);
    const view = describeOperation(op('fill_order'), 0, r);
    // signing a virtual op is rejected; the warning is kept. History uses a different path
    // and must not treat virtual ops as high-risk on their own — see history-icons tests.
    expect(view.headline).toBe(v.headlineZh);
    expect(view.warnings.some((w) => w.includes('虚拟操作'))).toBe(true);
  });
});
