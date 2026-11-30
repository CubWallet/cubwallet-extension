/** Links from the wallet to the CubWallet Trade web app (https://cubwallet.github.io/trade/). Mainnet only: the site reads mainnet data. */
export const TRADE_SITE = 'https://cubwallet.github.io/trade/';

/** Site home, or a token page deep link (#/token/<SYMBOL>). `utm`-style tags are deliberately not added. */
export function tradeUrl(symbol?: string): string {
  if (!symbol) return TRADE_SITE;
  return `${TRADE_SITE}#/token/${encodeURIComponent(symbol)}`;
}

/** Only mainnet has a trade site. */
export const tradeAvailable = (network: string) => network === 'mainnet';

/** Open in a new browser tab (works from the popup and the full-page view). */
export function openTrade(symbol?: string): void {
  const url = tradeUrl(symbol);
  const c = (globalThis as any).chrome;
  if (c?.tabs?.create) c.tabs.create({ url });
  else window.open(url, '_blank', 'noopener,noreferrer');
}
