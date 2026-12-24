import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildPaletteActions, isPaletteHotkey, movePaletteIndex, paletteShortcutLabel, type PaletteAction } from '../lib/command-palette';
import { useLang, useT } from '../lib/i18n';
import { recentAccountsForNetwork } from '../lib/recent-accounts';
import { useSession } from '../lib/session';
import { Icon } from './ui';

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const zh = lang !== 'en';
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const recent = recentAccountsForNetwork(s.network);
  const actions = useMemo(() => buildPaletteActions({ query: q, zh, recent }), [q, zh, recent]);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => { setIndex(0); }, [q]);

  const run = async (action: PaletteAction | undefined) => {
    if (!action) return;
    if (action.kind === 'nav') s.go(action.item.id);
    else if (action.kind === 'account') await s.setAccountQuery(action.query);
    else await s.setAccountQuery(action.account.name);
    onClose();
  };

  if (!open) return null;

  return (
    <div className="palette-backdrop" data-testid="command-palette" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t('快捷命令', 'Command palette')}>
        <div className="palette-search">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('搜索账户或功能…', 'Search accounts or pages…')}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => movePaletteIndex(i, 1, actions.length)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => movePaletteIndex(i, -1, actions.length)); }
              else if (e.key === 'Enter') { e.preventDefault(); void run(actions[index]); }
              else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            }}
          />
          <kbd>{paletteShortcutLabel()}</kbd>
        </div>
        <div className="palette-list" data-testid="command-palette-list">
          {actions.length === 0 ? <div className="muted palette-empty">{t('没有匹配项', 'No matches')}</div> : actions.map((action, i) => (
            <button
              key={action.id}
              type="button"
              className={`palette-row ${i === index ? 'on' : ''}`}
              data-testid="command-palette-row"
              onMouseEnter={() => setIndex(i)}
              onClick={() => void run(action)}
            >
              {action.kind === 'nav' ? <><Icon name={action.item.icon} size={16} /><span>{zh ? action.item.zh : action.item.en}</span><span className="muted small">{t('功能', 'Page')}</span></>
                : action.kind === 'account' ? <><Icon name="user" size={16} /><span>{t('切换到账户', 'Switch to account')} {action.query}</span><span className="muted small">{t('账户', 'Account')}</span></>
                : <><Icon name="history" size={16} /><span>{action.account.name}</span><span className="muted small">{t('最近查看', 'Recent')}</span></>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function usePaletteHotkey(onOpen: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPaletteHotkey(e)) return;
      e.preventDefault();
      onOpen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpen]);
}
