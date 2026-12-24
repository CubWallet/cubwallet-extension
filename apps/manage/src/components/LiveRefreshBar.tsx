import React from 'react';
import { formatLocalHms } from '../lib/live-refresh';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';

export function LiveRefreshBar() {
  const t = useT();
  const s = useSession();
  const stamp = s.lastUpdated ? formatLocalHms(s.lastUpdated) : '—';
  return (
    <div className={`live-bar ${s.autoRefresh ? 'on' : 'paused'}`} data-testid="live-refresh-bar">
      <span className={`live-dot ${s.autoRefresh ? 'on' : ''}`} aria-hidden="true" />
      <span data-testid="live-refresh-label">{s.autoRefresh ? t('实时刷新', 'Live') : t('已暂停', 'Paused')}</span>
      <span className="muted" data-testid="live-refresh-time">{t('上次更新', 'Updated')} {stamp}</span>
      <button type="button" className="ghost" data-testid="live-refresh-now" onClick={() => s.bump({ fresh: true })}>{t('立即刷新', 'Refresh now')}</button>
      <button type="button" className="ghost" data-testid="live-refresh-toggle" onClick={() => s.setAutoRefresh(!s.autoRefresh)}>
        {s.autoRefresh ? t('暂停', 'Pause') : t('开启', 'Resume')}
      </button>
    </div>
  );
}
