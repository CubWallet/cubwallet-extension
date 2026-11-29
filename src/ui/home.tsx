import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { Avatar, CopyChip, Icon, IconButton, MenuRow, Tabs } from './kit';
import { ActivityList } from './history';
import { formatAmount } from '../lib/amount';
import { NETWORKS } from '../lib/networks';
import type { AccountMeta, BalanceView, WalletState } from '../lib/messages';
import type { Nav } from './nav';

export function accountTitle(a: AccountMeta) {
  return a.label || a.name;
}

export function Header({ state, nav, full }: { state: WalletState; nav: Nav; full: boolean }) {
  const t = useT();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const [drawer, setDrawer] = useState(false);
  return (
    <header className="app-header" data-testid="topbar">
      <div className="topbar">
      <div className="topbar-left">
        <button type="button" className="account-btn" data-testid="account-switcher" onClick={() => nav.go('accounts')}>
          {account ? <Avatar name={account.name} size={22} /> : null}
          <span className="account-btn-name">{account ? accountTitle(account) : t('添加账户', 'Add account')}</span>
          <Icon name="down" size={14} />
        </button>
        {account ? (
          <div className="addr-line">
            <CopyChip text={account.name} display={`${account.name} · ${account.id}`} testid="account-chip" />
            {account.watchOnly ? <span className="tag" data-testid="watch-tag">{t('观察', 'watch')}</span> : null}
          </div>
        ) : null}
      </div>
      <div className="topbar-right">
        <button type="button" className={`net-pill ${state.network}`} data-testid="network-pill" title={t('选择网络', 'Select network')} onClick={() => nav.go('networks')}>
          <span className={`net-dot ${state.network}`} />{state.network === 'mainnet' ? t('主网', 'Mainnet') : t('测试网', 'Testnet')}
        </button>
        <IconButton icon="menu" label={t('菜单', 'Menu')} testid="menu" onClick={() => setDrawer(true)} />
      </div>
      {drawer && <Drawer state={state} nav={nav} full={full} onClose={() => setDrawer(false)} />}
      </div>
      <div className="node-status small muted" data-testid="node-status"><span className={state.node ? 'dot ok' : 'dot'} />{t('节点', 'Node')}:{state.node ?? t('未连接', 'not connected')}</div>
    </header>
  );
}

function Drawer({ state, nav, full, onClose }: { state: WalletState; nav: Nav; full: boolean; onClose: () => void }) {
  const t = useT();
  const go = (r: string) => { onClose(); nav.go(r); };
  return (
    <div className="overlay drawer-overlay" onClick={onClose}>
      <aside className="drawer" data-testid="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head"><IconButton icon="back" label={t('关闭', 'Close')} onClick={onClose} testid="drawer-close" /></div>
        {!full && <MenuRow icon="expand" label={t('全屏视图', 'Expand view')} testid="menu-expand" right={<span />} onClick={async () => { await send({ type: 'openFullPage' }); window.close(); }} />}
        <div className="drawer-group">{t('管理', 'Manage')}</div>
        <MenuRow icon="contacts" label={t('联系人', 'Contacts')} testid="menu-contacts" onClick={() => go('contacts')} />
        <MenuRow icon="shield" label={t('已连接站点', 'Connected sites')} testid="menu-permissions" onClick={() => go('permissions')} />
        <MenuRow icon="network" label={t('网络', 'Networks')} testid="menu-networks" onClick={() => go('networks')} />
        <div className="drawer-group">{t('帮助与设置', 'Help and settings')}</div>
        <MenuRow icon="settings" label={t('设置', 'Settings')} testid="menu-settings" onClick={() => go('settings')} />
        <MenuRow icon="info" label={t('支持 / GitHub', 'Support / GitHub')} right={<Icon name="external" size={14} />} onClick={() => { window.open('https://github.com/xiao93/bts-wallet/issues', '_blank', 'noopener'); onClose(); }} />
        <hr />
        <MenuRow icon="lock" label={t('锁定', 'Lock')} danger testid="menu-lock" right={<span />} onClick={async () => { onClose(); nav.setState(await send({ type: 'lock' })); }} />
        <div className="drawer-foot small muted">BTS Wallet v{chrome.runtime.getManifest().version} · {state.network}</div>
      </aside>
    </div>
  );
}

export function Home({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
  const { settings } = usePrefs();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const [balances, setBalances] = useState<BalanceView[] | null>(null);
  const [tab, setTab] = useState<'assets' | 'activity'>(() => (sessionStorage.getItem('homeTab') === 'activity' ? 'activity' : 'assets'));
  const { error, run } = useAsync();
  useEffect(() => { sessionStorage.setItem('homeTab', tab); }, [tab]);
  useEffect(() => {
    setBalances(null);
    if (account) void run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id })));
  }, [account?.id, state.network]);
  const net = NETWORKS[state.network];
  if (!account) {
    return (
      <div className="home empty-home" data-testid="home-empty">
        <div className="hero-card">
          <h2>{t('还没有账户', 'No account yet')}</h2>
          <p className="muted">{t(`在 ${net.label} 上导入或创建一个 BitShares 账户。`, `Import or create a BitShares account on ${state.network}.`)}</p>
          <button className="primary big" data-testid="home-add-account" onClick={() => nav.go('add-account')}>{t('添加账户', 'Add account')}</button>
        </div>
      </div>
    );
  }
  const core = balances?.find((b) => b.asset_id === '1.3.0');
  const hideZero = settings?.preferences.hideZeroBalances ?? false;
  const shown = (balances ?? []).filter((b) => !hideZero || b.amount !== '0');
  return (
    <div className="home" data-testid="home">
      <div className="balance-block">
        <div className="balance-big" data-testid="core-balance">{balances ? formatAmount(core?.amount ?? '0', core?.precision ?? 5) : '…'} <span>{net.coreSymbol}</span></div>
        {account.watchOnly ? <div className="small muted">{t('观察账户:只能查看,不能签名', 'Watch-only: view only, cannot sign')}</div> : null}
      </div>
      <div className="action-row">
        <ActionButton icon="swap" label={t('兑换', 'Swap')} testid="act-swap" disabled={account.watchOnly} onClick={() => nav.go('swap')} />
        <ActionButton icon="send" label={t('发送', 'Send')} testid="act-send" disabled={account.watchOnly} onClick={() => nav.go('send')} />
        <ActionButton icon="receive" label={t('接收', 'Receive')} testid="act-receive" onClick={() => nav.go('receive')} />
      </div>
      <Tabs value={tab} onChange={setTab} items={[['assets', t('资产', 'Assets')], ['activity', t('活动', 'Activity')]]} testid="home-tabs" />
      {tab === 'assets' ? (
        <div className="assets">
          <ErrorBox error={error} />
          {balances === null && !error ? <div className="small muted center-text">{t('正在从节点读取余额…', 'Loading balances…')}</div> : null}
          {balances && shown.length === 0 ? <div className="empty">{t('没有余额', 'No balances')}</div> : null}
          <ul className="asset-list" data-testid="balances">
            {shown.map((b) => (
              <li key={b.asset_id}>
                <span className="asset-icon">{b.symbol.replace(/^.*\./, '').slice(0, 1)}</span>
                <span className="asset-main"><b>{b.symbol}</b><span className="small muted">{b.asset_id}</span></span>
                <span className="amt">{formatAmount(b.amount, b.precision)}</span>
              </li>
            ))}
          </ul>
          {balances && hideZero && shown.length < balances.length ? <div className="small muted center-text">{t(`已隐藏 ${balances.length - shown.length} 个零余额资产`, `${balances.length - shown.length} zero balances hidden`)}</div> : null}
        </div>
      ) : (
        <ActivityList accountId={account.id} network={state.network} />
      )}
    </div>
  );
}

function ActionButton({ icon, label, onClick, disabled, testid }: { icon: string; label: string; onClick: () => void; disabled?: boolean; testid?: string }) {
  return (
    <button type="button" className="action-btn" data-testid={testid} disabled={disabled} onClick={onClick}>
      <span className="action-icon"><Icon name={icon} /></span>
      <span>{label}</span>
    </button>
  );
}
