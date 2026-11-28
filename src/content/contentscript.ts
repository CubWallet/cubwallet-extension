/**
 * Isolated-world content script: a dumb relay between the page (inpage provider)
 * and the service worker. Holds no state and no secrets. The origin seen by the
 * background comes from port.sender (set by the browser), not from page data.
 */
const TO_CS = 'bts-wallet:to-contentscript';
const TO_PAGE = 'bts-wallet:to-page';

let port: chrome.runtime.Port | null = null;

function getPort(): chrome.runtime.Port {
  if (port) return port;
  const p = chrome.runtime.connect({ name: 'bts-dapp' });
  p.onMessage.addListener((msg) => {
    window.postMessage({ target: TO_PAGE, payload: msg }, window.location.origin);
  });
  p.onDisconnect.addListener(() => {
    if (port === p) port = null;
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
  try {
    getPort().postMessage({ id, method, params });
  } catch {
    port = null;
    try {
      getPort().postMessage({ id, method, params });
    } catch (e) {
      window.postMessage({ target: TO_PAGE, payload: { type: 'response', id, error: '扩展连接失败' } }, window.location.origin);
    }
  }
});
