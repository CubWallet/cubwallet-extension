/**
 * Bundled asset logos (bitshares-ui, MIT). Lookup by asset id or symbol.
 * Unknown assets fall back to a squircle token badge in the UI.
 * Remote index hook is opt-in and off by default (not used at runtime).
 */
const FILES = {
  bts: 'asset-icons/bts.png',
  cny: 'asset-icons/cny.png',
  usd: 'asset-icons/usd.png',
  usdt: 'asset-icons/usdt.png',
  usdc: 'asset-icons/usdc.png',
  eur: 'asset-icons/eur.png',
  eth: 'asset-icons/eth.png',
  btc: 'asset-icons/btc.png',
  jpy: 'asset-icons/jpy.png',
  gold: 'asset-icons/gold.png',
  silver: 'asset-icons/silver.png',
  eos: 'asset-icons/eos.png',
  'gdex.btc': 'asset-icons/gdex.btc.png',
  'xbtsx.btc': 'asset-icons/xbtsx.btc.png',
} as const;

/** Well-known mainnet ids → file (symbol map covers testnet / aliases). */
const BY_ID: Record<string, string> = {
  '1.3.0': FILES.bts,
  '1.3.113': FILES.cny, // bitCNY
  '1.3.120': FILES.eur,
  '1.3.121': FILES.usd, // bitUSD
  '1.3.103': FILES.btc, // bitBTC
  '1.3.119': FILES.jpy, // bitJPY
  '1.3.106': FILES.gold, // bitGOLD
  '1.3.105': FILES.silver, // bitSILVER
};

const BY_SYMBOL: Record<string, string> = {
  BTS: FILES.bts,
  CNY: FILES.cny,
  BITCNY: FILES.cny,
  USD: FILES.usd,
  BITUSD: FILES.usd,
  USDT: FILES.usdt,
  USDC: FILES.usdc,
  EUR: FILES.eur,
  BITEUR: FILES.eur,
  ETH: FILES.eth,
  BTC: FILES.btc,
  BITBTC: FILES.btc,
  JPY: FILES.jpy,
  BITJPY: FILES.jpy,
  GOLD: FILES.gold,
  SILVER: FILES.silver,
  EOS: FILES.eos,
  'GDEX.BTC': FILES['gdex.btc'],
  'XBTSX.BTC': FILES['xbtsx.btc'],
};

const PREFIX_BASE_FILE: Record<string, string> = {
  'GDEX.BTC': FILES['gdex.btc'],
  'XBTSX.BTC': FILES['xbtsx.btc'],
};

function fileForBase(base: string): string | null {
  return BY_SYMBOL[base] ?? (FILES as Record<string, string>)[base.toLowerCase()] ?? null;
}

/** Whitelist logos by asset id (registered by the UI once the whitelist is loaded). Id match only. */
const REGISTERED = new Map<string, string>();
export function registerAssetLogos(entries: { id: string; logoUrl: string | null }[]) {
  for (const e of entries) if (e.logoUrl && (e.logoUrl.startsWith('whitelist/logos/') || e.logoUrl.startsWith('data:image/png;base64,'))) REGISTERED.set(e.id, e.logoUrl);
}

/** Relative extension path, or null to use an identicon fallback. */
export function assetIconPath(symbol: string, id?: string | null): string | null {
  if (id && REGISTERED.has(id)) return REGISTERED.get(id)!;
  if (id && BY_ID[id]) return BY_ID[id];
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) return id === '1.3.0' ? FILES.bts : null;
  if (BY_SYMBOL[sym]) return BY_SYMBOL[sym];
  if (PREFIX_BASE_FILE[sym]) return PREFIX_BASE_FILE[sym];
  const dot = sym.lastIndexOf('.');
  if (dot > 0) {
    const prefix = sym.slice(0, dot);
    const base = sym.slice(dot + 1);
    if (prefix === 'HONEST' || prefix === 'IOB' || prefix === 'OPEN' || prefix === 'RUDEX') {
      return fileForBase(base);
    }
    if (prefix === 'XBTSX' || prefix === 'GDEX') {
      const specific = PREFIX_BASE_FILE[sym];
      if (specific) return specific;
      return fileForBase(base);
    }
  }
  return null;
}

export function assetIconUrl(symbol: string, id?: string | null): string | null {
  const p = assetIconPath(symbol, id);
  if (!p) return null;
  if (p.startsWith('data:')) return p;
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) return chrome.runtime.getURL(p);
  } catch {
    /* ignore */
  }
  return p;
}

/** Reserved for a future optional remote icon index (off by default). */
export const REMOTE_ICON_INDEX_ENABLED = false;
