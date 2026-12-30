import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultTradeQuote, resolveTradeQuote, TRADE_QUOTE_OPTIONS, tradeQuoteChoices } from '../apps/trade/src/lib/quote';
import { pollResultIsCurrent, pollShouldRun } from '../apps/trade/src/lib/poll-stale';
import { FIAT_SYMBOLS } from '../src/lib/prices';
import { normalizePreferences, DEFAULT_PREFERENCES } from '../src/lib/settings';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('trade quote currencies', () => {
  it('lists BTS, CNY, USD and EUR, and omits HONEST.USD', () => {
    expect([...TRADE_QUOTE_OPTIONS]).toEqual(['BTS', 'CNY', 'USD', 'EUR']);
    expect(TRADE_QUOTE_OPTIONS).not.toContain('HONEST.USD');
    expect(tradeQuoteChoices('BTS', 'USD')).toEqual(['CNY', 'USD', 'EUR']);
    expect(tradeQuoteChoices('CNY', 'BTS')).toEqual(['BTS', 'USD', 'EUR']);
    expect(tradeQuoteChoices('EUR', 'USD')).toEqual(['BTS', 'CNY', 'USD']);
    expect(tradeQuoteChoices('DEFI', 'HONEST.USD')).not.toContain('HONEST.USD');
  });

  it('falls back from quote=HONEST.USD to the default quote', () => {
    expect(defaultTradeQuote('BTS')).toBe('USD');
    expect(defaultTradeQuote('1.3.0')).toBe('USD');
    expect(defaultTradeQuote('CNY')).toBe('BTS');
    expect(resolveTradeQuote('BTS', 'HONEST.USD')).toEqual({ quote: 'USD', fallback: true });
    expect(resolveTradeQuote('DEFI', 'honest.usd')).toEqual({ quote: 'BTS', fallback: true });
    expect(resolveTradeQuote('USD', 'HONEST.USD')).toEqual({ quote: 'BTS', fallback: true });
    expect(resolveTradeQuote('BTS')).toEqual({ quote: 'USD', fallback: false });
    expect(resolveTradeQuote('BTS', 'EUR')).toEqual({ quote: 'EUR', fallback: false });
    expect(resolveTradeQuote('DEFI', 'CNY')).toEqual({ quote: 'CNY', fallback: false });
  });

  it('keeps HONEST.USD on the whitelist and off the USD price source', () => {
    expect(read('assets/whitelist.json')).toContain('"symbol": "HONEST.USD"');
    expect(FIAT_SYMBOLS.USD).toEqual(['USD']);
    expect(read('apps/trade/src/lib/data.tsx')).toContain("get_ticker', 'USD', 'BTS'");
    expect(read('apps/trade/src/lib/data.tsx')).not.toContain('HONEST.USD');
    expect(read('src/lib/bts-usd.ts')).toContain('HONEST.USD is not a source');
    expect(read('src/ui/settings.tsx')).toContain('value="EUR"');
    expect(read('src/ui/settings.tsx')).not.toContain('HONEST.USD');
    expect(normalizePreferences({ ...DEFAULT_PREFERENCES, currency: 'EUR' }).currency).toBe('EUR');
    expect(normalizePreferences({ ...DEFAULT_PREFERENCES, currency: 'HONEST.USD' as never }).currency).toBe('CNY');
  });
});

describe('trade poll guards', () => {
  it('skips overlapping or hidden polls and ignores stale generations', () => {
    expect(pollShouldRun(false, false)).toBe(true);
    expect(pollShouldRun(true, false)).toBe(false);
    expect(pollShouldRun(false, true)).toBe(false);
    expect(pollResultIsCurrent(true, 2, 2)).toBe(true);
    expect(pollResultIsCurrent(true, 1, 2)).toBe(false);
    expect(pollResultIsCurrent(false, 2, 2)).toBe(false);
  });
});
