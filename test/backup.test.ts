import { describe, expect, it } from 'vitest';
import { newBackupPhrase, phraseToPassword, isValidPhrase, phrasePublicKeys, quizIndices } from '../src/lib/backup';
import { accountNameError, isCheapName } from '../src/lib/account-name';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString } from '../src/lib/keys';
// bitsharesjs is the reference implementation used by bitshares-ui "password login"
import { PrivateKey } from 'bitsharesjs';

describe('backup phrase', () => {
  it('generates 12 valid BIP39 English words with fresh entropy', () => {
    const a = newBackupPhrase(), b = newBackupPhrase();
    expect(a).toHaveLength(12);
    expect(isValidPhrase(a)).toBe(true);
    expect(a.join(' ')).not.toBe(b.join(' '));
    expect(isValidPhrase(Array(12).fill('abandon'))).toBe(false); // bad checksum
  });
  it('phrase is used as the reference-wallet account password (sha256(name+role+password))', () => {
    const words = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
    const pw = phraseToPassword(words);
    expect(pw).toBe(words.join(' '));
    const pubs = phrasePublicKeys('my-name-1', pw, 'BTS');
    const k = deriveAccountKeys('my-name-1', pw);
    expect(pubs.active).toBe(publicKeyToString(publicKeyFromPrivate(k.active), 'BTS'));
    // independent check with bitsharesjs: PrivateKey.fromSeed(name + role + password)
    for (const role of ['owner', 'active', 'memo'] as const) {
      expect(pubs[role]).toBe(PrivateKey.fromSeed(`my-name-1${role}${pw}`).toPublicKey().toPublicKeyString('BTS'));
    }
  });
  it('normalises case and spacing', () => {
    expect(phraseToPassword([' Legal', 'WINNER '])).toBe('legal winner');
  });
  it('quiz picks distinct sorted indices', () => {
    for (let i = 0; i < 50; i++) {
      const q = quizIndices(12, 3);
      expect(new Set(q).size).toBe(3);
      expect([...q].sort((a, b) => a - b)).toEqual(q);
      expect(q.every((x) => x >= 0 && x < 12)).toBe(true);
    }
  });
});

describe('account names', () => {
  it('follows graphene is_valid_name', () => {
    expect(accountNameError('ab')).toBe('too_short');
    expect(accountNameError('a'.repeat(64))).toBe('too_long');
    expect(accountNameError('1abc')).toBe('start_letter');
    expect(accountNameError('abc-')).toBe('end_alnum');
    expect(accountNameError('ab_c')).toBe('bad_chars');
    expect(accountNameError('abc..def')).toBe('bad_dot');
    expect(accountNameError('Abc')).toBe('start_letter');
    expect(accountNameError('committee-account')).toBeNull();
    expect(accountNameError('my.name-2')).toBeNull();
  });
  it('cheap vs premium names (faucet rule)', () => {
    expect(isCheapName('alice')).toBe(false);
    expect(isCheapName('alice-1')).toBe(true);
    expect(isCheapName('alice2')).toBe(true);
    expect(isCheapName('bcdfg')).toBe(true);
  });
});

import { faucetRegisterUrl, faucetRequestBody } from '../src/lib/faucet';
describe('faucet request', () => {
  it('resolves a base origin or a full accounts path to the same endpoint', () => {
    expect(faucetRegisterUrl('http://example.test')).toBe('http://example.test/api/v1/accounts');
    expect(faucetRegisterUrl('http://example.test/')).toBe('http://example.test/api/v1/accounts');
    expect(faucetRegisterUrl('http://example.test/api/v1/accounts')).toBe('http://example.test/api/v1/accounts');
    expect(faucetRegisterUrl('')).toBe('');
  });
  it('carries account.referrer and only public keys', () => {
    const b = faucetRequestBody('abc-123', { owner: 'BTS1', active: 'BTS2', memo: 'BTS3' });
    expect(b).toEqual({ account: { name: 'abc-123', owner_key: 'BTS1', active_key: 'BTS2', memo_key: 'BTS3', refcode: null, referrer: 'clone' } });
    expect(JSON.stringify(b)).not.toMatch(/wif|priv|WIF|private/i);
  });
});
