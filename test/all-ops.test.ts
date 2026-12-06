import { describe, it, expect } from 'vitest';
import { bjs } from './bjs';
import {
  ALL_OPS, SUPPORTED_OPS, OPS_BY_NAME, serializeTransaction, deserializeTransaction, normalizeOperations, assertSignable,
  requiredAuthorities, mergeAuthorities, Operation, Transaction, MAX_OPS_PER_LEVEL, MAX_PROPOSAL_DEPTH,
} from '../src/lib/ops';
import { describeTransaction, collectMemos } from '../src/lib/describe';
import { bytesToHex } from '../src/lib/bytes';
import { sampleOp, PUB1, PUB2 } from './fixtures/op-samples';

const mkTx = (operations: Operation[]): Transaction => ({ ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations, extensions: [] });
const op = (name: string, account = '1.2.5'): Operation => normalizeOperations([sampleOp(name, account)], 0, )[0] as Operation;
const rawOp = (name: string): Operation => { const [n, d] = sampleOp(name); return [OPS_BY_NAME.get(n)!.id, d] as Operation; };
const strip = (v: any): any => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'extensions' ? (Array.isArray(x) ? [] : {}) : strip(x)])) : v;
const bjsHex = (tx: unknown) => { const s = bjs.ops.transaction; return bytesToHex(new Uint8Array(s.toBuffer(s.fromObject(JSON.parse(JSON.stringify(tx)))))); };

/** bitsharesjs lacks or has outdated layouts for these -> verified against the node only (test:live). */
export const NOT_IN_BJS = [
  'fill_order', 'asset_settle_cancel', 'htlc_redeemed', 'htlc_refund', 'fba_distribute', 'committee_member_update_global_parameters',
  'custom_authority_create', 'custom_authority_update', 'custom_authority_delete', 'liquidity_pool_update', 'credit_deal_update', 'limit_order_update',
];
/** bitsharesjs knows the op but not some newer extension fields: compared with extensions emptied. */
export const BJS_NO_EXT = ['limit_order_create', 'account_create', 'asset_update', 'asset_publish_feed', 'credit_offer_accept'];

describe('op table', () => {
  it('has every BitShares-Core op 0..77 in order', () => {
    expect(ALL_OPS.length).toBe(78);
    ALL_OPS.forEach((d, i) => expect(d.id).toBe(i));
    expect(ALL_OPS.filter((d) => d.virtual).map((d) => d.id)).toEqual([4, 42, 44, 46, 51, 53, 74]);
    expect(SUPPORTED_OPS.length).toBe(71);
    for (const d of ALL_OPS) expect(d.label).toMatch(/[\u4e00-\u9fa5]/);
  });
});

describe('all ops: encode/decode round trip', () => {
  for (const d of ALL_OPS) {
    it(d.name, () => {
      const tx = mkTx([rawOp(d.name)]);
      const bytes = serializeTransaction(tx);
      const back = deserializeTransaction(bytes);
      expect(bytesToHex(serializeTransaction(back))).toBe(bytesToHex(bytes));
      // every op renders a Chinese summary
      const desc = describeTransaction(back, { accounts: {}, assets: {}, myAccounts: ['1.2.5'] });
      expect(desc.ops[0]!.summary.length).toBeGreaterThan(0);
      expect(['normal', 'caution', 'high']).toContain(desc.risk);
    });
  }
});

describe('all ops: byte-identical to bitsharesjs', () => {
  for (const d of ALL_OPS) {
    if (NOT_IN_BJS.includes(d.name)) continue;
    const noExt = BJS_NO_EXT.includes(d.name);
    it(`${d.name}${noExt ? ' (extensions emptied)' : ''}`, () => {
      const [, data] = sampleOp(d.name);
      const tx = mkTx([[d.id, noExt ? strip(data) : data] as Operation]);
      expect(bytesToHex(serializeTransaction(tx))).toBe(bjsHex(tx));
    });
  }
  it('counts: 66 compared, 12 node-only', () => {
    expect(ALL_OPS.length - NOT_IN_BJS.length).toBe(66);
  });
});

describe('required authorities', () => {
  it('transfer: fee payer active', () => {
    expect(requiredAuthorities(op('transfer'))).toMatchObject({ active: ['1.2.5'], owner: [] });
  });
  it('account_update: owner only when owner changes', () => {
    const base = { fee: { amount: 0, asset_id: '1.3.0' }, account: '1.2.5', extensions: {} };
    const a = { weight_threshold: 1, account_auths: [], key_auths: [[PUB1, 1]], address_auths: [] };
    expect(requiredAuthorities([6, { ...base, active: a }])).toMatchObject({ active: ['1.2.5'], owner: [] });
    expect(requiredAuthorities([6, { ...base, owner: a }])).toMatchObject({ active: [], owner: ['1.2.5'] });
  });
  it('asset_update_issuer: issuer owner', () => {
    expect(requiredAuthorities(op('asset_update_issuer')).owner).toEqual(['1.2.5']);
  });
  it('committee global params paid by 1.2.0; blind ops by 1.2.4 + input authorities', () => {
    expect(requiredAuthorities(op('committee_member_update_global_parameters')).active).toEqual(['1.2.0']);
    const b = requiredAuthorities(op('blind_transfer'));
    expect(b.active).toEqual(['1.2.4']);
    expect(b.authorities.length).toBeGreaterThan(0);
  });
  it('balance_claim: deposit account + balance owner key', () => {
    const r = requiredAuthorities(op('balance_claim'));
    expect(r.active).toEqual(['1.2.5']);
    expect(r.keys.length).toBe(1);
  });
  it('proposal_update: approvals + key approvals', () => {
    const r = requiredAuthorities([23, {
      fee: { amount: 0, asset_id: '1.3.0' }, fee_paying_account: '1.2.5', proposal: '1.10.1',
      active_approvals_to_add: ['1.2.7'], active_approvals_to_remove: [], owner_approvals_to_add: ['1.2.8'], owner_approvals_to_remove: [],
      key_approvals_to_add: [PUB2], key_approvals_to_remove: [], extensions: [],
    }]);
    expect(r.active.sort()).toEqual(['1.2.5', '1.2.7']);
    expect(r.owner).toEqual(['1.2.8']);
    expect(r.keys).toEqual([PUB2]);
  });
  it('merge removes owner accounts from active', () => {
    const m = mergeAuthorities([requiredAuthorities(op('transfer')), requiredAuthorities(op('asset_update_issuer'))]);
    expect(m.owner).toEqual(['1.2.5']);
    expect(m.active).toEqual([]);
  });
});

describe('signability', () => {
  it('rejects virtual ops, also nested in proposals', () => {
    for (const d of ALL_OPS.filter((x) => x.virtual)) {
      expect(() => normalizeOperations([sampleOp(d.name)])).toThrow();
      expect(() => assertSignable([rawOp(d.name)])).toThrow();
    }
    const prop = rawOp('proposal_create');
    (prop[1] as any).proposed_ops = [{ op: rawOp('fill_order') }];
    expect(() => assertSignable([prop])).toThrow();
  });
  it('rejects unknown names', () => {
    expect(() => normalizeOperations([['nope', {}]])).toThrow();
  });
  it('allows exactly 2100 ops per transaction and rejects 2101', () => {
    expect(MAX_OPS_PER_LEVEL).toBe(2100);
    expect(normalizeOperations(Array(11).fill(sampleOp('transfer')))).toHaveLength(11);
    expect(normalizeOperations(Array(2100).fill(sampleOp('transfer')))).toHaveLength(2100);
    expect(() => normalizeOperations(Array(2101).fill(sampleOp('transfer')))).toThrow('单笔交易/提案最多 2100 个操作');
  });
  it('applies the same 2100 limit to each proposal level, depth stays 3', () => {
    const [n, d] = sampleOp('proposal_create');
    const wrap = (inner: unknown[]) => [[n, { ...d, proposed_ops: inner }]];
    const t = sampleOp('transfer');
    expect((normalizeOperations(wrap(Array(2100).fill(t)))[0]![1] as any).proposed_ops).toHaveLength(2100);
    expect(() => normalizeOperations(wrap(Array(2101).fill(t)))).toThrow('2100');
    // 2100 proposals each holding 2100 ops at the second level is also fine per level
    const lvl2 = [n, { ...d, proposed_ops: Array(2100).fill(t) }];
    expect(normalizeOperations(wrap([lvl2]))).toHaveLength(1);
    expect(() => normalizeOperations(wrap([[n, { ...d, proposed_ops: Array(2101).fill(t) }]]))).toThrow('2100');
    expect(MAX_PROPOSAL_DEPTH).toBe(3);
    let deep: unknown[] = [t];
    for (let i = 0; i < 4; i++) deep = [[n, { ...d, proposed_ops: deep }]];
    expect(() => normalizeOperations(deep)).toThrow('提案嵌套过深');
    let ok: unknown[] = [t];
    for (let i = 0; i < 3; i++) ok = [[n, { ...d, proposed_ops: ok }]];
    expect(normalizeOperations(ok)).toHaveLength(1);
  });
  it('normalizes nested proposal ops given by name', () => {
    const [n, d] = sampleOp('proposal_create');
    const ops = normalizeOperations([[n, { ...d, proposed_ops: [['transfer', sampleOp('transfer')[1]]] }]]);
    expect((ops[0]![1] as any).proposed_ops[0].op[0]).toBe(0);
  });
});

describe('describe nested proposal', () => {
  it('shows nested ops, risk = max of nested, memo paths', () => {
    const tx = mkTx([rawOp('proposal_create')]);
    const d = describeTransaction(deserializeTransaction(serializeTransaction(tx)), { accounts: {}, assets: {}, myAccounts: ['1.2.5'] });
    const top = d.ops[0]!;
    expect(top.nested?.map((n) => n.name)).toEqual(['transfer', 'account_update']);
    expect(top.nested?.[1]!.risk).toBe('high');
    expect(top.risk).toBe('high');
    const t = rawOp('transfer');
    (t[1] as any).memo = { from: PUB1, to: PUB2, nonce: '1', message: '00' };
    const p = rawOp('proposal_create');
    (p[1] as any).proposed_ops = [{ op: t }];
    expect(collectMemos([t, p]).map((x) => x.path)).toEqual(['0', '1/0']);
  });
  it('flags owner-required and not-in-wallet signers', () => {
    const d = describeTransaction(mkTx([rawOp('asset_update_issuer')]), { accounts: {}, assets: {}, myAccounts: [] });
    expect(d.ops[0]!.warnings.join()).toContain('OWNER');
    expect(d.ops[0]!.warnings.join()).toContain('签名账户不在本钱包中');
    expect(d.risk).toBe('high');
  });
});
