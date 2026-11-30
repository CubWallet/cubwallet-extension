import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TRADE_SITE, tradeUrl } from '../src/lib/trade-link';
import { WHITELIST_REMOTE_BASE } from '../src/lib/whitelist';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('v0.17 rebrand: CubWallet · 小熊钱包', () => {
  it('manifest name / title / version; extension key unchanged (same extension id)', () => {
    const m = JSON.parse(read('static/manifest.json'));
    expect(m.name).toBe('CubWallet · 小熊钱包');
    expect(m.short_name).toBe('CubWallet');
    expect(m.action.default_title).toBe('CubWallet');
    expect(m.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(m.key).toMatch(/^MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuKqNqsA9xLZgjkR4/);
  });
  it('new URLs', () => {
    expect(TRADE_SITE).toBe('https://cubwallet.github.io/trade/');
    expect(tradeUrl('DEFI')).toBe('https://cubwallet.github.io/trade/#/token/DEFI');
    expect(WHITELIST_REMOTE_BASE).toBe('https://raw.githubusercontent.com/CubWallet/cubwallet-extension/main/assets/');
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.name).toBe('cubwallet-extension');
    expect(pkg.repository.url).toContain('github.com/CubWallet/cubwallet-extension');
  });
  it('provider keeps window.bitshares + isBtsWallet and adds isCubWallet', () => {
    const src = read('src/content/inpage.ts');
    expect(src).toMatch(/isCubWallet: true/);
    expect(src).toMatch(/isBtsWallet: true/);
    expect(src).toMatch(/window, 'bitshares'|window\.bitshares|'bitshares'/);
  });
  it('no old product name or old repo URL left in shipped UI sources', () => {
    for (const f of ['src/ui/onboarding.tsx', 'src/ui/popup.tsx', 'src/ui/home.tsx', 'src/ui/settings.tsx', 'src/ui/approval.tsx', 'src/ui/asset-detail.tsx',
      'apps/trade/index.html', 'apps/trade/src/components/Header.tsx', 'apps/trade/src/App.tsx', 'examples/dapp-test/index.html']) {
      const s = read(f);
      expect(s, f).not.toMatch(/BTS Wallet|BTS 钱包|BTS Trade|xiao93\/bts-wallet|xiao93\.github\.io/);
    }
  });
});
