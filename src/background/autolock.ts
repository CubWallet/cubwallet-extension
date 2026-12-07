import * as sessionStore from './store';

/**
 * Auto-lock controller. All state lives in chrome.storage.session (see store.ts), none in this closure
 * besides a throttle stamp, so a freshly started service worker behaves exactly like the old one.
 */
export interface AutoLockDeps {
  store: Pick<typeof sessionStore, 'extendSessionDeadline' | 'getSessionDeadline' | 'clearSessionKey' | 'lockDeadlineFor'>;
  alarms: {
    create(name: string, info: { when: number }): Promise<void> | void;
    get(name: string): Promise<unknown> | unknown;
    clear(name: string): Promise<unknown> | unknown;
  };
  /** configured idle period in minutes */
  minutes(): Promise<number>;
  /** called after the wallet was locked (broadcast to dApps) */
  onLocked(): void;
  alarmName?: string;
  /** minimum gap between two activity-driven deadline writes (ms) */
  throttleMs?: number;
}

export function createAutoLock(deps: AutoLockDeps) {
  const name = deps.alarmName ?? 'bts-autolock';
  const throttle = deps.throttleMs ?? 5_000;
  let lastTouch = 0;

  /** Restart the idle period from now: absolute deadline in storage.session + an alarm as wake-up call. */
  async function arm() {
    const at = deps.store.lockDeadlineFor(await deps.minutes());
    if (!(await deps.store.extendSessionDeadline(at))) return; // locked: nothing to arm
    await deps.alarms.create(name, { when: at });
  }

  async function lock() {
    await deps.store.clearSessionKey();
    await deps.alarms.clear(name);
    deps.onLocked();
  }

  /**
   * Lock when the deadline has passed (run on every worker start and on the alarm); otherwise make sure
   * the alarm for the pending deadline exists. The stored deadline is authoritative, the alarm is not.
   */
  async function enforce(fromAlarm = false) {
    const deadline = await deps.store.getSessionDeadline();
    if (deadline === null) {
      // locked, or the record just expired (reading it wipes it): finish locking so dApps hear about it and
      // the alarm is dropped. A fired one-shot alarm is already gone, hence `fromAlarm`.
      if (fromAlarm || (await deps.alarms.get(name))) await lock();
      return;
    }
    if (Date.now() >= deadline) await lock();
    else if (!(await deps.alarms.get(name))) await deps.alarms.create(name, { when: deadline });
  }

  /** Wallet activity (popup action, dApp request, signing): restart the idle period. */
  async function touch() {
    if (Date.now() - lastTouch < throttle) return;
    lastTouch = Date.now();
    await arm();
  }

  return { arm, lock, enforce, touch };
}
