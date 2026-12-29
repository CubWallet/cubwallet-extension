import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createVault, DEFAULT_ITERATIONS } from '../src/lib/vault';
import { saltsDiffer } from '../src/lib/owner-vault';
import {
  createSeedRecord, findSeedByFingerprint, nextHdAccountIndex, normalizeSeedMnemonic,
  rekeySeedRecord, seedFingerprintOf, unlockSeedRecord, upsertSeedAccount, writeSeedRecord,
} from '../src/lib/seed-vault';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MNEMONIC_24 = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art';

describe('seed vault', () => {
  it('accepts canonical 12-word and 24-word BIP39 mnemonics only', () => {
    expect(normalizeSeedMnemonic(`  ${MNEMONIC.toUpperCase()}  `)).toEqual({ mnemonic: MNEMONIC, wordCount: 12 });
    expect(normalizeSeedMnemonic(MNEMONIC_24)?.wordCount).toBe(24);
    expect(normalizeSeedMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon zoo')).toBeNull();
    expect(normalizeSeedMnemonic('legal winner thank year wave sausage worth useful legal winner thank yellow extra')).toBeNull();
    expect(normalizeSeedMnemonic('not a seed')).toBeNull();
  });

  it('encrypts the mnemonic with its own salt and keeps it out of the public index', async () => {
    const fingerprint = seedFingerprintOf(MNEMONIC);
    const rec = await createSeedRecord('wallet-pass-1', {
      seeds: [{ seedId: 'seed-1', mnemonic: MNEMONIC, passphrase: '', wordCount: 12 }],
    }, [{
      seedId: 'seed-1', fingerprint, wordCount: 12, createdAt: 1,
      accounts: [{ accountIndex: 0, id: '1.2.7', name: 'alice-1', chainId: 'cid', hidden: false }],
    }]);
    const raw = JSON.stringify(rec);
    expect(raw).not.toContain(MNEMONIC);
    expect(raw).not.toContain('abandon abandon');
    expect(rec.blob.kdf.iterations).toBeGreaterThanOrEqual(DEFAULT_ITERATIONS);
    expect(rec.index[0]).toMatchObject({ seedId: 'seed-1', fingerprint, wordCount: 12 });
    expect(JSON.stringify(rec.index)).not.toContain('abandon');
    const back = await unlockSeedRecord('wallet-pass-1', rec);
    expect(back.seeds[0]?.mnemonic).toBe(MNEMONIC);
    await expect(unlockSeedRecord('wrong-pass', rec)).rejects.toThrow('密码错误');
  });

  it('is not part of the main vault that unlock decrypts', async () => {
    const { blob: mainBlob } = await createVault('wallet-pass-1', { accounts: [] });
    const rec = await createSeedRecord('wallet-pass-1', {
      seeds: [{ seedId: 'seed-1', mnemonic: MNEMONIC, passphrase: '', wordCount: 12 }],
    }, []);
    expect(saltsDiffer(mainBlob, rec.blob)).toBe(true);
  });

  it('re-encrypts under a new password and rejects the old one', async () => {
    const rec = await createSeedRecord('old-password-1', {
      seeds: [{ seedId: 'seed-1', mnemonic: MNEMONIC, passphrase: '', wordCount: 12 }],
    }, [{ seedId: 'seed-1', fingerprint: seedFingerprintOf(MNEMONIC), wordCount: 12, createdAt: 1, accounts: [] }]);
    const next = await rekeySeedRecord('old-password-1', 'new-password-1', rec);
    expect(next).toBeTruthy();
    await expect(unlockSeedRecord('old-password-1', next!)).rejects.toThrow('密码错误');
    expect((await unlockSeedRecord('new-password-1', next!)).seeds[0]?.mnemonic).toBe(MNEMONIC);
  });

  it('rewrites the blob with the existing salt after a password check', async () => {
    const rec = await createSeedRecord('wallet-pass-1', {
      seeds: [{ seedId: 'seed-1', mnemonic: MNEMONIC, passphrase: '', wordCount: 12 }],
    }, [{ seedId: 'seed-1', fingerprint: seedFingerprintOf(MNEMONIC), wordCount: 12, createdAt: 1, accounts: [] }]);
    const written = await writeSeedRecord('wallet-pass-1', rec, {
      seeds: [
        { seedId: 'seed-1', mnemonic: MNEMONIC, passphrase: '', wordCount: 12 },
        { seedId: 'seed-2', mnemonic: MNEMONIC_24, passphrase: '', wordCount: 24 },
      ],
    }, [
      { seedId: 'seed-1', fingerprint: seedFingerprintOf(MNEMONIC), wordCount: 12, createdAt: 1, accounts: [] },
      { seedId: 'seed-2', fingerprint: seedFingerprintOf(MNEMONIC_24), wordCount: 24, createdAt: 2, accounts: [] },
    ]);
    expect(written.blob.kdf.salt).toBe(rec.blob.kdf.salt);
    expect((await unlockSeedRecord('wallet-pass-1', written)).seeds).toHaveLength(2);
    expect(findSeedByFingerprint(written.index, seedFingerprintOf(MNEMONIC_24))?.wordCount).toBe(24);
  });

  it('reserves hidden indexes when choosing the next account index', () => {
    const entry = {
      seedId: 'seed-1', fingerprint: 'abcd1234', wordCount: 12 as const, createdAt: 1,
      accounts: [
        { accountIndex: 0, id: '1.2.1', name: 'a-1', chainId: 'cid', hidden: false },
        { accountIndex: 1, id: '1.2.2', name: 'b-1', chainId: 'cid', hidden: true },
      ],
    };
    expect(nextHdAccountIndex(entry)).toBe(2);
    expect(nextHdAccountIndex(undefined)).toBe(0);
    const moved = upsertSeedAccount([entry], 'seed-1', { accountIndex: 2, id: '1.2.3', name: 'c-1', chainId: 'cid', hidden: false });
    expect(nextHdAccountIndex(moved[0])).toBe(3);
  });

  it('is never reachable from dApps or content scripts, and changePassword rekeys it', () => {
    const bg = readFileSync(join(__dirname, '../src/background/index.ts'), 'utf8');
    const dapp = bg.slice(bg.indexOf('async function handleDapp('));
    expect(dapp).not.toMatch(/seedVault|revealSeed|hdBitsharesKeysAt|SeedVault/);
    for (const f of ['../src/content/inpage.ts', '../src/content/contentscript.ts']) {
      expect(readFileSync(join(__dirname, f), 'utf8')).not.toMatch(/seedVault|revealSeed/i);
    }
    const change = bg.slice(bg.indexOf('async function changePassword'), bg.indexOf('async function verifyWalletPassword'));
    expect(change).toContain('getSeedVault');
    expect(change).toContain('rekeySeedRecord');
    expect(change).toContain('setSeedVault');
    const src = readFileSync(join(__dirname, '../src/lib/seed-vault.ts'), 'utf8');
    expect(src).not.toMatch(/console\./);
  });
});
