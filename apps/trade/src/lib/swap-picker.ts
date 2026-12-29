/** Swap token-picker helpers: names, search, USD value and balance-first sorting. */
import { parseAssetDescription } from '../../../../src/lib/asset-info';
import { formatAmount } from '../../../../src/lib/amount';
import { fmtUsd } from './market';

export const SWAP_QUICK_SYMBOLS = ['BTS', 'CNY', 'USD'] as const;
export const PICKER_ROW_HEIGHT = 58;
export const PICKER_OVERSCAN = 8;

export interface NamedAsset {
  id: string;
  symbol: string;
  name: string;
  searchText?: string;
}

export interface PickerAsset extends NamedAsset {
  precision: number;
  hub?: boolean;
  balanceRaw: bigint;
  units: number;
  usd: number | null;
}

const READABLE_NAME_MAX = 42;

function readableName(value: string): boolean {
  return !!value && value.length <= READABLE_NAME_MAX && !value.startsWith('{');
}

function sentenceLike(value: string): boolean {
  return /[，。！？]| = /.test(value);
}

function jsonField(raw: string, key: string): string {
  const m = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`).exec(raw);
  return m?.[1]?.replace(/\\"/g, '"').trim() ?? '';
}

function chainNames(description: unknown): { main: string; shortName: string } {
  const parsed = parseAssetDescription(description);
  let main = parsed.main.trim();
  let shortName = (parsed.shortName ?? '').trim();
  const raw = typeof description === 'string' ? description.trim() : '';
  if (raw.startsWith('{')) {
    if (!readableName(main) || main.startsWith('{')) main = jsonField(raw, 'main') || main;
    if (!shortName) shortName = jsonField(raw, 'short_name');
    if (main.startsWith('{')) main = '';
  }
  return { main, shortName };
}

/** Full name: a short chain main/short_name, then site whitelist name, then the symbol. */
export function assetFullName(input: { symbol: string; description?: unknown; siteName?: string | null }): string {
  const { main, shortName } = chainNames(input.description);
  const site = (input.siteName ?? '').trim();
  if (readableName(main) && !sentenceLike(main)) return main;
  if (readableName(shortName)) return shortName;
  if (site) return site;
  return input.symbol;
}

/** Extra search haystack: chain main/short_name and site name, even when the row shows a shorter label. */
export function assetSearchText(input: { symbol: string; description?: unknown; siteName?: string | null }): string {
  const { main, shortName } = chainNames(input.description);
  return [main, shortName, (input.siteName ?? '').trim()].filter(Boolean).join(' ');
}

export function assetMatchesQuery(asset: NamedAsset, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return asset.name.toLowerCase().includes(q)
    || asset.symbol.toLowerCase().includes(q)
    || asset.id.toLowerCase().includes(q)
    || (asset.searchText ?? '').toLowerCase().includes(q);
}

/** Same BTS→USD path as portfolio: core asset is 1 BTS, otherwise token price then pool price. */
export function priceBtsOf(id: string, tokens: { id: string; priceBts: number | null }[], liquidity: Map<string, { price_bts: number | null }>): number | null {
  if (id === '1.3.0') return 1;
  const tok = tokens.find((x) => x.id === id);
  if (tok?.priceBts != null && Number.isFinite(tok.priceBts) && tok.priceBts > 0) return tok.priceBts;
  const pool = liquidity.get(id)?.price_bts;
  return pool != null && Number.isFinite(pool) && pool > 0 ? pool : null;
}

export function usdValueOf(units: number, priceBts: number | null, btsUsd: number | null): number | null {
  if (!(units >= 0) || !Number.isFinite(units)) return null;
  if (priceBts == null || !Number.isFinite(priceBts) || priceBts <= 0) return null;
  if (btsUsd == null || !Number.isFinite(btsUsd) || btsUsd <= 0) return null;
  const usd = units * priceBts * btsUsd;
  return Number.isFinite(usd) ? usd : null;
}

export function amountUsdOf(amountHuman: string, priceBts: number | null, btsUsd: number | null): number | null {
  const n = Number(amountHuman);
  if (!amountHuman.trim() || !Number.isFinite(n) || n < 0) return null;
  return usdValueOf(n, priceBts, btsUsd);
}

/** Uniswap-style: hide the right column when disconnected or the balance is zero. */
export function pickerBalanceView(connected: boolean, balanceRaw: bigint, precision: number, usd: number | null): { usdText: string; amountText: string } | null {
  if (!connected || balanceRaw <= 0n) return null;
  return { usdText: fmtUsd(usd), amountText: formatAmount(balanceRaw, precision) };
}

export function sortPickerAssets(rows: PickerAsset[]): PickerAsset[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const aHeld = a.row.balanceRaw > 0n;
      const bHeld = b.row.balanceRaw > 0n;
      if (aHeld !== bHeld) return aHeld ? -1 : 1;
      if (aHeld && bHeld) {
        const au = a.row.usd;
        const bu = b.row.usd;
        if (au != null && bu != null && au !== bu) return bu - au;
        if (au != null && bu == null) return -1;
        if (au == null && bu != null) return 1;
        if (a.row.units !== b.row.units) return b.row.units - a.row.units;
      }
      return a.index - b.index;
    })
    .map((x) => x.row);
}

export function filterAndSortPickerAssets(rows: PickerAsset[], query: string): PickerAsset[] {
  return sortPickerAssets(rows.filter((row) => assetMatchesQuery(row, query)));
}

export function visiblePickerRange(scrollTop: number, viewHeight: number, count: number, rowHeight = PICKER_ROW_HEIGHT, overscan = PICKER_OVERSCAN): { start: number; end: number } {
  if (count <= 0) return { start: 0, end: 0 };
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + Math.max(viewHeight, rowHeight)) / rowHeight) + overscan);
  return { start, end: Math.max(start, end) };
}
