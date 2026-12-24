/** Uniswap V3 style virtual position NFT artwork. No on-chain UIA is issued. */
import { formatGridNftLabel } from './grid-v3';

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
}

function esc(text: string): string {
  return String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch));
}

function short(price: string): string {
  const n = Number(price);
  if (!Number.isFinite(n)) return price;
  return n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

/** Fit `<accountName> #<seq>` into the 272px card width without clipping the serial. */
export function gridNftLabelLayout(accountName: string | null | undefined, seq: number): { text: string; fontSize: number } {
  const label = formatGridNftLabel(accountName, seq);
  const maxWidth = 272;
  let fontSize = 22;
  const widthOf = (text: string, size: number) => text.length * size * 0.62;
  while (fontSize > 12 && widthOf(label, fontSize) > maxWidth) fontSize -= 1;
  if (widthOf(label, fontSize) <= maxWidth) return { text: label, fontSize };
  const seqPart = ` #${Number.isInteger(seq) && seq > 0 ? seq : 1}`;
  const name = String(accountName ?? '').trim();
  const budget = Math.max(3, Math.floor(maxWidth / (fontSize * 0.62)) - seqPart.length - 1);
  const clipped = name.length > budget ? `${name.slice(0, budget)}…` : name;
  return { text: clipped ? `${clipped}${seqPart}` : seqPart.trim(), fontSize };
}

export function renderGridNftSvg(art: GridNftArt): string {
  const status = art.inRange ? '区间内' : '超出区间';
  const statusFill = art.inRange ? '#d9fbe8' : '#ffe8c8';
  const statusInk = art.inRange ? '#0b7a4b' : '#9a5b00';
  const pair = esc(art.pair);
  const layout = gridNftLabelLayout(art.accountName, art.seq);
  const label = esc(layout.text);
  const range = `${esc(short(art.minPrice))} – ${esc(short(art.maxPrice))}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 420" width="320" height="420" role="img" aria-label="${pair} ${label}">
  <defs>
    <linearGradient id="g${esc(art.shortId)}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1d4dff"/>
      <stop offset="0.55" stop-color="#3d6bff"/>
      <stop offset="1" stop-color="#7aa2ff"/>
    </linearGradient>
    <clipPath id="c${esc(art.shortId)}"><rect x="24" y="98" width="272" height="32"/></clipPath>
  </defs>
  <rect width="320" height="420" rx="28" fill="url(#g${esc(art.shortId)})"/>
  <circle cx="268" cy="52" r="46" fill="rgba(255,255,255,.12)"/>
  <circle cx="42" cy="368" r="58" fill="rgba(255,255,255,.08)"/>
  <text x="24" y="42" fill="#dbe6ff" font-size="13" font-family="Inter, PingFang SC, sans-serif">CubWallet Position</text>
  <text x="24" y="86" fill="#fff" font-size="28" font-weight="700" font-family="Inter, PingFang SC, sans-serif">${pair}</text>
  <text x="24" y="122" fill="#e8eeff" font-size="${layout.fontSize}" font-weight="700" font-family="Inter, PingFang SC, sans-serif" clip-path="url(#c${esc(art.shortId)})">${label}</text>
  <text x="24" y="148" fill="#d5e0ff" font-size="13" font-family="Inter, PingFang SC, sans-serif">ID ${esc(art.shortId)}</text>
  <rect x="24" y="176" width="272" height="78" rx="16" fill="rgba(8,18,48,.22)"/>
  <text x="40" y="206" fill="#d5e0ff" font-size="12" font-family="Inter, PingFang SC, sans-serif">价格区间</text>
  <text x="40" y="234" fill="#fff" font-size="18" font-weight="700" font-family="Inter, PingFang SC, sans-serif">${range}</text>
  <rect x="24" y="272" width="92" height="28" rx="14" fill="${statusFill}"/>
  <text x="70" y="291" text-anchor="middle" fill="${statusInk}" font-size="12" font-weight="700" font-family="Inter, PingFang SC, sans-serif">${status}</text>
  <text x="24" y="338" fill="#e8eeff" font-size="14" font-family="Inter, PingFang SC, sans-serif">${art.gridCount} 格 · 价差 ${art.spreadBps} bps</text>
  <text x="24" y="372" fill="#d5e0ff" font-size="12" font-family="Inter, PingFang SC, sans-serif">虚拟仓位 NFT · 链上网格</text>
</svg>`;
}

export function gridNftDataUri(art: GridNftArt): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderGridNftSvg(art))}`;
}
