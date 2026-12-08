import { describe, it, expect } from 'vitest';
import {
  checkReviewPeriod, cloneAuthority, diffAuthority, sameAuthority, totalWeight, validateAuthority, walletControls, walletWeight, type Authority,
} from '../src/lib/authority';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { OPS_BY_NAME, normalizeOperations, serializeTransaction, deserializeTransaction, type Operation } from '../src/lib/ops';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';

const pub = () => publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));
const K1 = pub(), K2 = pub(), K3 = pub();
const auth = (t: number, keys: [string, number][], accs: [string, number][] = []): Authority => ({ weight_threshold: t, key_auths: keys, account_auths: accs, address_auths: [] });
const opts = { prefix: 'BTS', label: 'active', selfId: '1.2.100' };
const op = (name: string, data: Record<string, unknown>): Operation => [OPS_BY_NAME.get(name)!.id, data];
const FEE = { amount: 0, asset_id: '1.3.0' };

describe('authority validation', () => {
  it('accepts a satisfiable 2-of-3', () => {
    expect(() => validateAuthority(auth(2, [[K1, 1], [K2, 1]], [['1.2.7', 1]]), opts)).not.toThrow();
  });
  it('rejects unsatisfiable, empty, zero threshold, bad weights, dupes, self, wrong prefix', () => {
    expect(() => validateAuthority(auth(3, [[K1, 1], [K2, 1]]), opts)).toThrow(/永远无法满足/);
    expect(() => validateAuthority(auth(1, []), opts)).toThrow(/至少需要/);
    expect(() => validateAuthority(auth(0, [[K1, 1]]), opts)).toThrow(/阈值/);
    expect(() => validateAuthority(auth(1, [[K1, 0]]), opts)).toThrow(/权重/);
    expect(() => validateAuthority(auth(1, [[K1, 70000]]), opts)).toThrow(/权重/);
    expect(() => validateAuthority(auth(1, [[K1, 1], [K1, 1]]), opts)).toThrow(/重复/);
    expect(() => validateAuthority(auth(1, [], [['1.2.100', 1]]), opts)).toThrow(/自己/);
    expect(() => validateAuthority(auth(1, [['TEST' + K1.slice(3), 1]]), opts)).toThrow();
    expect(() => validateAuthority(auth(1, [[K1, 1], [K2, 1], [K3, 1]]), { ...opts, maxMembership: 2 })).toThrow(/上限/);
  });
  it('computes wallet control and diffs', () => {
    const a = auth(2, [[K1, 1], [K2, 1]], [['1.2.7', 1]]);
    expect(totalWeight(a)).toBe(3);
    expect(walletWeight(a, new Set([K1]))).toBe(1);
    expect(walletControls(a, new Set([K1]))).toBe(false);
    expect(walletControls(a, new Set([K1]), new Set(['1.2.7']))).toBe(true);
    const b = auth(1, [[K1, 2], [K3, 1]]);
    const d = diffAuthority(a, b);
    expect(d).toEqual(expect.arrayContaining([
      { kind: 'threshold', what: 'threshold', from: 2, to: 1 },
      { kind: 'weight', what: K1, from: 1, to: 2 },
      { kind: 'remove', what: K2, from: 1 },
      { kind: 'remove', what: '1.2.7', from: 1 },
      { kind: 'add', what: K3, to: 1 },
    ]));
    expect(sameAuthority(a, cloneAuthority({ ...a, key_auths: [...a.key_auths].reverse() }))).toBe(true);
    expect(sameAuthority(a, b)).toBe(false);
  });
  it('enforces review period rules like bitshares-core', () => {
    expect(() => checkReviewPeriod({ reviewSeconds: null, lifetimeSeconds: 100, needsCommittee: false, committeeMin: 3600 })).not.toThrow();
    expect(() => checkReviewPeriod({ reviewSeconds: null, lifetimeSeconds: 99999, needsCommittee: true, committeeMin: 3600 })).toThrow(/必须设置审核期/);
    expect(() => checkReviewPeriod({ reviewSeconds: 60, lifetimeSeconds: 99999, needsCommittee: true, committeeMin: 3600 })).toThrow(/至少/);
    expect(() => checkReviewPeriod({ reviewSeconds: 100, lifetimeSeconds: 100, needsCommittee: false, committeeMin: 0 })).toThrow(/短于/);
  });
});

describe('wallet proposal ops', () => {
  const acct = '1.2.100';
  const transfer = op('transfer', { fee: FEE, from: '1.2.200', to: '1.2.300', amount: { amount: '100', asset_id: '1.3.0' }, extensions: [] });
  const create = (inner: Operation, extra: Record<string, unknown> = {}) => op('proposal_create', { fee: FEE, fee_paying_account: acct, expiration_time: '2030-01-01T00:00:00', proposed_ops: [{ op: inner }], extensions: [], ...extra });
  it('allows proposing a transfer from another (multi-sig) account', () => {
    expect(() => assertWalletDefiOps([create(transfer)], acct)).not.toThrow();
  });
  it('allows proposing an authority change, rejects options/other ops/other fee payers', () => {
    const upd = op('account_update', { fee: FEE, account: '1.2.200', active: auth(1, [[K1, 1]]), extensions: [] });
    expect(() => assertWalletDefiOps([create(upd, { review_period_seconds: 3600 })], acct)).not.toThrow();
    const withOpts = op('account_update', { fee: FEE, account: '1.2.200', new_options: {}, extensions: [] });
    expect(() => assertWalletDefiOps([create(withOpts)], acct)).toThrow();
    const burn = op('asset_reserve', { fee: FEE, payer: acct, amount_to_reserve: { amount: '1', asset_id: '1.3.0' }, extensions: [] });
    expect(() => assertWalletDefiOps([create(burn)], acct)).not.toThrow();
    const virtualOp = op('fill_order', { account_id: acct, order_id: '1.7.1', pays: { amount: '1', asset_id: '1.3.0' }, receives: { amount: '1', asset_id: '1.3.113' }, fill_price: { base: { amount: '1', asset_id: '1.3.0' }, quote: { amount: '1', asset_id: '1.3.113' } }, is_maker: false });
    expect(() => assertWalletDefiOps([create(virtualOp)], acct)).toThrow(/虚拟|不支持/);
    expect(() => assertWalletDefiOps([op('proposal_create', { fee: FEE, fee_paying_account: '1.2.999', expiration_time: '2030-01-01T00:00:00', proposed_ops: [{ op: transfer }], extensions: [] })], acct)).toThrow(/当前钱包账户/);
  });
  it('wallet-built proposals allow 2100 inner ops per level, reject 2101', () => {
    const many = (n: number) => op('proposal_create', { fee: FEE, fee_paying_account: acct, expiration_time: '2030-01-01T00:00:00', proposed_ops: Array.from({ length: n }, () => ({ op: transfer })), extensions: [] });
    expect(() => assertWalletDefiOps([many(11)], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([many(2100)], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([many(2101)], acct)).toThrow('提案最多 2100 个操作');
  });
  it('proposal_update may only approve as the current account', () => {
    const base = { fee: FEE, fee_paying_account: acct, proposal: '1.10.5', active_approvals_to_add: [], active_approvals_to_remove: [], owner_approvals_to_add: [], owner_approvals_to_remove: [], key_approvals_to_add: [], key_approvals_to_remove: [], extensions: [] };
    expect(() => assertWalletDefiOps([op('proposal_update', { ...base, active_approvals_to_add: [acct] })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('proposal_update', { ...base, owner_approvals_to_add: [acct] })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('proposal_update', { ...base, active_approvals_to_add: ['1.2.9'] })], acct)).toThrow(/当前账户/);
    expect(() => assertWalletDefiOps([op('proposal_update', base)], acct)).toThrow(/没有任何/);
    expect(() => assertWalletDefiOps([op('proposal_update', { ...base, active_approvals_to_add: [acct], active_approvals_to_remove: [acct] })], acct)).toThrow(/同时/);
  });
  it('proposal_delete needs a proposal id and explicit authority flag', () => {
    expect(() => assertWalletDefiOps([op('proposal_delete', { fee: FEE, fee_paying_account: acct, using_owner_authority: false, proposal: '1.10.5', extensions: [] })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('proposal_delete', { fee: FEE, fee_paying_account: acct, proposal: '1.10.5', extensions: [] })], acct)).toThrow();
  });
  it('wallet voting path still refuses owner/active changes', () => {
    expect(() => assertWalletDefiOps([op('account_update', { fee: FEE, account: acct, active: auth(1, [[K1, 1]]), extensions: [] })], acct)).toThrow(/active/);
  });
  it('an account_update with authorities round-trips through the serializer (sorted maps)', () => {
    const ops = normalizeOperations([['account_update', { fee: FEE, account: acct, owner: auth(2, [[K2, 1], [K1, 1]], [['1.2.900', 1], ['1.2.17', 1]]), extensions: [] }]]);
    const tx = { ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: ops, extensions: [] };
    const bytes = serializeTransaction(tx as any);
    const back = deserializeTransaction(bytes, 'BTS');
    const owner = (back.operations[0]![1] as any).owner;
    expect(owner.account_auths.map((x: [string, number]) => x[0])).toEqual(['1.2.17', '1.2.900']);
    expect(owner.key_auths).toHaveLength(2);
  });
});
