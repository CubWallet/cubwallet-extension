/**
 * Shared wallet-password failure counter and exponential backoff.
 * State lives in chrome.storage.session so a recycled service worker cannot skip the cooldown.
 */
export const PASSWORD_LIMIT_KEY = 'pwAttemptLimit';

/** Cooldown after the 3rd, 4th, 5th, 6th and later consecutive failures. */
export const PASSWORD_COOLDOWN_MS = [2_000, 5_000, 15_000, 30_000, 60_000] as const;

export interface PasswordLimitRecord {
  fails: number;
  until: number;
}

function asRecord(raw: unknown): PasswordLimitRecord {
  if (!raw || typeof raw !== 'object') return { fails: 0, until: 0 };
  const rec = raw as { fails?: unknown; until?: unknown };
  const fails = typeof rec.fails === 'number' && Number.isFinite(rec.fails) ? Math.max(0, Math.floor(rec.fails)) : 0;
  const until = typeof rec.until === 'number' && Number.isFinite(rec.until) ? rec.until : 0;
  return { fails, until };
}

async function readLimit(): Promise<PasswordLimitRecord> {
  try {
    const r = await chrome.storage.session.get(PASSWORD_LIMIT_KEY);
    return asRecord(r[PASSWORD_LIMIT_KEY]);
  } catch {
    return { fails: 0, until: 0 };
  }
}

async function writeLimit(rec: PasswordLimitRecord): Promise<void> {
  try {
    await chrome.storage.session.set({ [PASSWORD_LIMIT_KEY]: rec });
  } catch { /* session storage is best-effort in tests without chrome */ }
}

export function passwordCooldownMs(fails: number): number {
  if (fails < 3) return 0;
  const idx = Math.min(fails - 3, PASSWORD_COOLDOWN_MS.length - 1);
  return PASSWORD_COOLDOWN_MS[idx]!;
}

export function passwordLimitMessage(until: number, now = Date.now()): string {
  const sec = Math.max(1, Math.ceil((until - now) / 1000));
  return `密码尝试过于频繁,请 ${sec} 秒后再试`;
}

/** Reject the attempt while a cooldown is active. Does not increment the failure count. */
export async function assertPasswordAttemptAllowed(now = Date.now()): Promise<void> {
  const rec = await readLimit();
  if (rec.until > now) throw new Error(passwordLimitMessage(rec.until, now));
}

export async function notePasswordFailure(now = Date.now()): Promise<PasswordLimitRecord> {
  const prev = await readLimit();
  const fails = prev.fails + 1;
  const wait = passwordCooldownMs(fails);
  const rec = { fails, until: wait ? now + wait : 0 };
  await writeLimit(rec);
  return rec;
}

export async function notePasswordSuccess(): Promise<void> {
  try {
    await chrome.storage.session.remove(PASSWORD_LIMIT_KEY);
  } catch { /* */ }
}

/** Run a password check under the shared limiter. Wrong-password errors increment the counter. */
export async function withPasswordAttempt<T>(fn: () => Promise<T>): Promise<T> {
  await assertPasswordAttemptAllowed();
  try {
    const result = await fn();
    await notePasswordSuccess();
    return result;
  } catch (e) {
    if ((e as Error)?.message === '密码错误') await notePasswordFailure();
    throw e;
  }
}
