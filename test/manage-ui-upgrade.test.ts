// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyThemePref, parseThemePref, persistThemePref, readThemePref, resolveTheme, THEME_KEY } from '../apps/manage/src/lib/theme';
import {
  defaultNavGroupOpen,
  filterNavItems,
  NAV,
  NAV_GROUPS,
  persistNavGroupOpen,
  persistSideCollapsed,
  readNavGroupOpen,
  readSideCollapsed,
  SIDE_COLLAPSED_KEY,
} from '../apps/manage/src/lib/nav';
import {
  buildPaletteActions,
  isPaletteHotkey,
  looksLikeAccountQuery,
  movePaletteIndex,
  paletteShortcutLabel,
} from '../apps/manage/src/lib/command-palette';
import {
  parseRecentAccounts,
  readRecentAccounts,
  rememberRecentAccount,
  recentAccountsForNetwork,
  SAMPLE_ACCOUNTS,
} from '../apps/manage/src/lib/recent-accounts';
import { txToastPhase } from '../apps/manage/src/lib/toast';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

function memoryStorage(init: Record<string, string> = {}) {
  const store = { ...init };
  return {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    dump: () => store,
  };
}

describe('manage theme prefs', () => {
  it('parses, persists and resolves system / light / dark', () => {
    expect(parseThemePref('dark')).toBe('dark');
    expect(parseThemePref('nope')).toBe('system');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    const storage = memoryStorage();
    persistThemePref('dark', storage);
    expect(storage.dump()[THEME_KEY]).toBe('dark');
    expect(readThemePref(storage)).toBe('dark');
    const root = { dataset: {} as DOMStringMap, style: { colorScheme: '' } as CSSStyleDeclaration };
    expect(applyThemePref('system', root, true)).toBe('dark');
    expect(root.dataset.theme).toBe('system');
    expect(root.dataset.resolvedTheme).toBe('dark');
  });
});

describe('manage sidebar prefs', () => {
  it('places asset issuance in DeFi after flash loans and drops the empty advanced group', () => {
    expect(NAV_GROUPS.map((group) => group.id)).toEqual(['portfolio', 'trade', 'defi', 'account']);
    expect(NAV_GROUPS.some((group) => group.id === 'advanced')).toBe(false);
    expect(NAV.filter((item) => item.group === 'defi').map((item) => item.id)).toEqual(['stablecoin', 'credit', 'flash', 'assets']);
    expect(NAV.find((item) => item.id === 'assets')).toMatchObject({
      zh: '资产发行',
      en: 'Asset issuance',
      icon: 'coins',
      group: 'defi',
    });
    for (const group of NAV_GROUPS) {
      expect(NAV.some((item) => item.group === group.id)).toBe(true);
    }
    const navSrc = read('../apps/manage/src/lib/nav.ts');
    expect(navSrc).not.toContain('资产发行与高级工具');
    expect(navSrc).not.toContain('Issuance and tools');
    const app = read('../apps/manage/src/App.tsx');
    expect(app).toContain('NAV_GROUPS.map');
    expect(app).not.toContain('nav-group-advanced');
  });

  it('defaults remaining groups to expanded and persists collapse state', () => {
    expect(defaultNavGroupOpen()).toEqual({ portfolio: true, trade: true, defi: true, account: true });
    expect(defaultNavGroupOpen()).not.toHaveProperty('advanced');
    const storage = memoryStorage();
    persistSideCollapsed(true, storage);
    expect(storage.dump()[SIDE_COLLAPSED_KEY]).toBe('1');
    expect(readSideCollapsed(storage)).toBe(true);
    persistNavGroupOpen({ ...defaultNavGroupOpen(), defi: false }, storage);
    expect(readNavGroupOpen(storage).defi).toBe(false);
    expect(readNavGroupOpen(memoryStorage({ 'bts-manage-nav-groups': JSON.stringify({ advanced: false, defi: true }) }))).toEqual({
      portfolio: true, trade: true, defi: true, account: true,
    });
  });

  it('filters navigation modules in Chinese and English', () => {
    expect(filterNavItems('流动', true).map((row) => row.id)).toEqual(['pools']);
    expect(filterNavItems('orders', false).map((row) => row.id)).toEqual(['orders']);
    expect(filterNavItems('tx', false).map((row) => row.id)).toEqual([]);
    expect(filterNavItems('资产发行', true).map((row) => row.id)).toEqual(['assets']);
    expect(filterNavItems('issuance', false).map((row) => row.id)).toEqual(['assets']);
    expect(filterNavItems('defi', false).map((row) => row.id)).toEqual(['stablecoin', 'credit', 'flash', 'assets']);
    expect(filterNavItems('', true).map((row) => row.id)).not.toEqual(expect.arrayContaining(['batch-transfer', 'htlc', 'vesting', 'withdraw', 'custom-storage', 'tx-builder']));
    expect(filterNavItems('', true).length).toBeGreaterThan(8);
  });
});

describe('manage command palette', () => {
  it('detects the shortcut, account queries and keyboard movement', () => {
    expect(isPaletteHotkey({ key: 'k', metaKey: true, ctrlKey: false })).toBe(true);
    expect(isPaletteHotkey({ key: 'k', metaKey: false, ctrlKey: true })).toBe(true);
    expect(isPaletteHotkey({ key: 'k', metaKey: false, ctrlKey: false })).toBe(false);
    expect(paletteShortcutLabel('MacIntel')).toBe('⌘K');
    expect(paletteShortcutLabel('Win32')).toBe('Ctrl+K');
    expect(looksLikeAccountQuery('abit')).toBe(true);
    expect(looksLikeAccountQuery('1.2.9')).toBe(true);
    expect(looksLikeAccountQuery('流动池')).toBe(false);
    expect(movePaletteIndex(0, -1, 3)).toBe(2);
    expect(movePaletteIndex(2, 1, 3)).toBe(0);
  });

  it('builds account, page and recent actions', () => {
    const recent = [{ name: 'abit', id: '1.2.3', network: 'mainnet' as const, at: 1 }];
    const empty = buildPaletteActions({ query: '', zh: true, recent });
    expect(empty.some((row) => row.kind === 'nav')).toBe(true);
    expect(empty.some((row) => row.kind === 'recent')).toBe(true);
    const typed = buildPaletteActions({ query: 'abit', zh: true, recent });
    expect(typed[0]).toMatchObject({ kind: 'account', query: 'abit' });
    const pages = buildPaletteActions({ query: '治理', zh: true, recent: [] });
    expect(pages.some((row) => row.kind === 'nav' && row.item.id === 'governance')).toBe(true);
    const issuance = buildPaletteActions({ query: '资产发行', zh: true, recent: [] });
    expect(issuance.some((row) => row.kind === 'nav' && row.item.id === 'assets' && row.item.group === 'defi')).toBe(true);
    const emptyNav = buildPaletteActions({ query: '', zh: true, recent: [] }).filter((row) => row.kind === 'nav');
    expect(emptyNav.map((row) => row.kind === 'nav' ? row.item.group : '')).not.toContain('advanced');
    expect(emptyNav.some((row) => row.kind === 'nav' && row.item.id === 'assets')).toBe(true);
  });
});

describe('manage recent accounts and empty guide', () => {
  it('stores recent accounts per network and keeps public samples', () => {
    expect(SAMPLE_ACCOUNTS[0]?.name).toBe('abit');
    expect(parseRecentAccounts([{ name: 'abit', id: '1.2.3', network: 'mainnet', at: 9 }])).toHaveLength(1);
    const storage = memoryStorage();
    rememberRecentAccount({ name: 'abit', id: '1.2.3', network: 'mainnet' }, storage, 10);
    rememberRecentAccount({ name: 'bob', id: '1.2.4', network: 'testnet' }, storage, 11);
    rememberRecentAccount({ name: 'abit', id: '1.2.3', network: 'mainnet' }, storage, 12);
    const rows = readRecentAccounts(storage);
    expect(rows[0]?.name).toBe('abit');
    expect(recentAccountsForNetwork('mainnet', rows).map((row) => row.name)).toEqual(['abit']);
    expect(recentAccountsForNetwork('testnet', rows).map((row) => row.name)).toEqual(['bob']);
  });
});

describe('manage toast phases', () => {
  it('maps confirm, success and failure without dropping the txid', () => {
    expect(txToastPhase({ pending: true, note: null, error: null })).toBe('confirm');
    expect(txToastPhase({ pending: true, note: 'abc', error: null })).toBe('ok');
    expect(txToastPhase({ pending: false, note: 'abc', error: null })).toBe('ok');
    expect(txToastPhase({ pending: false, note: null, error: 'rejected' })).toBe('error');
    expect(txToastPhase({ pending: false, note: null, error: null })).toBe('idle');
  });
});

describe('manage UI upgrade wiring', () => {
  it('covers the compact top bar, sidebar, theme boot, empty guide and toast host', () => {
    const app = read('../apps/manage/src/App.tsx');
    expect(app).toContain('command-palette-btn');
    expect(app).toContain('<ChainStatus />');
    expect(app).toContain('<PrefsMenu />');
    expect(app).toContain('data-testid="side-toggle"');
    expect(app).toContain('data-testid="mode-badge"');
    expect(app).toContain('<EmptyGuide');
    expect(app).toContain('<ToastHost />');
    expect(app).toContain('connect-wallet');
    const html = read('../apps/manage/index.html');
    expect(html).toContain('theme-boot.js');
    const boot = read('../apps/manage/public/theme-boot.js');
    expect(boot).toContain('bts-manage-theme');
    expect(boot).toContain('data-theme');
    const css = read('../apps/manage/src/styles.css');
    expect(css).toContain('html[data-theme="dark"]');
    expect(css).toContain('html[data-theme="system"]');
    expect(css).toContain('.side-collapsed');
    expect(css).toContain('.toast-host');
    expect(css).toContain('tabular-nums');
    const chain = read('../apps/manage/src/components/ChainStatus.tsx');
    expect(chain).toContain('network-select');
    expect(chain).toContain('head-block-explorer');
    const head = read('../apps/manage/src/lib/head-block.ts');
    expect(head).toContain('explorerBlockUrl');
    const activity = read('../apps/manage/src/lib/activity.ts');
    expect(activity).toContain('https://bitsharescan.github.io/#/block/');
    expect(activity).toContain('network=testnet');
    const prefs = read('../apps/manage/src/components/PrefsMenu.tsx');
    expect(prefs).toContain('theme-select');
    expect(prefs).toContain('copy-readonly-link');
    const empty = read('../apps/manage/src/components/EmptyGuide.tsx');
    expect(empty).toContain('recent-accounts');
    expect(empty).toContain('sample-account');
    const toast = read('../apps/manage/src/components/ToastHost.tsx');
    expect(toast).toContain('toast-copy-txid');
    expect(toast).toContain('等待扩展确认');
    const session = read('../apps/manage/src/lib/session.tsx');
    expect(session).toContain('txError');
    const node = read('../apps/manage/src/components/NodePicker.tsx');
    expect(node).toContain('httpsPageBlocksPlainWs');
    expect(node).toContain('ws://192.168.1.10:8090');
  });
});
