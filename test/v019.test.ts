import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateWhitelist } from '../src/lib/whitelist';
import { FIAT_SYMBOLS } from '../src/lib/prices';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('v0.19.0: drop XBTSX and GDEX from the swap whitelist', () => {
  it('manifest and package version are 0.102.0; extension key unchanged', () => {
    const m = JSON.parse(read('static/manifest.json'));
    const pkg = JSON.parse(read('package.json'));
    expect(m.version).toBe('0.102.0');
    expect(pkg.version).toBe('0.102.0');
    expect(m.name).toBe('CubWallet · 小熊钱包');
    expect(m.key).toMatch(/^MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuKqNqsA9xLZgjkR4/);
  });

  it('bundled whitelist has no XBTSX or GDEX assets', () => {
    const { file } = validateWhitelist(JSON.parse(read('assets/whitelist.json')), { strict: true });
    const main = file.assets.filter((e) => e.network === 'mainnet');
    expect(main).toHaveLength(17);
    expect(main.map((e) => e.symbol)).toEqual([
      'BTS', 'DEFI', 'IOB.XRP', 'TWENTIX', 'EUR', 'CNY',
      'HONEST.MONEY', 'IOB.XLM', 'HONEST.USD', 'HONEST.BTC', 'USD', 'GBP', 'BTC', 'JPY', 'EVRAZ',
      'GOLD', 'SILVER',
    ]);
    for (const e of file.assets) {
      expect(e.symbol.startsWith('XBTSX.') || e.symbol.startsWith('GDEX.')).toBe(false);
    }
  });

  it('USD valuation uses bitUSD, and the trade quote list does not include HONEST.USD', () => {
    expect(FIAT_SYMBOLS.USD).toEqual(['USD']);
    expect(read('apps/trade/src/lib/data.tsx')).toContain('fetchBtsUsdPrice');
    expect(read('apps/trade/src/lib/data.tsx')).toContain("get_ticker', 'USD', 'BTS'");
    expect(read('apps/trade/src/lib/data.tsx')).not.toContain('HONEST.USD');
    expect(read('apps/trade/src/lib/quote.ts')).toContain("export const TRADE_QUOTE_OPTIONS = ['BTS', 'CNY', 'USD', 'EUR']");
    expect(read('apps/trade/src/pages/Token.tsx')).toContain('resolveTradeQuote');
    expect(read('apps/trade/src/lib/data.tsx') + read('apps/trade/src/pages/Token.tsx') + read('src/lib/prices.ts')).not.toMatch(/XBTSX|GDEX/);
  });
});
