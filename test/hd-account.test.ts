import { describe, expect, it } from 'vitest';
import { key } from 'bitsharesjs';
import { mnemonicToSeedSync } from '@scure/bip39';
import {
  BTS_HD_PATHS, btsHdPath, hdBitsharesKeys, hdBitsharesKeysAt, hdSeedFingerprint, legacyBrainKey, normalizeBrainKey,
} from '../src/lib/brain-key';
import { privateKeyToWif, publicKeyFromPrivate, publicKeyToString } from '../src/lib/keys';

const MNEMONIC_A = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MNEMONIC_B = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

/** Vectors from the approved HD plan. Index 0 matches the existing brain-key tests. */
const VECTORS_A = [
  {
    accountIndex: 0,
    owner: { path: "m/48'/1'/0'/0'/0'", wif: '5K5EMMtfLDxxHAHGDDFpsZ5esF5BUW3gHaddhwk1WTWL1QqPkFs', pub: 'BTS7TP8oMkfCuzQWGTfYvBvkQ2nqYj69yRxsg4RQxtsthtTKZHnXT' },
    active: { path: "m/48'/1'/1'/0'/0'", wif: '5Kdm7iqahsXseKadGKegQWJnufiELCT1ak81JBnJFW1tH4Tcyhs', pub: 'BTS67wpK2gvNUHF5i666DGTJt8QqoHLW77oZqD1BycnmUQmyHaF3V' },
    memo: { path: "m/48'/1'/3'/0'/0'", wif: '5JY7u9WGpv8pfBfPdBhipFZWwr8i6gtmbx2d5yyeaoCJjBbVGbW', pub: 'BTS66C4LV27XHnxYc9u6Tt6mfTbidkHr3NX2X3tT3J3Tcca17K43t' },
  },
  {
    accountIndex: 1,
    owner: { path: "m/48'/1'/0'/1'/0'", wif: '5HrziJs3qYWLgy577L8wNJyBVhMZPKSwYaZpycTRVHge8qG5zBT', pub: 'BTS7v48M7TfZbWoeAPBkGEMija7XtADHGtieyAhurz6oQZotN2nZd' },
    active: { path: "m/48'/1'/1'/1'/0'", wif: '5KkwxkFPzqqTLPBkS5zC2wVq2bu4VjseotHCsWodmMx6eLS4z9g', pub: 'BTS6KR5dFYLe2piUk1kCfvRLrtFVHNzJVif2Gc5sHvGchowfLpAj9' },
    memo: { path: "m/48'/1'/3'/1'/0'", wif: '5JT537TqiigxdZkZYXezC5DcomGvSpcdyuHoy6AaBGk49fMs2J6', pub: 'BTS8GyinnZ5GUuQzmomstncL2srFJvjANbP9qfhetw9HFMSdZhNkU' },
  },
  {
    accountIndex: 2,
    owner: { path: "m/48'/1'/0'/2'/0'", wif: '5K6BCAQp6CsND329XzNVpx4ryki8Eptcim4ZCZEmFi9ti26YJKC', pub: 'BTS75iWDpgZfcwdu6jo48FHwD4Ndm6up2aCy8rRX7uLofLvpr6caP' },
    active: { path: "m/48'/1'/1'/2'/0'", wif: '5JD4y1DgoeSckkmDojb8ePyMnraYHjRqutYddqMfnCTfLHuz62T', pub: 'BTS68uTwdenohMFu1uwXCdxLYyiQi5ynzAyDtMWk3rEToeAVpEqxt' },
    memo: { path: "m/48'/1'/3'/2'/0'", wif: '5JXijeqVcBqgLSEhUqDVsrURXrZk2cAHrAXh7fPxAHis7bxreoS', pub: 'BTS8CLp2zg4bSG6qy4fTjZk6AEZb7pQG7D7Wh42eG4kNAcnwGqrmv' },
  },
  {
    accountIndex: 3,
    owner: { path: "m/48'/1'/0'/3'/0'", wif: '5KhsuHXvfQE8moYkMY2vXR65nHk9DKX62VhzAASAyn1Nq8zoJV2', pub: 'BTS7iLHWwi1GFcn3ydvkXp5Tcwa6E2WXAioUMAdwM9hDXYgc688oP' },
    active: { path: "m/48'/1'/1'/3'/0'", wif: '5J8B1kWcbL2m5byDKELAfPuhdHGaeHUAEjPg8RZuijdoeXuneLY', pub: 'BTS7TPZ2UekaWtZHDHPimqa5FRRNJG9urxhKdCKFvnFn9biGH3jt7' },
    memo: { path: "m/48'/1'/3'/3'/0'", wif: '5J5mRvPcRN2K9DitWpqb4LN1gQCfpw9WC1bgwh1BiVWaEdG1s4Y', pub: 'BTS7LTGYsobt8JQQJypAzBeUGD6WtibX3suLadUUrzUQLt2Lpcfd1' },
  },
] as const;

const KEY_INDEX_1_A = {
  owner: { path: "m/48'/1'/0'/0'/1'", wif: '5KTY3ruEzKPeZcAryY25vudwehYLm8EAJ25AVaHhRFoAixBhUKG' },
  active: { path: "m/48'/1'/1'/0'/1'", wif: '5K4uESpRpXGi6CWuTSAf3qR8czhtTsmijZQJzLd3vEzbPJeAWgK' },
  memo: { path: "m/48'/1'/3'/0'/1'", wif: '5JEUuQbCBsi8983gRDFb7CdCJPxSZwHo5zVCdeAx2owQ7tT5Mxx' },
} as const;

const VECTORS_B = [
  { accountIndex: 0, owner: '5Kc7TVbiHPZLzqA46mpvGkZRWr4fMo6HPfZpnbR417qXh5eKmX9', active: '5JZtd5AYjW8EvGvfoUXG1BYkUQrTpmuPZ5wNXd8JTbF2Dj2pTQu', memo: '5K6bxzC83iox1HKG95DMUmrYDY66G8HhSgtZqwb8fYCE9oY6TVf' },
  { accountIndex: 1, owner: '5K4ooVto4qNK6KF83brmAsoaLMFCsQnzhGdUYcBMckZj8BvaKrs', active: '5KWaoCYWd4VEAiecPYVaXaXe44gSJwd5W2HATg1EBi5Kvr2AxLS', memo: '5JZi4zq6gx7NByZcMn6EMCiYUUAr7frScaf58eQyMoHshGY5PoW' },
  { accountIndex: 2, owner: '5KNBj2HUpf1Nn5bEprWu9ubpUSY51mb9VnJsyqWbfjPaNxQvqbW', active: '5KizSs2XBQPswitto9g1nWYMBWKqgP34hZWKegzQRir88kekpV4', memo: '5J86w4CzbMbpdYzJqetUHHntWK3P4VVYfW7zfcs2LS8ko4Vxw56' },
] as const;

function wipeKeys(k: { owner: Uint8Array; active: Uint8Array; memo: Uint8Array }) {
  k.owner.fill(0);
  k.active.fill(0);
  k.memo.fill(0);
}

describe('SLIP-0048 account-index derivation', () => {
  it('keeps the original account-0 paths', () => {
    expect(BTS_HD_PATHS).toEqual({
      owner: "m/48'/1'/0'/0'/0'",
      active: "m/48'/1'/1'/0'/0'",
      memo: "m/48'/1'/3'/0'/0'",
    });
    expect(btsHdPath('owner', 2, 0)).toBe("m/48'/1'/0'/2'/0'");
    expect(btsHdPath('memo', 0, 1)).toBe("m/48'/1'/3'/0'/1'");
  });

  it('matches the public abandon mnemonic vectors for accounts 0..3', async () => {
    for (const row of VECTORS_A) {
      const keys = await hdBitsharesKeysAt(MNEMONIC_A, row.accountIndex);
      try {
        for (const role of ['owner', 'active', 'memo'] as const) {
          expect(keys.paths[role]).toBe(row[role].path);
          expect(privateKeyToWif(keys[role])).toBe(row[role].wif);
          expect(publicKeyToString(publicKeyFromPrivate(keys[role]), 'BTS')).toBe(row[role].pub);
        }
      } finally {
        wipeKeys(keys);
      }
    }
  });

  it('hdBitsharesKeys stays the account-0 alias', async () => {
    const a = await hdBitsharesKeys(MNEMONIC_A);
    const b = await hdBitsharesKeysAt(MNEMONIC_A, 0);
    try {
      expect(privateKeyToWif(a.owner)).toBe(VECTORS_A[0].owner.wif);
      expect(privateKeyToWif(a.active)).toBe(VECTORS_A[0].active.wif);
      expect(privateKeyToWif(a.memo)).toBe(VECTORS_A[0].memo.wif);
      expect(privateKeyToWif(b.owner)).toBe(privateKeyToWif(a.owner));
    } finally {
      wipeKeys(a);
      wipeKeys(b);
    }
  });

  it('derives key-index 1 on account 0 for rotated-key discovery', async () => {
    const keys = await hdBitsharesKeysAt(MNEMONIC_A, 0, { owner: 1, active: 1, memo: 1 });
    try {
      expect(keys.paths.owner).toBe(KEY_INDEX_1_A.owner.path);
      expect(keys.paths.active).toBe(KEY_INDEX_1_A.active.path);
      expect(keys.paths.memo).toBe(KEY_INDEX_1_A.memo.path);
      expect(privateKeyToWif(keys.owner)).toBe(KEY_INDEX_1_A.owner.wif);
      expect(privateKeyToWif(keys.active)).toBe(KEY_INDEX_1_A.active.wif);
      expect(privateKeyToWif(keys.memo)).toBe(KEY_INDEX_1_A.memo.wif);
    } finally {
      wipeKeys(keys);
    }
  });

  it('matches the public legal-winner mnemonic vectors for accounts 0..2', async () => {
    for (const row of VECTORS_B) {
      const keys = await hdBitsharesKeysAt(MNEMONIC_B, row.accountIndex);
      try {
        expect(privateKeyToWif(keys.owner)).toBe(row.owner);
        expect(privateKeyToWif(keys.active)).toBe(row.active);
        expect(privateKeyToWif(keys.memo)).toBe(row.memo);
      } finally {
        wipeKeys(keys);
      }
    }
  });

  it('rejects an invalid mnemonic and a negative account index', async () => {
    await expect(hdBitsharesKeysAt('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen', 0))
      .rejects.toMatchObject({ message: '助记词无效', en: 'Invalid mnemonic' });
    await expect(hdBitsharesKeysAt(MNEMONIC_A, -1)).rejects.toThrow(/account index/);
  });

  it('keeps brain-key sequence 0 distinct from the HD account-0 owner key', () => {
    const seq0 = privateKeyToWif(legacyBrainKey(normalizeBrainKey(MNEMONIC_A), 0));
    expect(seq0).toBe('5JSAZiWjrUJT2nRD8n1pX4m8L9mfVPeDJ7JqpEGWLoREigvNu92');
    expect(seq0).toBe(key.get_brainPrivateKey(MNEMONIC_A, 0).toWif());
    expect(seq0).not.toBe(VECTORS_A[0].owner.wif);
  });

  it('matches the public seed bytes for both mnemonics', () => {
    expect(Buffer.from(mnemonicToSeedSync(MNEMONIC_A, '')).toString('hex')).toBe('5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4');
    expect(Buffer.from(mnemonicToSeedSync(MNEMONIC_B, '')).toString('hex')).toBe('878386efb78845b3355bd15ea4d39ef97d179cb712b77d5c12b6be415fffeffe5f377ba02bf3f8544ab800b955e51fbff09828f682052a20faa6addbbddfb096');
  });

  it('fingerprint is public hex and does not contain the mnemonic', () => {
    const fp = hdSeedFingerprint(MNEMONIC_A);
    expect(fp).toMatch(/^[0-9a-f]{8}$/);
    expect(fp).not.toContain('abandon');
    expect(hdSeedFingerprint(MNEMONIC_A)).toBe(fp);
    expect(hdSeedFingerprint(MNEMONIC_B)).not.toBe(fp);
  });
});
