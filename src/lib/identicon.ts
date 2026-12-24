/**
 * Account identicon: MetaMask Jazzicon composition (circle + layered rotated
 * geometry), restyled with curated palettes, translucent gradients, and a
 * glass highlight. Same normalized account name always yields the same mark.
 *
 * Legacy BitSharesScan helpers (`identiconHash` / `identiconColor` /
 * `identiconCells`) stay exported for compatibility with older tests.
 */

export function identiconHash(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return hash;
}

export function identiconColor(name: string): string {
  return `hsl(${identiconHash(name) % 360} 58% 42%)`;
}

/** 25 cells, row-major; true = lit (white/90), false = dim (black/10).
 * Uses JS arithmetic `>>` (int32). Names whose hash has bit 31 set (e.g. starfish) depend on this. */
export function identiconCells(name: string): boolean[] {
  const hash = identiconHash(name);
  return Array.from({ length: 25 }, (_, index) => ((hash >> (index % 24)) ^ index) % 3 !== 0);
}

export function normalizeIdenticonName(name: string): string {
  return String(name ?? '').trim().toLowerCase();
}

/** FNV-1a 32-bit of the normalized account name. */
export function identiconSeed(name: string): number {
  const key = normalizeIdenticonName(name);
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export type IdenticonPalette = {
  id: string;
  bg: readonly [string, string];
  shapes: readonly [string, string, string];
  accent: string;
};

/** 16 curated palettes: deep diagonal ground, 3 geometric hues, 1 accent. */
export const IDENTICON_PALETTES: readonly IdenticonPalette[] = [
  { id: 'abyss-cobalt', bg: ['#061226', '#0F315C'], shapes: ['#1C58D6', '#2BB8C8', '#D4B056'], accent: '#F0DCA0' },
  { id: 'twilight-indigo', bg: ['#120C2C', '#261C52'], shapes: ['#5344CC', '#9B86E0', '#E0A44A'], accent: '#F0CC90' },
  { id: 'obsidian-teal', bg: ['#081C1C', '#113432'], shapes: ['#17806E', '#2BB07E', '#C9A45A'], accent: '#E8D7A8' },
  { id: 'violet-electric', bg: ['#100E28', '#1E2A5C'], shapes: ['#3544F0', '#3D96F0', '#E45C62'], accent: '#F0A8A0' },
  { id: 'crimson-rose', bg: ['#2C0C18', '#4E1A2C'], shapes: ['#B83246', '#D48478', '#E0A070'], accent: '#F0C8B0' },
  { id: 'midnight-sapphire', bg: ['#050E1E', '#0C2240'], shapes: ['#184890', '#3470CC', '#C9A24E'], accent: '#E8D090' },
  { id: 'forest-jade', bg: ['#0C1812', '#163024'], shapes: ['#276448', '#4AAA7C', '#C4A056'], accent: '#E6D4A0' },
  { id: 'aubergine-orchid', bg: ['#1C0E20', '#321A38'], shapes: ['#703684', '#B86AC8', '#D888A8'], accent: '#F0C4D4' },
  { id: 'graphite-steel', bg: ['#12161C', '#242C38'], shapes: ['#3D6284', '#5E94BE', '#C4A056'], accent: '#E4D2A0' },
  { id: 'burgundy-copper', bg: ['#200C0E', '#401C1A'], shapes: ['#822838', '#B86A3E', '#D4A060'], accent: '#E8C898' },
  { id: 'ocean-sand', bg: ['#061C26', '#0E3240'], shapes: ['#167084', '#32A8A0', '#D0B46A'], accent: '#E8D4A0' },
  { id: 'royal-magenta', bg: ['#160C20', '#2C1440'], shapes: ['#622680', '#B8408C', '#D8B04C'], accent: '#ECCC88' },
  { id: 'slate-peach', bg: ['#12182C', '#242E50'], shapes: ['#4256B4', '#7A8AD8', '#E09A78'], accent: '#F0C4A8' },
  { id: 'pine-honey', bg: ['#0E1812', '#1E2E22'], shapes: ['#346434', '#6A9A4C', '#D0A848'], accent: '#E8CC80' },
  { id: 'ink-cyan', bg: ['#08121E', '#122840'], shapes: ['#1E5C9C', '#2EA8C0', '#D0A84E'], accent: '#E8D090' },
  { id: 'wine-ivory', bg: ['#220E12', '#401E22'], shapes: ['#8C3240', '#C46A4C', '#D8B070'], accent: '#EED8B0' },
];

export type IdenticonLayerKind = 'slab' | 'band' | 'arc' | 'orb';

export type IdenticonLayer = {
  kind: IdenticonLayerKind;
  x: number;
  y: number;
  w: number;
  h: number;
  rx: number;
  rotate: number;
  from: string;
  to: string;
  opacity: number;
  gx1: number;
  gy1: number;
  gx2: number;
  gy2: number;
};

export type IdenticonModel = {
  name: string;
  seed: number;
  paletteId: string;
  hueShift: number;
  lightShift: number;
  bg: readonly [string, string];
  layers: IdenticonLayer[];
  accent: string;
};

type Rgb = { r: number; g: number; b: number };
type Hsl = { h: number; s: number; l: number };

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function hexToRgb(hex: string): Rgb {
  const raw = hex.replace('#', '');
  const n = raw.length === 3
    ? raw.split('').map((c) => c + c).join('')
    : raw;
  return {
    r: parseInt(n.slice(0, 2), 16),
    g: parseInt(n.slice(2, 4), 16),
    b: parseInt(n.slice(4, 6), 16),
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

function shiftHex(hex: string, dHue: number, dLit: number, role: 'bg' | 'shape' | 'accent'): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  const satFloor = role === 'bg' ? 32 : 52;
  const satCeil = role === 'bg' ? 74 : 88;
  const litFloor = role === 'bg' ? 7 : role === 'accent' ? 54 : 34;
  const litCeil = role === 'bg' ? 26 : role === 'accent' ? 78 : 64;
  return rgbToHex(hslToRgb({
    h: hsl.h + dHue,
    s: clamp(hsl.s, satFloor, satCeil),
    l: clamp(hsl.l + dLit, litFloor, litCeil),
  }));
}

function liftHex(hex: string, dLit: number): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb({ ...hsl, l: clamp(hsl.l + dLit, 6, 90) }));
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function gradientAxis(rng: () => number): Pick<IdenticonLayer, 'gx1' | 'gy1' | 'gx2' | 'gy2'> {
  const angle = rng() * Math.PI * 2;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  return {
    gx1: round2(0.5 - dx * 0.5),
    gy1: round2(0.5 - dy * 0.5),
    gx2: round2(0.5 + dx * 0.5),
    gy2: round2(0.5 + dy * 0.5),
  };
}

export function identiconModel(name: string): IdenticonModel {
  const normalized = normalizeIdenticonName(name);
  const seed = identiconSeed(normalized);
  const rng = mulberry32(seed || 0x9e3779b9);
  const palette = IDENTICON_PALETTES[seed % IDENTICON_PALETTES.length]!;
  const hueShift = ((seed >>> 8) % 21) - 10;
  const lightShift = ((seed >>> 16) % 7) - 3;
  const bg: [string, string] = [
    shiftHex(palette.bg[0], hueShift, lightShift * 0.4, 'bg'),
    shiftHex(palette.bg[1], hueShift, lightShift * 0.4, 'bg'),
  ];
  const shapes = palette.shapes.map((c) => shiftHex(c, hueShift, lightShift, 'shape'));
  const accent = shiftHex(palette.accent, hueShift, lightShift * 0.6, 'accent');
  const kinds: IdenticonLayerKind[] = ['slab', 'slab', 'band', 'arc'];
  const colors = [shapes[0]!, shapes[1]!, shapes[2]!, accent];
  const layers: IdenticonLayer[] = kinds.map((kind, index) => {
    const firstRot = rng();
    const angle = Math.PI * 2 * firstRot;
    const velocity = 10 + rng() * 16 + index * 3.2;
    const tx = Math.cos(angle) * velocity;
    const ty = Math.sin(angle) * velocity;
    const rotate = round2(firstRot * 360 + rng() * 180);
    const opacity = round2(0.84 + rng() * 0.11);
    const axis = gradientAxis(rng);
    const from = liftHex(colors[index]!, 3 + rng() * 3);
    const to = liftHex(colors[index]!, -7 - rng() * 3);
    if (kind === 'slab') {
      const w = 62 + rng() * 10;
      const h = 62 + rng() * 10;
      return {
        kind, w: round2(w), h: round2(h), rx: round2(5 + rng() * 5),
        x: round2(32 - w / 2 + tx),
        y: round2(32 - h / 2 + ty),
        rotate, from, to, opacity, ...axis,
      };
    }
    if (kind === 'band') {
      const w = 78 + rng() * 10;
      const h = 18 + rng() * 8;
      return {
        kind, w: round2(w), h: round2(h), rx: round2(4 + rng() * 4),
        x: round2(32 - w / 2 + tx * 0.45),
        y: round2(32 - h / 2 + ty * 0.7),
        rotate: round2(rotate + 12), from, to, opacity, ...axis,
      };
    }
    const w = 40 + rng() * 14;
    const h = 26 + rng() * 10;
    return {
      kind: 'arc', w: round2(w), h: round2(h), rx: round2(Math.min(w, h) * 0.42),
      x: round2(32 - w / 2 + tx * 0.55),
      y: round2(32 - h / 2 + ty * 0.55),
      rotate: round2(rotate - 18), from, to, opacity: round2(Math.min(0.95, opacity + 0.03)), ...axis,
    };
  });
  return {
    name: normalized,
    seed,
    paletteId: palette.id,
    hueShift,
    lightShift,
    bg,
    layers,
    accent,
  };
}

export function identiconDomId(raw: string): string {
  const cleaned = String(raw ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
  return `cw${cleaned || 'x'}`;
}

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function layerMarkup(layer: IdenticonLayer, uid: string, index: number): string {
  const gid = `${uid}-g${index}`;
  const common = `fill="url(#${gid})" opacity="${layer.opacity}" transform="rotate(${layer.rotate} 32 32)"`;
  if (layer.kind === 'orb') {
    return `<circle cx="${round2(layer.x + layer.w / 2)}" cy="${round2(layer.y + layer.h / 2)}" r="${round2(layer.w / 2)}" ${common} />`;
  }
  return `<rect x="${layer.x}" y="${layer.y}" width="${layer.w}" height="${layer.h}" rx="${layer.rx}" ${common} />`;
}

/** Inner SVG markup (`defs` + clipped artwork). `uid` must be unique per mounted instance. */
export function identiconInnerMarkup(name: string, uid: string): string {
  const id = identiconDomId(uid);
  const model = identiconModel(name);
  const grads = model.layers.map((layer, index) => (
    `<linearGradient id="${id}-g${index}" x1="${layer.gx1}" y1="${layer.gy1}" x2="${layer.gx2}" y2="${layer.gy2}">`
    + `<stop offset="0%" stop-color="${esc(layer.from)}"/>`
    + `<stop offset="100%" stop-color="${esc(layer.to)}"/>`
    + `</linearGradient>`
  )).join('');
  return (
    `<defs>`
    + `<clipPath id="${id}-clip"><circle cx="32" cy="32" r="32"/></clipPath>`
    + `<linearGradient id="${id}-bg" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0%" stop-color="${esc(model.bg[0])}"/>`
    + `<stop offset="100%" stop-color="${esc(model.bg[1])}"/>`
    + `</linearGradient>`
    + grads
    + `<radialGradient id="${id}-hl" cx="32%" cy="20%" r="72%">`
    + `<stop offset="0%" stop-color="#ffffff" stop-opacity="0.28"/>`
    + `<stop offset="48%" stop-color="#ffffff" stop-opacity="0.06"/>`
    + `<stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>`
    + `</radialGradient>`
    + `</defs>`
    + `<g clip-path="url(#${id}-clip)">`
    + `<rect width="64" height="64" fill="url(#${id}-bg)"/>`
    + model.layers.map((layer, index) => layerMarkup(layer, id, index)).join('')
    + `<circle cx="32" cy="32" r="32" fill="url(#${id}-hl)"/>`
    + `</g>`
    + `<circle cx="32" cy="32" r="31.5" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>`
  );
}

export function identiconSvgMarkup(name: string, uid: string, size = 64): string {
  const safeName = esc(name);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="avatar" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true" data-name="${safeName}">`
    + identiconInnerMarkup(name, uid)
    + `</svg>`
  );
}

export function identiconPaintColors(name: string): string[] {
  const model = identiconModel(name);
  return [model.bg[0], model.bg[1], ...model.layers.flatMap((layer) => [layer.from, layer.to]), model.accent];
}
