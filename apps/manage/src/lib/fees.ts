/** Pool fees are hundredths of a percent: 20 = 0.20%. */
export function hundredthsToPercent(units: number): string {
  if (!Number.isFinite(units)) return '';
  const pct = units / 100;
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function percentToHundredths(text: string): number {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error('费率必须是百分比，最多两位小数');
  const [i, f = ''] = t.split('.');
  const n = Number(i) * 100 + Number((f + '00').slice(0, 2));
  if (!Number.isInteger(n) || n < 0 || n > 10000) throw new Error('费率须在 0% 到 100% 之间');
  return n;
}
