import { describe, expect, it } from 'vitest';
import { adStorageOp, approveProposal, escrowInOps, parseEscrowPool, platformStillControls, prepareOrder, releaseProposal } from '../apps/p2p/src/lib/flow';
import { counterpartiesOf, escrowsOf, ordersFromSnapshot } from '../apps/p2p/src/lib/orders';
import { p2pConfig } from '../apps/p2p/src/lib/config';
import { parseHash } from '../apps/p2p/src/lib/router';
import { limitsFromParams } from '../apps/p2p/src/lib/protocol';
import { ARBITER, ESCROW, MERCHANT, TRX, USER, ctx, custom, sampleAd, sampleOrder } from './p2p-fixture';

const base = {
  ad: sampleAd(),
  adRef: `${MERCHANT}/a1`,
  user: USER,
  escrow: ESCROW,
  escrowControlled: true,
  arbiter: ARBITER,
  usdAmount: '1000000',
  payMethod: 'alipay' as const,
  whitelistOk: true,
  merchantAvailable: 50_000_000n,
  now: 1_000,
  limits: limitsFromParams(null),
  arbiterList: [] as string[],
  rulesHash: null,
};

describe('下单和放币操作', () => {
  it('下单交易同时转入用户保证金并写入下单事件', () => {
    const prepared = prepareOrder(base);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.preview.fiatAmount).toBe('720.00');
    expect(prepared.preview.bond).toBe('50000000');
    expect(prepared.preview.operations[0]).toEqual(['transfer', { from: USER, to: ESCROW, amount: { amount: '50000000', asset_id: '1.3.0' }, extensions: [] }]);
    expect(prepared.preview.operations[1]?.[0]).toBe('custom');
    expect(String((prepared.preview.operations[1]?.[1] as { data: string }).data)).toMatch(/^[0-9a-f]+$/);
  });

  it('余额不足、托管账户不由平台控制、超额时拒绝构造', () => {
    expect(prepareOrder({ ...base, merchantAvailable: 0n }).ok).toBe(false);
    const uncontrolled = prepareOrder({ ...base, escrowControlled: false });
    expect(uncontrolled.ok).toBe(false);
    if (!uncontrolled.ok) expect(uncontrolled.issues).toContain('escrow_control');
    expect(prepareOrder({ ...base, usdAmount: '1' }).ok).toBe(false);
  });

  it('放币提案退回双方保证金，批准只添加主动权限', () => {
    const proposal = releaseProposal(MERCHANT, ESCROW, USER, USER, MERCHANT, '1000000', '50000000', 2_000);
    const ops = (proposal[1] as { proposed_ops: unknown[] }).proposed_ops;
    expect(ops).toHaveLength(3);
    expect(approveProposal(USER, '1.10.9')[1]).toMatchObject({ proposal: '1.10.9', active_approvals_to_add: [USER] });
    expect(escrowInOps(MERCHANT, ESCROW, '1000000', '50000000').map((op) => op[0])).toEqual(['transfer', 'transfer']);
  });

  it('托管目录和仍由平台控制的权限', () => {
    expect(parseEscrowPool({ accounts: [ESCROW, 'nope'] })).toEqual([ESCROW]);
    expect(parseEscrowPool(JSON.stringify([ESCROW]))).toEqual([ESCROW]);
    expect(parseEscrowPool(null, ESCROW)).toEqual([ESCROW]);
    const auth = { weight_threshold: 1, account_auths: [[MERCHANT, 1]] as [string, number][], key_auths: [] };
    expect(platformStillControls(auth, MERCHANT)).toBe(true);
    expect(platformStillControls({ ...auth, key_auths: ['BTS'] }, MERCHANT)).toBe(false);
    expect(adStorageOp(MERCHANT, 'a1', null)[0]).toBe('custom');
    expect(parseHash('#/order/abc')).toEqual({ page: 'order', id: 'abc' });
    expect(parseHash('#/merchant')).toEqual({ page: 'merchant' });
  });

  it('快照里的下单事件不在商家历史中也能还原，并查出托管账户转账', async () => {
    const order = sampleOrder();
    const op = custom(1_000, USER, order, { trxId: TRX, opInTrx: 1 });
    expect(escrowsOf([op])).toEqual([ESCROW]);
    expect(counterpartiesOf([op])).toEqual(expect.arrayContaining([MERCHANT]));
    let asked = '';
    const rows = await ordersFromSnapshot({ customOps: [op] }, ctx(sampleAd(), 2_000), p2pConfig, async (url) => {
      asked = String(url);
      return new Response(JSON.stringify({ hits: { hits: [] } }), { status: 200 });
    });
    expect(asked).toContain('bitshares-');
    expect(asked.includes('bitshares-*')).toBe(false);
    expect(rows.map((item) => item.id)).toContain(TRX);
    expect(rows[0]?.parties.merchant).toBe(MERCHANT);
  });
});
