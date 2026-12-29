import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nextHdAccountIndex } from '../src/lib/seed-vault';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('next HD account, hide, and seed import', () => {
  it('uses the smallest unused index and skips hidden indexes', () => {
    expect(nextHdAccountIndex({
      seedId: 's', fingerprint: 'abcd1234', wordCount: 12, createdAt: 1,
      accounts: [
        { accountIndex: 0, id: '1.2.1', name: 'a-1', chainId: 'cid', hidden: false },
        { accountIndex: 1, id: '1.2.2', name: 'b-1', chainId: 'cid', hidden: true },
      ],
    })).toBe(2);
  });

  it('wires discovery, continue scan, hide and restore behind wallet UI messages', () => {
    const bg = read('src/background/index.ts');
    for (const name of ['discoverSeedAccounts', 'createNextHdAccount', 'hideHdAccount', 'restoreHdAccount', 'importSeedMnemonic']) {
      expect(bg).toContain(`async function ${name}`);
      expect(bg).toContain(`case '${name}'`);
    }
    expect(bg).toContain('scanHdAccounts');
    expect(read('src/lib/hd-discovery.ts')).toContain('HD_SCAN_GAP = 5');
    expect(read('src/lib/hd-discovery.ts')).toContain('HD_SCAN_CAP = 50');
    expect(read('src/ui/seed-import.tsx')).toContain('继续扫描');
    expect(read('src/ui/account-manage.tsx')).toContain('用种子创建下一个账户');
    expect(read('src/ui/account-manage.tsx')).toContain('导入种子助记词');
    expect(read('src/ui/account-manage.tsx')).not.toContain('detail-copy-id');
    expect(read('src/ui/accounts.tsx')).toContain('HdCreateAccountFlow');
    expect(read('src/ui/onboarding.tsx')).toContain('SeedImportForm');
    const accounts = read('src/ui/accounts.tsx');
    expect(accounts).toContain("type: 'hideHdAccount'");
    expect(accounts).toContain('remove-hd-pw');
    expect(accounts).toContain('之后可以在账户管理页恢复');
    expect(accounts).toContain('创建种子');
    expect(accounts).toContain('导入种子');
    expect(accounts).toContain('已有账户保持原样，不会迁移');
    expect(accounts).not.toContain('可以先导入种子');
    expect(read('src/ui/seed-backup.tsx')).toContain("type: 'prepareWalletSeed'");
    expect(read('src/ui/seed-backup.tsx')).toContain('SeedBackupStep');
    expect(read('src/ui/seed-backup.tsx')).toContain('SeedQuizStep');
    const prepared = bg.slice(bg.indexOf('async function prepareWalletSeed'), bg.indexOf('async function deriveHdPubs'));
    expect(prepared).toContain('createSeedRecord');
    expect(prepared).not.toContain('addAccountToWallet');
    expect(prepared).not.toContain('origin');
    const imported = bg.slice(bg.indexOf('async function importHdAccount'), bg.indexOf('async function submitNewAccountRegistration'));
    expect(imported).toContain('if (!found.owner && !found.active)');
    expect(imported).toContain('hdAccountStatus');
    expect(imported).not.toContain("if (!keys.some((k) => k.role === 'owner'))");
    expect(bg).toContain("if (!entry.hasOwnerKey) throw new Error('创建账户后未能保存 owner 私钥')");
    const checked = bg.slice(bg.indexOf('async function checkHdAccounts'), bg.indexOf('async function listHiddenHdAccounts'));
    expect(checked).toContain('if (matched.active < 0)');
    expect(checked).not.toContain("dropVaultRole(acc.id, net.chainId, 'active');\n      await dropVaultRole(acc.id, net.chainId, 'memo')");
    const dapp = bg.slice(bg.indexOf('async function handleDapp('));
    expect(dapp).not.toMatch(/discoverSeedAccounts|hideHdAccount|importSeedMnemonic|seedId|accountIndex/);
  });
});
