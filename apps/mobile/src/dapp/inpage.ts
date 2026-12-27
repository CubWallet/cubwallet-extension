/** Injected into the in-app DApp browser. Compatible with CubWallet / BitShares pages. */
export const DAPP_INPAGE_JS = `(() => {
  if (window.cubwallet && window.bitshares) return;
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  const settle = (id) => {
    const p = pending.get(id);
    if (!p) return null;
    pending.delete(id);
    clearTimeout(p.timer);
    return p;
  };
  window.__cubwalletResolve = (id, result, error) => {
    const p = settle(id);
    if (!p) return;
    if (error) p.reject(new Error(error));
    else p.resolve(result);
  };
  window.__cubwalletEvent = (event, data) => {
    for (const fn of listeners.get(event) || []) {
      try { fn(data); } catch (e) {}
    }
  };
  const request = (args) => {
    if (!args || typeof args.method !== 'string') return Promise.reject(new Error('method required'));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const p = settle(id);
        if (p) p.reject(new Error('请求超时'));
      }, 310000);
      pending.set(id, { resolve, reject, timer });
      if (window.CubWalletNative && window.CubWalletNative.post) {
        window.CubWalletNative.post(JSON.stringify({ id, method: args.method, params: args.params }));
      } else {
        settle(id);
        reject(new Error('CubWallet native bridge missing'));
      }
    });
  };
  const provider = Object.freeze({
    isCubWallet: true,
    isBtsWallet: true,
    request,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
    },
    removeListener(event, fn) {
      listeners.get(event)?.delete(fn);
    },
  });
  Object.defineProperty(window, 'cubwallet', { value: provider, writable: false, configurable: false, enumerable: true });
  Object.defineProperty(window, 'bitshares', { value: provider, writable: false, configurable: false, enumerable: true });
  window.dispatchEvent(new Event('bitshares#initialized'));
  window.dispatchEvent(new Event('cubwallet#initialized'));
})();`;
