import React from 'react';
import { identiconCells, identiconColor } from '../../../../src/lib/identicon';
import { PATHS } from '../../../../src/ui/icon-paths';
import { assetLogoUrl, letterColor } from '../lib/icons';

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
      <circle cx="60" cy="60" r={r} fill="none" stroke="#eef1f6" strokeWidth="14" />
      {total > 0 ? slices.filter((s) => s.value > 0).map((s) => {
        const len = (s.value / total) * c;
        const el = <circle key={s.label} cx="60" cy="60" r={r} fill="none" stroke={s.color} strokeWidth="14" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)" />;
        offset += len;
        return el;
      }) : null}
    </svg>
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
