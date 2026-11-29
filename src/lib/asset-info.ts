/** BitShares asset flag / permission bit names (chain `asset_issuer_permission_flags`). */
export const ASSET_FLAG_BITS: { bit: number; zh: string; en: string }[] = [
  { bit: 0x01, zh: '收取市场手续费', en: 'Charge market fee' },
  { bit: 0x02, zh: '白名单', en: 'Whitelist' },
  { bit: 0x04, zh: '发行人覆盖权限', en: 'Override authority' },
  { bit: 0x08, zh: '限制转账', en: 'Transfer restricted' },
  { bit: 0x10, zh: '禁止强制清算', en: 'Disable force settle' },
  { bit: 0x20, zh: '全局清算', en: 'Global settle' },
  { bit: 0x40, zh: '禁止机密转账', en: 'Disable confidential' },
  { bit: 0x80, zh: '见证人喂价', en: 'Witness-fed' },
  { bit: 0x100, zh: '理事会喂价', en: 'Committee-fed' },
];

export function flagNames(mask: number | undefined | null): { zh: string; en: string }[] {
  const n = Number(mask ?? 0);
  if (!Number.isFinite(n) || n === 0) return [];
  return ASSET_FLAG_BITS.filter((f) => (n & f.bit) !== 0).map(({ zh, en }) => ({ zh, en }));
}

export function formatFlagSummary(mask: number | undefined | null, lang: 'zh' | 'en'): string {
  const names = flagNames(mask);
  if (!names.length) return lang === 'en' ? 'None' : '无';
  return names.map((n) => (lang === 'en' ? n.en : n.zh)).join(', ');
}

export interface ParsedAssetDescription {
  main: string;
  shortName?: string;
  raw: string;
}

export function parseAssetDescription(raw: unknown): ParsedAssetDescription {
  const s = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  const t = s.trim();
  if (!t) return { main: '', raw: s };
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t) as Record<string, unknown>;
      const main = String(j.main ?? j.short_name ?? '');
      const shortName = j.short_name != null ? String(j.short_name) : undefined;
      return { main: main || shortName || '', shortName, raw: s };
    } catch {
      return { main: t, raw: s };
    }
  }
  return { main: t, raw: s };
}

export function marketFeePercent(raw: unknown): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // chain stores percent in hundredths of a percent (100 = 1%)
  return n / 100;
}
