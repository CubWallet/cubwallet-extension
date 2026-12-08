import { describe, it, expect, beforeAll } from 'vitest';

/** The provider is an IIFE on `window`; run it against a tiny fake window and drive it with messages. */
describe('inpage provider: accountsChanged', () => {
  const handlers: ((ev: any) => void)[] = [];
  const sent: any[] = [];
  const win: any = {
    location: { origin: 'https://site.example' },
    addEventListener: (_: string, fn: any) => handlers.push(fn),
    postMessage: (m: any) => sent.push(m),
    dispatchEvent: () => true,
  };
  const deliver = (payload: unknown) => handlers.forEach((h) => h({ source: win, origin: win.location.origin, data: { target: 'bts-wallet:to-page', payload } }));
  let bts: any;
  beforeAll(async () => {
    (globalThis as any).window = win;
    (globalThis as any).Event = class { constructor(public type: string) {} };
    await import('../src/content/inpage');
    bts = win.bitshares;
  });
  const acct = (...ids: string[]) => ids.map((id) => ({ id, name: 'n' + id }));

  it('fires only when the account list the page can see really changed', async () => {
    const seen: unknown[] = [];
    bts.on('accountsChanged', (a: unknown) => seen.push(a));
    // page asks bts_accounts -> response [a, b]
    const p = bts.request({ method: 'bts_accounts' });
    deliver({ type: 'response', id: sent.at(-1).payload.id, result: acct('1.2.1', '1.2.2') });
    await p;
    deliver({ type: 'event', event: 'accountsChanged', data: acct('1.2.1', '1.2.2') }); // same -> dropped
    expect(seen).toEqual([]);
    deliver({ type: 'event', event: 'accountsChanged', data: acct('1.2.2', '1.2.1') }); // active switched
    expect(seen).toEqual([acct('1.2.2', '1.2.1')]);
    deliver({ type: 'event', event: 'accountsChanged', data: acct('1.2.2', '1.2.1') }); // repeated poke -> dropped
    expect(seen).toHaveLength(1);
    deliver({ type: 'event', event: 'accountsChanged', data: [] }); // disconnected
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual([]);
  });

  it('forwards bts_signMessage and rejects with the wallet error string', async () => {
    const p = bts.request({ method: 'bts_signMessage', params: { message: 'hi', encoding: 'utf8' } });
    const sentMsg = sent.at(-1);
    expect(sentMsg.payload.method).toBe('bts_signMessage');
    expect(sentMsg.payload.params).toEqual({ message: 'hi', encoding: 'utf8' });
    deliver({ type: 'response', id: sentMsg.payload.id, error: '用户拒绝了请求' });
    await expect(p).rejects.toThrow('用户拒绝了请求');
  });

  it('does not touch other events', () => {
    const got: unknown[] = [];
    bts.on('chainChanged', (d: unknown) => got.push(d));
    deliver({ type: 'event', event: 'chainChanged', data: { network: 'testnet' } });
    deliver({ type: 'event', event: 'chainChanged', data: { network: 'testnet' } });
    expect(got).toHaveLength(2);
  });
});
