import React, { useCallback, useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT } from './prefs';
import { siteAccess, type Permissions, type SiteAccess } from '../lib/dapp-accounts';
import type { WalletState } from '../lib/messages';

/** Origin of the site in the active browser tab, asked from that tab's content script (no `tabs` permission). */
export async function currentSiteOrigin(): Promise<string | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id == null) return null;
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'bts-wallet:get-origin' });
    return r && typeof r.origin === 'string' ? r.origin : null;
  } catch {
    return null; // wallet page, chrome:// page, or a tab without our content script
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

const hostOf = (origin: string) => origin.replace(/^https?:\/\//, '');

/** Header line "● Connected · site" with a popover to connect / disconnect the current account. */
export function SiteChip({ state, site }: { state: WalletState; site: SiteView }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAsync();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  if (!site.origin || !account) return null;
  const on = site.access === 'connected';
  const set = (connected: boolean) => run(async () => {
    await send({ type: 'setSiteAccount', origin: site.origin!, accountId: account.id, connected });
    await site.reload();
    setOpen(false);
  });
  return (
    <>
      <button type="button" className={`site-chip ${on ? 'on' : 'off'}`} data-testid="site-chip" data-connected={on ? 'true' : 'false'} onClick={() => setOpen((v) => !v)}>
        <ConnDot on={on} testid="header-conn-dot" />
        <span className="site-chip-text">{on ? t('已连接', 'Connected') : t('未连接', 'Not connected')} · {hostOf(site.origin)}</span>
      </button>
      {open ? (
        <div className="popover site-popover" data-testid="site-popover">
          <div className="site-pop-body">
            <b className="break">{site.origin}</b>
            <p className="small muted" data-testid="site-state">
              {on
                ? t(`账户 ${account.name} 已连接此站点。切换到此站点已连接的其它账户时,网页会跟着切换。`, `${account.name} is connected to this site. Switching to another account connected to it makes the page follow.`)
                : site.access === 'other'
                  ? t(`账户 ${account.name} 没有连接此站点。网页仍然只能看到你之前授权的账户。`, `${account.name} is not connected to this site. The page still only sees the accounts you connected before.`)
                  : t('此站点尚未连接。请在网页里点击「连接钱包」。', 'This site is not connected. Use the site’s connect button.')}
            </p>
            {site.access === 'other' ? <button type="button" className="primary small-btn" data-testid="site-connect" disabled={busy} onClick={() => void set(true)}>{t(`连接 ${account.name}`, `Connect ${account.name}`)}</button> : null}
            {on ? <button type="button" className="small-btn danger" data-testid="site-disconnect" disabled={busy} onClick={() => void set(false)}>{t(`断开 ${account.name}`, `Disconnect ${account.name}`)}</button> : null}
            <ErrorBox error={error} />
          </div>
        </div>
      ) : null}
    </>
  );
}
