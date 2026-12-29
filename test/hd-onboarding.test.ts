import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hdBitsharesKeysAt } from '../src/lib/brain-key';
import { privateKeyToWif, publicKeyFromPrivate, publicKeyToString } from '../src/lib/keys';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const MNEMONIC_A = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('new wallet seed backup and account #0', () => {
  it('generates and derives the seed only in the service worker', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain('async function prepareWalletSeed');
    expect(bg).toContain('generateMnemonic');
    expect(bg).toContain('hdBitsharesKeysAt');
    expect(bg).toContain("case 'prepareWalletSeed'");
    expect(bg).toContain("case 'previewHdKeys'");
    expect(bg).toContain("case 'registerHdAccount'");
    expect(bg).toContain('submitNewAccountRegistration');
    const uiFiles = [
      'src/ui/onboarding.tsx', 'src/ui/seed-backup.tsx', 'src/ui/hd-account.tsx', 'src/ui/create-account.tsx', 'src/ui/accounts.tsx',
    ];
    for (const f of uiFiles) {
      const src = read(f);
      expect(src, f).not.toMatch(/hdBitsharesKeysAt|mnemonicToSeed|HDKey|generateMnemonic|seed-vault/);
    }
    expect(read('src/ui/onboarding.tsx')).toContain("type: 'prepareWalletSeed'");
    expect(read('src/ui/onboarding.tsx')).toContain('SeedBackupStep');
    expect(read('src/ui/onboarding.tsx')).toContain('SeedQuizStep');
    expect(read('src/ui/onboarding.tsx')).toContain('HdCreateAccountFlow');
    expect(read('src/ui/seed-backup.tsx')).toContain('备份种子助记词');
    expect(read('src/ui/seed-backup.tsx')).toContain('我已抄写在纸上');
    expect(read('src/ui/onboarding.tsx')).toContain('高级选项:使用 24 个词');
    expect(read('src/ui/onboarding.tsx')).toContain('改用每个账户一份 12 词备份短语');
    expect(read('src/ui/hd-account.tsx')).toContain("type: 'previewHdKeys'");
    expect(read('src/ui/hd-account.tsx')).toContain("type: 'registerHdAccount'");
    expect(read('src/ui/hd-account.tsx')).not.toMatch(/水龙头|faucet|referrer/i);
    expect(read('src/ui/hd-account.tsx')).not.toMatch(/稍后注册|请他人注册|稍后再说/);
  });

  it('account #0 public keys match the approved SLIP-0048 vectors', async () => {
    const keys = await hdBitsharesKeysAt(MNEMONIC_A, 0);
    try {
      expect(publicKeyToString(publicKeyFromPrivate(keys.owner), 'BTS')).toBe('BTS7TP8oMkfCuzQWGTfYvBvkQ2nqYj69yRxsg4RQxtsthtTKZHnXT');
      expect(publicKeyToString(publicKeyFromPrivate(keys.active), 'BTS')).toBe('BTS67wpK2gvNUHF5i666DGTJt8QqoHLW77oZqD1BycnmUQmyHaF3V');
      expect(publicKeyToString(publicKeyFromPrivate(keys.memo), 'BTS')).toBe('BTS66C4LV27XHnxYc9u6Tt6mfTbidkHr3NX2X3tT3J3Tcca17K43t');
      expect(privateKeyToWif(keys.owner)).toBe('5K5EMMtfLDxxHAHGDDFpsZ5esF5BUW3gHaddhwk1WTWL1QqPkFs');
    } finally {
      keys.owner.fill(0); keys.active.fill(0); keys.memo.fill(0);
    }
  });

  it('keeps the old per-account phrase create as a secondary path', () => {
    expect(read('src/ui/create-account.tsx')).toContain('newBackupPhrase');
    expect(read('src/ui/create-account.tsx')).toContain("type: 'registerAccount'");
    expect(read('src/ui/accounts.tsx')).toContain('CreateAccountFlow');
  });
});
