/** Original CubWallet black-titanium grid vault card. No on-chain UIA is issued. */
import { assetBadgeModel, assetMonogram } from '../../../../src/lib/asset-identicon';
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

const SANS = 'Inter, ui-sans-serif, system-ui, sans-serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function esc(text: string): string {
  return String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch));
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function splitPair(pair: string): { a: string; b: string } {
  const raw = String(pair ?? '').trim();
  const cut = raw.indexOf('/');
  if (cut < 0) return { a: raw || 'A', b: 'B' };
  return { a: raw.slice(0, cut).trim() || 'A', b: raw.slice(cut + 1).trim() || 'B' };
}

function textWidth(text: string, size: number, mono = false): number {
  return String(text ?? '').length * size * (mono ? 0.62 : 0.56);
}

export function gridNftDisplayPair(pair: string): string {
  const { a, b } = splitPair(pair);
  return `${a} / ${b}`;
}

/** Fit `<accountName> #<seq>` into the footer ID slot without dropping the serial. */
export function gridNftLabelLayout(accountName: string | null | undefined, seq: number): { text: string; fontSize: number } {
  const label = formatGridNftLabel(accountName, seq);
  const maxWidth = 132;
  let fontSize = 13;
  while (fontSize > 9 && textWidth(label, fontSize, true) > maxWidth) fontSize -= 0.5;
  if (textWidth(label, fontSize, true) <= maxWidth) return { text: label, fontSize };
  const seqPart = ` #${Number.isInteger(seq) && seq > 0 ? seq : 1}`;
  const name = String(accountName ?? '').trim();
  const budget = Math.max(3, Math.floor(maxWidth / (fontSize * 0.62)) - seqPart.length - 1);
  const clipped = name.length > budget ? `${name.slice(0, budget)}…` : name;
  return { text: clipped ? `${clipped}${seqPart}` : seqPart.trim(), fontSize };
}

export function gridNftPairLayout(pair: string): { text: string; fontSize: number } {
  const text = gridNftDisplayPair(pair);
  const maxWidth = 100;
  let fontSize = 22;
  while (fontSize > 10 && textWidth(text, fontSize) > maxWidth) fontSize -= 1;
  if (textWidth(text, fontSize) <= maxWidth) return { text, fontSize };
  const budget = Math.max(4, Math.floor(maxWidth / (fontSize * 0.56)) - 1);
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

export function gridNftVisualCells(gridCount: number): number {
  const n = Number.isInteger(gridCount) && gridCount > 0 ? gridCount : 8;
  return clamp(n, 6, 16);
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

function cornerMarks(): string {
  const stroke = 'rgba(255,255,255,0.34)';
  return [
    `<path d="M22 34 V22 H34" fill="none" stroke="${stroke}" stroke-width="1"/>`,
    `<path d="M256 22 H268 V34" fill="none" stroke="${stroke}" stroke-width="1"/>`,
    `<path d="M22 466 V478 H34" fill="none" stroke="${stroke}" stroke-width="1"/>`,
    `<path d="M256 478 H268 V466" fill="none" stroke="${stroke}" stroke-width="1"/>`,
  ].join('');
}

function tickMarks(): string {
  const ticks: string[] = [];
  for (let i = 0; i <= 20; i++) {
    const y = 156 + i * 10;
    const major = i % 5 === 0;
    const len = major ? 9 : 5;
    const opacity = major ? 0.38 : 0.18;
    ticks.push(`<line x1="18" y1="${y}" x2="${18 + len}" y2="${y}" stroke="rgba(255,255,255,${opacity})" stroke-width="1"/>`);
    ticks.push(`<line x1="${272 - len}" y1="${y}" x2="272" y2="${y}" stroke="rgba(255,255,255,${opacity})" stroke-width="1"/>`);
  }
  return ticks.join('');
}

function assetChip(x: number, y: number, symbol: string): string {
  const model = assetBadgeModel(symbol);
  const mono = assetMonogram(symbol);
  const size = mono.text.length >= 3 ? 7.2 : 8.4;
  return (
    `<rect x="${x}" y="${y}" width="24" height="24" rx="8" fill="${esc(model.bg[1])}" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>`
    + `<text x="${x + 12}" y="${y + 15.4}" text-anchor="middle" fill="${esc(model.ink)}" font-family="${SANS}" font-size="${size}" font-weight="700">${esc(mono.text)}</text>`
  );
}

function spectrumBars(cells: number, t: number, inRange: boolean, ask: string, bid: string): string {
  const top = 168;
  const bottom = 352;
  const span = bottom - top;
  const rows: string[] = [];
  for (let i = 0; i < cells; i++) {
    const y = top + ((i + 0.5) / cells) * span;
    const mid = (cells - 1) / 2;
    const dist = mid === 0 ? 0 : Math.abs(i - mid) / mid;
    const len = 52 + (1 - dist * dist) * 86;
    const x = 145 - len / 2;
    const levelT = 1 - (i + 0.5) / cells;
    const isAsk = levelT >= t;
    const color = isAsk ? ask : bid;
    const opacity = inRange ? 0.88 : 0.55;
    rows.push(`<rect x="${x.toFixed(1)}" y="${(y - 2.1).toFixed(1)}" width="${len.toFixed(1)}" height="4.2" rx="2.1" fill="${esc(color)}" opacity="${opacity}"/>`);
    rows.push(`<rect x="${(x + 8).toFixed(1)}" y="${(y - 0.7).toFixed(1)}" width="${(len - 16).toFixed(1)}" height="1.4" rx="0.7" fill="#ffffff" opacity="${inRange ? 0.28 : 0.12}"/>`);
  }
  return rows.join('');
}

export function renderGridNftSvg(art: GridNftArt): string {
  const uid = gridNftDefPrefix(art);
  const pairLayout = gridNftPairLayout(art.pair);
  const pair = esc(pairLayout.text);
  const spread = esc(gridNftSpreadLabel(art.spreadBps, art.gridCount));
  const idLayout = gridNftLabelLayout(art.accountName, art.seq);
  const colors = gridNftAuroraColors(art.pair);
  const { a, b } = splitPair(art.pair);
  const t = gridNftRangeT(art.minPrice, art.maxPrice, art.currentPrice, art.inRange);
  const inRange = Boolean(art.inRange);
  const cells = gridNftVisualCells(art.gridCount);
  const windowTop = 160;
  const windowBottom = 360;
  const laserY = windowBottom - t * (windowBottom - windowTop);
  const laser = inRange ? '#f7fbff' : '#f0c27a';
  const laserGlow = inRange ? '#dce9ff' : '#e8b15a';
  const status = inRange ? '区间内' : '超区间';
  const statusInk = inRange ? '#b7f5d4' : '#f3c98a';
  const statusDot = inRange ? '#3ee0a0' : '#e8b15a';
  const idA = String(art.assetAId ?? '').trim() || a;
  const idB = String(art.assetBId ?? '').trim() || b;
  const etch = `CUBWALLET · BITSHARES V3 · ${idA} / ${idB}`;
  const label = esc(formatGridNftLabel(art.accountName, art.seq));
  const minPrice = esc(gridNftCompactPrice(art.minPrice));
  const maxPrice = esc(gridNftCompactPrice(art.maxPrice));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 290 500" width="290" height="500" role="img" aria-label="${pair} ${label}">
  <defs>
    <clipPath id="${uid}-clip"><rect width="290" height="500" rx="28" ry="28"/></clipPath>
    <clipPath id="${uid}-window"><rect x="46" y="148" width="198" height="220" rx="34" ry="34"/></clipPath>
    <linearGradient id="${uid}-metal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#16181d"/>
      <stop offset="0.42" stop-color="#0c0d10"/>
      <stop offset="1" stop-color="#14161b"/>
    </linearGradient>
    <linearGradient id="${uid}-brush" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.045"/>
      <stop offset="0.18" stop-color="#ffffff" stop-opacity="0"/>
      <stop offset="0.52" stop-color="#ffffff" stop-opacity="0.03"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${uid}-beam-a" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${esc(colors.glowA)}" stop-opacity="0"/>
      <stop offset="0.28" stop-color="${esc(colors.a)}" stop-opacity="0.34"/>
      <stop offset="0.72" stop-color="${esc(colors.deepA)}" stop-opacity="0.18"/>
      <stop offset="1" stop-color="${esc(colors.glowA)}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${uid}-beam-b" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${esc(colors.glowB)}" stop-opacity="0"/>
      <stop offset="0.34" stop-color="${esc(colors.b)}" stop-opacity="0.30"/>
      <stop offset="0.78" stop-color="${esc(colors.deepB)}" stop-opacity="0.16"/>
      <stop offset="1" stop-color="${esc(colors.glowB)}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${uid}-glass" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="0.18" stop-color="#ffffff" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${uid}-window-fill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#10131a" stop-opacity="0.92"/>
      <stop offset="1" stop-color="#07080b" stop-opacity="0.96"/>
    </linearGradient>
    <linearGradient id="${uid}-laser" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${laser}" stop-opacity="0"/>
      <stop offset="0.18" stop-color="${laser}" stop-opacity="0.95"/>
      <stop offset="0.82" stop-color="${laser}" stop-opacity="0.95"/>
      <stop offset="1" stop-color="${laser}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${uid}-plate" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1a1d24" stop-opacity="0.92"/>
      <stop offset="1" stop-color="#0b0c10" stop-opacity="0.96"/>
    </linearGradient>
    <radialGradient id="${uid}-core" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.95"/>
      <stop offset="0.45" stop-color="${laserGlow}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="${laserGlow}" stop-opacity="0"/>
    </radialGradient>
    <filter id="${uid}-soft" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="10"/>
    </filter>
    <filter id="${uid}-glow" x="-40%" y="-80%" width="180%" height="260%">
      <feGaussianBlur stdDeviation="2.4" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect width="290" height="500" rx="28" fill="#0a0b0e"/>
  <g clip-path="url(#${uid}-clip)">
    <rect width="290" height="500" fill="url(#${uid}-metal)"/>
    <rect width="290" height="500" fill="url(#${uid}-brush)"/>
    <rect x="58" y="70" width="54" height="340" fill="url(#${uid}-beam-a)" filter="url(#${uid}-soft)"/>
    <rect x="178" y="86" width="50" height="330" fill="url(#${uid}-beam-b)" filter="url(#${uid}-soft)"/>
    <ellipse cx="145" cy="18" rx="120" ry="36" fill="url(#${uid}-glass)"/>
    <rect x="46" y="148" width="198" height="220" rx="34" fill="url(#${uid}-window-fill)" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
    <g clip-path="url(#${uid}-window)">
      ${spectrumBars(cells, t, inRange, colors.glowB, colors.glowA)}
      <g filter="url(#${uid}-glow)">
        <rect x="54" y="${(laserY - 0.7).toFixed(2)}" width="182" height="1.4" fill="url(#${uid}-laser)"/>
        <circle cx="145" cy="${laserY.toFixed(2)}" r="11" fill="url(#${uid}-core)"/>
        <polygon points="145,${(laserY - 5.2).toFixed(2)} ${(150.2).toFixed(1)},${laserY.toFixed(2)} 145,${(laserY + 5.2).toFixed(2)} ${(139.8).toFixed(1)},${laserY.toFixed(2)}" fill="${laser}"/>
      </g>
    </g>
    <rect x="46.5" y="148.5" width="197" height="219" rx="33.5" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
  </g>
  <rect x="10.5" y="10.5" width="269" height="479" rx="22" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
  <rect x="10.5" y="10.5" width="269" height="479" rx="22" fill="none" stroke="url(#${uid}-glass)" stroke-width="1.1"/>
  ${cornerMarks()}
  ${tickMarks()}
  ${assetChip(26, 34, a)}
  ${assetChip(40, 34, b)}
  <text x="74" y="51" fill="#f4f6fa" font-family="${SANS}" font-size="${pairLayout.fontSize}" font-weight="650" letter-spacing="0.2">${pair}</text>
  <rect x="200" y="34" width="66" height="24" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>
  <circle cx="211" cy="46" r="3" fill="${statusDot}"/>
  <text x="218" y="50" fill="${statusInk}" font-family="${SANS}" font-size="10" font-weight="650">${status}</text>
  <text x="145" y="78" text-anchor="middle" fill="rgba(255,255,255,0.42)" font-family="${MONO}" font-size="9" letter-spacing="2.4">V3 GRID</text>
  <g>
    <rect x="22" y="392" width="246" height="74" rx="16" fill="url(#${uid}-plate)" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
    <line x1="34" y1="424" x2="256" y2="424" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
    <line x1="145" y1="432" x2="145" y2="456" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
    <text x="34" y="414" fill="#f3f5f8" font-family="${MONO}" font-size="${idLayout.fontSize}" font-weight="700">${esc(idLayout.text)}</text>
    <text x="256" y="414" text-anchor="end" fill="rgba(255,255,255,0.72)" font-family="${MONO}" font-size="11">${spread}</text>
    <text x="34" y="440" fill="rgba(255,255,255,0.42)" font-family="${MONO}" font-size="9" letter-spacing="1.4">MIN</text>
    <text x="34" y="456" fill="#f4f6fa" font-family="${MONO}" font-size="12">${minPrice}</text>
    <text x="157" y="440" fill="rgba(255,255,255,0.42)" font-family="${MONO}" font-size="9" letter-spacing="1.4">MAX</text>
    <text x="157" y="456" fill="#f4f6fa" font-family="${MONO}" font-size="12">${maxPrice}</text>
  </g>
  <text x="145" y="484" text-anchor="middle" fill="rgba(255,255,255,0.36)" font-family="${MONO}" font-size="7" letter-spacing="0.35">${esc(etch)}</text>
</svg>`;
}

export function gridNftDataUri(art: GridNftArt): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderGridNftSvg(art))}`;
}
