import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  IDENTICON_PALETTES,
  identiconCells,
  identiconColor,
  identiconHash,
  identiconInnerMarkup,
  identiconModel,
  identiconPaintColors,
  identiconSeed,
  identiconSvgMarkup,
  normalizeIdenticonName,
} from '../src/lib/identicon';
import { IdenticonMark } from '../src/lib/identicon-mark';
import { Avatar } from '../src/ui/kit';
import { AccountAvatar } from '../apps/manage/src/components/ui';

/** Same algorithm as xiao93/bitsharescan Identicon (src/pages/Account.tsx). */
function scanHash(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return hash;
}

const HEX = /^#[0-9a-f]{6}$/i;
const SAMPLE = ['clone', 'abit', 'committee-account', 'xiao93', 'bts-dex', 'cubwallet', 'witness-1', 'alice', 'bob', 'market', 'pool-bts', 'treasury'];

function idsIn(markup: string): string[] {
  return [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
}

describe('BitSharesScan identicon', () => {
  it('hash / color / 5×5 cells match the explorer for starfish and committee-account', () => {
    for (const name of ['starfish', 'committee-account']) {
      const hash = scanHash(name);
      expect(identiconHash(name)).toBe(hash);
      expect(identiconColor(name)).toBe(`hsl(${hash % 360} 58% 42%)`);
      const cells = identiconCells(name);
      expect(cells).toHaveLength(25);
      expect(cells).toEqual(Array.from({ length: 25 }, (_, index) => ((hash >> (index % 24)) ^ index) % 3 !== 0));
      expect(cells.some(Boolean)).toBe(true);
      expect(cells.some((c) => !c)).toBe(true);
    }
  });

  it('is determined only by the account name (case-sensitive)', () => {
    expect(identiconHash('starfish')).not.toBe(identiconHash('Starfish'));
    expect(identiconCells('starfish')).not.toEqual(identiconCells('committee-account'));
  });
});

describe('Jazzicon account mark', () => {
  it('ships 14–16 curated palettes with background, shapes and accent', () => {
    expect(IDENTICON_PALETTES.length).toBeGreaterThanOrEqual(14);
    expect(IDENTICON_PALETTES.length).toBeLessThanOrEqual(16);
    for (const palette of IDENTICON_PALETTES) {
      expect(palette.bg).toHaveLength(2);
      expect(palette.shapes.length).toBeGreaterThanOrEqual(2);
      expect(palette.shapes.length).toBeLessThanOrEqual(3);
      for (const color of [...palette.bg, ...palette.shapes, palette.accent]) {
        expect(color).toMatch(HEX);
      }
    }
  });

  it('normalizes names and stays deterministic', () => {
    expect(normalizeIdenticonName('  Alice ')).toBe('alice');
    expect(identiconSeed('Alice')).toBe(identiconSeed('  alice  '));
    expect(identiconModel('Alice')).toEqual(identiconModel('alice'));
    expect(identiconInnerMarkup('Committee-Account', 'a')).toBe(identiconInnerMarkup('committee-account', 'a'));
    expect(identiconInnerMarkup('xiao93', 'one')).toBe(identiconInnerMarkup('xiao93', 'one'));
  });

  it('gives different accounts different graphics and valid paint colors', () => {
    const marks = SAMPLE.map((name) => identiconModel(name));
    const signatures = new Set(marks.map((m) => JSON.stringify({ paletteId: m.paletteId, layers: m.layers, bg: m.bg })));
    expect(signatures.size).toBe(SAMPLE.length);
    for (const name of SAMPLE) {
      const colors = identiconPaintColors(name);
      expect(colors.length).toBeGreaterThanOrEqual(6);
      for (const color of colors) expect(color).toMatch(HEX);
      const svg = identiconSvgMarkup(name, `p-${name}`);
      expect(svg).toContain('viewBox="0 0 64 64"');
      expect(svg).toContain('clipPath');
      expect(svg).toContain('stroke="rgba(255,255,255,0.22)"');
      expect(identiconModel(name).layers.length).toBeGreaterThanOrEqual(3);
      expect(identiconModel(name).layers.length).toBeLessThanOrEqual(4);
    }
  });

  it('does not throw on empty or whitespace names', () => {
    expect(() => identiconModel('')).not.toThrow();
    expect(() => identiconModel('   ')).not.toThrow();
    expect(() => identiconSvgMarkup('', 'empty')).not.toThrow();
    expect(identiconModel('').layers).toHaveLength(4);
    expect(identiconPaintColors('').every((c) => HEX.test(c))).toBe(true);
  });

  it('keeps clipPath and gradient ids unique across instances', () => {
    const a = identiconInnerMarkup('alice', 'inst-a');
    const b = identiconInnerMarkup('alice', 'inst-b');
    const c = identiconInnerMarkup('bob', 'inst-c');
    const ids = [...idsIn(a), ...idsIn(b), ...idsIn(c)];
    expect(ids.length).toBeGreaterThan(6);
    expect(new Set(ids).size).toBe(ids.length);
    expect(a).toContain('url(#cwinst-a-clip)');
    expect(b).toContain('url(#cwinst-b-clip)');
  });

  it('renders unique defs ids when two React marks share a page', () => {
    const html = renderToStaticMarkup(createElement('div', null,
      createElement(IdenticonMark, { name: 'alice', size: 36 }),
      createElement(IdenticonMark, { name: 'alice', size: 56 }),
      createElement(IdenticonMark, { name: 'bob', size: 36 }),
    ));
    const ids = idsIn(html);
    expect(ids.length).toBeGreaterThan(8);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps Avatar test ids and circular manage avatars', () => {
    const popup = renderToStaticMarkup(createElement(Avatar, { name: 'cubwallet', size: 28 }));
    expect(popup).toContain('data-testid="identicon"');
    expect(popup).toContain('data-name="cubwallet"');
    expect(popup).toContain('viewBox="0 0 64 64"');
    const manage = renderToStaticMarkup(createElement(AccountAvatar, { name: 'abit', size: 56 }));
    expect(manage).toContain('viewBox="0 0 64 64"');
    expect(manage).toContain('class="avatar"');
  });
});
