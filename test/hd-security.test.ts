import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { keyRoleLabel } from '../src/lib/key-role';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('seed export, mismatch status, and dApp isolation', () => {
  it('uses 活跃权限已变更 and reuses the account export panel', () => {
    expect(keyRoleLabel('active', 'zh')).toBe('活跃权限');
    const ui = read('src/ui/account-manage.tsx');
    expect(ui).toContain("keyRoleLabel('active', 'zh')}已变更");
    expect(ui).not.toContain('日常权限已变更');
    expect(ui).toContain("type: 'revealSeedMnemonic'");
    expect(ui).toContain("type: 'verifyPassword'");
    expect(ui).toContain('export-ack');
    expect(ui).toContain('ACCOUNT_EXPORT_HIDE_MS');
    expect(ui).toContain('备份所属种子');
    expect(read('src/ui/settings.tsx')).toContain('备份种子助记词');
    expect(read('docs/zh/security.md')).toContain('活跃权限已变更');
    expect(read('docs/en/security.md')).toContain('Active authority changed');
  });

  it('keeps seed messages off the dApp port and out of account refs', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain('function isWalletUiSender');
    expect(bg).toContain('if (!isWalletUiSender(sender))');
    const dapp = bg.slice(bg.indexOf('async function handleDapp('), bg.indexOf('chrome.runtime.onConnect'));
    for (const name of ['revealSeedMnemonic', 'prepareWalletSeed', 'discoverSeedAccounts', 'seedVault', 'accountIndex', 'fingerprint']) {
      expect(dapp).not.toContain(name);
    }
    const refs = bg.slice(bg.indexOf('function dappAccountRefs'), bg.indexOf('function signerHeldPubs'));
    expect(refs).not.toMatch(/origin|seedId|fingerprint|accountIndex/);
    expect(read('src/lib/dapp-accounts.ts')).not.toMatch(/seed|fingerprint|accountIndex/);
    for (const f of ['src/content/inpage.ts', 'src/content/contentscript.ts']) {
      expect(read(f)).not.toMatch(/revealSeedMnemonic|seedVault|prepareWalletSeed/);
    }
    const reveal = bg.slice(bg.indexOf('async function revealSeedMnemonic'), bg.indexOf('async function dropVaultRole'));
    expect(reveal).toContain('withPasswordAttempt');
    expect(reveal).toContain('verifyWalletPassword');
  });
});
