/** Resolve a bundled logo by symbol. Asset ids are not hard-coded, so testnet symbols still match. */
const LOGO_SYMBOLS = new Set([
  'bts', 'cny', 'usd', 'btc', 'eur', 'jpy', 'gbp', 'defi', 'honest.usd', 'honest.btc', 'honest.money',
  'iob.xrp', 'iob.xlm', 'evraz', 'twentix',
]);
const ICON_SYMBOLS = new Set(['bts', 'cny', 'usd', 'usdt', 'usdc', 'eur', 'eth', 'btc', 'jpy', 'gold', 'silver', 'eos', 'gdex.btc', 'xbtsx.btc']);

function fileKey(symbol: string): string {
  return String(symbol || '').trim().toLowerCase();
}

export function assetLogoUrl(symbol: string): string | null {
  const key = fileKey(symbol);
  if (!key) return null;
  if (LOGO_SYMBOLS.has(key)) return `./logos/${key}.png`;
  if (ICON_SYMBOLS.has(key)) return `./asset-icons/${key}.png`;
  const base = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1) : key;
  if (LOGO_SYMBOLS.has(base)) return `./logos/${base}.png`;
  if (ICON_SYMBOLS.has(base)) return `./asset-icons/${base}.png`;
  if (key.startsWith('honest.') || key.startsWith('bit')) {
    const stripped = key.replace(/^honest\./, '').replace(/^bit/, '');
    if (LOGO_SYMBOLS.has(stripped)) return `./logos/${stripped}.png`;
    if (ICON_SYMBOLS.has(stripped)) return `./asset-icons/${stripped}.png`;
  }
  return null;
}

export function letterColor(symbol: string): string {
  let hash = 0;
  for (const ch of symbol) hash = (hash * 33 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 52% 46%)`;
}
