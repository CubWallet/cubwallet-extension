import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const CREATE_UI = [
  'src/ui/hd-account.tsx',
  'src/ui/create-account.tsx',
  'src/ui/onboarding.tsx',
  'src/ui/accounts.tsx',
  'src/ui/help.tsx',
];

describe('create account uses only the existing create-account flow', () => {
  it('does not offer register later or ask someone else to register', () => {
    for (const f of CREATE_UI) {
      const src = read(f);
      expect(src, f).not.toContain('稍后注册');
      expect(src, f).not.toContain('请他人注册');
      expect(src, f).not.toContain('稍后再说');
      expect(src, f).not.toContain('register later');
      expect(src, f).not.toContain('Ask someone else');
      expect(src, f).not.toContain('Do it later');
    }
    const hd = read('src/ui/hd-account.tsx');
    const legacy = read('src/ui/create-account.tsx');
    expect(hd).not.toContain('hd-register-manual');
    expect(hd).not.toContain('hd-register-check');
    expect(hd).not.toContain('hd-register-later');
    expect(hd).not.toContain('hd-register-keys');
    expect(legacy).not.toContain('ob-register-manual');
    expect(legacy).not.toContain('ob-register-check');
    expect(legacy).not.toContain('ob-register-later');
    expect(legacy).not.toContain('ob-register-keys');
    expect(hd).toContain('hd-register-submit');
    expect(hd).toContain("type: 'registerHdAccount'");
    expect(hd).toContain('<ErrorBox error={error} />');
    expect(hd).toContain('onBack');
    expect(legacy).toContain('ob-register-faucet');
    expect(legacy).toContain("type: 'registerAccount'");
    expect(legacy).toContain('<ErrorBox error={error} />');
    expect(legacy).toContain('onBack={() => setStep(\'quiz\')}');
  });

  it('drops pending-registration copy and keeps restore imports', () => {
    const onboarding = read('src/ui/onboarding.tsx');
    const accounts = read('src/ui/accounts.tsx');
    const help = read('src/ui/help.tsx');
    expect(onboarding).not.toContain('pendingName');
    expect(onboarding).not.toContain('ob-done-pending');
    expect(onboarding).not.toContain('尚未注册');
    expect(accounts).not.toContain('尚未注册');
    expect(accounts).not.toContain('add-pending');
    expect(help).toContain('现有创建账户流程');
    expect(help).not.toContain('请他人注册');
    expect(help).not.toContain('稍后注册');
    const bg = read('src/background/index.ts');
    expect(bg).toContain('async function importHdAccount');
    expect(bg).toContain("case 'importHdAccount'");
    expect(bg).toContain("case 'importAccountPassword'");
    expect(read('src/ui/import-account.tsx')).toContain("type: 'importAccountPassword'");
    expect(read('src/ui/seed-import.tsx')).toContain("type: 'importSeedMnemonic'");
  });
});
