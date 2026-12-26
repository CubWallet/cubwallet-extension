import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  grantAccount, orderedPermitted, promoteAccount, revokeAccount, siteAccess, type Permissions,
} from '../src/lib/dapp-accounts';
import { parseHash, topHash } from '../src/ui/route';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const A = (id: string, name: string, network = 'mainnet') => ({ id, name, network });
const wallet = [A('1.2.1', 'alice'), A('1.2.2', 'bob'), A('1.2.3', 'carol'), A('1.2.9', 'tester', 'testnet')];
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('connected-site account grants', () => {
  it('adds the current account to a site that already has another grant, and puts it first', () => {
    const before: Permissions = { 'https://dapp.example': { mainnet: ['1.2.1'] } };
    expect(siteAccess(before, 'https://dapp.example', 'mainnet', '1.2.2')).toBe('other');
    const granted = grantAccount(before, 'https://dapp.example', 'mainnet', '1.2.2');
    const promoted = promoteAccount(granted, 'mainnet', '1.2.2');
    const seen = orderedPermitted(wallet, promoted['https://dapp.example']!.mainnet, 'mainnet', '1.2.2');
    expect(ids(seen)).toEqual(['1.2.2', '1.2.1']);
    expect(siteAccess(promoted, 'https://dapp.example', 'mainnet', '1.2.2')).toBe('connected');
  });

  it('unchecking the last account on the current network drops that network, then the site', () => {
    let p: Permissions = { 'https://dapp.example': { mainnet: ['1.2.1'], testnet: ['1.2.9'] } };
    p = revokeAccount(p, 'https://dapp.example', 'mainnet', '1.2.1');
    expect(p['https://dapp.example']).toEqual({ testnet: ['1.2.9'] });
    expect(siteAccess(p, 'https://dapp.example', 'mainnet', '1.2.1')).toBe('none');
    p = revokeAccount(p, 'https://dapp.example', 'testnet', '1.2.9');
    expect(p).toEqual({});
  });

  it('keeps the previously granted account first when the newly selected account is still ungranted', () => {
    const p: Permissions = { 'https://dapp.example': { mainnet: ['1.2.1'] } };
    expect(ids(orderedPermitted(wallet, p['https://dapp.example']!.mainnet, 'mainnet', '1.2.2'))).toEqual(['1.2.1']);
  });
});

describe('connected-site permission UI', () => {
  it('lets the permissions page grant or revoke accounts on the current network', () => {
    const screens = read('src/ui/screens.tsx');
    expect(screens).toContain('data-testid="perm-connect-current"');
    expect(screens).toContain("t('连接当前账户', 'Connect current account')");
    expect(screens).toContain('data-testid="perm-accounts"');
    expect(screens).toContain('data-testid="perm-account"');
    expect(screens).toContain("type: 'setSiteAccount'");
    expect(screens).toContain('data-testid="perm-revoke"');
    expect(screens).toContain("t('断开', 'Disconnect')");
    expect(screens).toContain("t('取消全部勾选后，该网站在当前网络的授权会被撤销。', 'Unchecking every account revokes this site on the current network.')");
    expect(screens).toContain('focusOrigin');
    expect(screens).toContain("t('当前网络账户', 'Accounts on this network')");
  });

  it('lets the home site popover connect the current account or open that site’s grants', () => {
    const panel = read('src/ui/site-status.tsx');
    expect(panel).toContain('data-testid="site-connect"');
    expect(panel).toContain("t('连接当前账户', 'Connect current account')");
    expect(panel).toContain('data-testid="site-manage"');
    expect(panel).toContain("t('管理账户授权', 'Manage account access')");
    expect(panel).toContain("nav.go('permissions', site.origin!)");
    expect(read('src/ui/home.tsx')).toContain('<SiteConnectPanel state={state} site={site} nav={nav}');
    expect(read('src/ui/popup.tsx')).toContain('focusOrigin={route.arg}');
  });

  it('opens the permissions page focused on one origin', () => {
    const origin = 'https://dapp.example';
    const hash = `#/permissions/${encodeURIComponent(origin)}`;
    expect(parseHash(hash)).toEqual([{ name: 'home' }, { name: 'permissions', arg: origin }]);
    expect(topHash(parseHash(hash))).toBe(hash);
  });

  it('broadcasts accountsChanged after granting, revoking one account, or disconnecting a site', () => {
    const bg = read('src/background/index.ts');
    const revoke = bg.slice(bg.indexOf("case 'revokePermission'"), bg.indexOf("case 'setSiteAccount'"));
    const setOne = bg.slice(bg.indexOf("case 'setSiteAccount'"), bg.indexOf("throw new Error(`unknown request:"));
    expect(revoke).toContain('void pokeDapps()');
    expect(setOne).toContain('grantAccount');
    expect(setOne).toContain('revokeAccount');
    expect(setOne).toContain('void pokeDapps()');
    const permitted = bg.slice(bg.indexOf('async function permittedAccounts'), bg.indexOf('function activeAccountId'));
    expect(permitted).toContain('orderedPermitted');
    expect(bg).toContain("chrome.tabs.sendMessage(t.id, { type: 'bts-wallet:poke' }");
  });

  it('keeps the connected-site layout usable in the narrow popup', () => {
    const css = read('static/styles.css');
    expect(css).toContain('.list li.perm-site');
    expect(css).toContain('.perm-accounts');
    expect(css).toContain('.site-pop-actions');
    expect(css).toContain('.perm-site-head');
  });
});
