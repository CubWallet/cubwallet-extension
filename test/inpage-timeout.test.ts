import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

describe('inpage provider request timeout', () => {
  const handlers: ((ev: any) => void)[] = [];
  const sent: any[] = [];
  const win: any = {
    location: { origin: 'https://site.example' },
    addEventListener: (_: string, fn: any) => handlers.push(fn),
    postMessage: (m: any) => sent.push(m),
    dispatchEvent: () => true,
  };
  let bts: any;

  beforeAll(async () => {
    (globalThis as any).window = win;
    (globalThis as any).Event = class { constructor(public type: string) {} };
    await import('../src/content/inpage');
    bts = win.bitshares;
  });

  afterEach(() => { vi.useRealTimers(); });

  it('times out a read-only request after 30 seconds', async () => {
    vi.useFakeTimers();
    const p = bts.request({ method: 'bts_chainId' });
    const pending = expect(p).rejects.toThrow('请求超时');
    await vi.advanceTimersByTimeAsync(29_999);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
  });

  it('gives approval requests 310 seconds, just above the background 5 minute timeout', async () => {
    vi.useFakeTimers();
    const p = bts.request({ method: 'bts_signTransaction', params: { operations: [] } });
    let settled = false;
    void p.then(() => { settled = true; }, () => { settled = true; });
    await vi.advanceTimersByTimeAsync(309_000);
    expect(settled).toBe(false);
    const pending = expect(p).rejects.toThrow('请求超时');
    await vi.advanceTimersByTimeAsync(1_000);
    await pending;
  });

  it('clears the timer when the wallet answers in time', async () => {
    vi.useFakeTimers();
    const p = bts.request({ method: 'bts_accounts' });
    const id = sent.at(-1).payload.id;
    handlers.forEach((h) => h({ source: win, origin: win.location.origin, data: { target: 'bts-wallet:to-page', payload: { type: 'response', id, result: [] } } }));
    await expect(p).resolves.toEqual([]);
    await vi.advanceTimersByTimeAsync(30_000);
  });
});
