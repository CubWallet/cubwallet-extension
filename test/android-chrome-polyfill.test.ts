// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { installChromePolyfill, resetChromePolyfillForTests } from '../apps/android/src/chrome-polyfill';
import { createAndroidHost } from '../apps/android/src/host';
import { memoryBackend } from '../apps/android/src/storage-backend';

afterEach(() => {
  resetChromePolyfillForTests();
});

describe('android chrome polyfill', () => {
  it('persists local storage and keeps session storage in memory', async () => {
    const local = memoryBackend();
    const host = createAndroidHost('0.79.0');
    await installChromePolyfill({ host, localBackend: local });
    await chrome.storage.local.set({ vault: { v: 1 }, meta: { network: 'mainnet' } });
    await chrome.storage.session.set({ vaultKey: 'abc', lockDeadline: Date.now() + 60_000 });
    expect(await chrome.storage.local.get('vault')).toEqual({ vault: { v: 1 } });
    expect(await chrome.storage.session.get(['vaultKey', 'lockDeadline'])).toMatchObject({ vaultKey: 'abc' });
    expect(await local.load()).toMatchObject({ vault: { v: 1 } });

    resetChromePolyfillForTests();
    const host2 = createAndroidHost('0.79.0');
    await installChromePolyfill({ host: host2, localBackend: local });
    expect(await chrome.storage.local.get('meta')).toEqual({ meta: { network: 'mainnet' } });
    expect(await chrome.storage.session.get('vaultKey')).toEqual({});
  });

  it('delivers runtime messages to listeners and returns the async response', async () => {
    const host = createAndroidHost('0.79.0');
    await installChromePolyfill({ host, localBackend: memoryBackend() });
    chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
      expect(sender.url).toContain('/home.html');
      expect(sender.id).toBe('cubwallet-android');
      sendResponse({ ok: true, result: (req as { type: string }).type });
      return true;
    });
    await expect(chrome.runtime.sendMessage({ type: 'getState' })).resolves.toEqual({ ok: true, result: 'getState' });
  });

  it('opens an approval window through the host and reports it in windows.getAll', async () => {
    const opened: { id: string; windowId: number }[] = [];
    const host = createAndroidHost('0.79.0');
    host.bindUi({
      openApproval: (id, windowId) => opened.push({ id, windowId }),
      closeApproval: () => undefined,
    });
    await installChromePolyfill({ host, localBackend: memoryBackend() });
    const win = await chrome.windows.create({ url: chrome.runtime.getURL('approval.html?id=req-1'), type: 'popup' });
    expect(opened).toEqual([{ id: 'req-1', windowId: win.id }]);
    await expect(chrome.windows.get(win.id!)).resolves.toMatchObject({ id: win.id });
    const all = await chrome.windows.getAll({ populate: true });
    expect(all.some((w) => w.tabs?.some((t) => String(t.url).includes('approval.html?id=req-1')))).toBe(true);
    await chrome.windows.remove(win.id!);
    await expect(chrome.windows.get(win.id!)).rejects.toThrow(/No window/);
  });

  it('connects a dapp port with the page origin as sender', async () => {
    const host = createAndroidHost('0.79.0');
    await installChromePolyfill({ host, localBackend: memoryBackend() });
    const seen: chrome.runtime.Port[] = [];
    chrome.runtime.onConnect.addListener((port) => { seen.push(port); });
    const connect = (globalThis as any).__CUB_CONNECT_DAPP__ as (origin: string, url: string) => chrome.runtime.Port;
    const port = connect('https://p2p.bitface.date', 'https://p2p.bitface.date/');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.name).toBe('bts-dapp');
    expect(seen[0]!.sender?.origin).toBe('https://p2p.bitface.date');
    expect(seen[0]!.sender?.frameId).toBe(0);
    const replies: unknown[] = [];
    port.onMessage.addListener((msg) => replies.push(msg));
    seen[0]!.onMessage.addListener((msg) => seen[0]!.postMessage({ type: 'response', id: (msg as any).id, result: 'ok' }));
    port.postMessage({ id: 7, method: 'bts_chainId' });
    expect(replies).toEqual([{ type: 'response', id: 7, result: 'ok' }]);
  });
});
