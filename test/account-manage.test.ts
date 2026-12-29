import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { unlockVault, createVault } from '../src/lib/vault';
import { resolveAccountLabel } from '../src/lib/account-label';
import {
  accountKeyRows, accountManageGroupCounts, accountManageGroupId, accountManageTypeLabel, filterManagedAccounts,
  filterManagedAccountsByGroup, groupManagedAccounts, importedKeyRoles, isAccountManageRoute,
  isAccountManageUrl, parseAccountExportArg, selectedAccountAfterRemove, sortManagedAccounts, sumKnownUsd,
} from '../src/lib/account-manage';
import { parseHash } from '../src/ui/route';
import { withPasswordAttempt, notePasswordSuccess } from '../src/background/password-limit';
import type { AccountMeta } from '../src/lib/messages';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

function acct(partial: Partial<AccountMeta> & Pick<AccountMeta, 'id' | 'name'>): AccountMeta {
  return {
    network: 'mainnet',
    watchOnly: false,
    pubs: [],
    ...partial,
  };
}

describe('account management grouping and search', () => {
  const accounts = [
    acct({ id: '1.2.1', name: 'alpha-acct', label: '主力', hasBackupPhrase: true }),
    acct({ id: '1.2.2', name: 'beta-acct', label: 'Account 2' }),
    acct({ id: '1.2.3', name: 'watch-acct', watchOnly: true, label: '观察' }),
  ];

  it('groups by saved phrase, other private keys, and watch-only', () => {
    expect(accountManageGroupId(accounts[0]!)).toBe('phrase');
    expect(accountManageGroupId(accounts[1]!)).toBe('keys');
    expect(accountManageGroupId(accounts[2]!)).toBe('watch');
    expect(groupManagedAccounts(accounts).map((g) => g.id)).toEqual(['phrase', 'keys', 'watch']);
  });

  it('groups seed-derived accounts separately and labels the HD index', () => {
    const hd = acct({
      id: '1.2.9', name: 'seed-acct',
      origin: { kind: 'hd', seedId: 's1', accountIndex: 2, keyIndex: { owner: 0, active: 0, memo: 0 }, fingerprint: 'a3f1c0de' },
    });
    expect(accountManageGroupId(hd)).toBe('hd');
    expect(accountManageTypeLabel(hd, 'zh')).toBe('种子 A3F1 · 账户 #2');
    expect(groupManagedAccounts([hd, ...accounts]).map((g) => g.id)).toEqual(['hd', 'phrase', 'keys', 'watch']);
  });

  it('searches name, local label, and id', () => {
    expect(filterManagedAccounts(accounts, 'ALPHA').map((a) => a.id)).toEqual(['1.2.1']);
    expect(filterManagedAccounts(accounts, '主力').map((a) => a.id)).toEqual(['1.2.1']);
    expect(filterManagedAccounts(accounts, '1.2.3').map((a) => a.id)).toEqual(['1.2.3']);
    expect(filterManagedAccounts(accounts, 'zzz')).toEqual([]);
  });

  it('sums known USD totals and leaves the rest out', () => {
    expect(sumKnownUsd([1.5, null, 2])).toBe(3.5);
    expect(sumKnownUsd([null, undefined])).toBeNull();
  });
});

describe('local rename and delete selection', () => {
  it('keeps rename local: blank labels fall back to Account N', () => {
    expect(resolveAccountLabel('  交易账户  ', ['Account 1'])).toBe('交易账户');
    expect(resolveAccountLabel('   ', ['Account 1'])).toBe('Account 2');
    const bg = read('src/background/index.ts');
    expect(bg).toContain('async function renameAccount');
    expect(bg.slice(bg.indexOf('async function renameAccount'), bg.indexOf('async function saveContact'))).toContain('resolveAccountLabel');
    expect(bg.slice(bg.indexOf('async function renameAccount'), bg.indexOf('async function saveContact'))).not.toMatch(/broadcast|account_update/);
  });

  it('selects another account after the current one is removed', () => {
    expect(selectedAccountAfterRemove(['1.2.1', '1.2.2', '1.2.3'], '1.2.2', '1.2.2')).toBe('1.2.1');
    expect(selectedAccountAfterRemove(['1.2.1', '1.2.2'], '1.2.1', '1.2.2')).toBe('1.2.1');
    expect(selectedAccountAfterRemove(['1.2.1'], '1.2.1', '1.2.1')).toBeNull();
  });

  it('matches getState fallback after removeAccount clears the selected id', () => {
    const bg = read('src/background/index.ts');
    const remove = bg.slice(bg.indexOf('async function removeAccount'), bg.indexOf('async function renameAccount'));
    expect(remove).toContain('if (meta.selected[meta.network] === id) delete meta.selected[meta.network]');
    expect(bg).toContain('selectedAccountId: meta.selected[meta.network] ?? meta.accounts.find((a) => a.network === meta.network)?.id ?? null');
  });
});

describe('password check and export sender', () => {
  it('rejects a wrong wallet password', async () => {
    const { blob } = await createVault('correct-horse-battery', { accounts: [] }, 100_000);
    await expect(unlockVault('wrong-password', blob)).rejects.toThrow('密码错误');
    await expect(unlockVault('correct-horse-battery', blob)).resolves.toBeTruthy();
  });

  it('revealAccountKey re-checks the password under the shared limiter', () => {
    const bg = read('src/background/index.ts');
    const start = bg.indexOf('async function revealAccountKey(');
    expect(start).toBeGreaterThan(-1);
    expect(bg.slice(start, start + 500)).toContain('withPasswordAttempt');
    expect(bg.slice(start, start + 700)).toContain('loadAccountVaultKeys');
    expect(bg).toContain("case 'revealAccountKey':");
  });

  it('counts a wrong password toward the existing cooldown', async () => {
    const sessionData: Record<string, unknown> = {};
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        session: {
          async get(keys?: string | string[]) {
            const ks = keys === undefined ? Object.keys(sessionData) : Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(ks.filter((k) => k in sessionData).map((k) => [k, sessionData[k]]));
          },
          async set(o: Record<string, unknown>) { Object.assign(sessionData, o); },
          async remove(keys: string | string[]) { for (const k of Array.isArray(keys) ? keys : [keys]) delete sessionData[k]; },
        },
      },
    };
    await notePasswordSuccess();
    await expect(withPasswordAttempt(async () => { throw new Error('密码错误'); })).rejects.toThrow('密码错误');
    await expect(withPasswordAttempt(async () => { throw new Error('密码错误'); })).rejects.toThrow('密码错误');
    await expect(withPasswordAttempt(async () => { throw new Error('密码错误'); })).rejects.toThrow('密码错误');
    await expect(withPasswordAttempt(async () => 'ok')).rejects.toThrow(/过于频繁/);
    await notePasswordSuccess();
  });

  it('lets only wallet UI pages call export APIs, and never dApp RPC', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain('function isWalletUiSender');
    expect(bg).toContain("path.endsWith('/popup.html') || path.endsWith('/home.html') || path.endsWith('/approval.html')");
    expect(bg).toContain('if (!isWalletUiSender(sender))');
    const dapp = bg.slice(bg.indexOf('async function handleDapp'), bg.indexOf('chrome.runtime.onConnect'));
    expect(dapp).not.toContain('revealKeys');
    expect(dapp).not.toContain('revealAccountKey');
    expect(dapp).not.toContain('revealBackupPhrase');
    const ui = read('src/ui/account-manage.tsx');
    expect(ui).toContain("type: 'revealAccountKey'");
    expect(ui).toContain("type: 'verifyPassword'");
    expect(ui).not.toMatch(/console\.(log|info|debug|warn)/);
  });
});

describe('account key rows and routes', () => {
  it('shows stored pubs and whether each role has a private key', () => {
    const rows = accountKeyRows(acct({
      id: '1.2.9', name: 'keyed',
      hasOwnerKey: true,
      pubs: [{ role: 'owner', pub: 'BTSowner' }, { role: 'active', pub: 'BTSactive' }],
    }));
    expect(rows.find((r) => r.role === 'owner')).toMatchObject({ pub: 'BTSowner', hasPrivateKey: true });
    expect(rows.find((r) => r.role === 'active')).toMatchObject({ pub: 'BTSactive', hasPrivateKey: true });
    expect(rows.find((r) => r.role === 'memo')).toMatchObject({ pub: null, hasPrivateKey: false });
    const watch = accountKeyRows(acct({ id: '1.2.8', name: 'watch', watchOnly: true, pubs: [{ role: 'active', pub: 'BTSx' }] }));
    expect(watch.every((r) => !r.hasPrivateKey)).toBe(true);
  });

  it('parses management hashes and export args', () => {
    expect(parseHash('#/account-manage')).toEqual([{ name: 'home' }, { name: 'account-manage' }]);
    expect(parseHash('#/account-detail/1.2.9')).toEqual([
      { name: 'home' }, { name: 'account-manage' }, { name: 'account-detail', arg: '1.2.9' },
    ]);
    expect(parseAccountExportArg('1.2.9|active')).toEqual({ accountId: '1.2.9', kind: 'active' });
    expect(parseAccountExportArg('1.2.9|phrase')).toEqual({ accountId: '1.2.9', kind: 'phrase' });
    expect(parseAccountExportArg('nope')).toBeNull();
  });

  it('opens account management from the account switcher and settings', () => {
    expect(read('src/ui/accounts.tsx')).toContain('data-testid="open-account-manage"');
    expect(read('src/ui/settings.tsx')).toContain('testid="settings-account-manage"');
    expect(read('src/ui/accounts.tsx')).toContain('openAccountManageFromUi');
    expect(read('src/ui/settings.tsx')).toContain('openAccountManageFromUi');
    expect(read('src/ui/popup.tsx')).toContain("case 'account-manage'");
    expect(read('src/ui/popup.tsx')).toContain('<OpenAccountManage />');
    expect(read('src/ui/popup.tsx')).not.toContain('<AccountManageScreen state={state} nav={nav} />');
  });
});

describe('wide management tab, filters, and sort', () => {
  const accounts = [
    acct({ id: '1.2.1', name: 'alpha-acct', label: '主力', hasBackupPhrase: true, hasOwnerKey: true, pubs: [{ role: 'owner', pub: 'BTSo' }, { role: 'active', pub: 'BTSa' }] }),
    acct({ id: '1.2.2', name: 'beta-acct', label: 'Account 2', pubs: [{ role: 'active', pub: 'BTSb' }] }),
    acct({ id: '1.2.3', name: 'watch-acct', watchOnly: true, label: '观察' }),
  ];

  it('counts groups and filters the table', () => {
    expect(accountManageGroupCounts(accounts)).toEqual({ all: 3, hd: 0, phrase: 1, keys: 1, watch: 1 });
    expect(filterManagedAccountsByGroup(accounts, 'watch').map((a) => a.id)).toEqual(['1.2.3']);
    expect(filterManagedAccountsByGroup(accounts, 'all')).toHaveLength(3);
  });

  it('keeps wallet order by default, including after a group filter', () => {
    const amounts = { '1.2.1': 2, '1.2.2': 9, '1.2.3': null };
    expect(sortManagedAccounts(accounts, amounts).map((a) => a.id)).toEqual(['1.2.1', '1.2.2', '1.2.3']);
    expect(sortManagedAccounts(accounts, amounts, 'default').map((a) => a.id)).toEqual(['1.2.1', '1.2.2', '1.2.3']);
    const phrase = filterManagedAccountsByGroup(accounts, 'phrase');
    expect(sortManagedAccounts(phrase, amounts, 'default').map((a) => a.id)).toEqual(['1.2.1']);
    const mixed = [accounts[2]!, accounts[0]!, accounts[1]!];
    expect(sortManagedAccounts(filterManagedAccountsByGroup(mixed, 'all'), amounts, 'default').map((a) => a.id)).toEqual(['1.2.3', '1.2.1', '1.2.2']);
  });

  it('sorts by name, assets, or type only when that sort is chosen', () => {
    const amounts = { '1.2.1': 2, '1.2.2': 9, '1.2.3': null };
    expect(sortManagedAccounts(accounts, amounts, 'assets', 'desc').map((a) => a.id)).toEqual(['1.2.2', '1.2.1', '1.2.3']);
    expect(sortManagedAccounts(accounts, amounts, 'name', 'asc').map((a) => a.id)).toEqual(['1.2.3', '1.2.1', '1.2.2']);
    expect(sortManagedAccounts(accounts, amounts, 'type', 'asc').map((a) => a.id)).toEqual(['1.2.1', '1.2.2', '1.2.3']);
  });

  it('lists imported key roles and recognizes management tabs', () => {
    expect(importedKeyRoles(accounts[0]!)).toEqual(['owner', 'active']);
    expect(importedKeyRoles(accounts[2]!)).toEqual([]);
    expect(isAccountManageRoute('account-manage')).toBe(true);
    expect(isAccountManageRoute('settings')).toBe(false);
    const home = 'chrome-extension://abc/home.html';
    expect(isAccountManageUrl(`${home}#/account-manage`, home)).toBe(true);
    expect(isAccountManageUrl(`${home}#/account-detail/1.2.1`, home)).toBe(true);
    expect(isAccountManageUrl(`${home}#/settings`, home)).toBe(false);
    expect(isAccountManageUrl('chrome-extension://abc/popup.html#/account-manage', home)).toBe(false);
  });

  it('opens or focuses the full-page management tab without a tabs permission', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain("case 'openAccountManage'");
    expect(bg).toContain('async function openAccountManageTab');
    expect(bg).toContain('isAccountManageUrl');
    expect(bg).toContain('chrome.tabs.create');
    expect(read('static/manifest.json')).not.toContain('"tabs"');
    expect(read('src/ui/popup.tsx')).toContain("manage-wide");
    expect(read('static/styles.css')).toContain('body.full .app.manage-wide .app-col');
    expect(read('src/ui/account-manage.tsx')).toContain('data-testid="manage-drawer"');
    expect(read('src/ui/account-manage.tsx')).toContain('data-testid="manage-table"');
    expect(read('src/ui/account-manage.tsx')).toContain('data-testid="manage-cards"');
    expect(read('src/ui/account-manage.tsx')).toContain('data-testid="manage-sort-default"');
    expect(read('src/ui/account-manage.tsx')).toContain("useState<AccountManageSortKey>('default')");
    expect(read('src/ui/account-manage.tsx')).toContain("t('搜索账户名或备注名', 'Search name or label')");
    expect(read('src/ui/account-manage.tsx')).not.toContain('detail-copy-id');
    expect(read('src/ui/account-manage.tsx')).not.toContain('detail-id');
    expect(read('src/ui/account-manage.tsx')).not.toContain('<th>ID</th>');
    expect(read('src/ui/account-manage.tsx')).not.toContain('{a.name} · {a.id}');
  });
});
