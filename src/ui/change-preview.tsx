import React from 'react';
import type { TxPreview } from '../lib/tx-preview';

/**
 * Balance, permission and risk summary shown above the existing operation details.
 * `undefined` hides the card (still loading). `null` means the preview could not be built.
 */
export function ChangePreview({ preview, lang }: { preview?: TxPreview | null; lang: 'zh' | 'en' }) {
  const zh = lang !== 'en';
  const text = (row: { zh: string; en: string }) => (zh ? row.zh : row.en);
  if (preview === undefined) return null;
  if (preview === null) {
    return (
      <section className="change-preview" data-testid="change-preview" aria-label={zh ? '签名前预览' : 'Preview before signing'}>
        <h2 className="change-preview-title">{zh ? '签名前预览' : 'Preview before signing'}</h2>
        <div className="warn" data-testid="preview-unavailable">{zh ? '签名前预览不可用' : 'Pre-sign preview is unavailable'}</div>
      </section>
    );
  }
  const locks = [...preview.risks, ...preview.laterRisks].filter((r) => r.severity === 'lock');
  const otherRisks = preview.risks.filter((r) => r.severity !== 'lock');
  const laterOther = preview.laterRisks.filter((r) => r.severity !== 'lock');
  const empty = !preview.immediate.length && !preview.later.length && !preview.risks.length && !preview.laterRisks.length && !preview.unknown.length && !preview.insufficient.length;
  return (
    <section className="change-preview" data-testid="change-preview" aria-label={zh ? '签名前预览' : 'Preview before signing'}>
      <h2 className="change-preview-title">{zh ? '签名前预览' : 'Preview before signing'}</h2>
      {locks.map((r) => <div className="change-lock" data-testid="preview-lock" key={r.zh}>{text(r)}</div>)}
      {preview.insufficient.map((r) => <div className="change-short" data-testid="preview-insufficient" key={r.zh}>{text(r)}</div>)}
      {preview.unavailable ? <div className="warn" data-testid="preview-unavailable">{text({ zh: preview.unavailableZh || '签名前预览不可用', en: preview.unavailableEn || 'Pre-sign preview is unavailable' })}</div> : null}
      <div>
        <div className="change-kicker">{zh ? '余额变化' : 'Balance changes'}</div>
        {preview.immediate.length ? <LineList lines={preview.immediate} zh={zh} /> : <div className="muted small" data-testid="preview-no-balance">{zh ? '当前账户没有立即的余额变化' : 'No immediate balance change for this account'}</div>}
      </div>
      {preview.later.length || laterOther.length ? (
        <div data-testid="preview-later">
          <div className="change-kicker">{zh ? '提案通过后才会发生' : 'Only if the proposal passes'}</div>
          {preview.later.length ? <LineList lines={preview.later} zh={zh} /> : null}
          {laterOther.map((r) => <div className={`change-risk ${r.severity}`} data-testid="preview-risk" key={r.zh}>{text(r)}</div>)}
        </div>
      ) : null}
      {otherRisks.length ? (
        <div>
          <div className="change-kicker">{zh ? '权限和风险' : 'Authority and risk'}</div>
          {otherRisks.map((r) => <div className={`change-risk ${r.severity}`} data-testid="preview-risk" key={r.zh}>{text(r)}</div>)}
        </div>
      ) : null}
      {preview.parties.length ? (
        <div data-testid="preview-parties">
          <div className="change-kicker">{zh ? '对方账户' : 'Other accounts'}</div>
          {preview.parties.map((p) => <div className="change-party" data-testid="preview-party" key={p.roleZh + p.name}>{zh ? `${p.roleZh}：${p.name}` : `${p.roleEn}: ${p.name}`}</div>)}
        </div>
      ) : null}
      {preview.unknown.map((u) => <div className="change-unknown" data-testid="preview-unknown" key={u.name + u.zh}>{text(u)}</div>)}
      {empty && !preview.unavailable ? <div className="muted small">{zh ? '未发现余额或权限变化' : 'No balance or authority change found'}</div> : null}
    </section>
  );
}

function LineList({ lines, zh }: { lines: TxPreview['immediate']; zh: boolean }) {
  return (
    <ul className="change-lines">
      {lines.map((line) => (
        <li key={`${line.assetId}-${line.direction}-${line.kind}`} className={`change-line ${line.direction}`} data-testid="preview-line" data-dir={line.direction} data-kind={line.kind}>
          {zh ? line.zh : line.en}
        </li>
      ))}
    </ul>
  );
}
