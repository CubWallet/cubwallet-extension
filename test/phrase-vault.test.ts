import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createVault, unlockVault, decryptVault, DEFAULT_ITERATIONS } from '../src/lib/vault';
import { newBackupPhrase, phraseToPassword } from '../src/lib/backup';
import {
  normalizeBackupPhrase, createPhraseRecord, unlockPhraseRecord, writePhraseRecord, readPhraseRecord,
  rekeyPhraseRecord, upsertPhrase, phraseFor, hasPhraseIn, removePhraseFromData,
} from '../src/lib/phrase-vault';
import { saltsDiffer } from '../src/lib/owner-vault';

const PHRASE = phraseToPassword(newBackupPhrase());
const mainData = { accounts: [{ id: '1.2.7', name: 'new-acct-1', chainId: 'cid', keys: [{ role: 'active' as const, priv: 'dd'.repeat(32), pub: 'PUB-a' }] }] };

describe('backup phrase vault', () => {
  it('accepts only canonical 12-word BIP39 phrases', () => {
    expect(normalizeBackupPhrase(PHRASE)).toBe(PHRASE);
    expect(normalizeBackupPhrase(PHRASE.toUpperCase())).toBeNull(); // keys derive from the exact string
    expect(normalizeBackupPhrase('correct horse battery staple')).toBeNull();
    expect(normalizeBackupPhrase('abandon '.repeat(11) + 'zoo')).toBeNull(); // bad checksum
    expect(normalizeBackupPhrase('my old bitshares-ui password P5K...')).toBeNull();
  });

  it('is encrypted at rest with its own salt and 600k+ KDF', async () => {
    const rec = await createPhraseRecord('wallet-pass-1', upsertPhrase({ phrases: [] }, { id: '1.2.7', name: 'new-acct-1', chainId: 'cid', phrase: PHRASE }));
    const raw = JSON.stringify(rec);
    expect(Buffer.from(rec.blob.ciphertext, 'base64').toString('latin1')).not.toContain(PHRASE.split(' ')[0]! + ' ' + PHRASE.split(' ')[1]!);
    expect(raw).not.toContain(PHRASE);
    expect(rec.blob.kdf.iterations).toBeGreaterThanOrEqual(DEFAULT_ITERATIONS);
    expect(rec.index).toEqual([{ id: '1.2.7', chainId: 'cid' }]);
    const back = await unlockPhraseRecord('wallet-pass-1', rec);
    expect(phraseFor(back, '1.2.7', 'cid')).toBe(PHRASE);
    await expect(unlockPhraseRecord('wrong-pass', rec)).rejects.toThrow('密码错误');
  });

  it('is not part of the main vault that unlock decrypts', async () => {
    const pw = 'wallet-pass-1';
    const { blob: mainBlob, key } = await createVault(pw, mainData);
    const rec = await createPhraseRecord(pw, { phrases: [{ id: '1.2.7', name: 'new-acct-1', chainId: 'cid', phrase: PHRASE }] });
    expect(saltsDiffer(mainBlob, rec.blob)).toBe(true);
    // what a normal unlock yields contains keys only
    const unlocked = await unlockVault(pw, mainBlob);
    expect(JSON.stringify(unlocked.data)).not.toContain(PHRASE);
    // the session (main vault) key cannot open the phrase blob
    await expect(decryptVault(rec.blob, key)).rejects.toThrow();
  });

  it('reports no phrase for older accounts', async () => {
    const rec = await createPhraseRecord('pw-12345678', { phrases: [{ id: '1.2.7', name: 'new-acct-1', chainId: 'cid', phrase: PHRASE }] });
    expect(hasPhraseIn(rec.index, '1.2.99', 'cid')).toBe(false);
    expect(hasPhraseIn(rec.index, '1.2.7', 'other-chain')).toBe(false);
    expect(hasPhraseIn(undefined, '1.2.7', 'cid')).toBe(false); // wallet with no phrase blob at all
    const data = await unlockPhraseRecord('pw-12345678', rec);
    expect(phraseFor(data, '1.2.99', 'cid')).toBeNull();
  });

  it('password change re-encrypts so the new password reveals it and the old one does not', async () => {
    const rec = await createPhraseRecord('old-password', { phrases: [{ id: '1.2.7', name: 'new-acct-1', chainId: 'cid', phrase: PHRASE }] });
    const next = await rekeyPhraseRecord('old-password', 'new-password', rec);
    expect(next).not.toBeNull();
    expect(next!.blob.kdf.salt).not.toBe(rec.blob.kdf.salt);
    expect(phraseFor(await unlockPhraseRecord('new-password', next!), '1.2.7', 'cid')).toBe(PHRASE);
    await expect(unlockPhraseRecord('old-password', next!)).rejects.toThrow('密码错误');
    await expect(rekeyPhraseRecord('wrong', 'new-password', rec)).rejects.toThrow('密码错误');
  });

  it('write verifies the password, upserts, and removed accounts are pruned on the next write', async () => {
    const PHRASE2 = phraseToPassword(newBackupPhrase());
    let rec = await createPhraseRecord('pw-12345678', { phrases: [{ id: '1.2.7', name: 'a', chainId: 'cid', phrase: PHRASE }] });
    await expect(writePhraseRecord('wrong', rec, { phrases: [] })).rejects.toThrow('密码错误');
    let data = upsertPhrase(await readPhraseRecord('pw-12345678', rec), { id: '1.2.8', name: 'b', chainId: 'cid', phrase: PHRASE2 });
    rec = await writePhraseRecord('pw-12345678', rec, data);
    expect(rec.index).toHaveLength(2);
    // removeAccount drops the index entry without the password ...
    rec = { ...rec, index: rec.index.filter((x) => x.id !== '1.2.7') };
    data = await readPhraseRecord('pw-12345678', rec);
    expect(phraseFor(data, '1.2.7', 'cid')).toBeNull();
    // ... and the ciphertext entry is gone after the next re-encryption
    rec = await writePhraseRecord('pw-12345678', rec, data);
    expect(phraseFor(await unlockPhraseRecord('pw-12345678', rec), '1.2.7', 'cid')).toBeNull();
    expect(phraseFor(await unlockPhraseRecord('pw-12345678', rec), '1.2.8', 'cid')).toBe(PHRASE2);
    expect(removePhraseFromData(data, '1.2.8', 'cid').phrases).toHaveLength(0);
  });

  it('is never reachable from dApps or the inpage script, and is never logged', () => {
    const bg = readFileSync(join(__dirname, '../src/background/index.ts'), 'utf8');
    const dapp = bg.slice(bg.indexOf('async function handleDapp('));
    expect(dapp).not.toMatch(/revealBackupPhrase|PhraseVault|phraseFor/);
    for (const f of ['../src/content/inpage.ts', '../src/content/contentscript.ts']) {
      expect(readFileSync(join(__dirname, f), 'utf8')).not.toMatch(/revealBackupPhrase|phraseVault/i);
    }
    const src = readFileSync(join(__dirname, '../src/lib/phrase-vault.ts'), 'utf8');
    expect(src).not.toMatch(/console\./);
    const fnStart = bg.indexOf('async function persistBackupPhrase(');
    expect(bg.slice(fnStart, bg.indexOf('\n}\n', fnStart))).not.toMatch(/console\./);
    // UI messages from content scripts are rejected before handleUi
    expect(bg).toMatch(/if \(!isExtensionPage\(sender\)\)/);
  });
});

describe('DeFi menu and help page', () => {
  const defi = readFileSync(join(__dirname, '../src/ui/defi.tsx'), 'utf8');
  it('groups DeFi features and drops operation-name prefixes', () => {
    const menu = defi.slice(defi.indexOf('data-testid="defi"'), defi.indexOf("export { ConfirmOps"));
    for (const g of ['defi-group-trade', 'defi-group-gov', 'defi-group-advanced']) expect(menu).toContain(g);
    for (const id of ['smartcoin', 'pool', 'lock', 'voting', 'witness', 'proposals', 'security', 'ltm', 'flash']) expect(menu).toContain(`data-testid="defi-${id}"`);
    expect(menu).not.toContain('data-testid="defi-orders"');
    expect(menu).not.toMatch(/ticket_create|ticket_update|account_upgrade|witness_create|witness_update/);
  });
  it('help page exists and is routed from settings and the drawer', () => {
    expect(readFileSync(join(__dirname, '../src/ui/help.tsx'), 'utf8')).toContain('help-backup');
    expect(readFileSync(join(__dirname, '../src/ui/popup.tsx'), 'utf8')).toContain("case 'help'");
    expect(readFileSync(join(__dirname, '../src/ui/settings.tsx'), 'utf8')).toContain('settings-help');
    const home = readFileSync(join(__dirname, '../src/ui/home.tsx'), 'utf8');
    expect(home).toContain('menu-help');
    expect(home).toContain('github.com/CubWallet/cubwallet-extension/issues');
  });
});
