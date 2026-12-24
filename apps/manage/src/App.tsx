import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLang, useT } from './lib/i18n';
import { useSession } from './lib/session';
import { NAV, NAV_GROUPS, persistNavGroupOpen, persistSideCollapsed, readNavGroupOpen, readSideCollapsed, type NavGroup } from './lib/nav';
import { rememberRecentAccount } from './lib/recent-accounts';
import { paletteShortcutLabel } from './lib/command-palette';
import { isExtensionManagePage } from './lib/wallet';
import { AccountAvatar, Icon } from './components/ui';
import { OverviewPage } from './pages/Overview';
import { StablecoinPage } from './pages/Stablecoin';
import { PoolsPage } from './pages/Pools';
import { AssetsPage } from './pages/Assets';
import { FlashPage } from './pages/Flash';
import { CreditPage } from './pages/Credit';
import { ProposalsPage } from './pages/Proposals';
import { GovernancePage } from './pages/Governance';
import { PermissionsPage } from './pages/Permissions';
import { ActivityPage } from './pages/Activity';
import { OrdersPage } from './pages/Orders';
import { ProposeToggle } from './components/propose';
import { ChainStatus } from './components/ChainStatus';
import { PrefsMenu } from './components/PrefsMenu';
import { CommandPalette, usePaletteHotkey } from './components/CommandPalette';
import { EmptyGuide } from './components/EmptyGuide';
import { ToastHost } from './components/ToastHost';

const INLINE_PROPOSE_SECTIONS = new Set(['pools', 'credit', 'flash', 'orders']);

export function App() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const [q, setQ] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readSideCollapsed());
  const [groups, setGroups] = useState(() => readNavGroupOpen());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const local = isExtensionManagePage();
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  usePaletteHotkey(openPalette);

  useEffect(() => {
    if (s.viewed) rememberRecentAccount({ name: s.viewed.name, id: s.viewed.id, network: s.network });
  }, [s.viewed, s.network]);

  useEffect(() => { setDrawerOpen(false); }, [s.route.section, s.route.mode, s.route.pool]);

  const page = s.route.section === 'stablecoin' ? <StablecoinPage />
    : s.route.section === 'activity' ? <ActivityPage />
    : s.route.section === 'pools' ? <PoolsPage />
    : s.route.section === 'assets' ? <AssetsPage />
    : s.route.section === 'flash' ? <FlashPage />
    : s.route.section === 'credit' ? <CreditPage />
    : s.route.section === 'proposals' ? <ProposalsPage />
    : s.route.section === 'governance' ? <GovernancePage />
    : s.route.section === 'permissions' ? <PermissionsPage />
    : s.route.section === 'orders' ? <OrdersPage />
    : <OverviewPage />;

  const toggleCollapsed = () => {
    setCollapsed((cur) => {
      persistSideCollapsed(!cur);
      return !cur;
    });
  };

  const toggleGroup = (id: NavGroup) => {
    setGroups((cur) => {
      const next = { ...cur, [id]: !cur[id] };
      persistNavGroupOpen(next);
      return next;
    });
  };

  const goNav = (id: typeof NAV[number]['id']) => {
    s.go(id);
    setDrawerOpen(false);
  };

  const nav = (group: NavGroup) => NAV.filter((item) => item.group === group).map((item) => {
    const label = t(item.zh, item.en);
    return (
      <button key={item.id} type="button" className={`nav-btn ${s.route.section === item.id ? 'on' : ''}`} data-testid={`nav-${item.id}`} title={label} onClick={() => goNav(item.id)}>
        <Icon name={item.icon} />
        <span className="nav-text">{label}</span>
      </button>
    );
  });

  const shortcut = useMemo(() => paletteShortcutLabel(), []);
  const txPage = !!s.viewed && s.route.section !== 'overview' && s.route.section !== 'proposals' && s.route.section !== 'activity';
  const pageHasInlinePropose = INLINE_PROPOSE_SECTIONS.has(s.route.section);

  return (
    <div className={`shell ${collapsed ? 'side-collapsed' : ''} ${drawerOpen ? 'drawer-open' : ''}`} data-testid="manage-app">
      {drawerOpen ? <button type="button" className="drawer-mask" data-testid="drawer-mask" aria-label={t('关闭菜单', 'Close menu')} onClick={() => setDrawerOpen(false)} /> : null}
      <aside className="side" data-testid="manage-side">
        <div className="brand-row">
          <div className="brand">
            <img src="./logo.png" alt="" />
            <b className="brand-name">{lang === 'en' ? 'CubWallet' : '小熊钱包'}</b>
            <span className="mode-badge" data-testid="mode-badge">{local ? t('本地版', 'Local') : t('官网版', 'Web')}</span>
          </div>
          <button type="button" className="icon-btn side-toggle" data-testid="side-toggle" title={collapsed ? t('展开侧栏', 'Expand sidebar') : t('收起侧栏', 'Collapse sidebar')} onClick={toggleCollapsed}>
            <Icon name={collapsed ? 'right' : 'back'} size={16} />
          </button>
        </div>
        {NAV_GROUPS.map((group) => {
          const open = collapsed || groups[group.id];
          return (
            <div key={group.id} className="nav-group" data-testid={`nav-group-${group.id}`}>
              <button type="button" className="nav-label" data-testid={`nav-group-toggle-${group.id}`} onClick={() => toggleGroup(group.id)}>
                <span>{t(group.zh, group.en)}</span>
                <Icon name={groups[group.id] ? 'down' : 'right'} size={14} />
              </button>
              {open ? nav(group.id) : null}
            </div>
          );
        })}
        <div className="side-foot">{t('页面不接触私钥。每笔交易都在扩展里确认。', 'This page never sees private keys. Every transaction is confirmed in the extension.')}</div>
      </aside>
      <div className="main">
        <header className="top">
          <button type="button" className="icon-btn menu-btn" data-testid="menu-btn" title={t('打开菜单', 'Open menu')} onClick={() => setDrawerOpen(true)}>
            <Icon name="menu" size={18} />
          </button>
          <form className="search" onSubmit={(e) => { e.preventDefault(); void s.setAccountQuery(q); }}>
            <Icon name="search" size={16} />
            <input data-testid="account-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('搜索账户名或 1.2.x', 'Search account name or 1.2.x')} />
            <button type="button" className="search-kbd" data-testid="command-palette-btn" title={t('打开快捷命令', 'Open command palette')} onClick={openPalette}>{shortcut}</button>
          </form>
          <div className="top-right">
            <ChainStatus />
            <PrefsMenu />
            {s.viewed && (!s.connected || s.connected.id !== s.viewed.id) ? (
              <span className="capsule viewed-account" data-testid="viewed-account">
                <AccountAvatar name={s.viewed.name} size={22} />
                <span>{s.viewed.name}</span>
              </span>
            ) : null}
            {s.connected ? <span className="capsule" data-testid="connected-account"><AccountAvatar name={s.connected.name} size={22} />{s.connected.name}</span> : (
              <button type="button" className={`connect ${s.walletStatus === 'detecting' ? 'connect-wait' : ''}`} data-testid="connect-wallet" disabled={s.walletStatus !== 'ready' || s.connecting} onClick={() => void s.connect()}>
                {s.walletStatus === 'detecting' ? t('检测钱包…', 'Checking wallet…') : s.walletStatus === 'none' ? t('未安装扩展', 'Wallet not installed') : t('连接钱包', 'Connect wallet')}
              </button>
            )}
          </div>
        </header>
        <div className="content">
          {s.walletStatus === 'none' ? <div className="banner" data-testid="readonly-banner">{t('未安装小熊钱包。当前为只读查看，不能签名。', 'CubWallet is not installed. This page is read-only and cannot sign.')}</div> : null}
          {s.walletStatus === 'ready' && !s.connected && s.viewed ? <div className="banner" data-testid="readonly-banner">{t('尚未连接钱包。当前为只读查看，连接后才能签名。', 'Wallet is not connected. This page is read-only until you connect.')}</div> : null}
          {s.connected && s.viewed && s.connected.id !== s.viewed.id ? <div className="banner" data-testid="readonly-banner">{t('正在查看其他账户，当前为只读。', 'Viewing another account. This page is read-only.')}</div> : null}
          {s.walletNetwork && s.walletNetwork !== s.network ? <div className="banner" data-testid="network-mismatch">{t('钱包当前网络与本页不一致。页面继续使用网址中的网络，签名已暂停。请在钱包中切换到相同网络。', 'The wallet network differs from this page. The page keeps the network in the URL and signing is paused. Switch the wallet to the same network.')}</div> : null}
          {s.chainError ? <div className="banner bad">{s.chainError}</div> : null}
          {s.lookupError ? <div className="banner bad">{s.lookupError}</div> : null}
          {!s.viewed ? <EmptyGuide onSearch={openPalette} /> : (
            <>
              {page}
              {txPage && !pageHasInlinePropose ? <ProposeToggle /> : null}
            </>
          )}
        </div>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <ToastHost />
    </div>
  );
}
