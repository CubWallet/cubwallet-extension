import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANAGE_SITE, manageUrl, openManage } from '../src/lib/manage-link';
import { manageHash, parseManageLocation } from '../apps/manage/src/lib/router';
import { FEE, namedOp } from '../apps/manage/src/lib/wallet';
import { coreExchangeFromBtsPer, percentToMillionths, settlementPrice } from '../apps/manage/src/lib/feed';
import { hundredthsToPercent, percentToHundredths } from '../apps/manage/src/lib/fees';
import { pageCount, pageSlice } from '../apps/manage/src/lib/list';
import { findSavedPreimage, listSavedPreimages, savePreimage } from '../apps/manage/src/lib/htlc-store';
import { buildPoolFeeUpdate } from '../apps/manage/src/lib/pool-update';
import { parseSignedAmount } from '../apps/manage/src/lib/signed-amount';
import { ticketTypeId } from '../src/lib/pickers';
import { classifyVesting } from '../src/lib/vesting';
import { assetLabel } from '../apps/manage/src/lib/data';
import { descriptionForSubmit, readableDescription } from '../apps/manage/src/lib/description';
import { creditFee } from '../src/lib/credit';
import { prepareHtlcHash } from '../src/lib/htlc';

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
    delete (globalThis as { browser?: unknown }).browser;
    openManage({ account: 'alice', network: 'mainnet', section: 'pools' });
    expect(open).toHaveBeenCalledWith('https://cubwallet.github.io/manage/#/pools/alice?network=mainnet', '_blank', 'noopener,noreferrer');
    const create = vi.fn();
    (globalThis as { chrome?: { tabs: { create: typeof create } } }).chrome = { tabs: { create } };
    openManage({ account: 'alice', network: 'testnet', section: 'flash' });
    expect(create).toHaveBeenCalledWith({ url: 'https://cubwallet.github.io/manage/#/flash/alice?network=testnet' });
  });

  it('opens the bundled extension manage page and keeps the hash route', () => {
    const create = vi.fn();
    (globalThis as { chrome?: { runtime: { getURL: (p: string) => string }; tabs: { create: typeof create } } }).chrome = {
      runtime: { getURL: (p: string) => `chrome-extension://testid/${p}` },
      tabs: { create },
    };
    openManage({ account: 'alice', network: 'mainnet', section: 'pools', pool: '1.19.1' });
    expect(create).toHaveBeenCalledWith({ url: 'chrome-extension://testid/manage/index.html#/pools/alice?network=mainnet&pool=1.19.1' });
    const ffCreate = vi.fn();
    delete (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { browser?: { runtime: { getURL: (p: string) => string }; tabs: { create: typeof ffCreate } } }).browser = {
      runtime: { getURL: (p: string) => `moz-extension://uuid/${p}` },
      tabs: { create: ffCreate },
    };
    openManage({ account: 'bob', network: 'testnet', section: 'flash' });
    expect(ffCreate).toHaveBeenCalledWith({ url: 'moz-extension://uuid/manage/index.html#/flash/bob?network=testnet' });
  });
});

describe('manage router', () => {
  it('reads account, network and section from the hash', () => {
    expect(parseManageLocation('#/overview/alice', '?network=testnet')).toMatchObject({ section: 'overview', account: 'alice', network: 'testnet' });
    expect(parseManageLocation('#/stablecoin/1.2.9?asset=1.3.15&mode=settle', '')).toMatchObject({ section: 'stablecoin', account: '1.2.9', asset: '1.3.15', mode: 'settle' });
    expect(parseManageLocation('#/credit/alice?network=mainnet', '')).toMatchObject({ section: 'credit', account: 'alice' });
    expect(parseManageLocation('#/governance/alice?mode=vesting', '')).toMatchObject({ section: 'vesting', account: 'alice' });
    expect(parseManageLocation('#/governance/alice?tab=vesting', '')).toMatchObject({ section: 'vesting', account: 'alice' });
    expect(parseManageLocation('#/vesting/alice?network=mainnet', '')).toMatchObject({ section: 'vesting', account: 'alice', network: 'mainnet' });
    expect(manageHash({ section: 'assets', account: 'alice', network: 'mainnet', mode: 'create' })).toBe('#/assets/alice?network=mainnet&mode=create');
    expect(manageHash({ section: 'htlc', account: 'alice', network: 'testnet' })).toBe('#/htlc/alice?network=testnet');
    expect(parseManageLocation('#/withdraw/alice?network=mainnet', '')).toMatchObject({ section: 'withdraw', account: 'alice' });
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

  it('converts a credit fee percent into millionths and computes the one-time fee', () => {
    expect(percentToMillionths('1')).toBe(10000);
    expect(creditFee(1_000_000n, percentToMillionths('1'))).toBe(10_000n);
    expect(namedOp(['credit_offer_create', { fee_rate: percentToMillionths('0.5') }])[1].fee_rate).toBe(5000);
  });

  it('converts pool fee percents into hundredths of a percent', () => {
    expect(percentToHundredths('0.2')).toBe(20);
    expect(percentToHundredths('1')).toBe(100);
    expect(hundredthsToPercent(20)).toBe('0.2');
  });

  it('builds claim-fee, pool-update and vesting-withdraw operations', () => {
    expect(namedOp(['asset_claim_fees', { issuer: '1.2.1', amount_to_claim: { amount: '100', asset_id: '1.3.9' }, extensions: [] }])[0]).toBe('asset_claim_fees');
    expect(namedOp(['liquidity_pool_update', { account: '1.2.1', pool: '1.19.1', taker_fee_percent: 20, withdrawal_fee_percent: 10, extensions: [] }])[0]).toBe('liquidity_pool_update');
    expect(namedOp(['liquidity_pool_delete', { account: '1.2.1', pool: '1.19.1', extensions: [] }])[0]).toBe('liquidity_pool_delete');
    expect(namedOp(['vesting_balance_withdraw', { vesting_balance: '1.13.1', owner: '1.2.1', amount: { amount: '1', asset_id: '1.3.0' } }])[0]).toBe('vesting_balance_withdraw');
    expect(namedOp(['account_upgrade', { fee: FEE, account_to_upgrade: '1.2.1', upgrade_to_lifetime_member: true, extensions: [] }])[0]).toBe('account_upgrade');
  });

  it('pages long lists and keeps HTLC preimages in local storage only', () => {
    expect(pageCount(17)).toBe(3);
    expect(pageSlice(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], 1)).toEqual(['i']);
    const store = new Map<string, string>();
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, v); },
      removeItem: (k) => { store.delete(k); },
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    };
    const parts = prepareHtlcHash({ algo: 'sha256', preimage: new Uint8Array(32).fill(7) });
    savePreimage('mainnet', '1.2.9', { hash: parts.preimageHash[1], preimage: parts.preimageHex!, algo: 'sha256', size: 32, savedAt: 'now' });
    expect(findSavedPreimage('mainnet', '1.2.9', parts.preimageHash[1])?.preimage).toBe(parts.preimageHex);
    expect([...store.keys()][0]).toContain('cubwallet-manage-htlc:mainnet:1.2.9');
    Object.defineProperty(globalThis.localStorage, 'length', { configurable: true, get: () => store.size });
    globalThis.localStorage.key = (i: number) => [...store.keys()][i] ?? null;
    expect(listSavedPreimages('mainnet')[0]?.preimage).toBe(parts.preimageHex);
  });

  it('maps chain ticket type names and builds a pool fee update with only changed fields', () => {
    expect(ticketTypeId('lock_forever')).toBe(4);
    expect(ticketTypeId('lock_180_days')).toBe(1);
    expect(ticketTypeId(1)).toBe(1);
    expect(classifyVesting([2, {}], undefined, 'market_fee_sharing')).toBe('market_fee_sharing');
    expect(() => buildPoolFeeUpdate({ currentTaker: 10, currentWithdrawal: 50, takerText: '0.1', withdrawalText: '0.5' })).toThrow(/没有要修改的费率/);
    expect(buildPoolFeeUpdate({ currentTaker: 10, currentWithdrawal: 50, takerText: '0.2', withdrawalText: '0' })).toEqual({ taker_fee_percent: 20, withdrawal_fee_percent: 0 });
    expect(() => buildPoolFeeUpdate({ currentTaker: 10, currentWithdrawal: 50, takerText: '0.2', withdrawalText: '0.5' })).toThrow(/撤资手续费改为 0/);
    expect(parseSignedAmount('-1.5', 5)).toBe(-150000n);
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
    expect(readableDescription('{"main":"","market":""}')).toBe('');
  });
});

describe('extension manage entries', () => {
  it('adds a Manage button next to swap, send and receive', () => {
    expect(home).toContain('testid="act-manage"');
    expect(home).toContain("openManage({ account: account.name, network: state.network, section: 'overview' })");
  });

  it('sends remaining DeFi entries and permission settings to the manage site', () => {
    expect(defi).toContain('data-testid="defi-open-manage"');
    expect(defi).toContain("section: 'stablecoin'");
    expect(defi).toContain("section: 'pools'");
    expect(defi).toContain("section: 'flash'");
    expect(defi).toContain("section: 'permissions'");
    expect(defi).toContain("section: 'credit'");
    expect(defi).toContain("section: 'htlc'");
    expect(defi).toContain("section: 'proposals'");
    expect(defi).toContain("section: 'governance'");
    expect(defi).toContain("mode: 'tickets'");
    expect(defi).toContain("section: 'vesting'");
    expect(defi).toContain("section: 'overview', mode: 'ltm'");
    expect(defi).not.toContain("section: 'permissions', mode: 'ltm'");
    expect(defi).not.toContain("mode: 'vesting'");
    expect(defi).not.toContain("onClick={() => open('credit')}");
    expect(defi).toContain('function LockForm');
    expect(defi).toContain('CreditScreen');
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
  delete (globalThis as { browser?: unknown }).browser;
});
