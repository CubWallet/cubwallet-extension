/**
 * Manage-page time inputs use the browser's local timezone.
 * BitShares chain timestamps are UTC without a zone suffix (`YYYY-MM-DDTHH:mm:ss`).
 */

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function localTimeZoneLabel(timeZone?: string): string {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(new Date());
    let off = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    off = off.replace(/^GMT/i, '').replace(':00', '');
    if (off === '' || off === '0') off = '+0';
    if (off && !off.startsWith('+') && !off.startsWith('-')) off = `+${off}`;
    return off ? `${zone} (GMT${off})` : zone;
  } catch {
    return zone;
  }
}

/** Value for `<input type="datetime-local">` from a Date in local time. */
export function dateToLocalInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function nowLocalInput(now = new Date()): string {
  return dateToLocalInput(now);
}

export function plusDaysLocalInput(days: number, now = new Date()): string {
  return dateToLocalInput(new Date(now.getTime() + days * 86400_000));
}

/** Convert a chain UTC timestamp into a datetime-local value. */
export function chainTimeToLocalInput(chain: string): string {
  const raw = String(chain ?? '').trim();
  if (!raw) return '';
  const ms = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`);
  if (!Number.isFinite(ms)) return '';
  return dateToLocalInput(new Date(ms));
}

/**
 * Convert a datetime-local (or local `YYYY-MM-DDTHH:mm[:ss]`) value into chain UTC.
 * Empty input is rejected so callers can substitute "now" explicitly.
 */
export function localInputToChainTime(input: string): string {
  const raw = input.trim().replace(' ', 'T');
  if (!raw) throw new Error('请填写本地时间');
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (!m) throw new Error('时间格式无效，请使用本地日期时间');
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
  if (!Number.isFinite(date.getTime())) throw new Error('时间格式无效，请使用本地日期时间');
  return date.toISOString().slice(0, 19);
}

export function localInputToChainTimeOrNow(input: string, now = new Date()): string {
  return input.trim() ? localInputToChainTime(input) : now.toISOString().slice(0, 19);
}
