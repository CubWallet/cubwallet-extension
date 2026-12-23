import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANAGE_SITE, manageUrl, openManage } from '../src/lib/manage-link';
import { manageHash, parseManageLocation } from '../apps/manage/src/lib/router';
import { namedOp } from '../apps/manage/src/lib/wallet';

const home = readFileSync(join(__dirname, '../src/ui/home.tsx'), 'utf8');
const defi = readFileSync(join(__dirname, '../src/ui/defi.tsx'), 'utf8');
const asset = readFileSync(join(__dirname, '../src/ui/asset-detail.tsx'), 'utf8');
const settings = readFileSync(join(__dirname, '../src/ui/settings.tsx'), 'utf8');

describe('manage site links', () => {
  it('builds overview, section and network links without hard-coding asset ids', () => {
    expect(MANAGE_SITE).toBe('https://cubwallet.github.io/manage/');
    expect(manageUrl({ account: 'alice', network: 'mainnet' })).toBe('https://cubwallet.github.io/manage/#/overview/alice?network=mainnet');
    expect(manageUrl({ account: 'bob', network: 'testnet', section: 'stablecoin', asset: '1.3.15', mode: 'settle' }))
      .toBe('https://cubwallet.github.io/manage/#/stablecoin/bob?network=testnet&asset=1.3.15&mode=settle');
    expect(manageUrl({ network: 'testnet', section: 'permissions' })).toContain('network=testnet');
    expect(manageUrl({ account: 'alice', network: 'mainnet' })).not.toContain('1.3.121');
  });

  it('opens the manage site in a new tab', () => {
    const open = vi.fn();
    (globalThis as { window?: { open: typeof open } }).window = { open };
    delete (globalThis as { chrome?: unknown }).chrome;
    openManage({ account: 'alice', network: 'mainnet', section: 'pools' });
    expect(open).toHaveBeenCalledWith('https://cubwallet.github.io/manage/#/pools/alice?network=mainnet', '_blank', 'noopener,noreferrer');
    const create = vi.fn();
    (globalThis as { chrome?: { tabs: { create: typeof create } } }).chrome = { tabs: { create } };
    openManage({ account: 'alice', network: 'testnet', section: 'flash' });
    expect(create).toHaveBeenCalledWith({ url: 'https://cubwallet.github.io/manage/#/flash/alice?network=testnet' });
  });
});

describe('manage router', () => {
  it('reads account, network and section from the hash', () => {
    expect(parseManageLocation('#/overview/alice', '?network=testnet')).toMatchObject({ section: 'overview', account: 'alice', network: 'testnet' });
    expect(parseManageLocation('#/stablecoin/1.2.9?asset=1.3.15&mode=settle', '')).toMatchObject({ section: 'stablecoin', account: '1.2.9', asset: '1.3.15', mode: 'settle' });
    expect(manageHash({ section: 'assets', account: 'alice', network: 'mainnet', mode: 'create' })).toBe('#/assets/alice?network=mainnet&mode=create');
  });
});

describe('manage operations', () => {
  it('converts numeric operations to names for the wallet provider', () => {
    expect(namedOp([0, { from: '1.2.1' }])[0]).toBe('transfer');
  });
});

describe('extension manage entries', () => {
  it('adds a Manage button next to swap, send and receive', () => {
    expect(home).toContain('testid="act-manage"');
    expect(home).toContain("openManage({ account: account.name, network: state.network, section: 'overview' })");
  });

  it('sends first-version DeFi entries and permission settings to the manage site', () => {
    expect(defi).toContain('data-testid="defi-open-manage"');
    expect(defi).toContain("section: 'stablecoin'");
    expect(defi).toContain("section: 'pools'");
    expect(defi).toContain("section: 'flash'");
    expect(defi).toContain("section: 'permissions'");
    expect(defi).toContain("onClick={() => open('credit')}");
    expect(asset).toContain("section: 'assets'");
    expect(asset).toContain("mode: 'settle'");
    expect(settings).toContain("section: 'permissions'");
    expect(settings).not.toContain("nav.go('settings', 'permissions')");
  });
});

afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
});
