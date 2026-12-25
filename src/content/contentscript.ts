/**
 * Isolated-world content script: a dumb relay between the page (inpage provider)
 * and the service worker. Holds no state and no secrets. The origin seen by the
 * background comes from port.sender (set by the browser), not from page data.
 * Language for the rare connection-failure message is read from the background.
 */
import { CONTENT_SETTINGS_TYPE } from '../lib/content-settings';

const TO_CS = 'bts-wallet:to-contentscript';
const TO_PAGE = 'bts-wallet:to-page';

let port: chrome.runtime.Port | null = null;
let internalSeq = 0;
const internal = new Map<number, (accounts: unknown[]) => void>();
/** Page request ids waiting for a background response. */
const inflight = new Set<number>();

function contentLanguage(): Promise<string | undefined> {
  return chrome.runtime.sendMessage({ type: CONTENT_SETTINGS_TYPE }).then(
    (r: { ok?: boolean; result?: { language?: string } } | undefined) => (r?.ok ? r.result?.language : undefined),
    () => undefined,
  );
}

function disconnectError(): Promise<string> {
  const zh = '扩展连接已断开,请重试';
  const en = 'The extension disconnected. Try again';
  return contentLanguage().then((language) => (language === 'en' ? en : zh), () => zh);
}

function rejectInflight(error: string) {
  for (const id of inflight) {
    window.postMessage({ target: TO_PAGE, payload: { type: 'response', id, error } }, window.location.origin);
  }
  inflight.clear();
  internal.clear();
}

function getPort(): chrome.runtime.Port {
  if (port) return port;
  const p = chrome.runtime.connect({ name: 'bts-dapp' });
  p.onMessage.addListener((msg) => {
    // internal (negative id) requests are ours: the account re-check triggered by the wallet
    if (msg && msg.type === 'response' && typeof msg.id === 'number' && msg.id < 0) {
      const done = internal.get(msg.id);
      internal.delete(msg.id);
      if (done && !msg.error && Array.isArray(msg.result)) done(msg.result);
      return;
    }
    if (msg && msg.type === 'response' && typeof msg.id === 'number') inflight.delete(msg.id);
    window.postMessage({ target: TO_PAGE, payload: msg }, window.location.origin);
  });
  p.onDisconnect.addListener(() => {
    if (port !== p) return;
    port = null;
    void disconnectError().then(rejectInflight);
  });
  port = p;
  return p;
}

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window || ev.origin !== window.location.origin) return;
  const d = ev.data;
  if (!d || d.target !== TO_CS) return;
  const { id, method, params } = d.payload ?? {};
  if (typeof id !== 'number' || typeof method !== 'string') return;
  inflight.add(id);
  try {
    getPort().postMessage({ id, method, params });
  } catch {
    port = null;
    try {
      getPort().postMessage({ id, method, params });
    } catch (e) {
      inflight.delete(id);
      const zh = '扩展连接失败';
      const en = 'Could not connect to the extension';
      void contentLanguage().then((language) => {
        window.postMessage({ target: TO_PAGE, payload: { type: 'response', id, error: language === 'en' ? en : zh } }, window.location.origin);
      }, () => {
        window.postMessage({ target: TO_PAGE, payload: { type: 'response', id, error: zh } }, window.location.origin);
      });
    }
  }
});

/**
 * Messages from the wallet's own pages (the browser only delivers extension messages here):
 *  - get-origin: lets the popup show whether this tab's site is connected (no `tabs` permission needed);
 *  - poke: the wallet changed accounts / permissions. Re-read `bts_accounts` over the port (reconnecting
 *    it if the service worker was recycled) and tell the page. The provider de-duplicates, so a page
 *    only gets `accountsChanged` when what it can see actually changed.
 */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !msg) return;
  if (msg.type === 'bts-wallet:get-origin') {
    sendResponse({ origin: window.location.origin });
    return;
  }
  if (msg.type === 'bts-wallet:poke') {
    const id = --internalSeq;
    internal.set(id, (accounts) => {
      window.postMessage({ target: TO_PAGE, payload: { type: 'event', event: 'accountsChanged', data: accounts } }, window.location.origin);
    });
    try {
      getPort().postMessage({ id, method: 'bts_accounts' });
    } catch {
      port = null;
      try { getPort().postMessage({ id, method: 'bts_accounts' }); } catch { internal.delete(id); }
    }
    sendResponse(true);
  }
});
