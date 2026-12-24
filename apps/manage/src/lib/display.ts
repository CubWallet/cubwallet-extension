/** Display helpers for grouped integers and compact prices. */

/** Insert thousands separators into a plain numeric string. Leaves other text unchanged. */
export function formatGroupedNumber(value: string | number | null | undefined): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return raw;
  const neg = raw.startsWith('-');
  const body = neg ? raw.slice(1) : raw;
  const [intPart, frac] = body.split('.') as [string, string?];
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${frac != null ? `.${frac}` : ''}`;
}

export function isGlobalReadonlyHint(hint: string | null | undefined): boolean {
  const text = String(hint ?? '').trim();
  if (!text) return false;
  return /未检测到小熊钱包|请先连接钱包|未安装小熊钱包|CubWallet was not detected|Connect (the |your )?wallet|Please connect/i.test(text);
}
