/**
 * 注入到内置浏览器页面 MAIN world 的 Provider。
 * 与扩展 `src/content/inpage.ts` 兼容：`window.bitshares.request / on / removeListener`，
 * 同时挂上 `window.cubwallet` 别名。页面通过 `CubWalletNative.postMessage` 与钱包通信。
 */
export function dappProviderScript(): string {
  return `(() => {
  if (window.bitshares && window.bitshares.isCubWallet) {
    if (!window.cubwallet) {
      try { Object.defineProperty(window, 'cubwallet', { value: window.bitshares, writable: false, configurable: false, enumerable: true }); } catch (e) {}
    }
    return;
  }
  const READONLY_TIMEOUT_MS = 30000;
  const APPROVAL_TIMEOUT_MS = 310000;
  const READONLY_METHODS = { bts_chainId: 1, bts_accounts: 1 };
  let seq = 0;
  const pending = new Map();
  let lastAccounts = '';
  const sigOf = (v) => Array.isArray(v) ? v.map((a) => (a && typeof a === 'object' ? String(a.id || '') : '')).join(',') : null;
  const listeners = new Map();
  const settle = (id) => {
    const p = pending.get(id);
    if (!p) return null;
    pending.delete(id);
    clearTimeout(p.timer);
    return p;
  };
  const deliver = (m) => {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'response') {
      const p = settle(m.id);
      if (!p) return;
      if (m.error) p.reject(new Error(m.error));
      else {
        if (p.method === 'bts_accounts' || p.method === 'bts_requestAccounts') lastAccounts = sigOf(m.result) || lastAccounts;
        p.resolve(m.result);
      }
    } else if (m.type === 'event' && typeof m.event === 'string') {
      if (m.event === 'accountsChanged') {
        const sig = sigOf(m.data);
        if (sig === null || sig === lastAccounts) return;
        lastAccounts = sig;
      }
      const set = listeners.get(m.event);
      if (!set) return;
      for (const fn of set) { try { fn(m.data); } catch (e) {} }
    }
  };
  window.__cubwalletDeliver = deliver;
  const post = (payload) => {
    const native = window.CubWalletNative;
    if (!native || typeof native.postMessage !== 'function') throw new Error('CubWallet native bridge missing');
    native.postMessage(JSON.stringify(payload));
  };
  const provider = Object.freeze({
    isCubWallet: true,
    isBtsWallet: true,
    request(args) {
      if (!args || typeof args.method !== 'string') return Promise.reject(new Error('method required'));
      const id = ++seq;
      const timeoutMs = READONLY_METHODS[args.method] ? READONLY_TIMEOUT_MS : APPROVAL_TIMEOUT_MS;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const p = settle(id);
          if (p) p.reject(new Error('请求超时'));
        }, timeoutMs);
        pending.set(id, { resolve, reject, method: args.method, timer });
        try { post({ id, method: args.method, params: args.params }); }
        catch (e) {
          const p = settle(id);
          if (p) p.reject(e instanceof Error ? e : new Error(String(e)));
        }
      });
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
    },
    removeListener(event, fn) {
      const set = listeners.get(event);
      if (set) set.delete(fn);
    },
  });
  try { Object.defineProperty(window, 'bitshares', { value: provider, writable: false, configurable: false, enumerable: true }); } catch (e) { window.bitshares = provider; }
  try { Object.defineProperty(window, 'cubwallet', { value: provider, writable: false, configurable: false, enumerable: true }); } catch (e) { window.cubwallet = provider; }
  window.dispatchEvent(new Event('bitshares#initialized'));
  window.dispatchEvent(new Event('cubwallet#initialized'));
})();`;
}

/** 钱包账户或授权变化后，让页面重新读取 bts_accounts。 */
export function dappPokeScript(): string {
  return `(() => {
  const p = window.cubwallet || window.bitshares;
  if (!p || typeof p.request !== 'function') return;
  p.request({ method: 'bts_accounts' }).then((accounts) => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'cubwallet-poke', accounts } }));
    if (typeof window.__cubwalletDeliver === 'function') {
      window.__cubwalletDeliver({ type: 'event', event: 'accountsChanged', data: accounts });
    }
  }).catch(() => {});
})();`;
}
