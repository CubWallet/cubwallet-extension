import React, { useEffect, useRef } from 'react';
import { explorerTxUrl } from '../lib/activity';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { txToastPhase } from '../lib/toast';
import { toastKindClass, useToast } from '../lib/toast-provider';
import { Icon } from './ui';

export function ToastHost() {
  const t = useT();
  const s = useSession();
  const toast = useToast();
  const last = useRef('');

  useEffect(() => {
    const phase = txToastPhase({ pending: s.txPending, note: s.txNote, error: s.txError });
    const key = `${phase}:${s.txNote ?? ''}:${s.txError ?? ''}`;
    if (phase === 'idle' || key === last.current) return;
    last.current = key;
    if (phase === 'confirm') {
      toast.push({
        id: 'tx-progress',
        kind: 'pending',
        sticky: true,
        title: s.txNote ? t('交易已广播，正在等待链上确认…', 'Transaction broadcast. Waiting for chain confirmation…') : t('等待扩展确认', 'Waiting for extension confirmation'),
        detail: s.txNote ?? undefined,
        txid: s.txNote ?? undefined,
        href: s.txNote ? explorerTxUrl(s.network, s.txNote) : null,
      });
      return;
    }
    if (phase === 'ok' && s.txNote) {
      toast.push({
        id: 'tx-progress',
        kind: 'ok',
        title: t('交易已提交', 'Transaction submitted'),
        detail: s.txNote,
        txid: s.txNote,
        href: explorerTxUrl(s.network, s.txNote),
      });
      return;
    }
    if (phase === 'error' && s.txError) {
      toast.push({
        id: 'tx-progress',
        kind: 'bad',
        title: t('交易失败', 'Transaction failed'),
        detail: s.txError,
      });
    }
  }, [s.txPending, s.txNote, s.txError, s.network, t, toast]);

  const copyTxid = async (txid: string) => {
    try {
      await navigator.clipboard.writeText(txid);
      toast.push({ kind: 'ok', title: t('已复制交易 ID', 'Transaction ID copied') });
    } catch {
      window.prompt(t('复制交易 ID', 'Copy transaction ID'), txid);
    }
  };

  return (
    <div className="toast-host" data-testid="toast-host">
      {s.txPending ? <div className="sr-only" data-testid="tx-pending">{t('交易已广播，正在等待链上确认…', 'Transaction broadcast. Waiting for chain confirmation…')} {s.txNote ?? ''}</div> : null}
      {!s.txPending && s.txNote ? <div className="sr-only" data-testid="tx-note">{t('交易已提交', 'Transaction submitted')} {s.txNote}</div> : null}
      {toast.toasts.map((item) => (
        <div key={item.id} className={toastKindClass(item.kind)} data-testid="toast">
          <div className="toast-body">
            <b>{item.title}</b>
            {item.detail ? <div className="toast-detail">{item.detail}</div> : null}
            {item.txid || item.href ? (
              <div className="toast-actions">
                {item.txid ? <button type="button" className="ghost" data-testid="toast-copy-txid" onClick={() => void copyTxid(item.txid!)}>{t('复制 txid', 'Copy txid')}</button> : null}
                {item.href ? <a className="ghost" data-testid="toast-explorer" href={item.href} target="_blank" rel="noopener noreferrer">{t('区块浏览器', 'Explorer')}</a> : null}
              </div>
            ) : null}
          </div>
          <button type="button" className="toast-close" aria-label={t('关闭', 'Close')} onClick={() => toast.dismiss(item.id)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
