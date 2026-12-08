import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPS_BY_NAME, deserializeTransaction, requiredAuthorities, serializeTransaction, type Operation, type Transaction } from '../src/lib/ops';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { simulateOperations, type SimulateCtx } from '../src/lib/simulate';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import {
  assertSigningKey, buildWitnessCreate, buildWitnessUpdate, witnessFromChain, WITNESS_URL_MAX_BYTES,
} from '../src/lib/witness-ops';
import { assertWitnessOnChain, loadWitnessAccount } from '../src/background/defi-data';
import type { ChainClient } from '../src/lib/chain';
import { PUB1, PUB2 } from './fixtures/op-samples';

const acct = '1.2.100';
const other = '1.2.200';
const witnessId = '1.6.10';
const NULL_KEY = 'BTS1111111111111111111111111111111114T1Anm';
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

function key(prefix: string): string {
  return publicKeyToString(publicKeyFromPrivate(randomPrivateKey()), prefix);
}

function ctx(): SimulateCtx {
  return {
    accountId: acct,
    accountName: 'alice',
    myAccountIds: [acct],
    accountNames: { [acct]: 'alice' },
    assets: { '1.3.0': { symbol: 'BTS', precision: 5 } },
  };
}

function roundTrip(op: Operation): Record<string, unknown> {
  const tx: Transaction = { ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: [op], extensions: [] };
  const back = deserializeTransaction(serializeTransaction(tx));
  return back.operations[0]![1] as Record<string, unknown>;
}

function chain(calls: Record<string, (params: unknown[]) => unknown>): ChainClient {
  return { call: async (_api: string, method: string, params: unknown[]) => calls[method]?.(params) } as ChainClient;
}

describe('witness create and update', () => {
  const signingKey = key('BTS');

  it('builds witness_create for the active authority of witness_account', () => {
    const op = buildWitnessCreate({ accountId: acct, url: '  https://witness.example  ', signingKey, prefix: 'BTS' });
    expect(op[0]).toBe(OPS_BY_NAME.get('witness_create')!.id);
    expect(op[1]).toMatchObject({ witness_account: acct, url: 'https://witness.example', block_signing_key: signingKey });
    expect(op[1]).not.toHaveProperty('memo_key');
    expect(op[1]).not.toHaveProperty('new_options');
    expect(op[1]).not.toHaveProperty('owner');
    expect(op[1]).not.toHaveProperty('active');
    expect(requiredAuthorities(op)).toEqual({ active: [acct], owner: [], keys: [], authorities: [] });
    expect(roundTrip(op).block_signing_key).toBe(signingKey);
    expect(() => assertWalletDefiOps([op], acct, 'BTS')).not.toThrow();
  });

  it('rejects a bad signing key, the wrong prefix, an empty URL, and the null key', () => {
    expect(() => assertSigningKey('BTS' + '1'.repeat(40), 'BTS')).toThrow(/无效/);
    expect(() => assertSigningKey(key('TEST'), 'BTS')).toThrow(/前缀应为 BTS/);
    expect(() => buildWitnessCreate({ accountId: acct, url: '   ', signingKey, prefix: 'BTS' })).toThrow(/不能为空/);
    expect(() => buildWitnessCreate({ accountId: acct, url: 'https://ok.example', signingKey: NULL_KEY, prefix: 'BTS' })).toThrow(/空的出块公钥/);
    expect(() => buildWitnessCreate({ accountId: acct, url: 'a'.repeat(WITNESS_URL_MAX_BYTES + 1), signingKey, prefix: 'BTS' })).toThrow(/过长/);
    expect(() => buildWitnessCreate({ accountId: acct, url: '字'.repeat(43), signingKey, prefix: 'BTS' })).toThrow(/过长/);
    expect(buildWitnessCreate({ accountId: acct, url: '字'.repeat(42), signingKey, prefix: 'BTS' })[1]).toMatchObject({ url: '字'.repeat(42) });
    expect(buildWitnessCreate({ accountId: acct, url: 'a'.repeat(WITNESS_URL_MAX_BYTES), signingKey, prefix: 'BTS' })[1]).toMatchObject({ url: 'a'.repeat(WITNESS_URL_MAX_BYTES) });
    expect(() => assertSigningKey('TEST1111111111111111111111111111111114T1Anm', 'BTS')).toThrow(/前缀应为 BTS/);
  });

  it('omits unchanged witness_update fields and keeps active authority', () => {
    const urlOnly = buildWitnessUpdate({
      accountId: acct, witnessId, currentUrl: 'https://old.example', currentSigningKey: signingKey,
      url: 'https://new.example', signingKey, prefix: 'BTS',
    });
    expect(urlOnly[0]).toBe(21);
    expect(urlOnly[1]).toMatchObject({ witness: witnessId, witness_account: acct, new_url: 'https://new.example' });
    expect(urlOnly[1]).not.toHaveProperty('new_signing_key');
    expect(requiredAuthorities(urlOnly).owner).toEqual([]);
    expect(requiredAuthorities(urlOnly).active).toEqual([acct]);
    expect(roundTrip(urlOnly)).not.toHaveProperty('new_signing_key');

    const nextKey = key('BTS');
    const keyOnly = buildWitnessUpdate({
      accountId: acct, witnessId, currentUrl: 'https://old.example', currentSigningKey: signingKey,
      url: '  https://old.example  ', signingKey: `  ${nextKey}  `, prefix: 'BTS',
    });
    expect(keyOnly[1]).toMatchObject({ new_signing_key: nextKey });
    expect(keyOnly[1]).not.toHaveProperty('new_url');
    expect(roundTrip(keyOnly).new_signing_key).toBe(nextKey);

    const both = buildWitnessUpdate({
      accountId: acct, witnessId, currentUrl: 'https://old.example', currentSigningKey: signingKey,
      url: '', signingKey: nextKey, prefix: 'BTS',
    });
    expect(both[1]).toMatchObject({ new_url: '', new_signing_key: nextKey });

    expect(() => buildWitnessUpdate({
      accountId: acct, witnessId, currentUrl: 'https://old.example', currentSigningKey: signingKey,
      url: 'https://old.example', signingKey, prefix: 'BTS',
    })).toThrow(/没有要修改的内容/);
    expect(() => assertWalletDefiOps([urlOnly], other, 'BTS')).toThrow(/当前钱包账户/);
    expect(() => assertWalletDefiOps([urlOnly], acct)).toThrow(/网络前缀/);
    expect(() => assertWalletDefiOps([urlOnly, urlOnly], acct, 'BTS')).toThrow(/单独提交/);
    const withMemo = [21, { ...(urlOnly[1] as object), memo_key: PUB1 }] as Operation;
    expect(() => assertWalletDefiOps([withMemo], acct, 'BTS')).toThrow(/不接受字段 memo_key/);
  });

  it('reads get_witness_by_account and gates create on lifetime membership', async () => {
    expect(witnessFromChain(null, acct)).toBeNull();
    expect(witnessFromChain({ id: witnessId, witness_account: acct, url: 'https://w.example', signing_key: PUB2 }, acct)).toEqual({
      id: witnessId, accountId: acct, url: 'https://w.example', signingKey: PUB2,
    });
    expect(() => witnessFromChain({ id: witnessId, witness_account: other, url: '', signing_key: '' }, acct)).toThrow(/不匹配/);

    const ltm = { id: acct, lifetime_referrer: acct, membership_expiration_date: '1970-01-01T00:00:00' };
    const basic = { id: acct, lifetime_referrer: '1.2.0', membership_expiration_date: '1970-01-01T00:00:00' };
    const witness = { id: witnessId, witness_account: acct, url: 'https://w.example', signing_key: PUB1 };
    await expect(loadWitnessAccount(chain({
      get_accounts: () => [basic],
      get_witness_by_account: () => null,
    }), acct)).resolves.toMatchObject({ isLifetime: false, witness: null });
    await expect(loadWitnessAccount(chain({
      get_accounts: () => [ltm],
      get_witness_by_account: () => witness,
    }), acct)).resolves.toMatchObject({ isLifetime: true, witness: { id: witnessId, signingKey: PUB1 } });

    const create = buildWitnessCreate({ accountId: acct, url: 'https://w.example', signingKey, prefix: 'BTS' });
    await expect(assertWitnessOnChain(chain({
      get_accounts: () => [basic],
      get_witness_by_account: () => null,
    }), acct, [create])).rejects.toThrow(/终身会员/);
    await expect(assertWitnessOnChain(chain({
      get_accounts: () => [ltm],
      get_witness_by_account: () => witness,
    }), acct, [create])).rejects.toThrow(/已经是见证人/);
    await expect(assertWitnessOnChain(chain({
      get_accounts: () => [ltm],
      get_witness_by_account: () => null,
    }), acct, [create])).resolves.toBeUndefined();

    const update = buildWitnessUpdate({
      accountId: acct, witnessId, currentUrl: 'https://w.example', currentSigningKey: PUB1,
      url: 'https://next.example', signingKey: PUB1, prefix: 'BTS',
    });
    await expect(assertWitnessOnChain(chain({
      get_objects: () => [null],
    }), acct, [update])).rejects.toThrow(/没有这个见证人/);
    await expect(assertWitnessOnChain(chain({
      get_objects: () => [{ ...witness, witness_account: other }],
    }), acct, [update])).rejects.toThrow(/不匹配/);
    await expect(assertWitnessOnChain(chain({
      get_objects: () => [witness],
    }), acct, [update])).resolves.toBeUndefined();
  });

  it('charges the witness fee to witness_account and stays off the owner prompt', () => {
    for (const name of ['witness_create', 'witness_update'] as const) {
      const payload: Record<string, unknown> = {
        fee: { amount: '500000000', asset_id: '1.3.0' },
        witness_account: acct,
      };
      if (name === 'witness_update') payload.witness = witnessId;
      const s = simulateOperations([[OPS_BY_NAME.get(name)!.id, payload]], ctx());
      expect(s.highRisk, name).toBe(false);
      expect(s.highRiskReasons, name).toEqual([]);
      expect(s.unknown, name).toEqual([]);
      expect(s.summaryZh, name).toBe('你将支付手续费 5,000 BTS');
      expect(s.summaryEn, name).toBe('You will pay a fee of 5,000 BTS');
    }
  });

  it('is a DeFi form that signs with active authority and leaves voting alone', () => {
    const ui = read('src/ui/witness.tsx');
    const menu = read('src/ui/defi.tsx');
    const help = read('src/ui/help.tsx');
    const voting = read('src/ui/voting.tsx');
    expect(ui).toContain('buildWitnessCreate');
    expect(ui).toContain('buildWitnessUpdate');
    expect(ui).toContain("type: 'getWitnessAccount'");
    expect(ui).toContain('requiresOwner={flow.preview.requiresOwner}');
    expect(ui).not.toMatch(/account_update|memo_key|randomPrivateKey|generateAccountKey|owner-pw|ownerPassword/);
    expect(menu).toContain('data-testid="defi-witness"');
    expect(menu).toContain('<WitnessScreen');
    expect(help).toContain('data-testid="help-defi"');
    expect(help).toContain('出块签名公钥');
    expect(voting).toContain("['account_update'");
    expect(voting).not.toContain('witness_create');
    expect(read('src/background/index.ts')).toContain('assertWalletDefiOps(ops, acct.id, NETWORKS[n].prefix)');
    expect(read('src/background/defi-data.ts')).toContain('get_witness_by_account');
    expect(read('static/manifest.json')).toContain('"version": "0.31.0"');
  });
});
