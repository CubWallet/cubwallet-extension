/**
 * Default token badge for assets without a dedicated logo.
 * Squircle + gemstone gradient + micro-geometry + monogram, deliberately
 * distinct from circular Jazzicon account marks.
 */

import { identiconDomId } from './identicon';

export { identiconDomId, identiconDomId as assetIdenticonDomId };

export function normalizeAssetSymbol(symbol: string): string {
  return String(symbol ?? '').trim().toUpperCase();
}

export function assetIdenticonSeed(symbol: string): number {
  const key = normalizeAssetSymbol(symbol) || '?';
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const GATEWAY_PREFIXES = new Set([
  'XBTSX', 'GDEX', 'HONEST', 'IOB', 'OPEN', 'RUDEX', 'BRIDGE', 'CITADEL', 'SPARKDEX',
]);

export type AssetMonogram = {
  symbol: string;
  core: string;
  prefix: string;
  gateway: boolean;
  text: string;
};

function lettersOf(value: string): string {
  return value.replace(/[^A-Z]/g, '');
}

/** After a dot, a pure-digit suffix such as `.0` / `.1` / `.21` is a poor badge. */
export function isNumericAssetSuffix(part: string): boolean {
  return /^\d+$/.test(part);
}

export function assetMonogram(symbol: string): AssetMonogram {
  const normalized = normalizeAssetSymbol(symbol);
  if (!normalized) {
    return { symbol: '', core: '?', prefix: '', gateway: false, text: '?' };
  }
  const dot = normalized.lastIndexOf('.');
  const gateway = dot > 0;
  const prefix = gateway ? normalized.slice(0, dot) : '';
  const core = gateway ? normalized.slice(dot + 1) || normalized : normalized;
  let text: string;
  if (gateway && isNumericAssetSuffix(core)) {
    const letters = lettersOf(prefix) || prefix;
    text = letters.slice(0, Math.min(2, letters.length)) || '?';
  } else if (gateway) text = core.slice(0, Math.min(2, core.length)) || '?';
  else if (core.length <= 3) text = core;
  else text = core.slice(0, 2);
  return {
    symbol: normalized,
    core,
    prefix,
    gateway: gateway && GATEWAY_PREFIXES.has(prefix),
    text,
  };
}

export type AssetBadgePalette = {
  id: string;
  bg: readonly [string, string];
  ink: string;
  glow: string;
};

/** 16 jewel palettes: saturated diagonal ground, light monogram ink. */
export const ASSET_BADGE_PALETTES: readonly AssetBadgePalette[] = [
  { id: 'sapphire', bg: ['#123A8C', '#2F6FE0'], ink: '#F4F7FF', glow: '#9EC0FF' },
  { id: 'emerald', bg: ['#0E5A45', '#1FA37A'], ink: '#F3FFF9', glow: '#8EE0C0' },
  { id: 'amethyst', bg: ['#4A2478', '#8A4AD0'], ink: '#FBF6FF', glow: '#D2B0F4' },
  { id: 'ruby', bg: ['#8A1E38', '#D44562'], ink: '#FFF6F8', glow: '#F0A0B0' },
  { id: 'topaz', bg: ['#8A5410', '#D4922A'], ink: '#FFF9F0', glow: '#F0D090' },
  { id: 'teal', bg: ['#0E4E5C', '#1E96A8'], ink: '#F2FDFF', glow: '#8ED8E4' },
  { id: 'indigo', bg: ['#242468', '#4A4EC8'], ink: '#F5F6FF', glow: '#B0B4F0' },
  { id: 'copper', bg: ['#6E3218', '#C46A38'], ink: '#FFF7F2', glow: '#F0C0A0' },
  { id: 'jade', bg: ['#1A4A32', '#3A8A5C'], ink: '#F4FFF8', glow: '#A8D8B8' },
  { id: 'cobalt', bg: ['#0E2E6A', '#2458B8'], ink: '#F3F7FF', glow: '#90B4F0' },
  { id: 'garnet', bg: ['#5A1830', '#A83858'], ink: '#FFF5F8', glow: '#E8A0B4' },
  { id: 'ocean', bg: ['#0C3A58', '#1E78A0'], ink: '#F2FBFF', glow: '#90D0E8' },
  { id: 'bronze', bg: ['#4A3814', '#8A6A28'], ink: '#FFF9EE', glow: '#E0C888' },
  { id: 'orchid', bg: ['#5A2458', '#A84898'], ink: '#FFF6FD', glow: '#E8B0DC' },
  { id: 'slate-blue', bg: ['#243448', '#4A6A88'], ink: '#F4F8FC', glow: '#B0C8DC' },
  { id: 'pine', bg: ['#1A3A28', '#3A7050'], ink: '#F4FFF6', glow: '#A8D0B4' },
];

export type AssetPatternKind = 'bands' | 'arcs' | 'facets' | 'grid' | 'cuts';

export type AssetBadgeModel = {
  symbol: string;
  seed: number;
  paletteId: string;
  hueShift: number;
  bg: readonly [string, string];
  ink: string;
  glow: string;
  pattern: AssetPatternKind;
  monogram: AssetMonogram;
};

type Rgb = { r: number; g: number; b: number };
type Hsl = { h: number; s: number; l: number };

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function hexToRgb(hex: string): Rgb {
  const raw = hex.replace('#', '');
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: Rgb): string {
  const h = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 100) / 100;
  const ll = clamp(l, 0, 100) / 100;
  if (ss === 0) {
    const v = ll * 255;
    return { r: v, g: v, b: v };
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const hk = hh / 360;
  const hue = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return { r: hue(hk + 1 / 3) * 255, g: hue(hk) * 255, b: hue(hk - 1 / 3) * 255 };
}

function shiftHex(hex: string, dHue: number, dLit: number, role: 'bg' | 'ink' | 'glow'): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  const satFloor = role === 'ink' ? 8 : 42;
  const satCeil = role === 'ink' ? 28 : 86;
  const litFloor = role === 'bg' ? 22 : role === 'ink' ? 90 : 62;
  const litCeil = role === 'bg' ? 58 : role === 'ink' ? 98 : 86;
  return rgbToHex(hslToRgb({
    h: hsl.h + dHue,
    s: clamp(hsl.s, satFloor, satCeil),
    l: clamp(hsl.l + dLit, litFloor, litCeil),
  }));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PATTERNS: readonly AssetPatternKind[] = ['bands', 'arcs', 'facets', 'grid', 'cuts'];

export function assetBadgeModel(symbol: string): AssetBadgeModel {
  const monogram = assetMonogram(symbol);
  const seed = assetIdenticonSeed(monogram.symbol || '?');
  const rng = mulberry32(seed || 0x9e3779b9);
  const palette = ASSET_BADGE_PALETTES[seed % ASSET_BADGE_PALETTES.length]!;
  const hueShift = ((seed >>> 8) % 21) - 10;
  const lightShift = ((seed >>> 16) % 5) - 2;
  const pattern = PATTERNS[Math.floor(rng() * PATTERNS.length)]!;
  return {
    symbol: monogram.symbol,
    seed,
    paletteId: palette.id,
    hueShift,
    bg: [
      shiftHex(palette.bg[0], hueShift, lightShift * 0.5, 'bg'),
      shiftHex(palette.bg[1], hueShift, lightShift * 0.5, 'bg'),
    ],
    ink: shiftHex(palette.ink, hueShift * 0.2, 0, 'ink'),
    glow: shiftHex(palette.glow, hueShift, lightShift * 0.3, 'glow'),
    pattern,
    monogram,
  };
}

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function patternMarkup(kind: AssetPatternKind, glow: string): string {
  const stroke = `stroke="${esc(glow)}" fill="none" stroke-linecap="round"`;
  if (kind === 'bands') {
    return (
      `<g opacity="0.32">`
      + `<path d="M-6 46 L46 -6" ${stroke} stroke-width="7"/>`
      + `<path d="M8 70 L70 8" ${stroke} stroke-width="5"/>`
      + `<path d="M28 74 L74 28" ${stroke} stroke-width="3.5"/>`
      + `</g>`
    );
  }
  if (kind === 'arcs') {
    return (
      `<g opacity="0.34">`
      + `<circle cx="32" cy="32" r="22" ${stroke} stroke-width="1.4"/>`
      + `<circle cx="32" cy="32" r="15" ${stroke} stroke-width="1.2"/>`
      + `<path d="M10 40 A24 24 0 0 1 40 10" ${stroke} stroke-width="2.2"/>`
      + `</g>`
    );
  }
  if (kind === 'facets') {
    return (
      `<g opacity="0.3">`
      + `<polygon points="32,8 54,32 32,56 10,32" ${stroke} stroke-width="1.5"/>`
      + `<polygon points="32,16 46,32 32,48 18,32" ${stroke} stroke-width="1.2"/>`
      + `<path d="M32 8 L32 56 M10 32 L54 32" ${stroke} stroke-width="1"/>`
      + `</g>`
    );
  }
  if (kind === 'grid') {
    return (
      `<g opacity="0.28">`
      + `<path d="M16 8 V56 M32 8 V56 M48 8 V56 M8 16 H56 M8 32 H56 M8 48 H56" ${stroke} stroke-width="1"/>`
      + `</g>`
    );
  }
  return (
    `<g opacity="0.32">`
    + `<path d="M-4 22 L42 -4" ${stroke} stroke-width="2.4"/>`
    + `<path d="M22 68 L68 22" ${stroke} stroke-width="2.4"/>`
    + `<path d="M-2 50 L28 78" ${stroke} stroke-width="1.6"/>`
    + `</g>`
  );
}

function monogramSize(text: string): number {
  if (text.length >= 3) return 16.5;
  if (text.length === 2) return 21;
  return 26;
}

/** Inner SVG markup. `uid` must be unique per mounted instance. */
export function assetIdenticonInnerMarkup(symbol: string, uid: string): string {
  const id = identiconDomId(uid);
  const model = assetBadgeModel(symbol);
  const fontSize = monogramSize(model.monogram.text);
  const tracking = model.monogram.text.length >= 3 ? '-0.06em' : '-0.04em';
  return (
    `<defs>`
    + `<clipPath id="${id}-clip"><rect width="64" height="64" rx="18" ry="18"/></clipPath>`
    + `<linearGradient id="${id}-bg" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0%" stop-color="${esc(model.bg[0])}"/>`
    + `<stop offset="100%" stop-color="${esc(model.bg[1])}"/>`
    + `</linearGradient>`
    + `<radialGradient id="${id}-hl" cx="30%" cy="18%" r="70%">`
    + `<stop offset="0%" stop-color="#ffffff" stop-opacity="0.34"/>`
    + `<stop offset="46%" stop-color="#ffffff" stop-opacity="0.08"/>`
    + `<stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>`
    + `</radialGradient>`
    + `<filter id="${id}-sh" x="-20%" y="-20%" width="140%" height="140%">`
    + `<feDropShadow dx="0" dy="0.6" stdDeviation="0.7" flood-color="#041018" flood-opacity="0.35"/>`
    + `</filter>`
    + `</defs>`
    + `<g clip-path="url(#${id}-clip)">`
    + `<rect width="64" height="64" rx="18" fill="url(#${id}-bg)"/>`
    + patternMarkup(model.pattern, model.glow)
    + `<rect width="64" height="64" rx="18" fill="url(#${id}-hl)"/>`
    + `<text x="32" y="33.2" text-anchor="middle" dominant-baseline="middle" fill="${esc(model.ink)}" `
    + `font-family="Inter, ui-sans-serif, system-ui, sans-serif" font-size="${fontSize}" font-weight="750" `
    + `letter-spacing="${tracking}" filter="url(#${id}-sh)">${esc(model.monogram.text)}</text>`
    + (model.monogram.gateway
      ? `<circle cx="50.5" cy="50.5" r="3.1" fill="${esc(model.glow)}" opacity="0.92"/>`
        + `<circle cx="50.5" cy="50.5" r="3.1" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="0.8"/>`
      : '')
    + `</g>`
    + `<rect x="0.6" y="0.6" width="62.8" height="62.8" rx="17.4" ry="17.4" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1.2"/>`
  );
}

export function assetIdenticonSvgMarkup(symbol: string, uid: string, size = 64): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="asset-badge" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true" data-symbol="${esc(symbol)}">`
    + assetIdenticonInnerMarkup(symbol, uid)
    + `</svg>`
  );
}

export function assetBadgePaintColors(symbol: string): string[] {
  const model = assetBadgeModel(symbol);
  return [model.bg[0], model.bg[1], model.ink, model.glow];
}
