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
    const dapp = bg.slice(bg.indexOf('async function handleDapp('));
    expect(dapp).not.toMatch(/discoverSeedAccounts|hideHdAccount|importSeedMnemonic|seedId|accountIndex/);
  });
});
