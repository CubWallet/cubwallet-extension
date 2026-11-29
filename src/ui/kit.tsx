import React, { useEffect, useState } from 'react';
import { useT } from './prefs';

const PATHS: Record<string, string> = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  check: 'M5 12l5 5 9-10',
  send: 'M7 17L17 7M9 7h8v8',
  receive: 'M17 7L7 17M15 17H7V9',
  swap: 'M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4',
  expand: 'M4 10V4h6M20 14v6h-6M4 4l6 6M20 20l-6-6',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  contacts: 'M5 4h12a2 2 0 012 2v12a2 2 0 01-2 2H5zM9 4v16M12 9h4M12 13h4',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  network: 'M6 4v6M6 14v6M18 4v6M18 14v6M3 12h6M15 12h6M9 12h6',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-4.3-4.3',
  more: 'M12 6h.01M12 12h.01M12 18h.01',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  key: 'M15 7a4 4 0 11-3.5 6L4 20v-3h3v-3h3l1.5-1.5A4 4 0 0115 7z',
  info: 'M12 8h.01M11 12h1v5h1M12 21a9 9 0 100-18 9 9 0 000 18z',
  globe: 'M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  history: 'M3 12a9 9 0 103-6.7L3 8M3 3v5h5M12 7v5l3 3',
  wrench: 'M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z',
};

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

export function IconButton({ icon, label, onClick, testid }: { icon: string; label: string; onClick: () => void; testid?: string }) {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} data-testid={testid} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}

/** deterministic coloured avatar from an account name */
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const bg = `hsl(${h % 360} 62% 46%)`;
  return <span className="avatar" style={{ width: size, height: size, background: bg, fontSize: size * 0.45 }}>{(name[0] ?? '?').toUpperCase()}</span>;
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyChip({ text, display, testid }: { text: string; display?: string; testid?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="chip" data-testid={testid} title={t('复制', 'Copy')} onClick={async () => { if (await copyText(text)) { setDone(true); setTimeout(() => setDone(false), 1200); } }}>
      <span>{display ?? text}</span>
      <Icon name={done ? 'check' : 'copy'} size={13} />
    </button>
  );
}

export function Toggle({ checked, onChange, testid, label }: { checked: boolean; onChange: (v: boolean) => void; testid?: string; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} data-testid={testid} className={checked ? 'toggle on' : 'toggle'} onClick={() => onChange(!checked)}>
      <span className="knob" />
    </button>
  );
}

export function PageHeader({ title, onBack, right, testid }: { title: string; onBack?: () => void; right?: React.ReactNode; testid?: string }) {
  const t = useT();
  return (
    <div className="page-header" data-testid={testid}>
      {onBack ? <IconButton icon="back" label={t('返回', 'Back')} onClick={onBack} testid="back" /> : <span className="icon-btn-space" />}
      <h1>{title}</h1>
      {right ?? <span className="icon-btn-space" />}
    </div>
  );
}

export function MenuRow({ icon, label, onClick, testid, right, danger, sub }: { icon?: string; label: string; onClick?: () => void; testid?: string; right?: React.ReactNode; danger?: boolean; sub?: string }) {
  return (
    <button type="button" className={danger ? 'menu-row danger' : 'menu-row'} data-testid={testid} onClick={onClick}>
      {icon ? <Icon name={icon} /> : null}
      <span className="menu-label">{label}{sub ? <span className="menu-sub">{sub}</span> : null}</span>
      {right ?? (onClick ? <Icon name="right" size={16} /> : null)}
    </button>
  );
}

export function Modal({ children, onClose, testid, title }: { children: React.ReactNode; onClose: () => void; testid?: string; title?: string }) {
  const t = useT();
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" role="dialog" data-testid={testid} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <b>{title}</b>
          <IconButton icon="close" label={t('关闭', 'Close')} onClick={onClose} testid="modal-close" />
        </div>
        {children}
      </div>
    </div>
  );
}

/** blurred content with "click to reveal" (MetaMask SRP style) */
export function Reveal({ children, revealed, onReveal, testid }: { children: React.ReactNode; revealed: boolean; onReveal: () => void; testid?: string }) {
  const t = useT();
  return (
    <div className={revealed ? 'reveal shown' : 'reveal'} data-testid={testid}>
      <div className="reveal-content" aria-hidden={!revealed}>{children}</div>
      {!revealed && (
        <button type="button" className="reveal-cover" data-testid={testid ? `${testid}-show` : undefined} onClick={onReveal}>
          <Icon name="eye" size={22} />
          <b>{t('点击显示', 'Tap to reveal')}</b>
          <span>{t('确保没有人在看你的屏幕。', 'Make sure no one is watching your screen.')}</span>
        </button>
      )}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items, testid }: { value: T; onChange: (v: T) => void; items: [T, string][]; testid?: string }) {
  return (
    <div className="seg-tabs" role="tablist" data-testid={testid}>
      {items.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} data-testid={`tab-${k}`} className={value === k ? 'seg active' : 'seg'} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  );
}

export function shortId(s: string, head = 6, tail = 4) {
  return s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s;
}

/** ES / node times are UTC without a zone suffix; shown as local "YYYY-MM-DD HH:mm:ss" */
export function fmtTime(t?: string, _lang: 'zh' | 'en' = 'zh') {
  if (!t) return '';
  const d = new Date(/Z$|[+-]\d\d:?\d\d$/.test(t) ? t : `${t}Z`);
  if (isNaN(d.getTime())) return t;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
