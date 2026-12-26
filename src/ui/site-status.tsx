import React, { useCallback, useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { usePrefs, useT } from './prefs';
import { siteFollowNote } from './product-copy';
import { siteAccess, type Permissions, type SiteAccess } from '../lib/dapp-accounts';
import type { WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { LAST_WEB_TAB_KEY, orderedWebTabIds, type TabCandidate } from './full-site';

async function askOrigin(tabId: number): Promise<string | null> {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'bts-wallet:get-origin' });
    return r && typeof r.origin === 'string' ? r.origin : null;
  } catch {
    return null; // wallet page, chrome:// page, or a tab without our content script
  }
}

/** Origin of the site in the active browser tab, asked from that tab's content script (no `tabs` permission).
 * In the expanded view the active tab is the wallet itself. MetaMask follows the active tab of the
 * last focused normal window instead; if that is also this page, the indicator stays hidden. */
export async function currentSiteOrigin(): Promise<string | null> {
  try {
    if (document.body.classList.contains('full')) {
      const self = await chrome.tabs.getCurrent();
      let tabs: TabCandidate[] = [];
      try {
        const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
        tabs = wins.flatMap((w) => w.tabs ?? []);
      } catch {
        try { tabs = await chrome.tabs.query({ active: true }); } catch { tabs = []; }
      }
      const base = chrome.runtime.getURL('');
      let savedId: number | undefined;
      try {
        const saved = await chrome.storage.session.get(LAST_WEB_TAB_KEY);
        const id = saved[LAST_WEB_TAB_KEY];
        if (typeof id === 'number') savedId = id;
      } catch { /* session storage unavailable */ }
      for (const id of orderedWebTabIds(savedId, tabs, self?.id, base)) {
        const origin = await askOrigin(id);
        if (origin) return origin;
      }
      return null;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id == null) return null;
    return askOrigin(tab.id);
  } catch {
    return null;
  }
}

export interface SiteView {
  origin: string | null;
  perms: Permissions;
  /** is the given account granted to the current tab's site on the current network? */
  has: (accountId: string) => boolean;
  /** the active account vs. the site: connected / only other accounts connected / nothing */
  access: SiteAccess;
  reload: () => Promise<void>;
}

/** MetaMask-style "is this account connected to the site I am looking at" for the popup. */
export function useSite(state: WalletState): SiteView {
  const [origin, setOrigin] = useState<string | null>(null);
  const [perms, setPerms] = useState<Permissions>({});
  const reload = useCallback(async () => {
    setOrigin(await currentSiteOrigin());
    try { setPerms(await send<Permissions>({ type: 'listPermissions' })); } catch { /* keep last */ }
  }, []);
  useEffect(() => { void reload(); }, [reload, state.selectedAccountId, state.network, state.accounts.length]);
  const granted = (origin && perms[origin]?.[state.network]) || [];
  return {
    origin,
    perms,
    has: (id) => !!origin && granted.includes(id),
    access: siteAccess(perms, origin, state.network, state.selectedAccountId, state.accounts.map((a) => a.id)),
    reload,
  };
}

/** Small green (connected) / grey (not connected) dot. */
export function ConnDot({ on, testid, className = '' }: { on: boolean; testid?: string; className?: string }) {
  return <span className={`conn-dot ${on ? 'on' : 'off'} ${className}`} data-testid={testid} data-connected={on ? 'true' : 'false'} aria-hidden />;
}

/** Avatar with the connection dot in its corner (only when the tab's site is known). */
export function WithConnDot({ site, accountId, children }: { site: SiteView; accountId: string; children: React.ReactNode }) {
  if (!site.origin) return <>{children}</>;
  return <span className="avatar-wrap">{children}<ConnDot on={site.has(accountId)} className="corner" testid="avatar-conn-dot" /></span>;
}

/** Connect or disconnect the current account. Opened from the header avatar dot, not a second header line. */
export function SiteConnectPanel({ state, site, nav, onClose }: { state: WalletState; site: SiteView; nav: Nav; onClose: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const { busy, error, run } = useAsync();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  if (!site.origin || !account) return null;
  const on = site.access === 'connected';
  const set = (connected: boolean) => run(async () => {
    await send({ type: 'setSiteAccount', origin: site.origin!, accountId: account.id, connected });
    await site.reload();
    onClose();
  });
  const manage = () => { onClose(); nav.go('permissions', site.origin!); };
  return (
    <div className="popover site-popover" data-testid="site-popover">
      <div className="site-pop-body">
        <b className="break">{site.origin}</b>
        <p className="small muted" data-testid="site-state">
          {on
            ? siteFollowNote(account.name, lang)
            : site.access === 'other'
              ? t(`账户 ${account.name} 没有连接此站点。网页仍然只能看到你之前授权的账户。`, `${account.name} is not connected to this site. The page still only sees the accounts you connected before.`)
              : t('此站点尚未连接。请在网页里点击「连接钱包」。', 'This site is not connected. Use the site’s connect button.')}
        </p>
        <div className="row wrap site-pop-actions">
          {site.access === 'other' ? <button type="button" className="primary small-btn" data-testid="site-connect" disabled={busy} onClick={() => void set(true)}>{t('连接当前账户', 'Connect current account')}</button> : null}
          {on ? <button type="button" className="small-btn danger" data-testid="site-disconnect" disabled={busy} onClick={() => void set(false)}>{t(`断开 ${account.name}`, `Disconnect ${account.name}`)}</button> : null}
          {site.access !== 'none' ? <button type="button" className="small-btn" data-testid="site-manage" disabled={busy} onClick={manage}>{t('管理账户授权', 'Manage account access')}</button> : null}
        </div>
        <ErrorBox error={error} />
      </div>
    </div>
  );
}
