import React from 'react';
import { useT } from './prefs';
import { shortId } from './kit';
import type { AuthorityDiffLine } from '../lib/authority';

export function DiffList({ title, lines, names, walletPubs, testid }: { title: string; lines: AuthorityDiffLine[]; names: Record<string, string>; walletPubs: Set<string>; testid?: string }) {
  const t = useT();
  if (!lines.length) return null;
  const label = (w: string) => /^1\.2\.\d+$/.test(w) ? `${names[w] ?? w} (${w})` : shortId(w, 10, 6);
  return (
    <div className="diff-box" data-testid={testid}>
      <div className="diff-title">{title}</div>
      {lines.map((l, i) => (
        <div key={i} className={`diff-line diff-${l.kind}`}>
          {l.kind === 'threshold' ? <>{t('阈值', 'Threshold')} {l.from} → <b>{l.to}</b></>
            : l.kind === 'add' ? <>+ {label(l.what)} · {t('权重', 'weight')} {l.to}{walletPubs.has(l.what) ? <span className="tag ok-tag">{t('本钱包', 'wallet')}</span> : null}</>
              : l.kind === 'remove' ? <>− {label(l.what)} · {t('权重', 'weight')} {l.from}{walletPubs.has(l.what) ? <span className="tag bad-tag">{t('本钱包', 'wallet')}</span> : null}</>
                : <>{label(l.what)} · {t('权重', 'weight')} {l.from} → <b>{l.to}</b></>}
        </div>
      ))}
    </div>
  );
}
