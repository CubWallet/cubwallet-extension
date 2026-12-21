import { describe, expect, it } from 'vitest';
import {
  depositFromAds, depositFromOps, depositRefFromHistory, lookupMerchantDeposit, reconcileArbiterChoice,
} from '../apps/p2p/src/lib/merchant-desk';
import type { FetchLike } from '../apps/p2p/src/lib/reader';
import { ARBITER, BACKUP, DEPOSIT, MERCHANT, PLATFORM, sampleAd } from './p2p-fixture';

const OTHER = '1.2.302';

describe('商家页默认值', () => {
  it('白名单有值时主仲裁人默认第一个，备用可以留空', () => {
    expect(reconcileArbiterChoice([ARBITER, BACKUP])).toEqual({ arbiter: ARBITER, backup: '' });
    expect(reconcileArbiterChoice([])).toEqual({ arbiter: '', backup: '' });
  });

  it('编辑已有广告时保留仍在白名单里的选择，名单变化后平滑回退', () => {
    expect(reconcileArbiterChoice([ARBITER, BACKUP], { arbiter: BACKUP, backup: ARBITER })).toEqual({ arbiter: BACKUP, backup: ARBITER });
    expect(reconcileArbiterChoice([ARBITER, BACKUP], { arbiter: ARBITER, backup: ARBITER })).toEqual({ arbiter: ARBITER, backup: '' });
    expect(reconcileArbiterChoice([BACKUP], { arbiter: ARBITER, backup: BACKUP })).toEqual({ arbiter: BACKUP, backup: '' });
    expect(reconcileArbiterChoice([ARBITER, OTHER], { arbiter: ARBITER, backup: BACKUP })).toEqual({ arbiter: ARBITER, backup: '' });
  });

  it('已有广告时带出该商家自己的展示保证金账户和缴纳记录', () => {
    const ad = sampleAd({ ts: 20, deposit_account: DEPOSIT, deposit_ref: '1.11.10' });
    expect(depositFromAds([{ account: MERCHANT, ad }], MERCHANT)).toEqual({ account: DEPOSIT, ref: '1.11.10' });
    expect(depositFromAds([{ account: MERCHANT, ad }], '1.2.999')).toBeNull();
  });

  it('链上缴纳记录能指出商家的展示保证金账户', () => {
    const ops = [{
      blockNum: 1, trxInBlock: 0, opInTrx: 0, blockTime: 1,
      op: { type: 'custom' as const, payer: MERCHANT, requiredAuths: [MERCHANT], data: { t: 'deposit', merchant: MERCHANT, deposit_account: DEPOSIT } },
    }];
    expect(depositFromOps(ops, MERCHANT)).toBe(DEPOSIT);
    expect(depositFromOps(ops, '1.2.999')).toBeNull();
  });

  it('缴纳记录取展示保证金账户最早一笔 BTS 转入的历史编号', () => {
    expect(depositRefFromHistory([
      { id: '1.11.30', op: [0, { to: DEPOSIT, amount: { asset_id: '1.3.0' } }] },
      { id: '1.11.10', op: [0, { to: DEPOSIT, amount: { asset_id: '1.3.0' } }] },
      { id: '1.11.11', op: [0, { to: DEPOSIT, amount: { asset_id: '1.3.121' } }] },
    ], DEPOSIT)).toBe('1.11.10');
    expect(depositRefFromHistory([], DEPOSIT)).toBe('');
  });

  it('没有在售广告时，仍能从商家自己的历史广告或参与多签的账户找回保证金', async () => {
    const closed = sampleAd({ status: 'closed', deposit_account: DEPOSIT, deposit_ref: '1.11.88' });
    const authority = { weight_threshold: 2, account_auths: [[MERCHANT, 1], [PLATFORM, 1], ['1.2.0', 1]], key_auths: [], address_auths: [] };
    const fetchFn: FetchLike = async (_url, init) => {
      const body = JSON.parse(init?.body ?? '{}') as { params?: [string, string, unknown[]] };
      const method = body.params?.[1];
      const params = body.params?.[2] ?? [];
      if (method === 'get_storage_info' && params[0] === MERCHANT) return json([{ id: '7.0.1', account: MERCHANT, key: 'a1', value: closed }]);
      if (method === 'get_storage_info') return json([]);
      if (method === 'get_account_references') return json(params[0] === MERCHANT ? [DEPOSIT] : []);
      if (method === 'get_full_accounts') {
        const ids = params[0] as string[];
        return json(ids.map((id) => [id, { account: { name: id === DEPOSIT ? 'dep-merchant' : id, owner: authority, active: authority }, balances: [{ asset_type: '1.3.0', balance: '1000000000' }] }]));
      }
      if (method === 'get_account_history_operations') return json([{ id: '1.11.88', op: [0, { to: DEPOSIT, amount: { amount: '1000000000', asset_id: '1.3.0' } }] }]);
      return json(null);
    };
    await expect(lookupMerchantDeposit({ merchant: MERCHANT, platform: PLATFORM, ads: [], ops: [], apiUrl: 'https://node.example', fetchFn })).resolves.toEqual({ account: DEPOSIT, ref: '1.11.88' });

    const noAd: FetchLike = async (url, init) => {
      const body = JSON.parse(init?.body ?? '{}') as { params?: [string, string, unknown[]] };
      if (body.params?.[1] === 'get_storage_info') return json([]);
      return fetchFn(url, init);
    };
    await expect(lookupMerchantDeposit({ merchant: MERCHANT, platform: PLATFORM, ads: [], ops: [], apiUrl: 'https://node.example', fetchFn: noAd })).resolves.toEqual({ account: DEPOSIT, ref: '1.11.88' });
    await expect(lookupMerchantDeposit({ merchant: '1.2.999', platform: PLATFORM, ads: [], ops: [], apiUrl: 'https://node.example', fetchFn: noAd })).resolves.toBeNull();
  });
});

function json(result: unknown) {
  return { ok: true, status: 200, json: async () => ({ result }), text: async () => JSON.stringify({ result }) };
}
