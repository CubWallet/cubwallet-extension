import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MarketCandle as Candle } from '../lib/market-candles';
import { chartAxisPad, displayLimitPrice } from '../lib/limit-price';
import { displayPrice } from '../lib/market-mid';

const fmtPrice = (v: number | null | undefined) => displayLimitPrice(v ?? null);
const fmtCompact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return displayPrice(v);
};

const PAD = { l: 8, r: 64, t: 12, b: 24 };

export function PriceChart({ candles, mode, span, bucket, lang, quote, compact }: { candles: Candle[]; mode: 'candle' | 'line'; span: number; bucket: number; lang: 'zh' | 'en'; quote: string; compact?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: 360 });
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = compact ? plot.current : wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [compact]);
  const { w, h } = size;
  const basePad = compact ? { l: 4, r: 54, t: 10, b: 22 } : PAD;
  const priceLabels = useMemo(() => {
    const labels: string[] = [];
    if (!candles.length) return labels;
    let lo = Infinity, hi = -Infinity;
    for (const c of candles) {
      labels.push(fmtPrice(c.open), fmtPrice(c.high), fmtPrice(c.low), fmtPrice(c.close));
      lo = Math.min(lo, mode === 'line' ? c.close : c.low);
      hi = Math.max(hi, mode === 'line' ? c.close : c.high);
    }
    { const midP = (lo + hi) / 2, minR = Math.abs(midP) * 0.02; if (hi - lo < minR) { lo = midP - minR / 2; hi = midP + minR / 2; } }
    const padV = (hi - lo) * 0.08; lo -= padV; hi += padV;
    for (let i = 0; i < 5; i++) labels.push(fmtPrice(lo + ((hi - lo) * (i + 0.5)) / 5));
    return labels;
  }, [candles, mode]);
  const pad = { ...basePad, r: chartAxisPad(priceLabels, !!compact) };
  const volH = compact ? Math.max(22, h * 0.16) : Math.max(40, h * 0.18);
  const plotH = h - pad.t - pad.b - volH - 6;
  const plotW = w - pad.l - pad.r;

  const g = useMemo(() => {
    if (!candles.length) return null;
    let lo = Infinity, hi = -Infinity, vmax = 0;
    for (const c of candles) { lo = Math.min(lo, mode === 'line' ? c.close : c.low); hi = Math.max(hi, mode === 'line' ? c.close : c.high); vmax = Math.max(vmax, c.volume); }
    { const midP = (lo + hi) / 2, minR = Math.abs(midP) * 0.02; if (hi - lo < minR) { lo = midP - minR / 2; hi = midP + minR / 2; } }
    const padV = (hi - lo) * 0.08; lo -= padV; hi += padV;
    const step = bucket * 1000;
    const t1 = Math.max(Date.now(), candles[candles.length - 1]!.t + step), t0 = Math.min(candles[0]!.t, t1 - span * 1000);
    const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * plotW;
    const y = (p: number) => pad.t + (1 - (p - lo) / (hi - lo)) * plotH;
    const bw = Math.max(1.5, Math.min(14, (plotW * step) / Math.max(1, t1 - t0) * 0.7));
    const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 5);
    return { lo, hi, vmax, x, y, bw, ticks, t0, t1, step };
  }, [candles, mode, plotW, plotH, span, bucket, pad.l, pad.t]);

  const fmtT = (ms: number) => {
    const d = new Date(ms);
    if (span <= 86400) return d.toLocaleTimeString(lang === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (compact || w < 420) return `${d.getMonth() + 1}/${d.getDate()}`;
    return d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric' });
  };
  const timeTicks = compact || w < 420 ? [0.02, 0.5, 0.98] : [0.1, 0.35, 0.6, 0.85];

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

  const ohlc = hc ? (
    <div className="ohlc" data-testid="chart-ohlc">
      <span className="muted">{compact ? `${new Date(hc.t).getMonth() + 1}/${new Date(hc.t).getDate()} ${String(new Date(hc.t).getHours()).padStart(2, '0')}:${String(new Date(hc.t).getMinutes()).padStart(2, '0')}` : new Date(hc.t).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
      {compact ? (
        <>
          <span>{lang === 'zh' ? '开' : 'O'} <b>{fmtPrice(hc.open)}</b></span>
          <span>{lang === 'zh' ? '高' : 'H'} <b>{fmtPrice(hc.high)}</b></span>
          <span>{lang === 'zh' ? '低' : 'L'} <b>{fmtPrice(hc.low)}</b></span>
          <span>{lang === 'zh' ? '收' : 'C'} <b className={hc.close >= hc.open ? 'up' : 'down'}>{fmtPrice(hc.close)}</b></span>
        </>
      ) : (
        <>
          <span>O <b>{fmtPrice(hc.open)}</b></span><span>H <b>{fmtPrice(hc.high)}</b></span><span>L <b>{fmtPrice(hc.low)}</b></span>
          <span>C <b className={hc.close >= hc.open ? 'up' : 'down'}>{fmtPrice(hc.close)}</b></span>
          <span className="muted">Vol {fmtCompact(hc.volume)} {quote}</span>
        </>
      )}
    </div>
  ) : null;

  const svg = !g ? <div className="chart-empty muted">{lang === 'zh' ? '该时间段没有成交' : 'No trades in this period'}</div> : (
    <svg width={w} height={h} overflow="visible" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <defs>
        <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={up ? 'var(--up)' : 'var(--down)'} stopOpacity="0.28" />
          <stop offset="1" stopColor={up ? 'var(--up)' : 'var(--down)'} stopOpacity="0" />
        </linearGradient>
      </defs>
      {g.ticks.map((p) => (
        <g key={p}>
          <line x1={pad.l} x2={w - pad.r} y1={g.y(p)} y2={g.y(p)} className="grid" />
          {/* hide an axis label that the last-price tag would cover */}
          {last && Math.abs(g.y(p) - g.y(last.close)) < 16 ? null : <text x={w - pad.r + 6} y={g.y(p) + 4} className="axis">{fmtPrice(p)}</text>}
        </g>
      ))}
      {timeTicks.map((f) => {
        const tm = g.t0 + (g.t1 - g.t0) * f;
        const anchor = f < 0.1 ? 'start' : f > 0.9 ? 'end' : 'middle';
        return <text key={f} x={g.x(tm)} y={h - 6} className="axis" textAnchor={anchor}>{fmtT(tm)}</text>;
      })}
      {candles.map((c) => {
        const vh = g.vmax > 0 ? (c.volume / g.vmax) * volH : 0;
        return <rect key={`v${c.t}`} x={g.x(c.t)} y={h - pad.b - vh} width={g.bw} height={vh} className={c.close >= c.open ? 'vol up' : 'vol down'} />;
      })}
      {mode === 'line' ? (
        <>
          <path d={`${linePath}L${(g.x(last!.t) + g.bw / 2).toFixed(1)},${pad.t + plotH}L${(g.x(candles[0]!.t) + g.bw / 2).toFixed(1)},${pad.t + plotH}Z`} fill="url(#area)" />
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
          <line x1={pad.l} x2={w - pad.r} y1={g.y(last.close)} y2={g.y(last.close)} className={`lastline ${up ? 'up' : 'down'}`} />
          <rect x={w - pad.r + 2} y={Math.max(2, Math.min(h - pad.b - 18, g.y(last.close) - 9))} width={pad.r - 4} height={18} rx={4} className={`lasttag ${up ? 'up' : 'down'}`} />
          <text x={w - pad.r + 6} y={Math.max(15, Math.min(h - pad.b - 5, g.y(last.close) + 4))} className="lasttext">{fmtPrice(last.close)}</text>
        </g>
      ) : null}
      {hover != null && candles[hover] ? (
        <line x1={g.x(candles[hover]!.t) + g.bw / 2} x2={g.x(candles[hover]!.t) + g.bw / 2} y1={pad.t} y2={h - pad.b} className="cross" />
      ) : null}
    </svg>
  );

  return (
    <div className={`chart${compact ? ' chart-compact' : ''}`} ref={wrap} data-testid="price-chart" data-candles={candles.length}>
      {ohlc}
      {compact ? <div className="chart-plot" ref={plot}>{svg}</div> : svg}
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
