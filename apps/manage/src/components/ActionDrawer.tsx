import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../lib/i18n';
import { Icon } from './ui';

export function ActionDrawer({
  open, title, onClose, children, footer, testid,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  testid?: string;
}) {
  const t = useT();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="action-drawer-root" data-testid={testid ?? 'action-drawer'} data-drawer="action">
      <button type="button" className="action-drawer-mask" data-testid="action-drawer-mask" aria-label={t('关闭', 'Close')} onClick={onClose} />
      <aside className="action-drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="action-drawer-handle" aria-hidden="true" />
        <header className="action-drawer-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" data-testid="action-drawer-close" aria-label={t('关闭', 'Close')} onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="action-drawer-body">{children}</div>
        {footer ? <footer className="action-drawer-foot">{footer}</footer> : null}
      </aside>
    </div>,
    document.body,
  );
}
