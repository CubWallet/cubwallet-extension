// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { installChromePolyfill, resetChromePolyfillForTests } from '../apps/android/src/chrome-polyfill';
import { createDappBridge } from '../apps/android/src/dapp-bridge';
import { createAndroidHost } from '../apps/android/src/host';
import { memoryBackend } from '../apps/android/src/storage-backend';

afterEach(() => {
  resetChromePolyfillForTests();
});

describe('android dapp bridge', () => {
  it('forwards allowed-origin requests to the background port and returns the response', async () => {
    const host = createAndroidHost('0.79.0');
    await installChromePolyfill({ host, localBackend: memoryBackend() });
    chrome.runtime.onConnect.addListener((port) => {
      port.onMessage.addListener((msg: any) => {
        port.postMessage({ type: 'response', id: msg.id, result: { method: msg.method, origin: port.sender?.origin } });
      });
    });
    const delivered: unknown[] = [];
    const bridge = createDappBridge({ deliver: (p) => { delivered.push(p); } });
    bridge.handleRequest({ id: 3, method: 'bts_chainId' }, 'https://bitshares-tool.deed.page/');
    await Promise.resolve();
    expect(delivered).toEqual([{ type: 'response', id: 3, result: { method: 'bts_chainId', origin: 'https://bitshares-tool.deed.page' } }]);
  });

  it('rejects requests from disallowed pages', async () => {
    const host = createAndroidHost('0.79.0');
    await installChromePolyfill({ host, localBackend: memoryBackend() });
    const delivered: unknown[] = [];
    const bridge = createDappBridge({ deliver: (p) => { delivered.push(p); } });
    bridge.handleRequest({ id: 1, method: 'bts_requestAccounts' }, 'http://example.com/');
    expect(delivered).toEqual([{ type: 'response', id: 1, error: '当前页面不允许连接钱包' }]);
  });
});
