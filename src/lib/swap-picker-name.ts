/** Swap picker subtitle. Same rule as the plugin AssetPicker: whitelist name when verified, otherwise the asset id. */
export function swapPickerSubtitle(input: {
  verified?: boolean;
  whitelistName?: string | null;
  id: string;
  tvlBts?: number | null;
  searching?: boolean;
  lang?: 'zh' | 'en';
}): string {
  if (input.verified) return (input.whitelistName ?? '').trim();
  if (input.searching && input.tvlBts != null && Number.isFinite(input.tvlBts)) {
    return `${input.id} · ${pickerLiquidityLabel(input.tvlBts, input.lang === 'en' ? 'en' : 'zh')}`;
  }
  return input.id;
}

/** Search haystack for a Swap picker row. Plugin matches symbol, whitelist name and 1.3.x id. */
export function swapPickerSearchText(input: { verified?: boolean; whitelistName?: string | null }): string {
  return input.verified ? (input.whitelistName ?? '').trim() : '';
}

/** Same compact BTS liquidity text as the plugin picker. */
export function formatPickerTvlBts(v: number): string {
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return v.toFixed(0);
}

export function pickerLiquidityLabel(tvlBts: number, lang: 'zh' | 'en'): string {
  if (!(tvlBts > 0)) return lang === 'en' ? 'no liquidity' : '无流动性';
  const n = formatPickerTvlBts(tvlBts);
  return lang === 'en' ? `liquidity ≈ ${n} BTS` : `流动性 ≈ ${n} BTS`;
}
