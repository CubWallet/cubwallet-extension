import React, { useEffect, useState } from 'react';
import { identiconCells, identiconColor } from '../../../../src/lib/identicon';
import { PATHS } from '../../../../src/ui/icon-paths';
import { assetLogoUrl, letterColor } from '../lib/icons';
import { searchAssets, type AssetRef } from '../lib/data';
import { useT } from '../lib/i18n';
import { localTimeZoneLabel } from '../lib/local-time';
import { useSession } from '../lib/session';

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const d = PATHS[name] ?? PATHS.info;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function AssetIcon({ symbol, size = 36 }: { symbol: string; size?: number }) {
  const src = assetLogoUrl(symbol);
  if (src) return <img className="asset-icon" src={src} alt="" width={size} height={size} />;
  return <span className="asset-icon letter" style={{ width: size, height: size, background: letterColor(symbol) }}>{(symbol || '?').slice(0, 1)}</span>;
}

export function AccountAvatar({ name, size = 56 }: { name: string; size?: number }) {
  const cells = identiconCells(name || '?');
  const color = identiconColor(name || '?');
  return (
    <span className="avatar" style={{ width: size, height: size, background: color }} aria-hidden="true">
      <svg viewBox="0 0 5 5" width={size} height={size}>
        {cells.map((on, i) => on ? <rect key={i} x={i % 5} y={Math.floor(i / 5)} width="1" height="1" fill="rgba(255,255,255,.92)" /> : null)}
      </svg>
    </span>
  );
}

export function Donut({ slices, size = 148 }: { slices: { label: string; value: number; color: string }[]; size?: number }) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg className="donut" width={size} height={size} viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r={r} fill="none" stroke="var(--line)" strokeWidth="14" />
      {total > 0 ? slices.filter((s) => s.value > 0).map((s) => {
        const len = (s.value / total) * c;
        const el = <circle key={s.label} cx="60" cy="60" r={r} fill="none" stroke={s.color} strokeWidth="14" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)" />;
        offset += len;
        return el;
      }) : null}
    </svg>
  );
}

export function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (n: number) => void }) {
  const t = useT();
  if (pages <= 1) return null;
  return (
    <div className="pager" data-testid="pager">
      <button type="button" className="ghost" disabled={page <= 0} onClick={() => onChange(page - 1)}>{t('上一页', 'Previous')}</button>
      <span className="muted">{page + 1} / {pages}</span>
      <button type="button" className="ghost" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>{t('下一页', 'Next')}</button>
    </div>
  );
}

export function CheckRow({ checked, onChange, title, sub, testid, tag }: { checked: boolean; onChange: () => void; title: string; sub?: string; testid?: string; tag?: string }) {
  return (
    <button type="button" className={`pick-row check-row ${checked ? 'on' : ''}`} data-testid={testid} onClick={onChange}>
      <span className={`check-dot ${checked ? 'on' : ''}`}>{checked ? '✓' : ''}</span>
      <div><div className="row-title">{title}{tag ? <span className="weight-pill" style={{ marginLeft: 8 }}>{tag}</span> : null}</div>{sub ? <div className="row-sub">{sub}</div> : null}</div>
    </button>
  );
}

export function CapsuleTabs<T extends string>({ value, onChange, items, testid }: { value: T; onChange: (v: T) => void; items: Array<[T, string]>; testid?: string }) {
  return (
    <div className="capsule-tabs" data-testid={testid}>
      {items.map(([id, label]) => (
        <button key={id} type="button" className={value === id ? 'on' : ''} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
}

export function AmountField({ label, value, onChange, unit, icon, testid, hint }: { label: string; value: string; onChange: (v: string) => void; unit?: string; icon?: string; testid?: string; hint?: string }) {
  return (
    <label className="amount-field">
      <span className="amount-label">{label}</span>
      <span className="amount-box">
        {icon ? <AssetIcon symbol={icon} size={28} /> : null}
        <input data-testid={testid} value={value} onChange={(e) => onChange(e.target.value.trim())} inputMode="decimal" placeholder="0" />
        {unit ? <b>{unit}</b> : null}
      </span>
      {hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

export function SubmitHint({ hint }: { hint?: string | null }) {
  if (!hint) return null;
  return <p className="small muted" data-testid="submit-hint">{hint}</p>;
}

export function confirmAction(message: string): boolean {
  return window.confirm(message);
}

export function TextField({ label, value, onChange, testid, placeholder }: { label: string; value: string; onChange: (v: string) => void; testid?: string; placeholder?: string }) {
  return (
    <label className="amount-field">
      <span className="amount-label">{label}</span>
      <span className="amount-box">
        <input data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} spellCheck={false} />
      </span>
    </label>
  );
}

export function DateTimeField({ label, value, onChange, testid, hint }: { label: string; value: string; onChange: (v: string) => void; testid?: string; hint?: string }) {
  const t = useT();
  const zone = localTimeZoneLabel();
  return (
    <label className="amount-field">
      <span className="amount-label">{label} · {t('本地时间', 'Local time')} {zone}</span>
      <span className="amount-box">
        <input data-testid={testid} type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} />
      </span>
      {hint ? <span className="hint">{hint}</span> : <span className="hint">{t('提交前会转换成链上 UTC 时间。', 'Converted to chain UTC before submit.')}</span>}
    </label>
  );
}

export function EmptyState({ text, action, onAction, testid }: { text: string; action?: string; onAction?: () => void; testid?: string }) {
  return (
    <div className="empty-state" data-testid={testid}>
      <p className="muted">{text}</p>
      {action && onAction ? <div className="actions"><button type="button" className="primary" onClick={onAction}>{action}</button></div> : null}
    </div>
  );
}

export function useSubmitText(idle?: string) {
  const t = useT();
  const s = useSession();
  if (s.propose.on) return t('作为提案提交', 'Submit as proposal');
  return idle ?? t('提交到钱包确认', 'Submit for wallet confirmation');
}

export function AssetPickerField({ label, value, onChange, testid, exclude }: {
  label: string; value: AssetRef | null; onChange: (a: AssetRef) => void; testid?: string; exclude?: string | null;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<AssetRef[]>([]);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const timer = setTimeout(() => {
      void searchAssets(q).then((rows) => { if (alive) setHits(rows.filter((a) => a.id !== exclude)); }).catch(() => { if (alive) setHits([]); });
    }, 180);
    return () => { alive = false; clearTimeout(timer); };
  }, [open, q, exclude]);
  return (
    <div className="amount-field">
      <span className="amount-label">{label}</span>
      <button type="button" className="asset-pick" data-testid={testid} onClick={() => setOpen((v) => !v)}>
        {value ? <><AssetIcon symbol={value.symbol} size={28} /><b>{value.symbol}</b><span className="muted">{value.id}</span></> : <span className="muted">{t('选择资产', 'Choose an asset')}</span>}
      </button>
      {open ? (
        <div className="asset-pick-panel">
          <TextField label={t('搜索资产', 'Search assets')} value={q} onChange={setQ} placeholder="BTS / CNY / 1.3.x" />
          <div className="picker">
            {hits.map((a) => (
              <button key={a.id} type="button" className={`pick-row ${value?.id === a.id ? 'on' : ''}`} onClick={() => { onChange(a); setOpen(false); setQ(''); }}>
                <AssetIcon symbol={a.symbol} />
                <div><div className="row-title">{a.symbol}</div><div className="row-sub">{a.id}</div></div>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
