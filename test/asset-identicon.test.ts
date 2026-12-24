import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ASSET_BADGE_PALETTES,
  assetBadgeModel,
  assetBadgePaintColors,
  assetIdenticonInnerMarkup,
  assetIdenticonSeed,
  assetIdenticonSvgMarkup,
  assetMonogram,
} from '../src/lib/asset-identicon';
import { AssetIdenticonMark } from '../src/lib/asset-identicon-mark';
import { AssetIcon } from '../src/ui/kit';
import { AssetIcon as ManageAssetIcon } from '../apps/manage/src/components/ui';
import { identiconSvgMarkup } from '../src/lib/identicon';

const HEX = /^#[0-9a-f]{6}$/i;
const SAMPLE = ['DRAHMO', 'XBTSX.HIVE', 'GOLDMINE', 'XBTSX.BTC', 'POLOLOSTKEYS', 'HONEST.USD', 'GDEX.ETH', 'CNY', 'TWENTIX', 'RUDEX.USDT'];

function idsIn(markup: string): string[] {
  return [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
}

describe('asset token badge', () => {
  it('ships 16 jewel palettes and five micro-geometry patterns', () => {
    expect(ASSET_BADGE_PALETTES).toHaveLength(16);
    for (const palette of ASSET_BADGE_PALETTES) {
      for (const color of [...palette.bg, palette.ink, palette.glow]) expect(color).toMatch(HEX);
    }
    const kinds = new Set(SAMPLE.map((symbol) => assetBadgeModel(symbol).pattern));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
  });

  it('extracts monograms, including gateway prefixes after the dot', () => {
    expect(assetMonogram('XBTSX.BTC')).toMatchObject({ text: 'BT', gateway: true, prefix: 'XBTSX', core: 'BTC' });
    expect(assetMonogram('XBTSX.HIVE')).toMatchObject({ text: 'HI', gateway: true, core: 'HIVE' });
    expect(assetMonogram('DRAHMO').text).toBe('DR');
    expect(assetMonogram('CNY').text).toBe('CNY');
    expect(assetMonogram('HONEST.USD')).toMatchObject({ text: 'US', gateway: true });
    expect(assetMonogram('GDEX.ETH')).toMatchObject({ text: 'ET', gateway: true });
    expect(assetMonogram('RUDEX.USDT')).toMatchObject({ text: 'US', gateway: true });
    expect(assetMonogram('  goldmine ').text).toBe('GO');
    expect(assetMonogram('CNY1.0').text).toBe('CN');
    expect(assetMonogram('THUMBSUP.1').text).toBe('TH');
    expect(assetMonogram('ASSET.21').text).toBe('AS');
    expect(assetMonogram('XBTSX.HIVE').text).toBe('HI');
    expect(assetMonogram('HONEST.USD').text).toBe('US');
  });

  it('is deterministic for the same symbol regardless of case or padding', () => {
    expect(assetIdenticonSeed('DRAHMO')).toBe(assetIdenticonSeed('  drahmo '));
    expect(assetBadgeModel('Drahmo')).toEqual(assetBadgeModel('DRAHMO'));
    expect(assetIdenticonInnerMarkup('xbtsx.hive', 'a')).toBe(assetIdenticonInnerMarkup('XBTSX.HIVE', 'a'));
  });

  it('gives different assets different badges and valid paint colors', () => {
    const signatures = new Set(SAMPLE.map((symbol) => JSON.stringify(assetBadgeModel(symbol))));
    expect(signatures.size).toBe(SAMPLE.length);
    for (const symbol of SAMPLE) {
      for (const color of assetBadgePaintColors(symbol)) expect(color).toMatch(HEX);
      const svg = assetIdenticonSvgMarkup(symbol, `p-${symbol}`);
      expect(svg).toContain('viewBox="0 0 64 64"');
      expect(svg).toContain('rx="18"');
      expect(svg).toContain(assetMonogram(symbol).text);
    }
  });

  it('does not throw on empty symbols', () => {
    expect(() => assetBadgeModel('')).not.toThrow();
    expect(() => assetIdenticonSvgMarkup('   ', 'empty')).not.toThrow();
    expect(assetMonogram('').text).toBe('?');
    expect(assetBadgePaintColors('').every((c) => HEX.test(c))).toBe(true);
  });

  it('keeps clipPath and gradient ids unique across instances', () => {
    const a = assetIdenticonInnerMarkup('DRAHMO', 'inst-a');
    const b = assetIdenticonInnerMarkup('DRAHMO', 'inst-b');
    const c = assetIdenticonInnerMarkup('GOLDMINE', 'inst-c');
    const ids = [...idsIn(a), ...idsIn(b), ...idsIn(c)];
    expect(ids.length).toBeGreaterThan(6);
    expect(new Set(ids).size).toBe(ids.length);
    expect(a).toContain('url(#cwinst-a-clip)');
    expect(b).toContain('url(#cwinst-b-clip)');
  });

  it('renders unique defs ids when two React badges share a page', () => {
    const html = renderToStaticMarkup(createElement('div', null,
      createElement(AssetIdenticonMark, { symbol: 'DRAHMO', size: 36 }),
      createElement(AssetIdenticonMark, { symbol: 'DRAHMO', size: 56 }),
      createElement(AssetIdenticonMark, { symbol: 'GOLDMINE', size: 36 }),
    ));
    const ids = idsIn(html);
    expect(ids.length).toBeGreaterThan(8);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('uses a squircle badge rather than a circular account mark when no logo exists', () => {
    const popup = renderToStaticMarkup(createElement(AssetIcon, { symbol: 'DRAHMO', size: 28 }));
    expect(popup).toContain('data-testid="asset-identicon"');
    expect(popup).toContain('viewBox="0 0 64 64"');
    expect(popup).toContain('rx="18"');
    expect(popup).not.toContain('data-testid="identicon"');
    const manage = renderToStaticMarkup(createElement(ManageAssetIcon, { symbol: 'POLOLOSTKEYS', size: 36 }));
    expect(manage).toContain('class="asset-badge"');
    expect(manage).toContain('PO');
    const account = identiconSvgMarkup('DRAHMO', 'acct');
    expect(account).toContain('<circle cx="32" cy="32" r="32"/>');
    expect(account).not.toContain('rx="18"');
  });
});
