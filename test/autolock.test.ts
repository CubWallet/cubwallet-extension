import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dappMethodTouchesAutoLock } from '../src/lib/dapp-activity';

// Fake chrome.storage.session / chrome.alarms shared by every "service worker" instance in a test:
// a worker restart loses closures but keeps storage.session and alarms, like the browser does.
type Bag = Record<string, unknown>;
let sessionData: Bag;
let alarmTable: Map<string, { when: number }>;
let localData: Bag;

function installChrome() {
  sessionData = {};
  localData = {};
  alarmTable = new Map();
  const area = (bag: () => Bag) => ({
    async get(keys?: string | string[]) {
      const b = bag();
      const ks = keys === undefined ? Object.keys(b) : Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(ks.filter((k) => k in b).map((k) => [k, structuredClone(b[k])]));
    },
    async set(o: Bag) { Object.assign(bag(), structuredClone(o)); },
    async remove(keys: string | string[]) { for (const k of Array.isArray(keys) ? keys : [keys]) delete bag()[k]; },
  });
  (globalThis as any).chrome = {
    storage: { session: area(() => sessionData), local: area(() => localData) },
    alarms: {
      async create(name: string, info: { when: number }) { alarmTable.set(name, { when: info.when }); },
      async get(name: string) { return alarmTable.get(name); },
      async clear(name: string) { return alarmTable.delete(name); },
    },
  };
}

async function freshWorker(opts: { minutes?: number } = {}) {
  vi.resetModules(); // a recycled service worker: new module instance, no in-memory state
  const store = await import('../src/background/store');
  const { createAutoLock } = await import('../src/background/autolock');
  const locked = vi.fn();
  const ctl = createAutoLock({
    store,
    alarms: (globalThis as any).chrome.alarms,
    minutes: async () => opts.minutes ?? 15,
    onLocked: locked,
  });
  return { store, ctl, locked, minutes: opts.minutes ?? 15 };
}

const MIN = 60_000;
const KEY = new Uint8Array(32).map((_, i) => i + 1);

async function unlock(w: Awaited<ReturnType<typeof freshWorker>>, minutes = w.minutes) {
  await w.store.setSessionKey(KEY, w.store.lockDeadlineFor(minutes));
  await w.ctl.arm();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-07T01:00:00Z'));
  installChrome();
});
afterEach(() => { vi.useRealTimers(); });

describe('session key storage', () => {
  it('keeps key + deadline only in storage.session, never in storage.local', async () => {
    const w = await freshWorker();
    await unlock(w);
    expect(Object.keys(sessionData).sort()).toEqual(['lockDeadline', 'vaultKey']);
    expect(Object.keys(localData)).toEqual([]);
    expect(await w.store.getSessionKey()).toEqual(KEY);
  });

  it('a record without a deadline (written by an older build) counts as locked', async () => {
    const w = await freshWorker();
    sessionData['vaultKey'] = 'AAAA';
    expect(await w.store.getSessionKey()).toBeNull();
    expect(sessionData['vaultKey']).toBeUndefined();
  });

  it('returns null and wipes the record once the deadline has passed', async () => {
    const w = await freshWorker({ minutes: 5 });
    await unlock(w);
    vi.advanceTimersByTime(5 * MIN - 1);
    expect(await w.store.getSessionKey()).toEqual(KEY);
    vi.advanceTimersByTime(1);
    expect(await w.store.getSessionKey()).toBeNull();
    expect(sessionData).toEqual({});
  });

  it('treats an implausibly far deadline (clock moved backwards) as expired', async () => {
    const w = await freshWorker();
    await w.store.setSessionKey(KEY, Date.now() + 24 * 60 * MIN);
    expect(await w.store.getSessionKey()).toBeNull();
  });

  it('clamps the configured minutes to 1..240', async () => {
    const { lockDeadlineFor } = await import('../src/background/store');
    const t = Date.now();
    expect(lockDeadlineFor(0, t)).toBe(t + MIN);
    expect(lockDeadlineFor(9999, t)).toBe(t + 240 * MIN);
    expect(lockDeadlineFor(NaN, t)).toBe(t + 15 * MIN);
  });

  it('extendSessionDeadline refuses to revive a locked session', async () => {
    const w = await freshWorker();
    expect(await w.store.extendSessionDeadline(Date.now() + MIN)).toBe(false);
    expect(sessionData).toEqual({});
  });
});

describe('auto-lock controller', () => {
  it('stays unlocked across service-worker restarts, then locks at the deadline', async () => {
    const w1 = await freshWorker();
    await unlock(w1);
    // the worker is recycled 40 s later, again after 5 min and again after 14 min: still unlocked every time
    for (const wait of [40_000, 5 * MIN, 8 * MIN]) {
      vi.advanceTimersByTime(wait);
      const w = await freshWorker();
      await w.ctl.enforce();
      expect(await w.store.getSessionKey()).toEqual(KEY);
      expect(w.locked).not.toHaveBeenCalled();
    }
    // now ~13m40s in; the deadline is 15 min after unlock
    vi.advanceTimersByTime(80_000);
    const w = await freshWorker();
    await w.ctl.enforce();
    expect(await w.store.getSessionKey()).toBeNull();
    expect(w.locked).toHaveBeenCalledTimes(1);
    expect(alarmTable.has('bts-autolock')).toBe(false);
  });

  it('activity (popup / dApp request / signing) pushes the deadline out, measured from the last activity', async () => {
    const w = await freshWorker();
    await unlock(w);
    vi.advanceTimersByTime(10 * MIN);
    await w.ctl.touch(); // e.g. a dApp request after 10 min
    const d = await w.store.getSessionDeadline();
    expect(d).toBe(Date.now() + 15 * MIN);
    expect(alarmTable.get('bts-autolock')!.when).toBe(d);
    vi.advanceTimersByTime(14 * MIN); // 24 min after unlock, 14 after the last activity
    const w2 = await freshWorker();
    await w2.ctl.enforce();
    expect(await w2.store.getSessionKey()).toEqual(KEY);
    vi.advanceTimersByTime(MIN);
    await w2.ctl.enforce();
    expect(await w2.store.getSessionKey()).toBeNull();
  });

  it('touch is throttled but never extends past what the next touch would', async () => {
    const w = await freshWorker();
    await unlock(w);
    const d0 = await w.store.getSessionDeadline();
    vi.advanceTimersByTime(1_000);
    await w.ctl.touch(); // first touch writes
    const d1 = await w.store.getSessionDeadline();
    expect(d1).toBe(Date.now() + 15 * MIN);
    vi.advanceTimersByTime(1_000);
    await w.ctl.touch(); // inside the 5 s window: skipped
    expect(await w.store.getSessionDeadline()).toBe(d1);
    vi.advanceTimersByTime(5_000);
    await w.ctl.touch();
    expect((await w.store.getSessionDeadline())!).toBeGreaterThan(d1!);
    expect(d1!).toBeGreaterThan(d0!);
  });

  it('touch while locked does nothing (cannot resurrect a session)', async () => {
    const w = await freshWorker();
    await w.ctl.touch();
    expect(sessionData).toEqual({});
    expect(alarmTable.size).toBe(0);
  });

  it('locks on wake when the alarm never fired (machine asleep past the deadline)', async () => {
    const w1 = await freshWorker();
    await unlock(w1, 15);
    alarmTable.clear(); // alarm lost / skipped
    vi.advanceTimersByTime(3 * 60 * MIN); // laptop slept for 3 h
    const w = await freshWorker();
    await w.ctl.enforce(); // what a starting worker runs
    expect(await w.store.getSessionKey()).toBeNull();
    expect(sessionData).toEqual({});
  });

  it('the alarm firing after the record was already wiped still notifies dApps', async () => {
    const w1 = await freshWorker({ minutes: 5 });
    await unlock(w1);
    vi.advanceTimersByTime(6 * MIN);
    expect(await w1.store.getSessionKey()).toBeNull(); // a request noticed the expiry first, wiping the record
    alarmTable.delete('bts-autolock'); // one-shot alarm has fired
    await w1.ctl.enforce(true);
    expect(w1.locked).toHaveBeenCalledTimes(1);
  });

  it('a stale early alarm does not lock a session whose deadline moved later', async () => {
    const w = await freshWorker();
    await unlock(w, 15);
    vi.advanceTimersByTime(14 * MIN);
    await w.ctl.touch();
    vi.advanceTimersByTime(MIN); // original deadline reached
    await w.ctl.enforce(true);
    expect(await w.store.getSessionKey()).toEqual(KEY);
    expect(w.locked).not.toHaveBeenCalled();
  });

  it('re-creates a missing alarm for a still-valid deadline when a worker starts', async () => {
    const w1 = await freshWorker();
    await unlock(w1);
    const d = await w1.store.getSessionDeadline();
    alarmTable.clear();
    const w = await freshWorker();
    await w.ctl.enforce();
    expect(alarmTable.get('bts-autolock')!.when).toBe(d);
  });

  it('an explicit lock wipes the session and the alarm and notifies', async () => {
    const w = await freshWorker();
    await unlock(w);
    await w.ctl.lock();
    expect(sessionData).toEqual({});
    expect(alarmTable.size).toBe(0);
    expect(w.locked).toHaveBeenCalledTimes(1);
    expect(await w.store.getSessionKey()).toBeNull();
  });

  it('changing the idle period re-arms from now', async () => {
    const w = await freshWorker({ minutes: 60 });
    await unlock(w, 15);  // unlocked under a 15 min setting, then the user picks 60
    vi.advanceTimersByTime(10 * MIN);
    await w.ctl.arm();
    expect(await w.store.getSessionDeadline()).toBe(Date.now() + 60 * MIN);
  });
});

describe('dApp activity and auto-lock', () => {
  it('does not treat read-only dApp probes as activity', () => {
    expect(dappMethodTouchesAutoLock('bts_chainId')).toBe(false);
    expect(dappMethodTouchesAutoLock('bts_accounts')).toBe(false);
    expect(dappMethodTouchesAutoLock('ping')).toBe(false);
  });

  it('treats user and privileged dApp methods as activity', () => {
    for (const method of ['bts_requestAccounts', 'bts_signTransaction', 'bts_signActiveTransaction', 'bts_signAndBroadcast', 'bts_signMessage', 'bts_memoCrypt', 'bts_openAccountRekey']) {
      expect(dappMethodTouchesAutoLock(method), method).toBe(true);
    }
  });

  it('the dApp port no longer touches auto-lock on every message', () => {
    const bg = readFileSync(join(__dirname, '..', 'src/background/index.ts'), 'utf8');
    expect(bg).toContain('if (dappMethodTouchesAutoLock(msg.method)) void touch();');
    const portHandler = bg.slice(bg.indexOf('port.onMessage.addListener'));
    expect(portHandler).toContain('dappMethodTouchesAutoLock(msg.method)');
    expect(portHandler).not.toMatch(/typeof msg\.method !== 'string'\) return;\s*void touch\(\);/);
  });

  it('read-only dApp traffic leaves the original lock deadline unchanged', async () => {
    const w = await freshWorker();
    await unlock(w);
    const deadline = await w.store.getSessionDeadline();
    vi.advanceTimersByTime(10 * MIN);
    if (dappMethodTouchesAutoLock('bts_chainId') || dappMethodTouchesAutoLock('bts_accounts')) await w.ctl.touch();
    expect(await w.store.getSessionDeadline()).toBe(deadline);
    vi.advanceTimersByTime(5 * MIN);
    await w.ctl.enforce();
    expect(await w.store.getSessionKey()).toBeNull();
  });
});
