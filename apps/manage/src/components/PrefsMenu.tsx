import React, { useEffect, useRef, useState } from 'react';
import { readonlyShareUrl } from '../../../../src/lib/manage-bridge';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { useTheme } from '../lib/theme-provider';
import { useToast } from '../lib/toast-provider';
import type { ThemePref } from '../lib/theme';
import { Icon } from './ui';

export function PrefsMenu() {
  const t = useT();
  const { lang, setLang } = useLang();
  const s = useSession();
  const { pref, setPref } = useTheme();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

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

  const copyReadonlyLink = async () => {
    const url = readonlyShareUrl(location.hash);
    try {
      await navigator.clipboard.writeText(url);
      toast.push({ kind: 'ok', title: t('已复制只读链接', 'Read-only link copied') });
    } catch {
      window.prompt(t('复制只读链接', 'Copy read-only link'), url);
    }
    setOpen(false);
  };

  return (
    <div className="prefs-menu" ref={rootRef}>
      <button type="button" className="icon-btn" data-testid="prefs-menu" aria-label={t('偏好与更多', 'Preferences')} onClick={() => setOpen((v) => !v)}>
        <Icon name="sliders" size={16} />
      </button>
      {open ? (
        <div className="prefs-panel" data-testid="prefs-panel">
          <div className="prefs-label">{t('计价币种', 'Currency')}</div>
          <div className="seg" data-testid="currency-select">
            <button type="button" className={s.currency === 'USD' ? 'on' : ''} onClick={() => s.setCurrency('USD')}>USD</button>
            <button type="button" className={s.currency === 'CNY' ? 'on' : ''} onClick={() => s.setCurrency('CNY')}>CNY</button>
            <button type="button" className={s.currency === 'EUR' ? 'on' : ''} onClick={() => s.setCurrency('EUR')}>EUR</button>
          </div>
          <div className="prefs-label">{t('语言', 'Language')}</div>
          <div className="seg" data-testid="lang-toggle">
            <button type="button" className={lang === 'zh' ? 'on' : ''} onClick={() => setLang('zh')}>中文</button>
            <button type="button" className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>EN</button>
          </div>
          <div className="prefs-label">{t('主题', 'Theme')}</div>
          <div className="seg" data-testid="theme-select">
            {([['system', t('跟随系统', 'System')], ['light', t('浅色', 'Light')], ['dark', t('深色', 'Dark')]] as Array<[ThemePref, string]>).map(([id, label]) => (
              <button key={id} type="button" className={pref === id ? 'on' : ''} data-testid={`theme-${id}`} onClick={() => setPref(id)}>{label}</button>
            ))}
          </div>
          <button type="button" className="prefs-action" data-testid="copy-readonly-link" onClick={() => void copyReadonlyLink()}>
            <Icon name="copy" size={15} />
            {t('复制只读链接', 'Copy read-only link')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
