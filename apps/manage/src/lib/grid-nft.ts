/** Uniswap V3 style virtual position NFT artwork. No on-chain UIA is issued. */

export interface GridNftArt {
  seq: number;
  shortId: string;
  pair: string;
  minPrice: string;
  maxPrice: string;
  gridCount: number;
  spreadBps: number;
  inRange: boolean;
}

function esc(text: string): string {
  return String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch));
}

function short(price: string): string {
  const n = Number(price);
  if (!Number.isFinite(n)) return price;
  return n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

export function renderGridNftSvg(art: GridNftArt): string {
  const status = art.inRange ? '区间内' : '超出区间';
  const statusFill = art.inRange ? '#d9fbe8' : '#ffe8c8';
  const statusInk = art.inRange ? '#0b7a4b' : '#9a5b00';
  const pair = esc(art.pair);
  const label = `#${art.seq}`;
  const range = `${esc(short(art.minPrice))} – ${esc(short(art.maxPrice))}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 420" width="320" height="420" role="img" aria-label="${pair} ${label}">
  <defs>
    <linearGradient id="g${esc(art.shortId)}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1d4dff"/>
      <stop offset="0.55" stop-color="#3d6bff"/>
      <stop offset="1" stop-color="#7aa2ff"/>
    </linearGradient>
  </defs>
  <rect width="320" height="420" rx="28" fill="url(#g${esc(art.shortId)})"/>
  <circle cx="268" cy="52" r="46" fill="rgba(255,255,255,.12)"/>
  <circle cx="42" cy="368" r="58" fill="rgba(255,255,255,.08)"/>
  <text x="24" y="42" fill="#dbe6ff" font-size="13" font-family="Inter, PingFang SC, sans-serif">CubWallet Position</text>
  <text x="24" y="86" fill="#fff" font-size="28" font-weight="700" font-family="Inter, PingFang SC, sans-serif">${pair}</text>
  <text x="24" y="122" fill="#e8eeff" font-size="22" font-weight="700" font-family="Inter, PingFang SC, sans-serif">${esc(label)}</text>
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
