import React, { useEffect, useRef, useState } from 'react';
import { networkLabel, useSession } from '../lib/session';
import { useLang, useT } from '../lib/i18n';
import { formatHeadBlockDigits } from '../lib/head-block';
import { useHeadBlock } from './HeadBlockCapsule';
import { NodePanel } from './NodePicker';
import { Icon } from './ui';

export function ChainStatus() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const zh = lang !== 'en';
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { shown, href, title, stale } = useHeadBlock();
  const latency = s.nodeLatencyMs != null ? `${s.nodeLatencyMs} ms` : (s.chainReady ? '' : t('未连接', 'Offline'));
  const block = shown.number != null ? `#${formatHeadBlockDigits(shown.number)}` : '#—';

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="chain-status" ref={rootRef}>
      <button
        type="button"
        className={`chain-dot-btn${stale ? ' stale' : ''}`}
        data-testid="chain-status"
        title={title || t('网络状态', 'Network status')}
        aria-label={t('网络状态', 'Network status')}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`live-dot ${s.chainReady ? 'on' : ''}`} aria-hidden="true" />
        <span className="sr-only" data-testid="chain-network">{networkLabel(s.network, zh)}</span>
        <span className="sr-only" data-testid="head-block">{block}</span>
        {latency ? <span className="sr-only" data-testid="node-latency">{latency}</span> : null}
      </button>
      {open ? (
        <div className="chain-panel" data-testid="chain-panel">
          <div className="chain-panel-head">
            <b>{t('网络状态', 'Network status')}</b>
            <div className="seg" data-testid="network-select">
              <button type="button" className={s.network === 'mainnet' ? 'on' : ''} onClick={() => s.setNetwork('mainnet')}>{networkLabel('mainnet', zh)}</button>
              <button type="button" className={s.network === 'testnet' ? 'on' : ''} onClick={() => s.setNetwork('testnet')}>{networkLabel('testnet', zh)}</button>
            </div>
          </div>
          <div className="chain-block-row">
            <div>
              <div className="muted small">{t('最新区块', 'Latest block')}</div>
              <div className="head-block-num chain-block-num">{shown.number != null ? `#${formatHeadBlockDigits(shown.number)}` : '—'}</div>
            </div>
            {href ? (
              <a className="ghost chain-explorer" data-testid="head-block-explorer" href={href} target="_blank" rel="noopener noreferrer">
                <Icon name="external" size={14} />
                {t('区块浏览器', 'Explorer')}
              </a>
            ) : null}
          </div>
          <div className="chain-meta-row">
            <span className="muted small">{t('节点延迟', 'Node latency')}</span>
            <b>{latency || '—'}</b>
          </div>
          <NodePanel />
        </div>
      ) : null}
    </div>
  );
}
