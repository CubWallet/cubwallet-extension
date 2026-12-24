import React, { useEffect, useSyncExternalStore } from 'react';
import { currentConfirm, resolveConfirm, subscribeConfirm } from '../lib/confirm';
import { useT } from '../lib/i18n';

export function ConfirmHost() {
  const t = useT();
  const req = useSyncExternalStore(subscribeConfirm, currentConfirm, currentConfirm);

  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        resolveConfirm(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        resolveConfirm(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [req]);

  if (!req) return null;
  const danger = !!req.danger;
  return (
    <div className="confirm-mask" data-testid="confirm-dialog" onMouseDown={(e) => { if (e.target === e.currentTarget) resolveConfirm(false); }}>
      <div className={`confirm-card ${danger ? 'danger' : ''}`} role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h3 id="confirm-title">{req.title ?? (danger ? t('确认危险操作', 'Confirm this action') : t('请确认', 'Please confirm'))}</h3>
        <p>{req.message}</p>
        <div className="confirm-actions">
          <button type="button" className="ghost" data-testid="confirm-cancel" onClick={() => resolveConfirm(false)}>
            {req.cancelLabel ?? t('取消', 'Cancel')}
          </button>
          <button type="button" className={danger ? 'danger' : 'primary'} data-testid="confirm-ok" onClick={() => resolveConfirm(true)}>
            {req.confirmLabel ?? t('确认', 'Confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
