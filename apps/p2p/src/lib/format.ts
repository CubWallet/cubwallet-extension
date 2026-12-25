/** 金额、法币和账户号格式。USD 精度 4 位，法币向上取整到分。 */

export const ACCOUNT_RE = /^1\.2\.(0|[1-9]\d*)$/;
export const ASSET_RE = /^1\.3\.(0|[1-9]\d*)$/;
export const COMMITTEE_ACCOUNT = '1.2.0';
export const BTS_ASSET = '1.3.0';
export const USD_ASSET = '1.3.121';
export const USD_PRECISION = 4;
export const PAY_METHODS = ['alipay', 'wechat', 'bank'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export function parseDecimal(s: string, maxScale: number): { units: bigint; scale: number } | null {
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  if (!whole || (whole.length > 1 && whole.startsWith('0'))) return null;
  if (frac.length > maxScale) return null;
  const units = BigInt(whole + frac);
  if (units <= 0n) return null;
  return { units, scale: frac.length };
}

export function fiatCents(usdUnits: bigint, price: string, precision = USD_PRECISION): bigint | null {
  const parsed = parseDecimal(price, 8);
  if (!parsed || usdUnits < 0n) return null;
  const den = 10n ** BigInt(parsed.scale + precision);
  const num = usdUnits * parsed.units * 100n;
  if (den === 0n) return null;
  return (num + den - 1n) / den;
}

export function formatFiat(cents: bigint): string {
  const v = cents < 0n ? -cents : cents;
  const frac = (v % 100n).toString().padStart(2, '0');
  return `${v / 100n}.${frac}`;
}

export function usdToUnits(human: string): string | null {
  const text = human.replace(/,/g, '');
  if (!/^(0|[1-9]\d*)(\.\d{1,4})?$/.test(text) || text.endsWith('.')) return null;
  const [whole, frac = ''] = text.split('.');
  if (whole!.length > 1 && whole!.startsWith('0')) return null;
  const units = BigInt(whole + frac.padEnd(4, '0'));
  return units > 0n ? units.toString() : null;
}

export function groupDecimal(value: string): string {
  const [whole, frac] = value.split('.');
  const grouped = (whole ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac != null && frac !== '' ? `${grouped}.${frac}` : grouped;
}

function formatUnits(amount: string, precision: number, minFrac: number): string {
  const value = BigInt(amount);
  const scale = 10n ** BigInt(precision);
  const whole = value / scale;
  let frac = (value % scale).toString().padStart(precision, '0');
  while (frac.length > minFrac && frac.endsWith('0')) frac = frac.slice(0, -1);
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function formatUsdAmount(amount: string): string {
  return groupDecimal(formatUnits(amount, 4, 2));
}

export function cnyLimit(usdAmount: string, price: string): string | null {
  let units: bigint;
  try { units = BigInt(usdAmount); } catch { return null; }
  const cents = fiatCents(units, price);
  return cents == null ? null : groupDecimal(formatFiat(cents));
}

export function parseAmountFilter(input: string): bigint | null | undefined {
  const text = input.trim().replace(/,/g, '');
  if (!text) return undefined;
  if (!/^(0|[1-9]\d*)(\.\d{0,2})?$/.test(text) || text.endsWith('.')) return null;
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole ?? '0') * 100n + BigInt(frac.padEnd(2, '0'));
}

export function windowWords(secs: number): [string, string] {
  if (secs > 0 && secs % 3600 === 0) {
    const hours = secs / 3600;
    return [`${hours} 小时`, hours === 1 ? '1 hour' : `${hours} hours`];
  }
  if (secs > 0 && secs % 60 === 0) {
    const minutes = secs / 60;
    return [`${minutes} 分钟`, minutes === 1 ? '1 minute' : `${minutes} minutes`];
  }
  return [`${secs} 秒`, secs === 1 ? '1 second' : `${secs} seconds`];
}

export function payWindowLabel(secs: number): string {
  return windowWords(secs)[0];
}

export function formatRemain(secs: number | null): string {
  if (secs == null) return '—';
  if (secs <= 0) return '已到时';
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const rest = secs % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  return `${minutes} 分钟 ${rest} 秒`;
}

export function remainSecs(start: number | null | undefined, window: number | null | undefined, now: number): number | null {
  if (start == null || window == null) return null;
  return start + window - now;
}
