/**
 * MAIN-world provider: window.bitshares.request({ method, params }).
 * Methods: bts_chainId, bts_accounts, bts_requestAccounts, bts_signTransaction, bts_signActiveTransaction, bts_signAndBroadcast, bts_signMessage, bts_memoCrypt, bts_openAccountRekey.
 * Events: lock, unlock, chainChanged, accountsChanged (account list of this site changed; active account first).
 */
(() => {
  const TO_CS = 'bts-wallet:to-contentscript';
  const TO_PAGE = 'bts-wallet:to-page';
  if ((window as any).bitshares) return;

  const READONLY_TIMEOUT_MS = 30_000;
  /** Slightly above the background 5-minute approval timeout so the wallet error wins when it can. */
  const APPROVAL_TIMEOUT_MS = 310_000;
  const READONLY_METHODS = new Set(['bts_chainId', 'bts_accounts']);

  let seq = 0;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string; timer: ReturnType<typeof setTimeout> }>();
  // ids of the accounts this page last saw (bts_accounts / bts_requestAccounts / accountsChanged);
  // an accountsChanged push identical to it is dropped, so listeners only fire on real changes
  let lastAccounts = '';
  const sigOf = (v: unknown) => (Array.isArray(v) ? v.map((a) => (a && typeof a === 'object' ? String((a as { id?: unknown }).id) : '')).join(',') : null);
  const listeners = new Map<string, Set<(d: unknown) => void>>();

  const settle = (id: number) => {
    const p = pending.get(id);
    if (!p) return null;
    pending.delete(id);
    clearTimeout(p.timer);
    return p;
  };

  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const d = ev.data;
    if (!d || d.target !== TO_PAGE || !d.payload) return;
    const m = d.payload;
    if (m.type === 'response') {
      const p = settle(m.id);
      if (!p) return;
      if (m.error) p.reject(new Error(m.error));
      else {
        if (p.method === 'bts_accounts' || p.method === 'bts_requestAccounts') lastAccounts = sigOf(m.result) ?? lastAccounts;
        p.resolve(m.result);
      }
    } else if (m.type === 'event' && typeof m.event === 'string') {
      if (m.event === 'accountsChanged') {
        const sig = sigOf(m.data);
        if (sig === null || sig === lastAccounts) return;
        lastAccounts = sig;
      }
      for (const fn of listeners.get(m.event) ?? []) {
        try { fn(m.data); } catch { /* ignore */ }
      }
    }
  });

  const provider = Object.freeze({
    isCubWallet: true,
    isBtsWallet: true, // kept for dApps written against BTS Wallet <= 0.16
    request(args: { method: string; params?: unknown }): Promise<unknown> {
      if (!args || typeof args.method !== 'string') return Promise.reject(new Error('method required'));
      const id = ++seq;
      const timeoutMs = READONLY_METHODS.has(args.method) ? READONLY_TIMEOUT_MS : APPROVAL_TIMEOUT_MS;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const p = settle(id);
          if (p) p.reject(new Error('请求超时'));
        }, timeoutMs);
        pending.set(id, { resolve, reject, method: args.method, timer });
        // structured clone strips functions/prototypes
        window.postMessage({ target: TO_CS, payload: { id, method: args.method, params: args.params } }, window.location.origin);
      });
    },
    on(event: string, fn: (d: unknown) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeListener(event: string, fn: (d: unknown) => void) {
      listeners.get(event)?.delete(fn);
    },
  });

  Object.defineProperty(window, 'bitshares', { value: provider, writable: false, configurable: false, enumerable: true });
  window.dispatchEvent(new Event('bitshares#initialized'));
})();
