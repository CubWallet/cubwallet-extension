import { describe, expect, it } from 'vitest';
import { MobileEngine } from '../apps/mobile/src/core/engine';
import { MemoryStore } from '../apps/mobile/src/core/memory-store';
import { BrowserController, normalizeBrowserUrl } from '../apps/mobile/src/core/browser-controller';
import { DAPP_INPAGE_JS } from '../apps/mobile/src/dapp/inpage';

describe('mobile engine', () => {
  it('creates a vault, keeps the session key in memory, and locks', async () => {
    const store = new MemoryStore();
    const engine = new MobileEngine(store);
    await engine.createWallet('correct-horse-battery');
    const snap = await engine.snapshot();
    expect(snap.initialized).toBe(true);
    expect(snap.unlocked).toBe(true);
    expect(engine.exportSessionKey()).toBeTruthy();
    const persisted = store.snapshot();
    expect(persisted.vault).toBeTruthy();
    expect(JSON.stringify(persisted)).not.toContain('correct-horse-battery');
    expect(Object.values(persisted).join('')).not.toContain(engine.exportSessionKey() ?? '___');
    engine.lock();
    expect((await engine.snapshot()).unlocked).toBe(false);
    expect(engine.exportSessionKey()).toBeNull();
    await engine.unlock('correct-horse-battery');
    expect((await engine.snapshot()).unlocked).toBe(true);
    await expect(engine.unlock('wrong-password-value')).rejects.toThrow();
  });

  it('rejects a short wallet password', async () => {
    const engine = new MobileEngine(new MemoryStore());
    await expect(engine.createWallet('short')).rejects.toThrow(/10/);
  });

  it('stores site permissions and can revoke them', async () => {
    const store = new MemoryStore();
    const engine = new MobileEngine(store);
    await engine.createWallet('correct-horse-battery');
    await store.set('permissions', JSON.stringify({ 'https://example.com': { mainnet: ['1.2.3'] } }));
    expect(Object.keys(await engine.getPermissions())).toEqual(['https://example.com']);
    await engine.revokeOrigin('https://example.com');
    expect(await engine.getPermissions()).toEqual({});
  });
});

describe('mobile browser controller', () => {
  it('normalizes https urls and rejects unsafe schemes', () => {
    expect(normalizeBrowserUrl('bitshares-tool.deed.page')).toBe('https://bitshares-tool.deed.page');
    expect(normalizeBrowserUrl('https://p2p.bitface.date/')).toBe('https://p2p.bitface.date/');
    expect(() => normalizeBrowserUrl('javascript:alert(1)')).toThrow();
    expect(() => normalizeBrowserUrl('http://example.com')).toThrow();
  });

  it('opens, switches and closes tabs', () => {
    const browser = new BrowserController();
    const a = browser.open('https://bitshares-tool.deed.page/');
    const b = browser.open('https://p2p.bitface.date/');
    expect(browser.tabs).toHaveLength(2);
    expect(browser.activeId).toBe(b.id);
    browser.activate(a.id);
    expect(browser.active?.url).toContain('bitshares-tool');
    browser.close(a.id);
    expect(browser.tabs).toHaveLength(1);
    expect(browser.activeId).toBe(b.id);
  });
});

describe('dapp inpage provider', () => {
  it('exposes cubwallet and bitshares providers', () => {
    expect(DAPP_INPAGE_JS).toContain("window, 'cubwallet'");
    expect(DAPP_INPAGE_JS).toContain("window, 'bitshares'");
    expect(DAPP_INPAGE_JS).toContain('CubWalletNative');
  });
});
