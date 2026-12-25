import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INT64_LIMIT, limitOrderAmounts } from '../apps/trade/src/lib/market';
import { invertDecimalPrice, restoreCanonicalPrice, shownLimitPrice } from '../apps/trade/src/lib/price-invert';
import { Chain, MAINNET_CHAIN_ID } from '../apps/trade/src/lib/chain';
import {
  accountFromEventList, applyNetworkRead, isLiveAccountLoad, pickSilentAccount, signingBlocked,
} from '../apps/trade/src/lib/wallet-session';
import { createSubmitLock } from '../apps/trade/src/lib/submit-lock';
import { highImpactNeedsAck, swapSubmitBlocked, assertTradeSwapConfirm } from '../apps/trade/src/lib/swap-gate';
import { PRICE_IMPACT_HIGH_BPS } from '../src/lib/swap';
import { nextPollFailCount, pollBecameStale } from '../apps/trade/src/lib/poll-stale';
import { lookalikeOf } from '../src/lib/whitelist';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('P1-3 limitOrderAmounts boundaries', () => {
  it('rejects a sell whose receive floors to 0', () => {
    expect(() => limitOrderAmounts('sell', 1n, '0.0000001', 4, 5)).toThrow(/大于 0|greater than 0/);
  });
  it('rejects amounts at or above 2^63', () => {
    expect(() => limitOrderAmounts('sell', INT64_LIMIT, '1', 0, 0)).toThrow(/64|integer/);
    expect(() => limitOrderAmounts('buy', INT64_LIMIT, '1', 0, 0)).toThrow(/64|integer/);
    expect(() => limitOrderAmounts('sell', INT64_LIMIT - 1n, '2', 0, 0)).toThrow(/64|integer/);
  });
  it('still accepts ordinary amounts', () => {
    expect(limitOrderAmounts('sell', 10001n, '0.0791', 4, 5)).toEqual({ sell: 10001n, receive: 7910n });
  });
});

describe('P1-4 invert without float drift', () => {
  it('uses decimal reciprocal and restores the original quote when flipping back', () => {
    const original = '0.0791';
    const inverted = invertDecimalPrice(original, 12);
    expect(inverted).toBe('12.642225031606');
    expect(shownLimitPrice(original, true, null, 12)).toBe(inverted);
    expect(shownLimitPrice(original, false, null, 12)).toBe(original);
    expect(restoreCanonicalPrice(original)).toBe(original);
    expect(invertDecimalPrice('2', 8)).toBe('0.5');
    expect(invertDecimalPrice('0.5', 8)).toBe('2');
  });
  it('does not use Number or 1/n on the trade invert path', () => {
    const panel = read('apps/trade/src/components/TradePanel.tsx');
    expect(panel).toContain('shownLimitPrice');
    expect(panel).toContain('canonicalFromInvertedInput');
    expect(panel).not.toMatch(/1\s*\/\s*Number\(/);
    expect(panel).not.toMatch(/formatOrderPrice\(1\s*\/\s*n/);
    expect(panel).toContain("t('中间价', 'Mid')");
    expect(panel).not.toContain("t('市价', 'Market')");
  });
});

type Handler = (msg: { id: number; method: string; params: unknown[] }, socket: FakeSocket) => void;

class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  onopen: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  closed = false;
  sent: Array<{ id: number; method: string; params: unknown[] }> = [];
  constructor(readonly url: string, private readonly handler: Handler) {
    queueMicrotask(() => {
      if (this.closed) return;
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(data: string) {
    const msg = JSON.parse(data) as { id: number; method: string; params: unknown[] };
    this.sent.push(msg);
    this.handler(msg, this);
  }
  reply(id: number, result: unknown) {
    this.onmessage?.({ data: JSON.stringify({ id, result }) });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
}

describe('P1-8 Chain old socket close', () => {
  const sockets: FakeSocket[] = [];
  const OrigWS = globalThis.WebSocket;

  afterEach(() => {
    for (const s of sockets) s.close();
    sockets.length = 0;
    globalThis.WebSocket = OrigWS;
  });

  function install(hang: Set<string>) {
    sockets.length = 0;
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = class extends FakeSocket {
      constructor(url: string) {
        super(url, (msg, sock) => {
          const method = msg.params[1];
          if (method === 'get_chain_id') { sock.reply(msg.id, MAINNET_CHAIN_ID); return; }
          if (hang.has(String(method))) return;
          sock.reply(msg.id, { method, echo: msg.params[2] });
        });
        sockets.push(this);
      }
    };
    (globalThis as unknown as { WebSocket: { OPEN: number } }).WebSocket.OPEN = 1;
  }

  it('late close of a replaced socket does not reject the new connection pending calls', async () => {
    const hang = new Set<string>(['get_ticker']);
    install(hang);
    const c = new Chain(['wss://api.bitshares.dev']);
    await c.db('get_dynamic_global_properties');
    const first = sockets[0]!;
    const hanging = c.call('database', 'get_ticker', ['BTS', 'CNY'], false);
    await Promise.resolve();
    first.close();
    await expect(hanging).rejects.toThrow(/closed/);

    hang.clear();
    await c.db('get_dynamic_global_properties');
    expect(sockets.length).toBeGreaterThan(1);
    const second = sockets[sockets.length - 1]!;
    hang.add('get_ticker');
    let settled = false;
    const pending = c.call('database', 'get_ticker', ['BTS', 'USD'], false).then(
      (v) => { settled = true; return v; },
      (e) => { settled = true; throw e; },
    );
    await Promise.resolve();
    await Promise.resolve();
    first.onclose?.();
    await Promise.resolve();
    expect(settled).toBe(false);
    const req = second.sent.find((m) => m.params[1] === 'get_ticker' && (m.params[2] as string[])[1] === 'USD');
    expect(req).toBeTruthy();
    second.reply(req!.id, { latest: '1.23' });
    await expect(pending).resolves.toEqual({ latest: '1.23' });
  });
});

describe('P1-1 / P1-2 / P1-10 wallet session helpers', () => {
  it('takes the first accountsChanged payload item as the current account and clears on empty/lock lists', () => {
    expect(accountFromEventList([{ id: '1.2.9', name: 'bob' }, { id: '1.2.1', name: 'alice' }])).toEqual({ id: '1.2.9', name: 'bob' });
    expect(accountFromEventList([])).toBeNull();
    expect(pickSilentAccount([{ id: '1.2.9', name: 'bob' }, { id: '1.2.1', name: 'alice' }])).toEqual({ id: '1.2.9', name: 'bob' });
  });
  it('failed chain id read keeps the previous wrong-network block and marks unknown', () => {
    expect(applyNetworkRead('testnet', { ok: false })).toEqual({ wrongNetwork: 'testnet', networkUnknown: true });
    expect(applyNetworkRead(null, { ok: false })).toEqual({ wrongNetwork: null, networkUnknown: true });
    expect(signingBlocked(null, true)).toBe(true);
    expect(signingBlocked('testnet', false)).toBe(true);
    expect(applyNetworkRead('testnet', { ok: true, mainnet: true, network: 'mainnet' })).toEqual({ wrongNetwork: null, networkUnknown: false });
    expect(signingBlocked(null, false)).toBe(false);
  });
  it('drops stale account loads by generation and snapshot', () => {
    expect(isLiveAccountLoad(2, 2, '1.2.1', '1.2.1')).toBe(true);
    expect(isLiveAccountLoad(1, 2, '1.2.1', '1.2.1')).toBe(false);
    expect(isLiveAccountLoad(2, 2, '1.2.1', '1.2.9')).toBe(false);
  });
  it('wallet context subscribes and unsubscribes account, lock and chain events', () => {
    const src = read('apps/trade/src/lib/wallet-ctx.tsx');
    expect(src).toContain("p.on('accountsChanged'");
    expect(src).toContain("p.on('lock'");
    expect(src).toContain("p.on('chainChanged'");
    expect(src).toContain("removeListener('accountsChanged'");
    expect(src).toContain("removeListener('lock'");
    expect(src).toContain("removeListener('chainChanged'");
    expect(src).toContain('pickSilentAccount');
    expect(src).toContain('connectedAccounts(p)');
    expect(src).toContain('3500');
    expect(src).toContain('9000');
    expect(src).toContain('clearRefreshTimers');
    expect(src).toContain('networkUnknown');
  });
});

describe('P1-6 / P1-7 submit lock and high-impact gate', () => {
  it('sync lock rejects a second acquire until release', () => {
    const lock = createSubmitLock();
    expect(lock.tryAcquire()).toBe(true);
    expect(lock.tryAcquire()).toBe(false);
    lock.release();
    expect(lock.tryAcquire()).toBe(true);
  });
  it('high impact requires an explicit acknowledgement', () => {
    expect(highImpactNeedsAck(PRICE_IMPACT_HIGH_BPS, false)).toBe(true);
    expect(highImpactNeedsAck(PRICE_IMPACT_HIGH_BPS, true)).toBe(false);
    expect(swapSubmitBlocked({ priceImpactBps: PRICE_IMPACT_HIGH_BPS, ackHighImpact: false, restriction: null })).toBe(true);
    expect(swapSubmitBlocked({ priceImpactBps: PRICE_IMPACT_HIGH_BPS, ackHighImpact: true, restriction: 'blocked' })).toBe(true);
    expect(swapSubmitBlocked({ priceImpactBps: 10, ackHighImpact: false, restriction: null })).toBe(false);
    expect(() => assertTradeSwapConfirm({ priceImpactBps: PRICE_IMPACT_HIGH_BPS })).toThrow();
    expect(() => assertTradeSwapConfirm({ priceImpactBps: PRICE_IMPACT_HIGH_BPS, ackHighImpact: true })).not.toThrow();
  });
  it('wires the lock and confirmation UI into signing entry points', () => {
    const panel = read('apps/trade/src/components/TradePanel.tsx');
    const token = read('apps/trade/src/pages/Token.tsx');
    const portfolio = read('apps/trade/src/pages/Portfolio.tsx');
    const edit = read('apps/trade/src/components/EditOrder.tsx');
    expect(panel).toContain('createSubmitLock');
    expect(panel).toContain('high-impact-ack');
    expect(panel).toContain('marketRestriction');
    expect(token).toContain('createSubmitLock');
    expect(portfolio).toContain('createSubmitLock');
    expect(edit).toContain('createSubmitLock');
    expect(token).toContain('lookalikeOf');
    expect(token).toContain('book-stale');
  });
});

describe('P1-8 / P1-9 poll stale and market cache', () => {
  it('marks previously loaded poll data stale after a failure and clears on success', () => {
    expect(pollBecameStale(nextPollFailCount(0, false), true)).toBe(true);
    expect(pollBecameStale(nextPollFailCount(1, true), true)).toBe(false);
    expect(pollBecameStale(1, false)).toBe(false);
  });
  it('clears asset caches when switching nodes and versions market loads', () => {
    const data = read('apps/trade/src/lib/data.tsx');
    expect(data).toContain('loadGen');
    expect(data).toContain('assetsRef.current = new Map()');
    expect(data).toContain('pollBecameStale');
    expect(data).toContain('stale');
  });
});

describe('P1-5 unverified and lookalike warnings', () => {
  it('flags lookalike symbols and shows asset ids before opening unverified search hits', () => {
    expect(lookalikeOf('H0NEST.USD', [{ id: '1.3.105', symbol: 'HONEST.USD' }])).toBe('HONEST.USD');
    const header = read('apps/trade/src/components/Header.tsx');
    const token = read('apps/trade/src/pages/Token.tsx');
    expect(header).toContain('search-unverified-confirm');
    expect(header).toContain('pending.id');
    expect(token).toContain('unverified-quote');
    expect(token).toContain('wlById.get(quote.id)');
    expect(token).toContain('lookalike-ack');
  });
});
