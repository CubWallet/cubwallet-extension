/** Uniswap V3 style virtual position NFT artwork. No on-chain UIA is issued. */
import { assetBadgeModel } from '../../../../src/lib/asset-identicon';
import { identiconDomId } from '../../../../src/lib/identicon';
import { formatGridNftLabel } from './grid-v3';

export const GRID_NFT_VIEWBOX = { width: 290, height: 500 } as const;

export interface GridNftArt {
  seq: number;
  shortId: string;
  pair: string;
  minPrice: string;
  maxPrice: string;
  gridCount: number;
  spreadBps: number;
  inRange: boolean;
  accountName?: string;
  currentPrice?: string;
  assetAId?: string;
  assetBId?: string;
  instanceId?: string;
}

type Point = { x: number; y: number };
type Curve = { p0: Point; p1: Point; p2: Point; p3: Point };

const FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const CURVES: readonly Curve[] = [
  { p0: { x: 1, y: 1 }, p1: { x: 41, y: 41 }, p2: { x: 105, y: 105 }, p3: { x: 145, y: 145 } },
  { p0: { x: 1, y: 1 }, p1: { x: 33, y: 49 }, p2: { x: 97, y: 113 }, p3: { x: 145, y: 145 } },
  { p0: { x: 1, y: 1 }, p1: { x: 33, y: 57 }, p2: { x: 89, y: 113 }, p3: { x: 145, y: 145 } },
  { p0: { x: 1, y: 1 }, p1: { x: 25, y: 65 }, p2: { x: 81, y: 121 }, p3: { x: 145, y: 145 } },
  { p0: { x: 1, y: 1 }, p1: { x: 17, y: 73 }, p2: { x: 73, y: 129 }, p3: { x: 145, y: 145 } },
  { p0: { x: 1, y: 1 }, p1: { x: 9, y: 81 }, p2: { x: 65, y: 137 }, p3: { x: 145, y: 145 } },
  { p0: { x: 1, y: 1 }, p1: { x: 1, y: 89 }, p2: { x: 57.5, y: 145 }, p3: { x: 145, y: 145 } },
  { p0: { x: 1, y: 1 }, p1: { x: 1, y: 97 }, p2: { x: 49, y: 145 }, p3: { x: 145, y: 145 } },
];

function esc(text: string): string {
  return String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch));
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function hash32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function splitPair(pair: string): { a: string; b: string } {
  const raw = String(pair ?? '').trim();
  const cut = raw.indexOf('/');
  if (cut < 0) return { a: raw || 'A', b: 'B' };
  return { a: raw.slice(0, cut).trim() || 'A', b: raw.slice(cut + 1).trim() || 'B' };
}

function monoWidth(text: string, size: number): number {
  return String(text ?? '').length * size * 0.62;
}

/** Fit `<accountName> #<seq>` into the ID pill without dropping the serial. */
export function gridNftLabelLayout(accountName: string | null | undefined, seq: number): { text: string; fontSize: number } {
  const label = formatGridNftLabel(accountName, seq);
  const maxWidth = 140;
  let fontSize = 12;
  while (fontSize > 9 && monoWidth(label, fontSize) > maxWidth) fontSize -= 0.5;
  if (monoWidth(label, fontSize) <= maxWidth) return { text: label, fontSize };
  const seqPart = ` #${Number.isInteger(seq) && seq > 0 ? seq : 1}`;
  const name = String(accountName ?? '').trim();
  const budget = Math.max(3, Math.floor(maxWidth / (fontSize * 0.62)) - seqPart.length - 1);
  const clipped = name.length > budget ? `${name.slice(0, budget)}…` : name;
  return { text: clipped ? `${clipped}${seqPart}` : seqPart.trim(), fontSize };
}

export function gridNftPairLayout(pair: string): { text: string; fontSize: number } {
  const text = String(pair ?? '').trim() || '—';
  const maxWidth = 226;
  let fontSize = 28;
  while (fontSize > 13 && monoWidth(text, fontSize) > maxWidth) fontSize -= 1;
  if (monoWidth(text, fontSize) <= maxWidth) return { text, fontSize };
  const budget = Math.max(4, Math.floor(maxWidth / (fontSize * 0.62)) - 1);
  return { text: `${text.slice(0, budget)}…`, fontSize };
}

export function gridNftCompactPrice(price: string): string {
  const raw = String(price ?? '').trim();
  const n = Number(raw);
  if (!raw || !Number.isFinite(n)) return raw || '—';
  if (n === 0) return '0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  let text: string;
  if (abs >= 1000) text = abs.toFixed(2);
  else if (abs >= 1) text = abs.toFixed(4);
  else if (abs >= 0.01) text = abs.toFixed(5);
  else {
    const exp = Math.floor(Math.log10(abs));
    const decimals = Math.min(10, Math.max(0, 4 - exp));
    text = abs.toFixed(decimals);
  }
  text = text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  if (text.length > 12) text = abs.toExponential(3).replace(/\.?0+e/, 'e');
  return `${sign}${text}`;
}

export function gridNftSpreadLabel(spreadBps: number, gridCount: number): string {
  const bps = Number.isFinite(spreadBps) ? Math.max(0, spreadBps) : 0;
  const pct = bps / 100;
  const pctText = `${pct.toFixed(pct >= 10 ? 1 : 2).replace(/0+$/, '').replace(/\.$/, '')}%`;
  const cells = Number.isInteger(gridCount) && gridCount > 0 ? gridCount : 0;
  return cells > 0 ? `${pctText} · ${cells} 格` : pctText;
}

export function gridNftRangeT(minPrice: string, maxPrice: string, currentPrice: string | undefined, inRange: boolean): number {
  const min = Number(minPrice);
  const max = Number(maxPrice);
  const current = Number(currentPrice);
  if (Number.isFinite(min) && Number.isFinite(max) && max > min && Number.isFinite(current) && current > 0) {
    return clamp((current - min) / (max - min), 0, 1);
  }
  return inRange ? 0.5 : 0;
}

export function gridNftDefPrefix(art: Pick<GridNftArt, 'instanceId' | 'shortId' | 'seq' | 'pair'>): string {
  const raw = String(art.instanceId ?? '').trim() || `${art.shortId}-${art.seq}-${art.pair}`;
  return identiconDomId(`nft${raw}`);
}

export function collectGridNftDefIds(svg: string): string[] {
  return [...String(svg).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
}

export function gridNftAuroraColors(pair: string): { a: string; b: string; glowA: string; glowB: string; deepA: string; deepB: string } {
  const { a, b } = splitPair(pair);
  const left = assetBadgeModel(a);
  const right = assetBadgeModel(b);
  return {
    a: left.bg[1],
    b: right.bg[1],
    glowA: left.glow,
    glowB: right.glow,
    deepA: left.bg[0],
    deepB: right.bg[0],
  };
}

function pickCurve(minPrice: string, maxPrice: string, gridCount: number): Curve {
  const min = Number(minPrice);
  const max = Number(maxPrice);
  const width = Number.isFinite(min) && Number.isFinite(max) && min > 0 ? (max - min) / min : 0.4;
  const cells = Number.isInteger(gridCount) && gridCount > 0 ? gridCount : 8;
  const score = width * 18 + cells;
  if (score <= 6) return CURVES[0]!;
  if (score <= 10) return CURVES[1]!;
  if (score <= 16) return CURVES[2]!;
  if (score <= 24) return CURVES[3]!;
  if (score <= 36) return CURVES[4]!;
  if (score <= 52) return CURVES[5]!;
  if (score <= 72) return CURVES[6]!;
  return CURVES[7]!;
}

function curvePath(curve: Curve): string {
  return `M${curve.p0.x} ${curve.p0.y}C${curve.p1.x} ${curve.p1.y} ${curve.p2.x} ${curve.p2.y} ${curve.p3.x} ${curve.p3.y}`;
}

function bezierPoint(curve: Curve, t: number): Point {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  return {
    x: uu * u * curve.p0.x + 3 * uu * t * curve.p1.x + 3 * u * tt * curve.p2.x + tt * t * curve.p3.x,
    y: uu * u * curve.p0.y + 3 * uu * t * curve.p1.y + 3 * u * tt * curve.p2.y + tt * t * curve.p3.y,
  };
}

function pillWidth(text: string, fontSize: number): number {
  return Math.min(168, Math.max(78, Math.ceil(monoWidth(text, fontSize) + 22)));
}

function perimeterCopy(art: GridNftArt): { top: string; bottom: string } {
  const { a, b } = splitPair(art.pair);
  const idA = String(art.assetAId ?? '').trim() || a;
  const idB = String(art.assetBId ?? '').trim() || b;
  const top = `${idA} • ${a} • ${idB} • ${b} • BITSHARES V3`.toUpperCase();
  const name = String(art.accountName ?? '').trim() || 'ACCOUNT';
  const seq = Number.isInteger(art.seq) && art.seq > 0 ? art.seq : 1;
  const finger = String(art.shortId ?? '').replace(/[^0-9a-f]/gi, '').slice(0, 8).toUpperCase() || '000000';
  const bottom = `${name} • #${seq} • ${finger} • CUBWALLET`.toUpperCase();
  return { top, bottom };
}

function blob(cx: number, cy: number, r: number, color: string, opacity: number): string {
  return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${esc(color)}" opacity="${opacity}"/>`;
}

export function renderGridNftSvg(art: GridNftArt): string {
  const uid = gridNftDefPrefix(art);
  const pairLayout = gridNftPairLayout(art.pair);
  const pair = esc(pairLayout.text);
  const spread = esc(gridNftSpreadLabel(art.spreadBps, art.gridCount));
  const idLayout = gridNftLabelLayout(art.accountName, art.seq);
  const idText = `ID: ${idLayout.text}`;
  const minText = `Min: ${gridNftCompactPrice(art.minPrice)}`;
  const maxText = `Max: ${gridNftCompactPrice(art.maxPrice)}`;
  const colors = gridNftAuroraColors(art.pair);
  const seed = hash32(`${art.pair}|${art.seq}|${art.shortId}|${art.minPrice}|${art.maxPrice}`);
  const curve = pickCurve(art.minPrice, art.maxPrice, art.gridCount);
  const t = gridNftRangeT(art.minPrice, art.maxPrice, art.currentPrice, art.inRange);
  const mark = bezierPoint(curve, t);
  const peri = perimeterCopy(art);
  const inRange = Boolean(art.inRange);
  const reticle = inRange ? '#f4fff8' : '#f3c27a';
  const reticleGlow = inRange ? '#9ee7c4' : '#e8b15a';
  const originX = 72;
  const originY = 189;
  const blobs = [
    blob(36 + (seed % 70), 78 + ((seed >>> 5) % 90), 118, colors.a, 0.72),
    blob(168 + ((seed >>> 9) % 70), 150 + ((seed >>> 13) % 110), 126, colors.b, 0.68),
    blob(48 + ((seed >>> 17) % 90), 300 + ((seed >>> 21) % 80), 132, colors.glowA, 0.42),
    blob(150 + ((seed >>> 3) % 80), 360 + ((seed >>> 11) % 70), 120, colors.glowB, 0.38),
  ].join('');
  const idW = pillWidth(idText, idLayout.fontSize);
  const minW = pillWidth(minText, 12);
  const maxW = pillWidth(maxText, 12);
  const miniT = t;
  const mini = {
    p0: { x: 8, y: 9 },
    p1: { x: 8, y: 22 },
    p2: { x: 16, y: 28 },
    p3: { x: 28, y: 28 },
  };
  const miniMark = bezierPoint(mini, miniT);
  const label = esc(formatGridNftLabel(art.accountName, art.seq));

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 290 500" width="290" height="500" role="img" aria-label="${pair} ${label}">
  <defs>
    <clipPath id="${uid}-clip"><rect width="290" height="500" rx="26" ry="26"/></clipPath>
    <clipPath id="${uid}-inner"><rect x="8" y="8" width="274" height="484" rx="20" ry="20"/></clipPath>
    <path id="${uid}-path-tr" d="M64 13 H252 A25 25 0 0 1 277 38 V252"/>
    <path id="${uid}-path-bl" d="M13 338 V462 A25 25 0 0 0 38 487 H252"/>
    <filter id="${uid}-aurora" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="28"/>
    </filter>
    <filter id="${uid}-glow" x="-80%" y="-80%" width="260%" height="260%">
      <feGaussianBlur stdDeviation="3.4" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <linearGradient id="${uid}-glass" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.28"/>
      <stop offset="0.12" stop-color="#ffffff" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${uid}-curve" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0"/>
      <stop offset="0.18" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="0.82" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${uid}-trail" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${esc(colors.glowA)}" stop-opacity="0"/>
      <stop offset="0.35" stop-color="${esc(colors.glowA)}" stop-opacity="0.55"/>
      <stop offset="0.7" stop-color="${esc(colors.glowB)}" stop-opacity="0.45"/>
      <stop offset="1" stop-color="${esc(colors.glowB)}" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="${uid}-vignette" cx="50%" cy="42%" r="72%">
      <stop offset="0" stop-color="#07080a" stop-opacity="0"/>
      <stop offset="0.72" stop-color="#07080a" stop-opacity="0.18"/>
      <stop offset="1" stop-color="#07080a" stop-opacity="0.62"/>
    </radialGradient>
    <linearGradient id="${uid}-shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#07080a" stop-opacity="0.42"/>
      <stop offset="0.22" stop-color="#07080a" stop-opacity="0"/>
      <stop offset="0.72" stop-color="#07080a" stop-opacity="0"/>
      <stop offset="1" stop-color="#07080a" stop-opacity="0.55"/>
    </linearGradient>
  </defs>
  <rect width="290" height="500" rx="26" fill="#07080a"/>
  <g clip-path="url(#${uid}-clip)">
    <rect width="290" height="500" fill="#07080a"/>
    <g filter="url(#${uid}-aurora)">${blobs}</g>
    <rect width="290" height="500" fill="url(#${uid}-vignette)"/>
    <rect width="290" height="500" fill="url(#${uid}-shade)"/>
    <g clip-path="url(#${uid}-inner)">
      <g transform="translate(${originX} ${originY})">
        <path d="${curvePath(curve)}" fill="none" stroke="url(#${uid}-trail)" stroke-width="18" stroke-linecap="round" opacity="0.9"/>
        <path d="${curvePath(curve)}" fill="none" stroke="rgba(0,0,0,0.28)" stroke-width="10" stroke-linecap="round"/>
        <path d="${curvePath(curve)}" fill="none" stroke="url(#${uid}-curve)" stroke-width="1.7" stroke-linecap="round"/>
        <path d="${curvePath({ p0: { x: curve.p0.x + 5, y: curve.p0.y + 7 }, p1: { x: curve.p1.x + 4, y: curve.p1.y + 6 }, p2: { x: curve.p2.x + 3, y: curve.p2.y + 5 }, p3: { x: curve.p3.x + 2, y: curve.p3.y + 4 } })}" fill="none" stroke="${esc(colors.glowB)}" stroke-opacity="0.28" stroke-width="1.1" stroke-linecap="round"/>
      </g>
      <g transform="translate(${originX} ${originY})" filter="url(#${uid}-glow)">
        <circle cx="${mark.x.toFixed(2)}" cy="${mark.y.toFixed(2)}" r="11.5" fill="none" stroke="${reticleGlow}" stroke-opacity="0.55" stroke-width="1.1"/>
        <circle cx="${mark.x.toFixed(2)}" cy="${mark.y.toFixed(2)}" r="6.4" fill="none" stroke="${reticle}" stroke-opacity="0.92" stroke-width="1.15"/>
        <circle cx="${mark.x.toFixed(2)}" cy="${mark.y.toFixed(2)}" r="2.35" fill="${reticle}"/>
      </g>
    </g>
  </g>
  <rect x="8.5" y="8.5" width="273" height="483" rx="20" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>
  <rect x="8.5" y="8.5" width="273" height="483" rx="20" fill="none" stroke="url(#${uid}-glass)" stroke-width="1.2"/>
  <text fill="rgba(255,255,255,0.84)" font-family="${FONT}" font-size="9.2" letter-spacing="1.05">
    <textPath href="#${uid}-path-tr" xlink:href="#${uid}-path-tr">${esc(peri.top)}</textPath>
  </text>
  <text fill="rgba(255,255,255,0.84)" font-family="${FONT}" font-size="9.2" letter-spacing="1.05">
    <textPath href="#${uid}-path-bl" xlink:href="#${uid}-path-bl">${esc(peri.bottom)}</textPath>
  </text>
  <text x="32" y="74" fill="#ffffff" font-family="${FONT}" font-size="${pairLayout.fontSize}" font-weight="500" letter-spacing="0.6">${pair}</text>
  <text x="32" y="100" fill="rgba(255,255,255,0.72)" font-family="${FONT}" font-size="13" letter-spacing="0.4">${spread}</text>
  <g transform="translate(36 392)">
    <rect width="${idW}" height="24" rx="12" fill="rgba(0,0,0,0.42)" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
    <text x="12" y="16" fill="#ffffff" font-family="${FONT}" font-size="${idLayout.fontSize}" letter-spacing="0.2">${esc(idText)}</text>
  </g>
  <g transform="translate(36 422)">
    <rect width="${minW}" height="24" rx="12" fill="rgba(0,0,0,0.42)" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
    <text x="12" y="16" fill="#ffffff" font-family="${FONT}" font-size="12" letter-spacing="0.2"><tspan fill="rgba(255,255,255,0.58)">Min: </tspan>${esc(gridNftCompactPrice(art.minPrice))}</text>
  </g>
  <g transform="translate(36 452)">
    <rect width="${maxW}" height="24" rx="12" fill="rgba(0,0,0,0.42)" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
    <text x="12" y="16" fill="#ffffff" font-family="${FONT}" font-size="12" letter-spacing="0.2"><tspan fill="rgba(255,255,255,0.58)">Max: </tspan>${esc(gridNftCompactPrice(art.maxPrice))}</text>
  </g>
  <g transform="translate(226 440)">
    <rect width="36" height="36" rx="10" fill="rgba(0,0,0,0.42)" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
    <path d="${curvePath(mini)}" fill="none" stroke="rgba(255,255,255,0.88)" stroke-width="1.3" stroke-linecap="round"/>
    <circle cx="${miniMark.x.toFixed(2)}" cy="${miniMark.y.toFixed(2)}" r="2.3" fill="${reticle}"/>
  </g>
</svg>`;
}

export function gridNftDataUri(art: GridNftArt): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderGridNftSvg(art))}`;
}
