import React, { useEffect, useRef, useState } from 'react';
import { identiconCells, identiconColor } from '../lib/identicon';
import { assetIconUrl } from '../lib/asset-icons';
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
  gas: 'M4 21V5a2 2 0 012-2h6a2 2 0 012 2v16M3 21h12M14 9h2a2 2 0 012 2v6a1.5 1.5 0 003 0V8l-3-3M7 7h4',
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
  home: 'M4 12l8-8 8 8M6 10.5V20h4v-6h4v6h4v-9.5',
  defi: 'M12 3l8 4v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V7zM8 12h8M12 8v8',
  list: 'M7 6h14M7 12h14M7 18h14M3 6h.01M3 12h.01M3 18h.01',
  loop: 'M17 2l4 4-4 4M3 11V9a4 4 0 014-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 01-4 4H3',
  order: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  filled: 'M12 21a9 9 0 100-18 9 9 0 000 18zM8 12l3 3 5-6',
  cancel: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 9l6 6M15 9l-6 6',
  coins: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
  gavel: 'M14 3l7 7-3 3-7-7zM12.5 8.5L4 17l3 3 8.5-8.5M3 21h9',
  scale: 'M12 3v18M7 21h10M5 7h14M5 7l-3 6a3 3 0 006 0zM19 7l-3 6a3 3 0 006 0z',
  ballot: 'M3 14h18v7H3zM7 14V4h10v10M9.5 9l2 2 3.5-4',
  'shield-key': 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM12 8.5a2 2 0 100 4 2 2 0 000-4zM12 12.5v4M12 15h2',
  'doc-plus': 'M14 3H6v18h12V7zM14 3v4h4M12 11v6M9 14h6',
  'doc-sign': 'M14 3H6v18h12V7zM14 3v4h4M9 15l2 2 4-4',
  'doc-x': 'M14 3H6v18h12V7zM14 3v4h4M10 12l4 4M14 12l-4 4',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  'user-plus': 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21v-1a6 6 0 0112 0v1M19 8v6M16 11h6',
  user: 'M12 11a4 4 0 100-8 4 4 0 000 8zM4 21v-1a8 8 0 0116 0v1',
  pool: 'M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z',
  'pool-in': 'M15 8s5 5.2 5 8.6a5 5 0 01-10 0C10 13.2 15 8 15 8zM5 3v9M2 9l3 3 3-3',
  'pool-out': 'M15 8s5 5.2 5 8.6a5 5 0 01-10 0C10 13.2 15 8 15 8zM5 12V3M2 6l3-3 3 3',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  handshake: 'M2 11l4-4 5 2 3-2 4 1 4 4M6 7v6l5 5 2-2M13 18l2-2M15 16l2-2M11 9l-3 3',
  gift: 'M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8c-2-4-6-4-6-1.5S10 8 12 8zM12 8c2-4 6-4 6-1.5S14 8 12 8z',
  'coin-plus': 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 8v8M8 12h8',
  coin: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 6.5v11M15 9c0-1-1.3-1.5-3-1.5S9 8.2 9 9.5s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2-3-.5-3-1.5',
  flame: 'M12 3c1 4 5 5.5 5 10a5 5 0 01-10 0c0-2.5 1.5-3.5 2-5 1 1.5 2 2 3 2 0-2.5-1-4.5 0-7z',
  feed: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  badge: 'M12 15a6 6 0 100-12 6 6 0 000 12zM8.5 14L7 22l5-3 5 3-1.5-8',
  briefcase: 'M3 7h18v13H3zM8 7V4h8v3M3 13h18',
  hourglass: 'M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9',
  'eye-off': 'M3 3l18 18M10.6 6.1A9.6 9.6 0 0112 6c6 0 10 6 10 6a17 17 0 01-3.2 3.8M6.6 6.6C3.9 8.3 2 12 2 12s4 6 10 6a9.6 9.6 0 004.4-1',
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

/** BitSharesScan 5×5 identicon (hash of the account name). Proportions match the 56px site icon. */
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const color = identiconColor(name);
  const cells = identiconCells(name);
  const scale = size / 56;
  const pad = 6 * scale;
  const gap = 2 * scale;
  const inner = size - pad * 2;
  const cell = (inner - gap * 4) / 5;
  const cellR = 2 * scale;
  const boxR = 12 * scale;
  return (
    <svg className="avatar" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden data-testid="identicon" data-name={name}>
      <rect width={size} height={size} rx={boxR} fill={color} />
      {cells.map((on, i) => {
        const x = pad + (i % 5) * (cell + gap);
        const y = pad + Math.floor(i / 5) * (cell + gap);
        return <rect key={i} x={x} y={y} width={cell} height={cell} rx={cellR} fill={on ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.1)'} />;
      })}
    </svg>
  );
}

/** Bundled logo by asset id/symbol, or a BitSharesScan-style identicon of the symbol. */
export function AssetIcon({ symbol, id, size = 28 }: { symbol: string; id?: string; size?: number }) {
  const src = assetIconUrl(symbol, id);
  if (src) return <img className="asset-logo" src={src} width={size} height={size} alt="" data-testid="asset-logo" data-symbol={symbol} />;
  return <Avatar name={symbol} size={size} />;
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

export function Modal({ children, onClose, testid, title }: { children: React.ReactNode; onClose: () => void; testid?: string; title?: React.ReactNode }) {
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

/** relative time from an ES / node UTC timestamp (no zone suffix). */
export function fmtRelative(t?: string, lang: 'zh' | 'en' = 'zh', now = Date.now()) {
  if (!t) return '';
  const d = new Date(/Z$|[+-]\d\d:?\d\d$/.test(t) ? t : `${t}Z`);
  if (isNaN(d.getTime())) return t;
  const sec = Math.round((now - d.getTime()) / 1000);
  const zh = lang === 'zh';
  if (sec < 45) return zh ? '刚刚' : 'just now';
  if (sec < 3600) {
    const n = Math.max(1, Math.floor(sec / 60));
    return zh ? `${n} 分钟前` : `${n}m ago`;
  }
  if (sec < 86400) {
    const n = Math.floor(sec / 3600);
    return zh ? `${n} 小时前` : `${n}h ago`;
  }
  if (sec < 86400 * 30) {
    const n = Math.floor(sec / 86400);
    return zh ? `${n} 天前` : `${n}d ago`;
  }
  return fmtTime(t, lang).slice(0, 10);
}


export const EXPORT_COUNTDOWN_SEC = 5;
export const CLIPBOARD_CLEAR_MS = 30_000;

export function CountdownGate({ seconds = EXPORT_COUNTDOWN_SEC, onDone, warning, testid = 'export-countdown' }: { seconds?: number; onDone: () => void; warning: React.ReactNode; testid?: string }) {
  const t = useT();
  const [left, setLeft] = useState(seconds);
  const once = useRef(false);
  useEffect(() => {
    if (left <= 0) {
      if (!once.current) { once.current = true; onDone(); }
      return;
    }
    const id = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(id);
  }, [left, onDone]);
  return (
    <div className="countdown-gate" data-testid={testid} data-left={left}>
      <div className="warn">{warning}</div>
      <div className="countdown-num" data-testid={`${testid}-num`}>{left > 0 ? t(`请等待 ${left} 秒…`, `Please wait ${left}s…`) : t('可以继续', 'Ready')}</div>
    </div>
  );
}

export function HoldToReveal({ value, testid, masked = '••••••••••••' }: { value: string; testid?: string; masked?: string }) {
  const t = useT();
  const [on, setOn] = useState(false);
  const start = (e: React.SyntheticEvent) => { e.preventDefault(); setOn(true); };
  const end = () => setOn(false);
  return (
    <div className="hold-reveal">
      <code className="secret-value mono break" data-testid={testid} data-hidden={on ? 'false' : 'true'}>{on ? value : masked}</code>
      <button type="button" className="small-btn" data-testid={testid ? `${testid}-hold` : 'hold-reveal'} onMouseDown={start} onMouseUp={end} onMouseLeave={end} onTouchStart={start} onTouchEnd={end}>{t('按住显示', 'Hold to reveal')}</button>
    </div>
  );
}

export function CopyClearButton({ text, label, testid = 'copy-clear' }: { text: string; label?: string; testid?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    setCopied(true);
    window.setTimeout(() => {
      navigator.clipboard.writeText('').catch(() => {});
      setCopied(false);
    }, CLIPBOARD_CLEAR_MS);
  };
  return (
    <button type="button" className="small-btn" data-testid={testid} onClick={() => void copy()}>
      {copied ? t('已复制(约 30 秒后尝试清空)', 'Copied (will try to clear in ~30s)') : (label || t('复制', 'Copy'))}
    </button>
  );
}

/** Centered success card after an in-wallet broadcast (swap / send). */
export function TxSuccess({
  title, message, txid, txUrl, pendingLabel, doneLabel, onDone, onBack, pageTestId, cardTestId, txidTestId, doneTestId, status, confirmedLabel, failedLabel, children,
}: {
  status?: string;
  confirmedLabel?: string;
  failedLabel?: string;
  children?: React.ReactNode;
  title: string;
  message: string;
  txid: string;
  txUrl: string | null;
  pendingLabel: string;
  doneLabel: string;
  onDone: () => void;
  onBack: () => void;
  pageTestId: string;
  cardTestId: string;
  txidTestId: string;
  doneTestId: string;
}) {
  return (
    <div className="screen tx-success-page" data-testid={pageTestId}>
      <PageHeader title={title} onBack={onBack} />
      <div className="screen-body tx-success-body">
        <div className="tx-success-card" data-testid={cardTestId}>
          <div className="tx-success-icon" aria-hidden>✓</div>
          <div className="tx-success-msg">{message}</div>
          {status === 'completed'
            ? <span className="tx-status status-completed" data-testid="tx-status" data-status="completed">{confirmedLabel ?? pendingLabel}</span>
            : status === 'failed'
              ? <span className="tx-status status-failed" data-testid="tx-status" data-status="failed">{failedLabel ?? pendingLabel}</span>
              : <span className="tx-status status-pending" data-testid="tx-status" data-status="pending">{pendingLabel}</span>}
          {txUrl
            ? <a href={txUrl} target="_blank" rel="noreferrer noopener" data-testid={txidTestId}>{txid}</a>
            : <span className="mono" data-testid={txidTestId}>{txid}</span>}
          {children}
          <div className="row">
            <button type="button" className="primary" data-testid={doneTestId} onClick={onDone}>{doneLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}


/** In-app brand mark (low-poly bear). Uses the bundled extension icon. */
export function BrandLogo({ size = 28, className, testid }: { size?: number; className?: string; testid?: string }) {
  const src = size <= 24 ? 'icons/icon32.png' : size <= 48 ? 'icons/icon48.png' : size <= 96 ? 'icons/icon128.png' : 'icons/icon256.png';
  return <img src={src} width={size} height={size} alt="" className={`brand-logo${className ? ` ${className}` : ''}`} data-testid={testid ?? 'brand-logo'} />;
}
