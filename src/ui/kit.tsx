import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IdenticonMark } from '../lib/identicon-mark';
import { AssetIdenticonMark } from '../lib/asset-identicon-mark';
import { assetIconUrl } from '../lib/asset-icons';
import { useT } from './prefs';

import { PATHS } from './icon-paths';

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

/** Jazzicon-style circular account mark, deterministic from the account name. */
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return <IdenticonMark name={name} size={size} testid="identicon" />;
}

/** Bundled logo by asset id/symbol, or a squircle token badge of the symbol. */
export function AssetIcon({ symbol, id, size = 28 }: { symbol: string; id?: string; size?: number }) {
  const src = assetIconUrl(symbol, id);
  if (src) return <img className="asset-logo" src={src} width={size} height={size} alt="" data-testid="asset-logo" data-symbol={symbol} />;
  return <AssetIdenticonMark symbol={symbol} size={size} testid="asset-identicon" />;
}

/** Same certified seal as CubWallet Trade (`Verified` in apps/trade). Used next to a whitelisted asset symbol. */
export function VerifiedBadge({ title, testid = 'verified-badge' }: { title: string; testid?: string }) {
  return (
    <span className="verified-badge" title={title} data-testid={testid} aria-label={title}>
      <Icon name="verified" size={14} />
    </span>
  );
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyChip({ text, display, testid, iconOnly }: { text: string; display?: string; testid?: string; iconOnly?: boolean }) {
  const t = useT();
  const [done, setDone] = useState(false);
  const label = t('复制', 'Copy');
  return (
    <button type="button" className={iconOnly ? 'chip icon-only' : 'chip'} data-testid={testid} title={label} aria-label={label} onClick={async () => { if (await copyText(text)) { setDone(true); setTimeout(() => setDone(false), 1200); } }}>
      {iconOnly ? null : <span>{display ?? text}</span>}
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

export function HelpTip({ text, testid }: { text: string; testid?: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); window.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <span className="help-tip-wrap" ref={wrap}>
      <button type="button" className="help-tip" title={text} aria-label={text} aria-expanded={open} data-testid={testid ?? 'help-tip'}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}>ⓘ</button>
      {open ? <span className="help-tip-pop" role="tooltip">{text}</span> : null}
    </span>
  );
}

export function ChainIdNote({ id, label }: { id: string; label?: string }) {
  const t = useT();
  return (
    <div className="chain-id-note" data-testid="chain-id-note">
      <span className="muted small">{label ?? t('链上编号', 'On-chain id')}</span>
      <code className="mono">{id}</code>
      <CopyChip text={id} iconOnly testid="chain-id-copy" />
    </div>
  );
}

export function PageHeader({ title, hint, onBack, right, testid }: { title: string; hint?: string; onBack?: () => void; right?: React.ReactNode; testid?: string }) {
  const t = useT();
  return (
    <div className="page-header" data-testid={testid}>
      {onBack ? <IconButton icon="back" label={t('返回', 'Back')} onClick={onBack} testid="back" /> : <span className="icon-btn-space" />}
      <h1>{title}{hint ? <HelpTip text={hint} /> : null}</h1>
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

/** In the expanded view, fixed layers would cover the browser window. Portal them
 * into `.app-col` (position: relative) so confirmations and modals stay in the
 * centred column, the way MetaMask renders confirmations inside the main container. */
export function ColumnLayer({ children }: { children: React.ReactElement }) {
  if (typeof document === 'undefined' || !document.body.classList.contains('full')) return children;
  const host = document.querySelector('.app-col');
  if (!host) return children;
  return createPortal(children, host);
}

export function Modal({ children, onClose, testid, title }: { children: React.ReactNode; onClose: () => void; testid?: string; title?: React.ReactNode }) {
  const t = useT();
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <ColumnLayer>
      <div className="overlay" onClick={onClose}>
        <div className="modal" role="dialog" data-testid={testid} onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <b>{title}</b>
            <IconButton icon="close" label={t('关闭', 'Close')} onClick={onClose} testid="modal-close" />
          </div>
          {children}
        </div>
      </div>
    </ColumnLayer>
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

/** ES / node times are UTC without a zone suffix. Local form is `YYYY-MM-DD HH:mm (GMT+7)`. */
export function fmtTime(t?: string, _lang: 'zh' | 'en' = 'zh') {
  if (!t) return '';
  return formatChainLocal(t);
}

function formatChainLocal(t: string): string {
  const d = new Date(/Z$|[+-]\d\d:?\d\d$/.test(t) ? t : `${t}Z`);
  if (isNaN(d.getTime())) return t;
  const p = (n: number) => String(n).padStart(2, '0');
  const min = -d.getTimezoneOffset();
  const sign = min >= 0 ? '+' : '-';
  const abs = Math.abs(min);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const off = m ? `${sign}${h}:${p(m)}` : `${sign}${h}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (GMT${off})`;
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
  title, message, txid, txUrl, pendingLabel, doneLabel, onDone, onBack, pageTestId, cardTestId, txidTestId, doneTestId, status, confirmedLabel, failedLabel, error, children,
}: {
  status?: string;
  confirmedLabel?: string;
  failedLabel?: string;
  error?: string | null;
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
          {status === 'failed' && error ? <div className="error" data-testid="tx-fail-reason">{error}</div> : null}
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
