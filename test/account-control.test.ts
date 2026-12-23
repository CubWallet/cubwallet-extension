import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  NULL_ACCOUNT_ID, NULL_ACCOUNT_NAME, TEMP_ACCOUNT_ID, TEMP_ACCOUNT_NAME,
  assertSpecialAccount, buildHolderAccountUpdate, buildRekeyAccountUpdate,
  holderForKind, rekeyAppliedOnChain, soleAccountAuthority, soleKeyAuthority,
} from '../src/lib/account-control';
import { deriveReplacementKeys, replacementPubs, wipeReplacementKeys } from '../src/lib/account-rekey';
import { deriveAccountKeys, privateKeyToWif, publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { hdBitsharesKeys, legacyBrainKey } from '../src/lib/brain-key';
import { deserializeTransaction, normalizeOperations, serializeTransaction } from '../src/lib/ops';
import { wipe } from '../src/lib/bytes';
import type { AccountOptions } from '../src/lib/voting';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const OPTIONS: AccountOptions = {
  memo_key: 'BTS1111111111111111111111111111111114T1Anm',
  voting_account: '1.2.5',
  num_witness: 0,
  num_committee: 0,
  votes: [],
  extensions: [],
};

const HOLDER_MEMO = publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));

function pubsOf(op: Record<string, unknown>) {
  const owner = op.owner as { weight_threshold: number; account_auths: [string, number][]; key_auths: [string, number][] };
  const active = op.active as { weight_threshold: number; account_auths: [string, number][]; key_auths: [string, number][] };
  const memo = (op.new_options as { memo_key: string }).memo_key;
  return { owner, active, memo };
}

describe('destroy and abandon account_update', () => {
  it('uses BitShares genesis ids, not witness or committee accounts', () => {
    expect(holderForKind('destroy')).toEqual({ id: '1.2.3', name: 'null-account' });
    expect(holderForKind('abandon')).toEqual({ id: '1.2.4', name: 'temp-account' });
    expect(NULL_ACCOUNT_ID).toBe('1.2.3');
    expect(TEMP_ACCOUNT_ID).toBe('1.2.4');
    expect(NULL_ACCOUNT_NAME).toBe('null-account');
    expect(TEMP_ACCOUNT_NAME).toBe('temp-account');
  });

  it('destroy hands owner, active and memo to null-account', () => {
    const op = buildHolderAccountUpdate({
      accountId: '1.2.100', holderId: NULL_ACCOUNT_ID, memoKey: HOLDER_MEMO, currentOptions: OPTIONS,
    });
    const { owner, active, memo } = pubsOf(op);
    expect(op.account).toBe('1.2.100');
    expect(owner).toEqual(soleAccountAuthority(NULL_ACCOUNT_ID));
    expect(active).toEqual(soleAccountAuthority(NULL_ACCOUNT_ID));
    expect(memo).toBe(HOLDER_MEMO);
    expect((op.new_options as AccountOptions).voting_account).toBe('1.2.5');
  });

  it('abandon hands owner, active and memo to temp-account', () => {
    const op = buildHolderAccountUpdate({
      accountId: '1.2.100', holderId: TEMP_ACCOUNT_ID, memoKey: HOLDER_MEMO, currentOptions: OPTIONS,
    });
    const { owner, active, memo } = pubsOf(op);
    expect(owner.account_auths).toEqual([[TEMP_ACCOUNT_ID, 1]]);
    expect(active.account_auths).toEqual([[TEMP_ACCOUNT_ID, 1]]);
    expect(owner.key_auths).toEqual([]);
    expect(memo).toBe(HOLDER_MEMO);
  });

  it('refuses a mismatched special account and genesis targets as the account being changed', () => {
    expect(() => assertSpecialAccount({ id: '1.2.1', name: 'witness-account' }, NULL_ACCOUNT_ID, NULL_ACCOUNT_NAME)).toThrow(/null-account/);
    expect(() => buildHolderAccountUpdate({
      accountId: '1.2.3', holderId: TEMP_ACCOUNT_ID, memoKey: HOLDER_MEMO, currentOptions: OPTIONS,
    })).toThrow(/创世/);
  });
});

describe('transfer and rekey account_update', () => {
  it('transfer hands owner, active and memo to the chosen account', () => {
    const op = buildHolderAccountUpdate({
      accountId: '1.2.100', holderId: '1.2.200', memoKey: HOLDER_MEMO, currentOptions: OPTIONS,
    });
    const { owner, active, memo } = pubsOf(op);
    expect(owner).toEqual(soleAccountAuthority('1.2.200'));
    expect(active).toEqual(soleAccountAuthority('1.2.200'));
    expect(memo).toBe(HOLDER_MEMO);
    expect(() => buildHolderAccountUpdate({
      accountId: '1.2.100', holderId: '1.2.100', memoKey: HOLDER_MEMO, currentOptions: OPTIONS,
    })).toThrow(/自己/);
  });

  it('rekey replaces owner, active and memo with the new public keys', () => {
    const ownerPub = publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));
    const activePub = publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));
    const memoPub = publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));
    const op = buildRekeyAccountUpdate({
      accountId: '1.2.100', ownerPub, activePub, memoPub, currentOptions: OPTIONS,
    });
    const got = pubsOf(op);
    expect(got.owner).toEqual(soleKeyAuthority(ownerPub));
    expect(got.active).toEqual(soleKeyAuthority(activePub));
    expect(got.memo).toBe(memoPub);
  });

  it('round-trips destroy, abandon, transfer and rekey through the serializer', () => {
    const ownerPub = publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));
    const ops = [
      buildHolderAccountUpdate({ accountId: '1.2.100', holderId: NULL_ACCOUNT_ID, memoKey: HOLDER_MEMO, currentOptions: OPTIONS }),
      buildHolderAccountUpdate({ accountId: '1.2.100', holderId: TEMP_ACCOUNT_ID, memoKey: HOLDER_MEMO, currentOptions: OPTIONS }),
      buildHolderAccountUpdate({ accountId: '1.2.100', holderId: '1.2.200', memoKey: HOLDER_MEMO, currentOptions: OPTIONS }),
      buildRekeyAccountUpdate({ accountId: '1.2.100', ownerPub, activePub: ownerPub, memoPub: ownerPub, currentOptions: OPTIONS }),
    ].map((data) => normalizeOperations([['account_update', data]])[0]!);
    const tx = {
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00',
      operations: ops, extensions: [],
    };
    const bytes = serializeTransaction(tx);
    const decoded = deserializeTransaction(bytes);
    expect(decoded.operations).toHaveLength(4);
    for (const op of decoded.operations) {
      const data = op[1] as Record<string, unknown>;
      expect(data.owner).toBeTruthy();
      expect(data.active).toBeTruthy();
      expect((data.new_options as { memo_key: string }).memo_key).toBeTruthy();
    }
    const destroy = decoded.operations[0]![1] as { owner: { account_auths: [string, number][] }; new_options: { memo_key: string } };
    expect(destroy.owner.account_auths[0]![0]).toBe(NULL_ACCOUNT_ID);
    expect(destroy.new_options.memo_key).toBe(HOLDER_MEMO);
  });

  it('serializes a destroy update whose memo key is the Graphene null key', () => {
    const nullMemo = 'BTS1111111111111111111111111111111114T1Anm';
    const data = buildHolderAccountUpdate({
      accountId: '1.2.100', holderId: NULL_ACCOUNT_ID, memoKey: nullMemo, currentOptions: OPTIONS,
    });
    const op = normalizeOperations([['account_update', data]])[0]!;
    const bytes = serializeTransaction({
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00',
      operations: [op], extensions: [],
    });
    const decoded = deserializeTransaction(bytes);
    expect((decoded.operations[0]![1] as { new_options: { memo_key: string } }).new_options.memo_key).toBe(nullMemo);
  });
});

describe('replacement key derivation', () => {
  it('maps a WIF to the same public key for owner, active and memo', async () => {
    const priv = randomPrivateKey();
    try {
      const keys = await deriveReplacementKeys({
        mode: 'wif', secret: privateKeyToWif(priv), accountName: 'alice', prefix: 'BTS',
      });
      try {
        const pubs = replacementPubs(keys);
        const want = publicKeyToString(publicKeyFromPrivate(priv));
        expect(pubs).toEqual({ owner: want, active: want, memo: want });
      } finally {
        wipeReplacementKeys(keys);
      }
    } finally {
      wipe(priv);
    }
  });

  it('maps a password with the account-name rule', async () => {
    const keys = await deriveReplacementKeys({
      mode: 'password', secret: 'correct-horse', accountName: 'alice', prefix: 'BTS',
    });
    const derived = deriveAccountKeys('alice', 'correct-horse');
    try {
      expect(replacementPubs(keys)).toEqual({
        owner: publicKeyToString(publicKeyFromPrivate(derived.owner)),
        active: publicKeyToString(publicKeyFromPrivate(derived.active)),
        memo: publicKeyToString(publicKeyFromPrivate(derived.memo)),
      });
    } finally {
      wipeReplacementKeys(keys);
      wipe(derived.owner); wipe(derived.active); wipe(derived.memo);
    }
  });

  it('maps a BIP39 mnemonic to the HD owner, active and memo paths', async () => {
    const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const keys = await deriveReplacementKeys({ mode: 'brain', secret: phrase, accountName: 'alice', prefix: 'BTS' });
    const hd = await hdBitsharesKeys(phrase);
    try {
      expect(replacementPubs(keys)).toEqual({
        owner: publicKeyToString(publicKeyFromPrivate(hd.owner)),
        active: publicKeyToString(publicKeyFromPrivate(hd.active)),
        memo: publicKeyToString(publicKeyFromPrivate(hd.memo)),
      });
    } finally {
      wipeReplacementKeys(keys);
      wipe(hd.owner); wipe(hd.active); wipe(hd.memo);
    }
  });

  it('maps a non-BIP39 brain key to sequences 0, 1 and 2', async () => {
    const phrase = 'not a bip39 phrase just words here';
    const keys = await deriveReplacementKeys({ mode: 'brain', secret: phrase, accountName: 'alice', prefix: 'BTS' });
    try {
      expect(replacementPubs(keys)).toEqual({
        owner: publicKeyToString(publicKeyFromPrivate(legacyBrainKey(phrase, 0))),
        active: publicKeyToString(publicKeyFromPrivate(legacyBrainKey(phrase, 1))),
        memo: publicKeyToString(publicKeyFromPrivate(legacyBrainKey(phrase, 2))),
      });
    } finally {
      wipeReplacementKeys(keys);
    }
  });
});

describe('rekey confirmation before pruning old keys', () => {
  const keep = { owner: 'BTSowner', active: 'BTSactive', memo: 'BTSmemo' };

  it('treats the update as applied only when owner, active and memo all match the new keys', () => {
    const applied = {
      owner: { key_auths: [['BTSowner', 1]] },
      active: { key_auths: [['BTSactive', 1]] },
      options: { memo_key: 'BTSmemo' },
    };
    expect(rekeyAppliedOnChain(applied, keep)).toBe(true);
    expect(rekeyAppliedOnChain({ ...applied, options: { memo_key: 'BTSold' } }, keep)).toBe(false);
    expect(rekeyAppliedOnChain({ ...applied, owner: { key_auths: [['BTSold', 1]] } }, keep)).toBe(false);
    expect(rekeyAppliedOnChain(null, keep)).toBe(false);
  });

  it('does not prune old keys in the same turn as broadcast acceptance', () => {
    const bg = read('src/background/index.ts');
    const start = bg.indexOf('async function executeAccountRekey');
    const end = bg.indexOf('// ---------------- proposals ----------------');
    const body = bg.slice(start, end);
    expect(body).toContain('rememberPendingRekey');
    expect(body).toContain('finishPendingRekeys');
    expect(body).not.toMatch(/broadcastAndTrack[\s\S]*pruneAccountKeys/);
    expect(bg).toContain('rekeyAppliedOnChain');
    expect(bg).toContain('if (!rekeyAppliedOnChain(acc, job.keep))');
  });
});

describe('wallet entry points', () => {
  it('puts the four actions on the account permissions screen and wires background handlers', () => {
    const ui = read('src/ui/security.tsx') + read('src/ui/account-control.tsx');
    expect(ui).toContain('data-testid="control-destroy"');
    expect(ui).toContain('data-testid="control-abandon"');
    expect(ui).toContain('data-testid="control-transfer"');
    expect(ui).toContain('data-testid="control-rekey"');
    expect(ui).toContain('I UNDERSTAND');
    expect(ui).toContain('canControlOwner');
    expect(ui).toContain('data-testid="control-owner-secret"');
    expect(ui).toContain('data-testid="control-owner-save"');
    expect(ui).not.toContain('disabled={!hasOwnerKey}');
    const bg = read('src/background/index.ts');
    expect(bg).toContain("case 'previewAccountControl'");
    expect(bg).toContain("case 'executeAccountControl'");
    expect(bg).toContain("case 'previewAccountRekey'");
    expect(bg).toContain("case 'executeAccountRekey'");
    expect(bg).toContain('buildHolderAccountUpdate');
    expect(bg).toContain('buildRekeyAccountUpdate');
    expect(bg).toContain('ownerAuthorityCovered');
    expect(bg).toContain('selectOwnerControlPrivs');
    expect(bg).toContain('matchOwnerControlSaveKeys');
    expect(bg).toContain('signControlBytes');
    expect(read('src/lib/account-owner-auth.ts')).toContain('memberApproved');
    expect(bg).not.toContain("if (!acct.hasOwnerKey) throw new Error('本钱包没有该账户的 owner 私钥,无法完成此操作')");
    const create = read('src/ui/create-account.tsx');
    expect(create).toContain('disabled={busy || !pubs || !ownerPwReady}');
    expect(create).toContain('walletPassword: ownerPw');
    expect(create).toContain('requireOwnerKey: true');
    expect(create).toContain('disabled={busy || !ownerPwReady}');
    expect(create).toContain('const ownerPwReady = ownerPw.trim().length > 0');
    expect(create).not.toContain('(walletPassword || wp).trim()');
    expect(create).toContain('必须填写钱包密码以保存 owner 私钥。');
    expect(bg).toContain("if (!walletPassword) throw new Error('创建账户需要输入钱包密码以保存 owner 私钥')");
    expect(bg).toContain("if (requireOwnerKey && !entry.hasOwnerKey) throw new Error('创建账户后未能保存 owner 私钥')");
    expect(bg).toContain('importAccountPassword(name, phrase, walletPassword, true)');
  });
});
