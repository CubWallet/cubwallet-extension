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
  verified?: boolean;
}

const READABLE_NAME_MAX = 42;

/** Concise names for common whitelist assets. Do not invent names for other symbols. */
const COMMON_ASSET_NAMES: Record<string, { zh: string; en: string }> = {
  BTS: { zh: 'BitShares', en: 'BitShares' },
  CNY: { zh: '人民币', en: 'Chinese Yuan' },
  USD: { zh: '美元', en: 'US Dollar' },
  EUR: { zh: '欧元', en: 'Euro' },
  GBP: { zh: '英镑', en: 'British Pound' },
  JPY: { zh: '日元', en: 'Japanese Yen' },
  GOLD: { zh: '黄金', en: 'Gold' },
  SILVER: { zh: '白银', en: 'Silver' },
  BTC: { zh: '比特币', en: 'Bitcoin' },
};

export function commonAssetLabel(symbol: string): string | null {
  const n = COMMON_ASSET_NAMES[symbol];
  if (!n) return null;
  return n.zh === n.en ? n.en : `${n.zh} / ${n.en}`;
}

function readableName(value: string): boolean {
  return !!value && value.length <= READABLE_NAME_MAX && !value.startsWith('{');
}

function sentenceLike(value: string): boolean {
  return /[，。！？]| = |\.\s|[.!?]$/.test(value) || (value.includes(',') && /\s/.test(value));
}

function awkwardName(value: string): boolean {
  return !readableName(value) || sentenceLike(value) || /^\d/.test(value);
}

/** Site list name: curated common assets first, then a short whitelist label, otherwise the symbol. */
export function listedAssetName(symbol: string, siteName?: string | null): string {
  const curated = commonAssetLabel(symbol);
  if (curated) return curated;
  const site = (siteName ?? '').trim();
  if (site && !awkwardName(site)) return site;
  return symbol;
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

/** Full name: curated common assets, then a short chain label, then a short site name, then the symbol. */
export function assetFullName(input: { symbol: string; description?: unknown; siteName?: string | null }): string {
  const curated = commonAssetLabel(input.symbol);
  if (curated) return curated;
  const { main, shortName } = chainNames(input.description);
  const site = (input.siteName ?? '').trim();
  if (!awkwardName(main)) return main;
  if (!awkwardName(shortName)) return shortName;
  if (site && !awkwardName(site)) return site;
  return input.symbol;
}

/** Extra search haystack: curated names, chain main/short_name and site name. */
export function assetSearchText(input: { symbol: string; description?: unknown; siteName?: string | null }): string {
  const { main, shortName } = chainNames(input.description);
  const curated = COMMON_ASSET_NAMES[input.symbol];
  return [curated?.zh, curated?.en, main, shortName, (input.siteName ?? '').trim()].filter(Boolean).join(' ');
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
