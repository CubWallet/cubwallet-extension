/**
 * MAIN-world provider: window.bitshares.request({ method, params }).
 * Methods: bts_chainId, bts_accounts, bts_requestAccounts, bts_signTransaction, bts_signAndBroadcast.
 */
(() => {
  const TO_CS = 'bts-wallet:to-contentscript';
  const TO_PAGE = 'bts-wallet:to-page';
  if ((window as any).bitshares) return;

  let seq = 0;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, Set<(d: unknown) => void>>();

  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const d = ev.data;
    if (!d || d.target !== TO_PAGE || !d.payload) return;
    const m = d.payload;
    if (m.type === 'response') {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error));
      else p.resolve(m.result);
    } else if (m.type === 'event' && typeof m.event === 'string') {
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
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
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
