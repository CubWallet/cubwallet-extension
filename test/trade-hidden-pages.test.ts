import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalHash, parseRoute } from '../apps/trade/src/lib/router';
import { SHOW_DISCOVER, SHOW_TOKENS, homeHref, tokensHref } from '../apps/trade/src/lib/pages';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('trade hidden discover and tokens pages', () => {
  it('keeps the page flags off and still ships the page modules', () => {
    expect(SHOW_DISCOVER).toBe(false);
    expect(SHOW_TOKENS).toBe(false);
    expect(read('apps/trade/src/lib/pages.ts')).toContain('export const SHOW_DISCOVER = false');
    expect(read('apps/trade/src/lib/pages.ts')).toContain('export const SHOW_TOKENS = false');
    expect(read('apps/trade/src/pages/Discover.tsx')).toContain('export function DiscoverPage');
    expect(read('apps/trade/src/pages/Tokens.tsx')).toContain('export function TokensPage');
    expect(read('apps/trade/src/App.tsx')).toContain('DiscoverPage');
    expect(read('apps/trade/src/App.tsx')).toContain('TokensPage');
    expect(read('apps/trade/src/App.tsx')).toContain('SHOW_DISCOVER');
    expect(read('apps/trade/src/App.tsx')).toContain('SHOW_TOKENS');
  });

  it('redirects #/ and #/tokens to Swap and keeps token detail routes', () => {
    expect(parseRoute('#/')).toEqual({ page: 'swap' });
    expect(parseRoute('#')).toEqual({ page: 'swap' });
    expect(parseRoute('#/tokens')).toEqual({ page: 'swap' });
    expect(parseRoute('#/token/bts')).toEqual({ page: 'token', symbol: 'BTS', quote: undefined });
    expect(canonicalHash('#/')).toBe('#/swap');
    expect(canonicalHash('#')).toBe('#/swap');
    expect(canonicalHash('')).toBe('#/swap');
    expect(canonicalHash('#/tokens')).toBe('#/swap');
    expect(canonicalHash('#/tokens?x=1')).toBe('#/swap');
    expect(canonicalHash('#/swap')).toBe('#/swap');
    expect(canonicalHash('#/token/CNY')).toBe('#/token/CNY');
    expect(homeHref()).toBe('#/swap');
    expect(tokensHref()).toBe('#/swap');
    expect(read('apps/trade/src/lib/router.ts')).toContain('history.replaceState');
  });

  it('drops Discover and Tokens from desktop and mobile nav, and points the logo at home', () => {
    const header = read('apps/trade/src/components/Header.tsx');
    expect(header).toContain('SHOW_DISCOVER');
    expect(header).toContain('SHOW_TOKENS');
    expect(header).toContain('homeHref()');
    expect(header).toContain("label: 'Swap'");
    expect(header).toContain("t('流动池', 'Pools')");
    expect(header).toContain("t('合约', 'Perps')");
    expect(header).toContain("t('资产', 'Portfolio')");
    expect(header).toContain('data-testid="search-input"');
    expect(header).toContain("href({ page: 'token', symbol: sym })");
    expect(header).not.toContain('href="#/"');
  });

  it('rewires leftover Discover and Tokens links in Chinese and English', () => {
    const perps = read('apps/trade/src/pages/Perps.tsx');
    const token = read('apps/trade/src/pages/Token.tsx');
    const discover = read('apps/trade/src/pages/Discover.tsx');
    expect(perps).toContain('tokensHref()');
    expect(perps).toContain("t('先去交易现货', 'Trade spot now')");
    expect(perps).not.toContain('href="#/tokens"');
    expect(token).toContain('tokensHref()');
    expect(token).toContain("t('返回 Swap', 'Back to Swap')");
    expect(token).toContain("t('返回代币列表', 'Back to tokens')");
    expect(token).not.toContain('href="#/tokens"');
    expect(discover).toContain('tokensHref()');
    expect(discover).not.toContain('href="#/tokens"');
    expect(read('apps/trade/README.md')).toContain('SHOW_DISCOVER');
    expect(read('apps/trade/README.md')).toContain('SHOW_TOKENS');
    expect(read('apps/trade/README.md')).toContain('#/swap');
  });
});
