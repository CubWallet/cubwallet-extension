/** Resolve a bundled logo by symbol. Asset ids are not hard-coded, so testnet symbols still match. */
const LOGO_SYMBOLS = new Set([
  'bts', 'cny', 'usd', 'btc', 'eur', 'jpy', 'gbp', 'defi', 'honest.usd', 'honest.btc', 'honest.money',
  'iob.xrp', 'iob.xlm', 'evraz', 'twentix',
]);
const ICON_SYMBOLS = new Set(['bts', 'cny', 'usd', 'usdt', 'usdc', 'eur', 'eth', 'btc', 'jpy', 'gold', 'silver', 'eos', 'gdex.btc', 'xbtsx.btc']);

function fileKey(symbol: string): string {
  return String(symbol || '').trim().toLowerCase();
}

declare const __MANAGE_LOGO_BASE__: string | undefined;
declare const __MANAGE_ICON_BASE__: string | undefined;

function logoBase(): string {
  return typeof __MANAGE_LOGO_BASE__ === 'string' ? __MANAGE_LOGO_BASE__ : './logos';
}
function iconBase(): string {
  return typeof __MANAGE_ICON_BASE__ === 'string' ? __MANAGE_ICON_BASE__ : './asset-icons';
}

export function assetLogoUrl(symbol: string): string | null {
  const key = fileKey(symbol);
  if (!key) return null;
  if (LOGO_SYMBOLS.has(key)) return `${logoBase()}/${key}.png`;
  if (ICON_SYMBOLS.has(key)) return `${iconBase()}/${key}.png`;
  const base = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1) : key;
  if (LOGO_SYMBOLS.has(base)) return `${logoBase()}/${base}.png`;
  if (ICON_SYMBOLS.has(base)) return `${iconBase()}/${base}.png`;
  if (key.startsWith('honest.') || key.startsWith('bit')) {
    const stripped = key.replace(/^honest\./, '').replace(/^bit/, '');
    if (LOGO_SYMBOLS.has(stripped)) return `${logoBase()}/${stripped}.png`;
    if (ICON_SYMBOLS.has(stripped)) return `${iconBase()}/${stripped}.png`;
  }
  return null;
}
