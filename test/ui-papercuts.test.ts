import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  connectedSiteLine, disconnectedSiteLine, headerAccountLayout, headerPrimaryName,
  parseReceiveRouteArg, receiveAssetNote, receiveRouteArg, registrationServiceStatus,
  siteFollowNote, watchOnlyNote,
} from '../src/ui/product-copy';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('home header account name', () => {
  it('uses one row when there is no nickname, and the nickname as the first line when there is', () => {
    expect(headerAccountLayout(null)).toBe('empty');
    expect(headerAccountLayout({ label: '' })).toBe('name');
    expect(headerAccountLayout({ label: '   ' })).toBe('name');
    expect(headerAccountLayout({})).toBe('name');
    expect(headerAccountLayout({ label: '委员会' })).toBe('nickname');
    expect(headerPrimaryName({ name: 'committee-account' })).toBe('committee-account');
    expect(headerPrimaryName({ name: 'committee-account', label: '  ' })).toBe('committee-account');
    expect(headerPrimaryName({ name: 'committee-account', label: '委员会' })).toBe('委员会');
  });

  it('collapses the duplicate name, and keeps connect/disconnect on the avatar instead of a status line', () => {
    const home = read('src/ui/home.tsx');
    expect(home).toContain('data-layout={layout}');
    expect(home).toContain("layout === 'nickname'");
    expect(home).toContain('data-testid="account-subline"');
    expect(home).toContain('iconOnly');
    expect(home).toContain('data-testid="header-conn"');
    expect(home).toContain('<SiteConnectPanel');
    expect(home).not.toContain('SiteChip');
    expect(home).not.toContain('site-chip');
    expect(read('static/styles.css')).not.toContain('196px');
    const panel = read('src/ui/site-status.tsx');
    expect(panel).toContain('data-testid="site-connect"');
    expect(panel).toContain('data-testid="site-disconnect"');
    expect(panel).toContain('data-testid="site-manage"');
    expect(panel).not.toContain('site-chip-text');
  });
});

describe('help lock copy', () => {
  it('describes menu, idle, screen lock, and quitting the browser, without the removed setting', () => {
    const help = read('src/ui/help.tsx');
    const section = help.slice(help.indexOf('help-lock'), help.indexOf('help-later'));
    expect(section).toContain('菜单 → 锁定');
    expect(section).toContain('退出浏览器');
    expect(section).toContain('锁屏');
    expect(section).toContain('Menu → Lock');
    expect(section).toContain('quit the browser');
    expect(section).toContain('screen locks');
    expect(section).not.toMatch(/解锁状态保存|仅内存|persistUnlock|Unlock persistence|Memory only|Keep unlocked/i);
  });
});

describe('account list display currency', () => {
  it('asks the background for the wallet currency and never leaves an ellipsis in the total', () => {
    const accounts = read('src/ui/accounts.tsx');
    const row = accounts.slice(accounts.indexOf('data-testid="account-fiat"'), accounts.indexOf('data-testid="account-fiat"') + 220);
    expect(row).toContain('formatDisplayTotal');
    expect(row).not.toMatch(/…|\.\.\.|'USD'/);
    expect(accounts).not.toContain('v.usd');
    const bg = read('src/background/index.ts');
    const fn = bg.slice(bg.indexOf('async function getAccountFiatTotals'), bg.indexOf('function sumOpFees'));
    expect(fn).toContain('preferences.currency');
    expect(fn).toContain('totalDisplayValue');
    expect(fn).not.toContain("'USD'");
    expect(fn).not.toContain('usd:');
  });
});

describe('asset detail receive', () => {
  it('opens the receive page with the current asset noted, in both languages', () => {
    const detail = read('src/ui/asset-detail.tsx');
    expect(detail).toContain('data-testid="asset-receive"');
    expect(detail).toContain("receiveRouteArg(info.id, info.symbol)");
    expect(detail).toContain("t('接收', 'Receive')");
    expect(read('src/ui/popup.tsx')).toContain('<ReceiveScreen state={state} nav={nav} assetId={route.arg} />');
    expect(read('src/ui/screens.tsx')).toContain('data-testid="receive-asset"');
    expect(receiveRouteArg('1.3.0', 'BTS')).toBe('1.3.0|BTS');
    expect(parseReceiveRouteArg('1.3.0|BTS')).toEqual({ assetId: '1.3.0', symbol: 'BTS' });
    expect(parseReceiveRouteArg('1.3.113')).toEqual({ assetId: '1.3.113' });
    expect(parseReceiveRouteArg(undefined)).toEqual({});
    expect(receiveAssetNote('BTS', 'zh')).toBe('当前资产：BTS');
    expect(receiveAssetNote('BTS', 'en')).toBe('Asset: BTS');
  });
});

describe('Chinese connection copy', () => {
  it('uses Chinese punctuation and a natural connected-to line', () => {
    expect(connectedSiteLine('https://example.com', 'zh')).toBe('已连接到 example.com');
    expect(connectedSiteLine('https://example.com', 'en')).toBe('Connected to example.com');
    expect(disconnectedSiteLine('https://example.com', 'zh')).toBe('未连接到 example.com');
    expect(disconnectedSiteLine('https://example.com', 'en')).toBe('Not connected to example.com');
    expect(watchOnlyNote('zh')).toBe('观察账户：只能查看，不能签名');
    expect(watchOnlyNote('en')).toBe('Watch-only: view only, cannot sign');
    expect(siteFollowNote('alice', 'zh')).toBe('账户 alice 已连接此站点。切换到此站点已连接的其它账户时，网页会跟着切换。');
    for (const line of [connectedSiteLine('https://example.com', 'zh'), watchOnlyNote('zh'), siteFollowNote('alice', 'zh')]) {
      expect(line).not.toMatch(/绿点|Green dot/);
      expect(line).not.toMatch(/[,:;]/);
    }
    for (const f of ['src/ui/home.tsx', 'src/ui/accounts.tsx', 'src/ui/site-status.tsx', 'src/ui/approval.tsx', 'src/ui/screens.tsx']) {
      const src = read(f);
      expect(src, f).not.toMatch(/绿点|Green dot/);
      expect(src, f).not.toContain('观察账户:');
      expect(src, f).not.toContain('时,网页');
    }
    expect(read('src/ui/approval.tsx')).toContain('该站点请求查看以下账户的账户名和 ID，并可向你');
    expect(read('src/ui/screens.tsx')).toContain('这些网站可以读取你授权的账户名并请求签名（每笔交易仍需你确认）。');
    expect(read('src/ui/screens.tsx')).toContain('hint={t(\'这些网站可以读取你授权的账户名并请求签名');
    expect(read('src/ui/networks.tsx')).toContain("t('当前连接：', 'Connected: ')");
  });
});

describe('advanced registration status', () => {
  it('says configured or not, and does not put the service address in the interface', () => {
    expect(registrationServiceStatus(true, 'zh')).toBe('已配置');
    expect(registrationServiceStatus(false, 'zh')).toBe('未配置');
    expect(registrationServiceStatus(true, 'en')).toBe('Configured');
    expect(registrationServiceStatus(false, 'en')).toBe('Not configured');
    const settings = read('src/ui/settings.tsx');
    const advanced = settings.slice(settings.indexOf('function Advanced'), settings.indexOf('function About'));
    expect(advanced).toContain("t('免费注册', 'Free registration')");
    expect(advanced).not.toMatch(/水龙头/);
    expect(read('src/ui/create-account.tsx')).not.toMatch(/水龙头/);
    expect(read('src/ui/create-account.tsx')).not.toContain('34.182.28.26');
    expect(advanced).toContain('data-testid="registration-status"');
    expect(advanced).toContain('registrationServiceStatus(net.faucet.length > 0, lang)');
    expect(advanced).not.toMatch(/\{\s*net\.faucet\s*\}/);
    expect(advanced).not.toMatch(/net\.faucet\s*\|\|/);
    const urls = [...read('src/lib/networks.ts').matchAll(/faucet:\s*'([^']*)'/g)].map((m) => m[1]).filter((s) => s.startsWith('http'));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(settings).not.toContain(url);
      expect(read('src/ui/product-copy.ts')).not.toContain(url);
      expect(advanced).not.toContain(url);
    }
  });
});
