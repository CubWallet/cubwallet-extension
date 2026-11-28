/** Integer-only amount formatting/parsing (no floating point). */
export function formatAmount(raw: string | number | bigint, precision: number): string {
  let v = BigInt(raw);
  const neg = v < 0n;
  if (neg) v = -v;
  const s = v.toString().padStart(precision + 1, '0');
  const int = s.slice(0, s.length - precision) || '0';
  let frac = precision > 0 ? s.slice(s.length - precision) : '';
  frac = frac.replace(/0+$/, '');
  const intFmt = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + intFmt + (frac ? '.' + frac : '');
}

export function parseAmount(input: string, precision: number): bigint {
  const t = input.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('金额格式无效');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > precision) throw new Error(`该资产最多 ${precision} 位小数`);
  const v = BigInt(i + f.padEnd(precision, '0'));
  if (v <= 0n) throw new Error('金额必须大于 0');
  if (v >= 2n ** 63n) throw new Error('金额过大');
  return v;
}
