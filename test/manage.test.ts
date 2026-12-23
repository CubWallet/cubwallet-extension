import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANAGE_SITE, manageUrl, openManage } from '../src/lib/manage-link';
import { manageHash, parseManageLocation } from '../apps/manage/src/lib/router';
import { namedOp } from '../apps/manage/src/lib/wallet';
import { coreExchangeFromBtsPer, percentToMillionths, settlementPrice } from '../apps/manage/src/lib/feed';
import { assetLabel } from '../apps/manage/src/lib/data';
import { descriptionForSubmit, readableDescription } from '../apps/manage/src/lib/description';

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

  it('prices a feed with the backing asset precision and a separate core rate', () => {
    const settlement = settlementPrice('1.3.113', 4, '1.3.0', 5, '0.5');
    expect(settlement.base).toEqual({ amount: '10000', asset_id: '1.3.113' });
    expect(settlement.quote).toEqual({ amount: '50000', asset_id: '1.3.0' });
    const cny = settlementPrice('1.3.113', 4, '1.3.121', 4, '7.2');
    expect(cny.quote).toEqual({ amount: '72000', asset_id: '1.3.121' });
    const core = coreExchangeFromBtsPer('1.3.121', 4, 2);
    expect(core.base.asset_id).toBe('1.3.121');
    expect(core.quote.asset_id).toBe('1.3.0');
    expect(core.quote.amount).toBe('200000');
    expect(core).not.toEqual(cny);
  });

  it('converts a flash-loan fee percent into millionths', () => {
    expect(percentToMillionths('1')).toBe(10000);
    expect(percentToMillionths('0.01')).toBe(100);
  });

  it('shows the asset id when a symbol is missing', () => {
    expect(assetLabel('SEK', '1.3.111')).toBe('SEK');
    expect(assetLabel('', '1.3.111')).toBe('1.3.111');
    expect(assetLabel(undefined, '1.3.111')).toBe('1.3.111');
  });

  it('shows JSON asset descriptions as readable text and preserves untouched chain JSON', () => {
    const raw = '{"main":"1 Chinese Yuan, 1元人民币","short_name":"Yuan","market":"BTS"}';
    expect(readableDescription(raw)).toBe('1 Chinese Yuan, 1元人民币');
    expect(descriptionForSubmit(raw, '1 Chinese Yuan, 1元人民币', '1 Chinese Yuan, 1元人民币')).toBe(raw);
    expect(JSON.parse(descriptionForSubmit(raw, '人民币', '1 Chinese Yuan, 1元人民币'))).toEqual({
      main: '人民币', short_name: 'Yuan', market: 'BTS',
    });
    expect(readableDescription('1 Swedish krona')).toBe('1 Swedish krona');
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

  it('opens the in-wallet rekey screen without accepting secrets from the page', () => {
    const bg = readFileSync(join(__dirname, '../src/background/index.ts'), 'utf8');
    const page = readFileSync(join(__dirname, '../apps/manage/src/pages/Permissions.tsx'), 'utf8');
    expect(bg).toContain("'bts_openAccountRekey'");
    expect(bg).toContain("#/settings/rekey");
    expect(page).toContain("bts_openAccountRekey");
    expect(page).not.toContain('rekey-owner');
    expect(page).not.toContain('ownerPub');
  });
});

afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
});
