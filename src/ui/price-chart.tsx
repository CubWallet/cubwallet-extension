import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MarketCandle as Candle } from '../lib/market-candles';
import { displayPrice } from '../lib/market-mid';

const fmtPrice = (v: number | null | undefined, _sig?: number) => displayPrice(v ?? null);
const fmtCompact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return displayPrice(v);
};

const PAD = { l: 8, r: 64, t: 12, b: 24 };

export function PriceChart({ candles, mode, span, bucket, lang, quote }: { candles: Candle[]; mode: 'candle' | 'line'; span: number; bucket: number; lang: 'zh' | 'en'; quote: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: 360 });
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { w, h } = size;
  const volH = Math.max(40, h * 0.18);
  const plotH = h - PAD.t - PAD.b - volH - 6;
  const plotW = w - PAD.l - PAD.r;

  const g = useMemo(() => {
    if (!candles.length) return null;
    let lo = Infinity, hi = -Infinity, vmax = 0;
    for (const c of candles) { lo = Math.min(lo, mode === 'line' ? c.close : c.low); hi = Math.max(hi, mode === 'line' ? c.close : c.high); vmax = Math.max(vmax, c.volume); }
    { const midP = (lo + hi) / 2, minR = Math.abs(midP) * 0.02; if (hi - lo < minR) { lo = midP - minR / 2; hi = midP + minR / 2; } }
    const padV = (hi - lo) * 0.08; lo -= padV; hi += padV;
    const step = bucket * 1000;
    const t1 = Math.max(Date.now(), candles[candles.length - 1]!.t + step), t0 = Math.min(candles[0]!.t, t1 - span * 1000);
    const x = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * plotW;
    const y = (p: number) => PAD.t + (1 - (p - lo) / (hi - lo)) * plotH;
    const bw = Math.max(1.5, Math.min(14, (plotW * step) / Math.max(1, t1 - t0) * 0.7));
    const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 5);
    // enough significant digits that neighbouring axis labels differ
    const sig = Math.min(10, Math.max(4, Math.ceil(Math.log10(Math.abs(hi) / Math.max(1e-18, (hi - lo) / 5))) + 2));
    return { lo, hi, vmax, x, y, bw, ticks, t0, t1, step, sig };
  }, [candles, mode, plotW, plotH, span, bucket]);

  const fmtT = (ms: number) => {
    const d = new Date(ms);
    if (span <= 86400) return d.toLocaleTimeString(lang === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    return d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric' });
  };

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!g) return;
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0, bd = Infinity;
    candles.forEach((c, i) => { const d = Math.abs(g.x(c.t) + g.bw / 2 - px); if (d < bd) { bd = d; best = i; } });
    setHover(best);
  };

  const last = candles[candles.length - 1];
  const hc = hover != null ? candles[hover] : last;
  const up = last && candles[0] ? last.close >= candles[0].open : true;
  const linePath = g ? candles.map((c, i) => `${i ? 'L' : 'M'}${(g.x(c.t) + g.bw / 2).toFixed(1)},${g.y(c.close).toFixed(1)}`).join('') : '';

  return (
    <div className="chart" ref={wrap} data-testid="price-chart" data-candles={candles.length}>
      {hc ? (
        <div className="ohlc">
          <span className="muted">{new Date(hc.t).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
          <span>O <b>{fmtPrice(hc.open)}</b></span><span>H <b>{fmtPrice(hc.high)}</b></span><span>L <b>{fmtPrice(hc.low)}</b></span>
          <span>C <b className={hc.close >= hc.open ? 'up' : 'down'}>{fmtPrice(hc.close)}</b></span>
          <span className="muted">Vol {fmtCompact(hc.volume)} {quote}</span>
        </div>
      ) : null}
      {!g ? <div className="chart-empty muted">{lang === 'zh' ? '该时间段没有成交' : 'No trades in this period'}</div> : (
        <svg width={w} height={h} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <defs>
            <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={up ? 'var(--up)' : 'var(--down)'} stopOpacity="0.28" />
              <stop offset="1" stopColor={up ? 'var(--up)' : 'var(--down)'} stopOpacity="0" />
            </linearGradient>
          </defs>
          {g.ticks.map((p) => (
            <g key={p}>
              <line x1={PAD.l} x2={w - PAD.r} y1={g.y(p)} y2={g.y(p)} className="grid" />
              {/* hide an axis label that the last-price tag would cover */}
              {last && Math.abs(g.y(p) - g.y(last.close)) < 16 ? null : <text x={w - PAD.r + 6} y={g.y(p) + 4} className="axis">{fmtPrice(p, g.sig)}</text>}
            </g>
          ))}
          {[0.1, 0.35, 0.6, 0.85].map((f) => {
            const tm = g.t0 + (g.t1 - g.t0) * f;
            return <text key={f} x={g.x(tm)} y={h - 6} className="axis" textAnchor="middle">{fmtT(tm)}</text>;
          })}
          {candles.map((c) => {
            const vh = g.vmax > 0 ? (c.volume / g.vmax) * volH : 0;
            return <rect key={`v${c.t}`} x={g.x(c.t)} y={h - PAD.b - vh} width={g.bw} height={vh} className={c.close >= c.open ? 'vol up' : 'vol down'} />;
          })}
          {mode === 'line' ? (
            <>
              <path d={`${linePath}L${(g.x(last!.t) + g.bw / 2).toFixed(1)},${PAD.t + plotH}L${(g.x(candles[0]!.t) + g.bw / 2).toFixed(1)},${PAD.t + plotH}Z`} fill="url(#area)" />
              <path d={linePath} fill="none" stroke={up ? 'var(--up)' : 'var(--down)'} strokeWidth={2} />
            </>
          ) : candles.map((c) => {
            const cls = c.close >= c.open ? 'up' : 'down';
            const yo = g.y(c.open), yc = g.y(c.close);
            return (
              <g key={c.t} className={`candle ${cls}`}>
                <line x1={g.x(c.t) + g.bw / 2} x2={g.x(c.t) + g.bw / 2} y1={g.y(c.high)} y2={g.y(c.low)} />
                <rect x={g.x(c.t)} y={Math.min(yo, yc)} width={g.bw} height={Math.max(1, Math.abs(yc - yo))} />
              </g>
            );
          })}
          {last ? (
            <g>
              <line x1={PAD.l} x2={w - PAD.r} y1={g.y(last.close)} y2={g.y(last.close)} className={`lastline ${up ? 'up' : 'down'}`} />
              <rect x={w - PAD.r + 2} y={g.y(last.close) - 9} width={PAD.r - 4} height={18} rx={4} className={`lasttag ${up ? 'up' : 'down'}`} />
              <text x={w - PAD.r + 6} y={g.y(last.close) + 4} className="lasttext">{fmtPrice(last.close, g.sig)}</text>
            </g>
          ) : null}
          {hover != null && candles[hover] ? (
            <line x1={g.x(candles[hover]!.t) + g.bw / 2} x2={g.x(candles[hover]!.t) + g.bw / 2} y1={PAD.t} y2={h - PAD.b} className="cross" />
          ) : null}
        </svg>
      )}
    </div>
  );
}

/** Tiny sparkline for lists. */
export function Sparkline({ values, w = 80, h = 26 }: { values: number[]; w?: number; h?: number }) {
  if (values.length < 2) return <svg width={w} height={h} />;
  const lo = Math.min(...values), hi = Math.max(...values);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - lo) / (hi - lo || 1)) * (h - 4)).toFixed(1)}`).join(' ');
  const up = values[values.length - 1]! >= values[0]!;
  return <svg width={w} height={h} className="spark"><polyline points={pts} fill="none" stroke={up ? 'var(--up)' : 'var(--down)'} strokeWidth={1.6} /></svg>;
}
