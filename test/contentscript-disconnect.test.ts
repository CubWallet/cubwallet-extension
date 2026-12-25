import { describe, it, expect, beforeAll, vi } from 'vitest';

describe('contentscript disconnect rejects in-flight page requests', () => {
  const pageHandlers: ((ev: any) => void)[] = [];
  const posted: any[] = [];
  let disconnect: (() => void) | null = null;
  const port = {
    onMessage: { addListener: (fn: (msg: unknown) => void) => { portMsg = fn; } },
    onDisconnect: { addListener: (fn: () => void) => { disconnect = fn; } },
    postMessage: vi.fn(),
  };
  let portMsg: ((msg: unknown) => void) | null = null;
  const win: any = {
    location: { origin: 'https://site.example' },
    addEventListener: (_: string, fn: any) => pageHandlers.push(fn),
    postMessage: (m: any) => posted.push(m),
  };

  beforeAll(async () => {
    (globalThis as any).window = win;
    (globalThis as any).chrome = {
      runtime: {
        id: 'ext',
        connect: () => port,
        onMessage: { addListener: () => {} },
        lastError: undefined,
      },
      storage: { local: { get: async () => ({ settings: { preferences: { language: 'zh' } } }) } },
    };
    await import('../src/content/contentscript');
  });

  it('rejects every unfinished request when the service worker port drops', async () => {
    pageHandlers.forEach((h) => h({
      source: win, origin: win.location.origin,
      data: { target: 'bts-wallet:to-contentscript', payload: { id: 1, method: 'bts_chainId' } },
    }));
    pageHandlers.forEach((h) => h({
      source: win, origin: win.location.origin,
      data: { target: 'bts-wallet:to-contentscript', payload: { id: 2, method: 'bts_accounts' } },
    }));
    expect(port.postMessage).toHaveBeenCalledTimes(2);
    disconnect!();
    await vi.waitFor(() => {
      const errors = posted.filter((m) => m?.payload?.type === 'response' && m.payload.error);
      expect(errors.map((m) => m.payload.id).sort()).toEqual([1, 2]);
      expect(errors.every((m) => /断开/.test(m.payload.error))).toBe(true);
    });
  });
});
