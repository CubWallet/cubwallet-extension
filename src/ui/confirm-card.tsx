import React, { useState } from 'react';
import type { ConfirmAssetAmt, ConfirmVisual } from '../lib/confirm-visual';
import { formatFiatFixed } from '../lib/prices';
import { AssetIcon, Avatar } from './kit';
import { useT } from './prefs';

export type PriceMap = Record<string, { bts?: number | null; CNY?: number | null; USD?: number | null }>;

export function fiatOfAsset(
  amt: ConfirmAssetAmt | undefined,
  prices: PriceMap | null,
  currency: string,
): string | null {
  if (!amt || !prices || currency === 'none') return null;
  const unit = prices[amt.assetId];
  const raw = amt.raw != null ? Number(amt.raw) / 10 ** amt.precision : NaN;
  if (!Number.isFinite(raw)) return null;
  if (currency === 'BTS') {
    if (amt.assetId === '1.3.0') return null;
    if (unit?.bts == null) return null;
    return `≈ ${raw * unit.bts} BTS`;
  }
  if (currency !== 'USD' && currency !== 'CNY') return null;
  const per = unit?.[currency];
  if (per == null) return null;
  return formatFiatFixed(raw * per, currency);
}

export function OriginBar({ origin, networkLabel }: { origin: string; networkLabel?: string }) {
  const t = useT();
  const internal = origin === 'internal:popup' || origin.startsWith('internal:');
  const [favOk, setFavOk] = useState(true);
  let favicon: string | null = null;
  if (internal) favicon = 'icons/icon128.png';
  else {
    try { favicon = new URL('/favicon.ico', origin).href; } catch { favicon = null; }
  }
  const label = internal ? t('本钱包', 'This wallet') : origin;
  return (
    <div className="origin-box origin-bar" data-testid="origin">
      {favicon && favOk ? <img className="origin-fav" src={favicon} alt="" width={20} height={20} onError={() => setFavOk(false)} onLoad={(e) => { if (e.currentTarget.naturalWidth < 8) setFavOk(false); }} /> : null}
      <div className="origin-meta">
        <div className="origin" title={origin}>{label}</div>
        {networkLabel ? <div className="muted small">{networkLabel}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmSummaryCard({
  visual, lang, fiatSend, fiatReceive, testid = 'confirm-summary',
}: {
  visual: ConfirmVisual;
  lang: 'zh' | 'en';
  fiatSend?: string | null;
  fiatReceive?: string | null;
  testid?: string;
}) {
  const headline = lang === 'en' ? visual.headlineEn : visual.headlineZh;
  const two = visual.send && visual.receive;
  return (
    <div className="confirm-summary" data-testid={testid}>
      <div className="confirm-headline" data-testid="headline">{headline}</div>
      {two ? (
        <div className="confirm-pair">
          <AmountBlock amt={visual.send!} fiat={fiatSend} side="send" />
          <span className="confirm-arrow" aria-hidden>→</span>
          <AmountBlock amt={visual.receive!} fiat={fiatReceive} side="receive" />
        </div>
      ) : visual.send ? (
        <AmountBlock amt={visual.send} fiat={fiatSend} side="send" large />
      ) : visual.receive ? (
        <AmountBlock amt={visual.receive} fiat={fiatReceive} side="receive" large />
      ) : null}
      {visual.to || visual.from ? (
        <div className="confirm-parties">
          {visual.from ? (
            <div className="confirm-party" data-testid="confirm-from">
              <Avatar name={visual.from.name} size={28} />
              <span>{visual.from.name}</span>
            </div>
          ) : <span />}
          {visual.to ? (
            <>
              <span className="confirm-arrow small" aria-hidden>→</span>
              <div className="confirm-party" data-testid="confirm-to">
                <Avatar name={visual.to.name} size={28} />
                <span>{visual.to.name}</span>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function AmountBlock({ amt, fiat, side, large }: { amt: ConfirmAssetAmt; fiat?: string | null; side: string; large?: boolean }) {
  return (
    <div className={`confirm-amt${large ? ' large' : ''}`} data-testid={`confirm-amt-${side}`}>
      <AssetIcon symbol={amt.symbol} id={amt.assetId} size={large ? 36 : 28} />
      <div>
        <div className="confirm-amt-num">{amt.approx ? '≈ ' : ''}{amt.display}</div>
        {fiat ? <div className="fiat-value">{fiat}</div> : null}
      </div>
    </div>
  );
}

export function FeeLine({ display, fiat }: { display: string; fiat?: string | null }) {
  const t = useT();
  return (
    <div className="fee-line" data-testid="fee-line">
      <span>{t('网络手续费', 'Network fee')}</span>
      <span data-testid="fee-value">{display}{fiat ? <span className="fiat-value inline">{fiat}</span> : null}</span>
    </div>
  );
}

export function RiskBanner({ kind, children, testid }: { kind: 'high' | 'caution' | 'warn'; children: React.ReactNode; testid?: string }) {
  return <div className={`confirm-banner confirm-banner-${kind}`} data-testid={testid ?? 'risk-banner'}>{children}</div>;
}

export function DetailsFold({ children, defaultOpen = false, label }: { children: React.ReactNode; defaultOpen?: boolean; label?: string }) {
  const t = useT();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="details-fold" data-testid="details-fold">
      <button type="button" className="link details-toggle" data-testid="details-toggle" onClick={() => setOpen(!open)}>
        {open ? t('收起详情', 'Hide details') : (label ?? t('详情 / 原始数据', 'Details / raw data'))}
      </button>
      {open ? <div className="details-body" data-testid="details-body">{children}</div> : null}
    </div>
  );
}

export function ConfirmFooter({
  onReject, onApprove, rejectLabel, approveLabel, disabled, busy, rejectTestId = 'reject', approveTestId = 'approve', danger,
}: {
  onReject: () => void;
  onApprove: () => void;
  rejectLabel: string;
  approveLabel: string;
  disabled?: boolean;
  busy?: boolean;
  rejectTestId?: string;
  approveTestId?: string;
  danger?: boolean;
}) {
  return (
    <div className="approval-footer send-footer" data-testid="confirm-footer">
      <button type="button" onClick={onReject} data-testid={rejectTestId}>{rejectLabel}</button>
      <button type="button" className={danger ? 'primary danger-btn' : 'primary'} data-testid={approveTestId} disabled={disabled || busy} onClick={onApprove}>{approveLabel}</button>
    </div>
  );
}

/** Compact one-line row for multi-op transactions; expands to the summary card. */
export function OpLine({
  visual, lang, defaultOpen, children, risk, index,
}: {
  visual: ConfirmVisual;
  lang: 'zh' | 'en';
  defaultOpen?: boolean;
  children?: React.ReactNode;
  risk: string;
  index: number;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  const headline = lang === 'en' ? visual.headlineEn : visual.headlineZh;
  return (
    <div className={`op-line op-line-${risk}`} data-testid="op-line">
      <button type="button" className="op-line-head" data-testid="op-line-toggle" onClick={() => setOpen(!open)}>
        <span className="muted small">#{index + 1}</span>
        <span className="op-line-text" data-testid="headline">{headline}</span>
        <span className="muted small">{open ? '▾' : '▸'}</span>
      </button>
      {open ? <div className="op-line-body">{children}</div> : null}
    </div>
  );
}
