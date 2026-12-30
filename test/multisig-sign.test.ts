import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from '../src/lib/bytes';
import {
  hasIncomingTransaction, legacySignResult, mergeSignatures, parseIncomingTransaction,
  recoverSignaturePubs, signaturesAdded, transactionSignResult,
} from '../src/lib/incoming-tx';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import {
  activeOnlyOwnerBlocked, assessDappSigning, assertDappAuthoritiesAllowed, authoritySatisfied, authorityWeight,
  collectAuthorityAccountIds, dappPrivsToSign, localOwnerRequirementIds, MAX_AUTHORITY_DEPTH, PARTIAL_WEIGHT_ZH,
  pubsInAuthorityTree, resolveDappSigners, type DappAccountRef,
} from '../src/lib/multisig-sign';
import { serializeTransaction, type Transaction } from '../src/lib/ops';
import type { Authority } from '../src/lib/authority';
import type { ChainAccountAuth, VaultKeyMaterial } from '../src/lib/sign-auth';
import { signTransactionBytes } from '../src/lib/tx';

const PREFIX = 'BTS';
const CHAIN_ID = 'ab'.repeat(32);

function pubOf(priv: Uint8Array): string {
  return publicKeyToString(publicKeyFromPrivate(priv), PREFIX);
}

function auth(threshold: number, keys: [string, number][] = [], accounts: [string, number][] = []): Authority {
  return { weight_threshold: threshold, key_auths: keys, account_auths: accounts, address_auths: [] };
}

function chainMap(rows: Record<string, { active: Authority; owner?: Authority }>): Map<string, ChainAccountAuth> {
  return new Map(Object.entries(rows).map(([id, row]) => [id, { active: row.active, owner: row.owner ?? auth(1) }]));
}

function key(priv: Uint8Array, accountId: string, role: VaultKeyMaterial['role'] = 'active', source: VaultKeyMaterial['source'] = 'main'): VaultKeyMaterial {
  return { accountId, role, privHex: bytesToHex(priv), storedPub: pubOf(priv), source };
}

function account(id: string, pubs: string[], watchOnly = false): DappAccountRef {
  return { id, name: id, watchOnly, pubs: pubs.map((pub) => ({ role: 'active' as const, pub })) };
}

function sampleTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    ref_block_num: 4321,
    ref_block_prefix: 998877,
    expiration: '2026-12-21T18:00:00',
    operations: [[0, {
      fee: { amount: '2715', asset_id: '1.3.0' },
      from: '1.2.50',
      to: '1.2.17',
      amount: { amount: '100000', asset_id: '1.3.0' },
      extensions: [],
    }]],
    extensions: [],
    ...overrides,
  };
}

describe('incoming transaction bytes', () => {
  it('keeps ref_block, expiration, fees and extensions exactly as supplied', () => {
    const raw = sampleTx({ extensions: [] });
    const parsed = parseIncomingTransaction({ ...raw, signatures: [] }, PREFIX);
    expect(parsed.tx.ref_block_num).toBe(4321);
    expect(parsed.tx.ref_block_prefix).toBe(998877);
    expect(parsed.tx.expiration).toBe('2026-12-21T18:00:00');
    expect((parsed.tx.operations[0]![1] as { fee: { amount: string } }).fee.amount).toBe('2715');
    expect(parsed.tx.extensions).toEqual([]);
    expect(bytesToHex(parsed.bytes)).toBe(bytesToHex(serializeTransaction(raw)));
    const again = parseIncomingTransaction(parsed.tx, PREFIX);
    expect(again.tx.ref_block_num).toBe(raw.ref_block_num);
    expect(again.tx.expiration).toBe(raw.expiration);
    expect(bytesToHex(again.bytes)).toBe(bytesToHex(parsed.bytes));
  });

  it('rejects a rewritten or incomplete transaction object', () => {
    expect(() => parseIncomingTransaction(null)).toThrow(/交易对象无效/);
    expect(() => parseIncomingTransaction({ ...sampleTx(), ref_block_num: 70000 })).toThrow(/ref_block_num/);
    expect(() => parseIncomingTransaction({ ...sampleTx(), expiration: 'nope' })).toThrow(/expiration/);
    const noFee = sampleTx();
    (noFee.operations[0]![1] as { fee?: unknown }).fee = undefined;
    expect(() => parseIncomingTransaction(noFee)).toThrow(/手续费/);
    expect(() => parseIncomingTransaction({ ...sampleTx(), signatures: ['zz'] })).toThrow(/签名格式无效/);
  });

  it('detects the new transaction parameter without changing the operations path', () => {
    expect(hasIncomingTransaction({ operations: [] })).toBe(false);
    expect(hasIncomingTransaction({ transaction: sampleTx() })).toBe(true);
  });
});

describe('signature merge and return shapes', () => {
  it('keeps original signatures first and drops duplicates', () => {
    const a = '11'.repeat(65);
    const b = '22'.repeat(65);
    const c = '33'.repeat(65);
    expect(mergeSignatures([a, b, a], [b, c, c])).toEqual([a, b, c]);
    expect(signaturesAdded([a, b], [a, b, c])).toEqual([c]);
  });

  it('recovers existing signature pubs against the same unsigned bytes', () => {
    const priv = randomPrivateKey();
    const tx = sampleTx();
    const bytes = serializeTransaction(tx);
    const [sig] = signTransactionBytes(CHAIN_ID, bytes, [priv]);
    expect(recoverSignaturePubs(CHAIN_ID, bytes, [sig!], PREFIX)).toEqual([pubOf(priv)]);
  });

  it('keeps the legacy operations return shape unchanged', () => {
    const signed = { ...sampleTx(), signatures: ['11'.repeat(65)] };
    const result = legacySignResult('ab'.repeat(32), false, signed);
    expect(Object.keys(result).sort()).toEqual(['broadcasted', 'signed_transaction', 'txid']);
    expect(result).toEqual({ txid: 'ab'.repeat(32), broadcasted: false, signed_transaction: signed });
    expect(result).not.toHaveProperty('signed');
    expect(result).not.toHaveProperty('addedSignatures');
    expect(result).not.toHaveProperty('weightSatisfied');
  });

  it('returns signed_transaction together with signed for a transaction request', () => {
    const signed = { ...sampleTx(), signatures: ['11'.repeat(65), '22'.repeat(65)] };
    const result = transactionSignResult({
      signed, txid: 'cd'.repeat(32), addedSignatures: ['22'.repeat(65)], weightSatisfied: false, broadcasted: false,
    });
    expect(result.signed).toBe(signed);
    expect(result.signed_transaction).toBe(signed);
    expect(result.signed_transaction).toBe(result.signed);
    expect(result.addedSignatures).toEqual(['22'.repeat(65)]);
    expect(result.weightSatisfied).toBe(false);
    expect(result.signed_transaction.signatures).toEqual(signed.signatures);
  });
});

describe('nested account_auths', () => {
  it('walks multi-level members and lets a nested key satisfy the top account', () => {
    const leaf = pubOf(randomPrivateKey());
    const chain = chainMap({
      '1.2.50': { active: auth(1, [], [['1.2.40', 1]]) },
      '1.2.40': { active: auth(1, [], [['1.2.30', 1]]) },
      '1.2.30': { active: auth(1, [[leaf, 1]]) },
    });
    expect(collectAuthorityAccountIds([{ id: '1.2.50', role: 'active' }], (id) => chain.get(id)).sort()).toEqual(['1.2.30', '1.2.40', '1.2.50']);
    expect(pubsInAuthorityTree('1.2.50', 'active', chain).has(leaf)).toBe(true);
    expect(authoritySatisfied('1.2.50', 'active', new Set([leaf]), chain)).toBe(true);
    expect(authorityWeight('1.2.50', 'active', new Set([leaf]), chain)).toBe(1);
  });

  it('stops on cycles and does not recurse forever', () => {
    const chain = chainMap({
      '1.2.50': { active: auth(1, [], [['1.2.40', 1]]) },
      '1.2.40': { active: auth(1, [], [['1.2.50', 1]]) },
    });
    expect(collectAuthorityAccountIds([{ id: '1.2.50', role: 'active' }], (id) => chain.get(id)).sort()).toEqual(['1.2.40', '1.2.50']);
    expect(authorityWeight('1.2.50', 'active', new Set(), chain)).toBe(0);
    expect(authoritySatisfied('1.2.50', 'active', new Set(), chain)).toBe(false);
  });

  it('caps nesting deeper than the configured limit', () => {
    const leaf = pubOf(randomPrivateKey());
    const rows: Record<string, { active: Authority }> = {};
    const depth = MAX_AUTHORITY_DEPTH + 2;
    for (let i = 0; i < depth; i++) {
      const id = `1.2.${100 + i}`;
      const next = `1.2.${101 + i}`;
      rows[id] = { active: auth(1, [], [[next, 1]]) };
    }
    rows[`1.2.${100 + depth}`] = { active: auth(1, [[leaf, 1]]) };
    const chain = chainMap(rows);
    expect(authoritySatisfied('1.2.100', 'active', new Set([leaf]), chain)).toBe(false);
  });
});

describe('dApp authorization and key matching', () => {
  const memberPriv = randomPrivateKey();
  const memberPub = pubOf(memberPriv);
  const chain = chainMap({
    '1.2.50': { active: auth(2, [], [['1.2.17', 1], ['1.2.18', 1]]) },
    '1.2.17': { active: auth(1, [[memberPub, 1]]) },
    '1.2.18': { active: auth(1, [[pubOf(randomPrivateKey()), 1]]) },
  });

  it('allows a multisig account that is not itself authorized when a member can add weight', () => {
    expect(() => assertDappAuthoritiesAllowed({
      requiredActive: ['1.2.50'], requiredOwner: [],
      permitted: [account('1.2.17', [memberPub])],
      signers: [account('1.2.17', [memberPub])],
      chain,
    })).not.toThrow();
  });

  it('rejects unauthorized, watch-only and zero-weight signers', () => {
    expect(() => assertDappAuthoritiesAllowed({
      requiredActive: ['1.2.50'], requiredOwner: [],
      permitted: [account('1.2.99', [pubOf(randomPrivateKey())])],
      signers: [account('1.2.99', [pubOf(randomPrivateKey())])],
      chain,
    })).toThrow('账户 1.2.50 未授权给此站点');

    expect(() => assertDappAuthoritiesAllowed({
      requiredActive: ['1.2.17'], requiredOwner: [],
      permitted: [account('1.2.17', [], true)],
      signers: [],
      chain,
    })).toThrow('账户 1.2.17 在钱包中没有私钥');

    expect(() => resolveDappSigners([account('1.2.17', [memberPub])], ['1.2.18'])).toThrow('账户 1.2.18 未授权给此站点');
    expect(() => resolveDappSigners([account('1.2.17', [], true)], ['1.2.17'])).toThrow('账户 1.2.17 在钱包中没有私钥');
  });

  it('adds a member signature, merges it with existing signatures, and reports a short threshold', () => {
    const otherPriv = randomPrivateKey();
    const otherPub = pubOf(otherPriv);
    const local = chainMap({
      '1.2.50': { active: auth(2, [], [['1.2.17', 1], ['1.2.18', 1]]) },
      '1.2.17': { active: auth(1, [[memberPub, 1]]) },
      '1.2.18': { active: auth(1, [[otherPub, 1]]) },
    });
    const tx = sampleTx();
    const bytes = serializeTransaction(tx);
    const [existingSig] = signTransactionBytes(CHAIN_ID, bytes, [otherPriv]);
    const existingPubs = recoverSignaturePubs(CHAIN_ID, bytes, [existingSig!], PREFIX);
    const plan = assessDappSigning({
      activeIds: ['1.2.50'], ownerIds: [], chain: local, prefix: PREFIX,
      existingPubs, signerAccountIds: ['1.2.17'], signers: [account('1.2.17', [memberPub])],
      ownerUnlocked: false, keys: [key(memberPriv, '1.2.17')],
    });
    expect(plan.needsOwner).toBe(false);
    expect(plan.refuseSign).toBeUndefined();
    expect(plan.weightSatisfied).toBe(true);
    const privs = dappPrivsToSign(plan, false);
    expect(privs.map((k) => k.derivedPub)).toEqual([memberPub]);
    const added = signTransactionBytes(CHAIN_ID, bytes, privs.map((k) => hexToBytes(k.privHex)));
    const merged = mergeSignatures([existingSig!], added);
    expect(merged[0]).toBe(existingSig);
    expect(merged).toHaveLength(2);

    const partial = assessDappSigning({
      activeIds: ['1.2.50'], ownerIds: [], chain: local, prefix: PREFIX,
      existingPubs: [], signerAccountIds: ['1.2.17'], signers: [account('1.2.17', [memberPub])],
      ownerUnlocked: false, keys: [key(memberPriv, '1.2.17')],
    });
    expect(partial.weightSatisfied).toBe(false);
    expect(partial.noteZh).toContain(PARTIAL_WEIGHT_ZH);
    expect(partial.refuseBroadcast).toBe(PARTIAL_WEIGHT_ZH);
    expect(() => dappPrivsToSign(partial, true)).toThrow(PARTIAL_WEIGHT_ZH);
    expect(dappPrivsToSign(partial, false).map((k) => k.derivedPub)).toEqual([memberPub]);
    expect(partial.members).toEqual([{ signerId: '1.2.17', requiredId: '1.2.50', role: 'active' }]);
    expect(partial.accounts[0]).toMatchObject({ accountId: '1.2.50', threshold: 2, have: 1, enough: false });
  });

  it('asks for the owner key when only an owner member key can contribute', () => {
    const ownerPriv = randomPrivateKey();
    const ownerPub = pubOf(ownerPriv);
    const local = chainMap({
      '1.2.50': { active: auth(1, [], [['1.2.17', 1]]) },
      '1.2.17': { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [[ownerPub, 1]]) },
    });
    const locked = assessDappSigning({
      activeIds: ['1.2.50'], ownerIds: [], chain: local, prefix: PREFIX,
      existingPubs: [], signerAccountIds: ['1.2.17'],
      signers: [{ id: '1.2.17', name: 'member', watchOnly: false, pubs: [{ role: 'owner', pub: ownerPub }], hasOwnerKey: true }],
      ownerUnlocked: false, keys: [], ownerPubs: [ownerPub], accountsWithOwnerKey: ['1.2.17'],
    });
    expect(locked.needsOwner).toBe(true);
    expect(() => dappPrivsToSign(locked, false)).toThrow(/owner 私钥/);

    const open = assessDappSigning({
      activeIds: ['1.2.50'], ownerIds: [], chain: local, prefix: PREFIX,
      existingPubs: [], signerAccountIds: ['1.2.17'],
      signers: [{ id: '1.2.17', name: 'member', watchOnly: false, pubs: [{ role: 'owner', pub: ownerPub }], hasOwnerKey: true }],
      ownerUnlocked: true, keys: [key(ownerPriv, '1.2.17', 'owner', 'owner')],
    });
    expect(open.needsOwner).toBe(false);
    expect(dappPrivsToSign(open, true).map((k) => k.derivedPub)).toEqual([ownerPub]);
  });

  it('lets active-only signing proceed when only a third-party account needs owner', () => {
    const issuerOwner = pubOf(randomPrivateKey());
    const mixed = chainMap({
      '1.2.17': { active: auth(1, [[memberPub, 1]]) },
      '1.2.99': { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [[issuerOwner, 1]]) },
    });
    expect(localOwnerRequirementIds(['1.2.99'], ['1.2.17'], mixed)).toEqual([]);
    expect(activeOnlyOwnerBlocked(['1.2.99'], ['1.2.17'], mixed)).toBe(false);
    expect(() => assertDappAuthoritiesAllowed({
      requiredActive: ['1.2.17'], requiredOwner: ['1.2.99'],
      permitted: [account('1.2.17', [memberPub])],
      signers: [account('1.2.17', [memberPub])],
      chain: mixed,
    })).toThrow('账户 1.2.99 未授权给此站点');
    expect(() => assertDappAuthoritiesAllowed({
      requiredActive: ['1.2.17'], requiredOwner: ['1.2.99'],
      permitted: [account('1.2.17', [memberPub])],
      signers: [account('1.2.17', [memberPub])],
      chain: mixed,
      allowForeignOwner: true,
      localAccountIds: ['1.2.17'],
    })).not.toThrow();

    const plan = assessDappSigning({
      activeIds: ['1.2.17'], ownerIds: localOwnerRequirementIds(['1.2.99'], ['1.2.17'], mixed),
      chain: mixed, prefix: PREFIX, existingPubs: [], signerAccountIds: ['1.2.17'],
      signers: [account('1.2.17', [memberPub])], ownerUnlocked: false, keys: [key(memberPriv, '1.2.17')],
    });
    expect(plan.needsOwner).toBe(false);
    expect(plan.refuseSign).toBeUndefined();
    expect(dappPrivsToSign(plan, false).map((k) => k.derivedPub)).toEqual([memberPub]);
  });

  it('still blocks active-only signing when this wallet needs owner', () => {
    const nested = chainMap({
      '1.2.17': { active: auth(1, [[memberPub, 1]]), owner: auth(1, [[memberPub, 1]]) },
      '1.2.99': { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [], [['1.2.17', 1]]) },
    });
    expect(activeOnlyOwnerBlocked(['1.2.17'], ['1.2.17'], nested)).toBe(true);
    expect(activeOnlyOwnerBlocked(['1.2.99'], ['1.2.17'], nested)).toBe(true);
    expect(() => assertDappAuthoritiesAllowed({
      requiredActive: [], requiredOwner: ['1.2.17'],
      permitted: [account('1.2.17', [memberPub])],
      signers: [account('1.2.17', [memberPub])],
      chain: nested,
      allowForeignOwner: true,
      localAccountIds: ['1.2.17'],
    })).not.toThrow();
  });
});
