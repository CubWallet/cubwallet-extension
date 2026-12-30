// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MANAGE_ORIGIN,
  MANAGE_PAGE_PATH,
  MANAGE_RPC_TYPE,
  isExtensionManageContext,
  isManageOrigin,
  isManagePageUrl,
  isManageRpcMethod,
  isManageRpcRequest,
  localManageUrl,
  manageEntryUrl,
  onlineManageUrl,
  readonlyShareUrl,
} from '../src/lib/manage-bridge';
import { manageUrl, openManage } from '../src/lib/manage-link';
import {
  chainInfo,
  createExtensionManageProvider,
  getProvider,
  isExtensionManagePage,
  resetExtensionManageProvider,
  waitForProvider,
} from '../apps/manage/src/lib/wallet';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

afterEach(() => {
  resetExtensionManageProvider();
  delete (globalThis as { chrome?: unknown }).chrome;
  delete (globalThis as { browser?: unknown }).browser;
  delete (window as unknown as { bitshares?: unknown }).bitshares;
});

describe('manage dual-mode URLs', () => {
  it('keeps the public website URL for sharing and read-only preview', () => {
    expect(manageUrl({ account: 'alice', network: 'mainnet' })).toBe('https://cubwallet.github.io/manage/#/overview/alice?network=mainnet');
    expect(onlineManageUrl({ account: 'bob', network: 'testnet', section: 'stablecoin', asset: '1.3.15', mode: 'settle' }))
      .toBe('https://cubwallet.github.io/manage/#/stablecoin/bob?network=testnet&asset=1.3.15&mode=settle');
    expect(readonlyShareUrl('#/pools/alice?network=mainnet')).toBe('https://cubwallet.github.io/manage/#/pools/alice?network=mainnet');
    expect(readonlyShareUrl('')).toBe('https://cubwallet.github.io/manage/#/overview');
  });

  it('builds Chrome and Firefox extension page URLs with the same hash route', () => {
    const opts = { account: 'alice', network: 'mainnet' as const, section: 'overview' as const };
    expect(localManageUrl(opts, (p) => `chrome-extension://testid/${p}`))
      .toBe('chrome-extension://testid/manage/index.html#/overview/alice?network=mainnet');
    expect(localManageUrl(opts, (p) => `moz-extension://uuid/${p}`))
      .toBe('moz-extension://uuid/manage/index.html#/overview/alice?network=mainnet');
    expect(manageEntryUrl(opts, (p) => `chrome-extension://testid/${p}`)).toContain('chrome-extension://testid/manage/index.html#/');
    expect(MANAGE_PAGE_PATH).toBe('manage/index.html');
  });

  it('recognizes only extension manage pages', () => {
    expect(isManagePageUrl('chrome-extension://testid/manage/index.html')).toBe(true);
    expect(isManagePageUrl('moz-extension://uuid/manage/index.html#/overview/alice')).toBe(true);
    expect(isManagePageUrl('chrome-extension://testid/popup.html')).toBe(false);
    expect(isManagePageUrl('https://cubwallet.github.io/manage/')).toBe(false);
    expect(isManageOrigin(MANAGE_ORIGIN)).toBe(true);
    expect(isManageOrigin('https://cubwallet.github.io')).toBe(false);
  });
});

describe('manage dual-mode communication', () => {
  it('detects the extension local page only when runtime.sendMessage exists', () => {
    expect(isExtensionManageContext({ protocol: 'chrome-extension:' }, { sendMessage: async () => undefined })).toBe(true);
    expect(isExtensionManageContext({ protocol: 'moz-extension:' }, { sendMessage: async () => undefined })).toBe(true);
    expect(isExtensionManageContext({ protocol: 'https:' }, { sendMessage: async () => undefined })).toBe(false);
    expect(isExtensionManageContext({ protocol: 'chrome-extension:' }, null)).toBe(false);
    expect(isExtensionManagePage({ protocol: 'https:' }, { sendMessage: async () => undefined })).toBe(false);
  });

  it('sends manage RPC over the extension runtime and reads the wallet node', async () => {
    const sendMessage = vi.fn(async (msg: unknown) => {
      const m = msg as { method: string };
      if (m.method === 'bts_chainId') return { ok: true, result: { chainId: '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8', network: 'mainnet', node: 'wss://api.bitshares.dev' } };
      if (m.method === 'bts_accounts') return { ok: true, result: [{ id: '1.2.3', name: 'alice' }] };
      return { ok: true, result: true };
    });
    const provider = createExtensionManageProvider({ sendMessage });
    const info = await chainInfo(provider);
    expect(info.node).toBe('wss://api.bitshares.dev');
    expect(info.network).toBe('mainnet');
    expect(await provider.request({ method: 'bts_accounts' })).toEqual([{ id: '1.2.3', name: 'alice' }]);
    expect(sendMessage).toHaveBeenCalledWith({ type: MANAGE_RPC_TYPE, method: 'bts_chainId', params: undefined }, expect.any(Function));
    expect(isManageRpcMethod('bts_signAndBroadcast')).toBe(true);
    expect(isManageRpcMethod('bts_signMessage')).toBe(false);
    expect(isManageRpcRequest({ type: MANAGE_RPC_TYPE, method: 'bts_accounts' })).toBe(true);
    expect(isManageRpcRequest({ type: 'getState' })).toBe(false);
  });

  it('keeps window.bitshares on ordinary web pages', async () => {
    const request = vi.fn(async () => [{ id: '1.2.3', name: 'alice' }]);
    (window as unknown as { bitshares: { request: typeof request; on: () => void; removeListener: () => void } }).bitshares = {
      request, on: () => {}, removeListener: () => {},
    };
    expect(isExtensionManagePage({ protocol: 'https:' }, null)).toBe(false);
    const p = getProvider();
    expect(p).not.toBeNull();
    expect(await p!.request({ method: 'bts_accounts' })).toEqual([{ id: '1.2.3', name: 'alice' }]);
    expect(await waitForProvider(10)).toBe(p);
  });
});

describe('manage dual-mode build and background wiring', () => {
  it('builds the website with /manage/ and the extension with relative paths', () => {
    const web = read('scripts/build-manage.mjs');
    const ext = read('scripts/build-manage-extension.mjs');
    const webpack = read('webpack.config.cjs');
    const vite = read('apps/manage/vite.config.ts');
    const html = read('apps/manage/index.html');
    expect(web).toContain("MANAGE_BASE: process.env.MANAGE_BASE ?? '/manage/'");
    expect(vite).toContain("path.resolve(import.meta.dirname, 'dist')");
    expect(ext).toContain("MANAGE_BASE: './'");
    expect(ext).toContain("path.join(outRoot, 'manage')");
    expect(webpack).toContain('build-manage-extension.mjs');
    expect(webpack).toContain('BuildManageExtension');
    expect(vite).toContain('MANAGE_OUT_DIR');
    expect(html).toContain('href="./favicon.png"');
    expect(html).toContain('wss:');
    expect(html).toMatch(/connect-src[^"]*\bws:/);
    expect(html).toContain('https://es.bitshares.dev');
    expect(html).toContain('src="./src/main.tsx"');
  });

  it('routes the local manage page through an internal origin and still requires a confirm window', () => {
    const bg = read('src/background/index.ts');
    const wallet = read('apps/manage/src/lib/wallet.ts');
    const app = read('apps/manage/src/App.tsx');
    expect(bg).toContain('isManageRpcRequest(incoming)');
    expect(bg).toContain('handleDapp(MANAGE_ORIGIN, incoming.method, incoming.params)');
    expect(bg).toContain('if (isManageOrigin(origin)) return walletNetworkAccounts(n);');
    expect(bg).toContain("if (!(await isUnlocked())) throw new Error('钱包已锁定');");
    expect(bg).toContain('notifyManagePages');
    expect(bg).toContain('isWalletUiSender(sender)');
    expect(bg).toContain("case 'bts_signAndBroadcast'");
    expect(bg).toContain('openApproval(view)');
    expect(wallet).toContain('MANAGE_RPC_TYPE');
    expect(wallet).toContain('window.bitshares');
    expect(wallet).not.toMatch(/privateKey|privHex|wif/i);
    expect(app).toContain('<PrefsMenu />');
    const prefs = read('apps/manage/src/components/PrefsMenu.tsx');
    expect(prefs).toContain('copy-readonly-link');
    expect(prefs).toContain('readonlyShareUrl');
  });

  it('does not change extension permissions, host permissions, key or version', () => {
    const manifest = JSON.parse(read('static/manifest.json')) as {
      version: string;
      key: string;
      permissions: string[];
      host_permissions: string[];
    };
    expect(manifest.permissions).toEqual(['storage', 'alarms', 'idle', 'notifications']);
    expect(manifest.host_permissions).toEqual(['http://34.182.28.26/*']);
    expect(manifest.key.length).toBeGreaterThan(100);
    expect(manifest.version).toBe('0.100.0');
  });
});
