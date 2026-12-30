import React, { createContext, useContext, useMemo, useState } from 'react';
import { logoUrl, wlById, type WlEntry } from '../lib/data';

const PATHS: Record<string, string> = {
  search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3',
  swap: 'M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4',
  down: 'M6 9l6 6 6-6',
  check: 'M5 12l5 5L20 7',
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  wallet: 'M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 7l3-4h11M16 13.5h2',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  verified: 'M12 2l2.4 2.1 3.2-.2.9 3.1 2.7 1.8-1.2 3 1.2 3-2.7 1.8-.9 3.1-3.2-.2L12 22l-2.4-2.1-3.2.2-.9-3.1-2.7-1.8 1.2-3-1.2-3 2.7-1.8.9-3.1 3.2.2zM8.5 12l2.5 2.5 4.5-5',
  candle: 'M7 3v3M7 14v7M5 6h4v8H5zM17 3v5M17 16v5M15 8h4v8h-4z',
  candles: 'M6 3v3M6 15v6M4 6h4v9H4zM18 3v5M18 16v5M16 8h4v8h-4zM12 2v8M12 18v3M10 10h4v8h-4z',
  line: 'M3 17l6-6 4 4 8-8',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  globe: 'M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v6M12 7.5v.5',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 018 0v4',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  receive: 'M17 7L7 17M15 17H7V9',
  settings: 'M12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9c.3.6.9 1 1.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
};
export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={PATHS[name] ?? PATHS.info} />
    </svg>
  );
}

export function TokenIcon({ id, symbol, size = 28 }: { id?: string; symbol: string; size?: number }) {
  const wl: WlEntry | undefined = id ? wlById.get(id) : undefined;
  const [bad, setBad] = useState(false);
  if (wl && !bad) return <img className="token-icon" src={logoUrl(wl)} width={size} height={size} alt="" onError={() => setBad(true)} />;
  const base = symbol.split('.').pop()!.slice(0, 3);
  let h = 0;
  for (const c of symbol) h = (h * 31 + c.charCodeAt(0)) % 360;
  return <span className="token-icon letter" style={{ width: size, height: size, background: `hsl(${h} 45% 38%)`, fontSize: size * 0.36 }}>{base}</span>;
}

export const Verified = ({ title }: { title: string }) => <span className="verified" title={title}><Icon name="verified" size={14} /></span>;

export function Pct({ v }: { v: number | null | undefined }) {
  if (v == null || !Number.isFinite(v)) return <span className="muted">—</span>;
  if (Math.abs(v) < 0.005) return <span className="muted">0.00%</span>;
  return <span className={v > 0 ? 'up' : v < 0 ? 'down' : 'muted'}>{`${v > 0 ? '+' : ''}${v.toFixed(2)}%`}</span>;
}

export function Tabs<T extends string>({ value, onChange, items, className, testid }: { value: T; onChange: (v: T) => void; items: { id: T; label: React.ReactNode }[]; className?: string; testid?: string }) {
  return (
    <div className={`tabs ${className ?? ''}`} role="tablist" data-testid={testid}>
      {items.map((it) => (
        <button key={it.id} role="tab" aria-selected={value === it.id} className={value === it.id ? 'on' : ''} onClick={() => onChange(it.id)} data-testid={`${testid ?? 'tab'}-${it.id}`}>{it.label}</button>
      ))}
    </div>
  );
}

export function Panel({ title, right, children, className, testid }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string; testid?: string }) {
  return (
    <section className={`panel ${className ?? ''}`} data-testid={testid}>
      {title || right ? <header className="panel-head"><h3>{title}</h3>{right}</header> : null}
      {children}
    </section>
  );
}

export const Skeleton = ({ w = '100%', h = 14 }: { w?: number | string; h?: number }) => <span className="skeleton" style={{ width: w, height: h }} />;

// ---- toasts ----
type Toast = { id: number; kind: 'ok' | 'err' | 'info'; text: string; link?: string };
type ToastFn = ((t: Omit<Toast, 'id'>) => void) & { clear: () => void };
const noopToast = Object.assign((_t: Omit<Toast, 'id'>) => {}, { clear: () => {} }) as ToastFn;
const ToastCtx = createContext<ToastFn>(noopToast);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const api = useMemo(() => {
    const push: ToastFn = Object.assign((t: Omit<Toast, 'id'>) => {
      const id = Date.now() + Math.random();
      setList((l) => [...l, { ...t, id }]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 7000);
    }, { clear: () => setList([]) });
    return push;
  }, []);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="toasts" data-testid="toasts">
        {list.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} data-testid="toast">
            <Icon name={t.kind === 'ok' ? 'check' : t.kind === 'err' ? 'close' : 'info'} />
            <span>{t.text}</span>
            {t.link ? <a href={t.link} target="_blank" rel="noreferrer"><Icon name="external" size={14} /></a> : null}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const EXPLORER = 'https://bitsharescan.github.io/';
export const explorer = (kind: 'tx' | 'account' | 'asset' | 'pool' | 'object', id: string) => `${EXPLORER.replace(/#\/?$/, '')}#/${kind}/${encodeURIComponent(id)}`;
export const WALLET_URL = 'https://github.com/CubWallet/cubwallet-extension/releases';
