/** Trade-page quote currencies. HONEST.USD is not a selectable quote. */
export const TRADE_QUOTE_OPTIONS = ['BTS', 'CNY', 'USD', 'EUR'] as const;

export function defaultTradeQuote(tokenSymbol: string): string {
  const s = tokenSymbol.trim().toUpperCase();
  if (s === 'BTS' || s === '1.3.0') return 'USD';
  return 'BTS';
}

/**
 * Resolve the market quote for a token page.
 * `quote=HONEST.USD` (and a quote equal to the token) falls back to the default quote.
 */
export function resolveTradeQuote(tokenSymbol: string, quoteSym?: string | null): { quote: string; fallback: boolean } {
  const token = tokenSymbol.trim().toUpperCase();
  const fallback = defaultTradeQuote(token);
  const q = (quoteSym ?? '').trim().toUpperCase();
  if (!q) return { quote: fallback, fallback: false };
  if (q === 'HONEST.USD' || q === token) {
    const next = fallback === token ? (fallback === 'BTS' ? 'USD' : 'BTS') : fallback;
    return { quote: next, fallback: true };
  }
  return { quote: q, fallback: false };
}

export function tradeQuoteChoices(tokenSymbol: string, currentQuote: string): string[] {
  const token = tokenSymbol.trim().toUpperCase();
  const current = currentQuote.trim().toUpperCase();
  const extra = current && current !== 'HONEST.USD' && current !== token && !(TRADE_QUOTE_OPTIONS as readonly string[]).includes(current)
    ? [current]
    : [];
  return [...TRADE_QUOTE_OPTIONS, ...extra].filter((s) => s !== token);
}
