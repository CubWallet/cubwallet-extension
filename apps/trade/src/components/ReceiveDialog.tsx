import React, { useEffect, useMemo, useState } from 'react';
import { renderSVG } from 'uqr';
import { useT } from '../lib/i18n';
import { receiveQrPayload } from '../lib/receive';
import { Icon } from './ui';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CopyField({ label, value, testid }: { label: string; value: string; testid: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  const copy = async () => {
    if (await copyText(value)) {
      setDone(true);
      setTimeout(() => setDone(false), 1200);
    }
  };
  return (
    <div className="receive-row">
      <span className="muted small">{label}</span>
      <div className="receive-value">
        <b data-testid={testid}>{value}</b>
        <button type="button" className="small-btn receive-copy" onClick={() => void copy()} data-testid={`${testid}-copy`} aria-label={t('复制', 'Copy')}>
          <Icon name={done ? 'check' : 'copy'} size={14} />
          {done ? t('已复制', 'Copied') : t('复制', 'Copy')}
        </button>
      </div>
    </div>
  );
}

/** Receive dialog: account name, account id, copy buttons, and a locally generated QR of the account name. */
export function ReceiveDialog({ account, onClose }: { account: { id: string; name: string }; onClose: () => void }) {
  const t = useT();
  const payload = receiveQrPayload(account.name);
  const svg = useMemo(() => renderSVG(payload, { border: 2 }), [payload]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  return (
    <div className="modal-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-testid="receive-dialog">
      <div className="modal panel receive-modal" role="dialog" aria-modal="true" aria-labelledby="receive-title">
        <header className="panel-head"><h3 id="receive-title">{t('收款', 'Receive')}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('关闭', 'Close')}><Icon name="close" /></button>
        </header>
        <div className="receive-body">
          <div className="receive-qr" data-testid="receive-qr" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="muted small receive-hint">{t('BitShares 用账户名收款:对方向下面的账户名转账即可。', 'BitShares receives by account name: ask the sender to transfer to this name.')}</p>
          <CopyField label={t('账户名', 'Account name')} value={account.name} testid="receive-name" />
          <CopyField label={t('账户 ID', 'Account ID')} value={account.id} testid="receive-id" />
        </div>
      </div>
    </div>
  );
}
