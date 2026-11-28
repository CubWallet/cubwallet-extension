import { describe, it, expect } from 'vitest';
import { bjs } from './bjs';
import { serializeTransaction, deserializeTransaction, Transaction, normalizeOperations, OPS_BY_ID } from '../src/lib/ops';
import { bytesToHex, hexToBytes } from '../src/lib/bytes';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString } from '../src/lib/keys';

const { ops } = bjs;
const k = deriveAccountKeys('alice', 'pw');
const PUB_A = publicKeyToString(publicKeyFromPrivate(k.active));
const PUB_M = publicKeyToString(publicKeyFromPrivate(k.memo));
const fee = { amount: '1234', asset_id: '1.3.0' };

const samples: Record<string, Record<string, unknown>> = {
  transfer: {
    fee, from: '1.2.100', to: '1.2.2000000', amount: { amount: '9007199254740993', asset_id: '1.3.121' },
    memo: { from: PUB_M, to: PUB_A, nonce: '18446744073709551615', message: 'deadbeef00' }, extensions: [],
  },
  transfer_nomemo: { fee, from: '1.2.100', to: '1.2.17', amount: { amount: 1, asset_id: '1.3.0' }, extensions: [] },
  limit_order_create: {
    fee, seller: '1.2.5', amount_to_sell: { amount: '100000', asset_id: '1.3.0' }, min_to_receive: { amount: '5', asset_id: '1.3.113' },
    expiration: '2030-01-01T00:00:00', fill_or_kill: false, extensions: [],
  },
  limit_order_cancel: { fee, fee_paying_account: '1.2.5', order: '1.7.123456789', extensions: [] },
  call_order_update: {
    fee, funding_account: '1.2.5', delta_collateral: { amount: '-500', asset_id: '1.3.0' }, delta_debt: { amount: '10', asset_id: '1.3.113' },
    extensions: { target_collateral_ratio: 1750 },
  },
  call_order_update_noext: {
    fee, funding_account: '1.2.5', delta_collateral: { amount: '500', asset_id: '1.3.0' }, delta_debt: { amount: '0', asset_id: '1.3.113' },
    extensions: {},
  },
  account_update: {
    fee, account: '1.2.5',
    active: { weight_threshold: 1, account_auths: [['1.2.9', 1]], key_auths: [[PUB_A, 1]], address_auths: [] },
    new_options: { memo_key: PUB_M, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: ['1:25', '0:91'], extensions: [] },
    extensions: [],
  },
  account_update_owner: {
    fee, account: '1.2.5',
    owner: { weight_threshold: 2, account_auths: [], key_auths: [[PUB_A, 2]], address_auths: [] },
    extensions: [],
  },
  account_update_multikey: {
    fee, account: '1.2.5',
    owner: {
      weight_threshold: 3, account_auths: [['1.2.900', 1], ['1.2.17', 1], ['1.2.100000', 2]],
      key_auths: Array.from({ length: 8 }, (_, i) => [publicKeyToString(publicKeyFromPrivate(deriveAccountKeys('k' + i, 'p').active)), i + 1]),
      address_auths: [],
    },
    new_options: { memo_key: PUB_M, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: ['1:25', '0:91', '2:300', '0:7', '1:4'], extensions: [] },
    extensions: [],
  },
  account_whitelist: { fee, authorizing_account: '1.2.5', account_to_list: '1.2.6', new_listing: 2, extensions: [] },
  account_upgrade: { fee, account_to_upgrade: '1.2.5', upgrade_to_lifetime_member: true, extensions: [] },
  asset_issue: { fee, issuer: '1.2.5', asset_to_issue: { amount: '77', asset_id: '1.3.900' }, issue_to_account: '1.2.6', extensions: [] },
  asset_reserve: { fee, payer: '1.2.5', amount_to_reserve: { amount: '77', asset_id: '1.3.900' }, extensions: [] },
  vesting_balance_withdraw: { fee, vesting_balance: '1.13.42', owner: '1.2.5', amount: { amount: '1', asset_id: '1.3.0' } },
  override_transfer: { fee, issuer: '1.2.5', from: '1.2.6', to: '1.2.7', amount: { amount: '3', asset_id: '1.3.900' }, extensions: [] },
  liquidity_pool_exchange: {
    fee, account: '1.2.5', pool: '1.19.3', amount_to_sell: { amount: '10', asset_id: '1.3.0' }, min_to_receive: { amount: '1', asset_id: '1.3.2' }, extensions: [],
  },
};

function bjsBytes(tx: any): string {
  const obj = ops.transaction.fromObject(tx);
  return ops.transaction.toBuffer(obj).toString('hex');
}

function mkTx(opsList: [string, Record<string, unknown>][]): Transaction {
  return {
    ref_block_num: 34567, ref_block_prefix: 3123456789, expiration: '2026-11-29T01:02:03',
    operations: normalizeOperations(opsList), extensions: [],
  };
}

describe('serializer matches bitsharesjs', () => {
  for (const [label, data] of Object.entries(samples)) {
    const name = label.replace(/_(nomemo|noext|owner|multikey)$/, '');
    it(`${label}`, () => {
      const tx = mkTx([[name, data]]);
      const mine = bytesToHex(serializeTransaction(tx));
      const ref = bjsBytes({ ...tx, operations: tx.operations.map(([id, d]) => [id, JSON.parse(JSON.stringify(d))]) });
      expect(mine).toBe(ref);
      // round trip: deserialize -> serialize identical bytes
      const back = deserializeTransaction(hexToBytes(mine));
      expect(bytesToHex(serializeTransaction(back))).toBe(mine);
      // and bitsharesjs can re-serialize our decoded JSON to the same bytes
      expect(bjsBytes(back)).toBe(mine);
    });
  }

  it('multi-op transaction', () => {
    const tx = mkTx([['transfer', samples.transfer_nomemo!], ['limit_order_cancel', samples.limit_order_cancel!]]);
    expect(bytesToHex(serializeTransaction(tx))).toBe(bjsBytes(tx));
  });

  it('covers every supported op', () => {
    const covered = new Set(Object.keys(samples).map((l) => l.replace(/_(nomemo|noext|owner|multikey)$/, '')));
    for (const d of OPS_BY_ID.values()) expect(covered.has(d.name)).toBe(true);
  });
});

describe('strict decoding', () => {
  it('rejects unknown op ids', () => {
    // proposal_create (22) is not supported -> must be rejected on both encode and decode
    expect(() => normalizeOperations([[22, {}]])).toThrow(/不支持/);
    const tx = mkTx([['limit_order_cancel', samples.limit_order_cancel!]]);
    const bytes = serializeTransaction(tx);
    // ops array starts after 2+4+4 bytes: count(1) then op id varint
    const tampered = bytes.slice();
    tampered[11] = 22;
    expect(() => deserializeTransaction(tampered)).toThrow(/不支持/);
  });
  it('rejects trailing bytes', () => {
    const bytes = serializeTransaction(mkTx([['limit_order_cancel', samples.limit_order_cancel!]]));
    const extra = new Uint8Array([...bytes, 0]);
    expect(() => deserializeTransaction(extra)).toThrow(/trailing/);
  });
  it('rejects unknown fields', () => {
    expect(() => serializeTransaction(mkTx([['transfer', { ...samples.transfer_nomemo!, evil: 1 }]]))).toThrow(/unknown field/);
  });
  it('rejects unsafe JS numbers for amounts', () => {
    expect(() => serializeTransaction(mkTx([['transfer', { ...samples.transfer_nomemo!, amount: { amount: 2 ** 60, asset_id: '1.3.0' } }]]))).toThrow(/unsafe/);
  });
});
