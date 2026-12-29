import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, useTxSettled, ErrorBox } from './common';
import { useWhitelist } from './whitelist-store';
import { useT, usePrefs } from './prefs';
import { AssetIcon, Avatar, ColumnLayer, CopyChip, Icon, IconButton, MenuRow, Tabs, VerifiedBadge } from './kit';
import { formatAmount } from '../lib/amount';
import { tokenRowsExcludingLp, type HomeDefiView } from '../lib/home-defi';
import { isVestingDust } from '../lib/vesting';
import { formatFiatFixed, isFiatCurrency } from '../lib/prices';
import { NETWORKS, networkTitle } from '../lib/networks';
import type { BalanceView, HomeAlerts, WalletState } from '../lib/messages';
import type { RatioLevel } from '../lib/smartcoin';
import type { Nav } from './nav';
import { SiteConnectPanel, WithConnDot, useSite } from './site-status';
import { openTrade, tradeAvailable } from '../lib/trade-link';
import { openManage } from '../lib/manage-link';
import { openToolSite } from '../lib/tool-link';
import { activityEventLine, type ActivityEvent } from '../lib/activity-alerts';
import { connectedSiteLine, disconnectedSiteLine, headerAccountLayout, headerPrimaryName, watchOnlyNote } from './product-copy';
import { HomeDefiPanel } from './home-defi';
import { readHomeBalances, readHomeDefi, writeHomeBalances, writeHomeDefi } from './home-cache';
import { splitSmallHomeAssets } from '../lib/home-assets';
import { nodeHealth } from '../lib/node-status';
import type { NodeProbe } from '../lib/chain';

export function Header({ state, nav, full }: { state: WalletState; nav: Nav; full: boolean }) {
  const t = useT();
  const { lang } = usePrefs();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const [drawer, setDrawer] = useState(false);
  const [siteOpen, setSiteOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const site = useSite(state);
  const [nodeProbe, setNodeProbe] = useState<NodeProbe | null>(null);
  const layout = headerAccountLayout(account);
  const connected = !!(account && site.origin && site.has(account.id));
  const connLabel = site.origin ? (connected ? connectedSiteLine(site.origin, lang) : disconnectedSiteLine(site.origin, lang)) : '';
  useEffect(() => { setSiteOpen(false); }, [account?.id, site.origin, state.network]);
  useEffect(() => {
    const url = state.node;
    if (!url) { setNodeProbe(null); return; }
    let stop = false;
    const probe = () => {
      void send<NodeProbe>({ type: 'testNode', network: state.network, url }).then(
        (r) => { if (!stop) setNodeProbe(r); },
        () => { if (!stop) setNodeProbe({ url, ok: false, error: 'unreachable' }); },
      );
    };
    probe();
    const timer = window.setInterval(probe, 15_000);
    return () => { stop = true; window.clearInterval(timer); };
  }, [state.node, state.network]);
  useEffect(() => {
    if (!siteOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) setSiteOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [siteOpen]);
  return (
    <header className="app-header" data-testid="topbar" ref={headerRef}>
      <div className="topbar">
      <div className="topbar-left">
        <div className="account-line" data-testid="account-header" data-layout={layout}>
          {account && site.origin ? (
            <button type="button" className="avatar-hit" data-testid="header-conn" data-connected={connected ? 'true' : 'false'} aria-expanded={siteOpen} aria-label={connLabel} title={connLabel} onClick={() => setSiteOpen((v) => !v)}>
              <WithConnDot site={site} accountId={account.id}><Avatar name={account.name} size={22} /></WithConnDot>
            </button>
          ) : account ? <Avatar name={account.name} size={22} /> : null}
          <button type="button" className="account-btn" data-testid="account-switcher" title={account ? headerPrimaryName(account) : undefined} onClick={() => nav.go('accounts')}>
            <span className="account-btn-name">{account ? headerPrimaryName(account) : t('添加账户', 'Add account')}</span>
            <Icon name="down" size={14} />
          </button>
          {account && layout === 'name' ? (
            <>
              <CopyChip text={account.name} iconOnly testid="account-chip" />
              {account.watchOnly ? <span className="tag" data-testid="watch-tag">{t('观察', 'watch')}</span> : null}
            </>
          ) : null}
        </div>
        {account && layout === 'nickname' ? (
          <div className="addr-line" data-testid="account-subline">
            <CopyChip text={account.name} display={account.name} testid="account-chip" />
            {account.watchOnly ? <span className="tag" data-testid="watch-tag">{t('观察', 'watch')}</span> : null}
          </div>
        ) : null}
      </div>
      <div className="topbar-right">
        <button type="button" className={`net-pill ${state.network}`} data-testid="network-pill" data-node={state.node ?? ''} data-health={nodeHealth(!!state.node, nodeProbe)} title={t('选择网络', 'Select network')} onClick={() => nav.go('networks')}>
          <span className={`net-dot ${nodeHealth(!!state.node, nodeProbe)}`} data-testid="node-health" />{state.network === 'mainnet' ? t('主网', 'Mainnet') : t('测试网', 'Testnet')}
        </button>
        {tradeAvailable(state.network) ? <IconButton icon="candles" label={t('CubWallet Trade 交易站', 'CubWallet Trade')} testid="trade-open" onClick={() => openTrade()} /> : null}
        <IconButton icon="wrench" label={t('BitShares 工具', 'BitShares Tools')} testid="tool-open" onClick={() => openToolSite()} />
        <IconButton icon="menu" label={t('菜单', 'Menu')} testid="menu" onClick={() => setDrawer(true)} />
      </div>
      {drawer && <Drawer state={state} nav={nav} full={full} onClose={() => setDrawer(false)} />}
      </div>
      {siteOpen && account && site.origin ? <SiteConnectPanel state={state} site={site} nav={nav} onClose={() => setSiteOpen(false)} /> : null}
    </header>
  );
}

function Drawer({ state, nav, full, onClose }: { state: WalletState; nav: Nav; full: boolean; onClose: () => void }) {
  const t = useT();
  const go = (r: string) => { onClose(); nav.go(r); };
  return (
    <ColumnLayer>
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
        <MenuRow icon="info" label={t('帮助 / 入门说明', 'Help / getting started')} testid="menu-help" onClick={() => go('help')} />
        <MenuRow icon="external" label={t('支持 / GitHub', 'Support / GitHub')} testid="menu-support" right={<Icon name="external" size={14} />} onClick={() => { window.open('https://github.com/CubWallet/cubwallet-extension/issues', '_blank', 'noopener'); onClose(); }} />
        <hr />
        <MenuRow icon="lock" label={t('锁定', 'Lock')} danger testid="menu-lock" right={<span />} onClick={async () => { onClose(); nav.setState(await send({ type: 'lock' })); }} />
        <div className="drawer-foot small muted">CubWallet v{chrome.runtime.getManifest().version} · {state.network}</div>
      </aside>
    </div>
    </ColumnLayer>
  );
}

export function Home({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
  const { settings, lang } = usePrefs();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const accountIdRef = useRef(account?.id);
  accountIdRef.current = account?.id;
  const currency = settings?.preferences.currency ?? 'CNY';
  const [balances, setBalances] = useState<BalanceView[] | null>(() => (account ? readHomeBalances(state.network, account.id) : null));
  const [balanceFailed, setBalanceFailed] = useState(false);
  const [balanceStale, setBalanceStale] = useState(false);
  const [showSmall, setShowSmall] = useState(false);
  const [alerts, setAlerts] = useState<HomeAlerts | null>(null);
  const [assetTab, setAssetTab] = useState<'tokens' | 'defi'>('tokens');
  const [defi, setDefi] = useState<HomeDefiView | null>(() => (account ? readHomeDefi(state.network, account.id) : null));
  const [defiLoading, setDefiLoading] = useState(false);
  const [defiError, setDefiError] = useState<unknown>(null);
  const whitelist = useWhitelist(state.network); // logos + verified badge for the asset list
  const wlIds = new Set((whitelist?.assets ?? []).map((a) => a.id));
  const [prices, setPrices] = useState<{ assets: Record<string, { bts: number | null; CNY: number | null; USD: number | null; EUR: number | null }> } | null>(null);
  const { error, run } = useAsync();
  const applyBalances = (id: string, rows: BalanceView[]) => {
    if (accountIdRef.current !== id) return;
    writeHomeBalances(state.network, id, rows);
    setBalances(rows);
    setBalanceFailed(false);
    setBalanceStale(false);
  };
  const loadBalances = (id: string) => run(async () => {
    try {
      applyBalances(id, await send({ type: 'getBalances', accountId: id }));
    } catch (e) {
      if (accountIdRef.current === id) {
        if (readHomeBalances(state.network, id)) setBalanceStale(true);
        else setBalanceFailed(true);
      }
      throw e;
    }
  });
  useEffect(() => {
    const cached = account ? readHomeBalances(state.network, account.id) : null;
    setBalances(cached);
    setBalanceFailed(false);
    setBalanceStale(false);
    setShowSmall(false);
    setPrices(null);
    if (account) void loadBalances(account.id);
    if (!account) return;
    let stop = false;
    const apply = (v: HomeAlerts | undefined) => { if (!stop && v) setAlerts(v); };
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      void chrome.storage.local.get('homeAlertsCache').then((r) => {
        const c = r.homeAlertsCache as { network?: string; view?: HomeAlerts } | undefined;
        if (c?.network === state.network) apply(c.view);
      });
      const onStore = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
        if (area === 'local' && changes.homeAlertsCache) {
          const c = changes.homeAlertsCache.newValue as { network?: string; view?: HomeAlerts } | undefined;
          if (c?.network === state.network) apply(c.view);
        }
      };
      chrome.storage.onChanged.addListener(onStore);
      void send<HomeAlerts>({ type: 'getHomeAlerts' }).then(apply, () => {});
      return () => { stop = true; chrome.storage.onChanged.removeListener(onStore); };
    }
    void send<HomeAlerts>({ type: 'getHomeAlerts' }).then(apply, () => {});
    return () => { stop = true; };
  }, [account?.id, state.network]);
  useEffect(() => {
    const cached = account ? readHomeDefi(state.network, account.id) : null;
    setDefi(cached);
    setDefiError(null);
    if (!account) { setDefiLoading(false); return; }
    let stop = false;
    if (!cached) setDefiLoading(true);
    void send<HomeDefiView>({ type: 'getHomeDefi', accountId: account.id }).then(
      (v) => { if (!stop) { writeHomeDefi(state.network, account.id, v); setDefi(v); setDefiError(null); setDefiLoading(false); } },
      (e) => { if (!stop) { setDefiError(e); setDefiLoading(false); } },
    );
    return () => { stop = true; };
  }, [account?.id, state.network]);
  // refresh after any wallet transaction is included (swap, order, transfer…), and when the popup regains focus
  const refresh = () => {
    if (!account) return;
    const id = account.id;
    void send<BalanceView[]>({ type: 'getBalances', accountId: id }).then(
      (rows) => applyBalances(id, rows),
      () => { if (accountIdRef.current === id && readHomeBalances(state.network, id)) setBalanceStale(true); },
    );
  };
  const refreshDefi = () => {
    if (!account) return;
    const id = account.id;
    void send<HomeDefiView>({ type: 'getHomeDefi', accountId: id }).then(
      (v) => { if (accountIdRef.current !== id) return; writeHomeDefi(state.network, id, v); setDefi(v); setDefiError(null); setDefiLoading(false); },
      (e) => { if (accountIdRef.current !== id) return; setDefiError(e); setDefiLoading(false); },
    );
  };
  useTxSettled(() => { refresh(); refreshDefi(); setTimeout(() => { refresh(); refreshDefi(); }, 3000); });
  useEffect(() => {
    let timer: number | null = null;
    const stop = () => { if (timer != null) { window.clearInterval(timer); timer = null; } };
    const start = () => {
      if (timer != null) return;
      timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') refresh();
      }, 12_000);
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') { refresh(); refreshDefi(); start(); }
      else stop();
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVis);
    return () => { stop(); document.removeEventListener('visibilitychange', onVis); };
  }, [account?.id]);
  useEffect(() => {
    const ids = new Set<string>();
    for (const b of balances ?? []) ids.add(b.asset_id);
    for (const p of defi?.pools ?? []) { ids.add(p.assetA.id); ids.add(p.assetB.id); }
    for (const o of defi?.offers ?? []) ids.add(o.assetId);
    for (const d of [...(defi?.borrows ?? []), ...(defi?.lends ?? [])]) { ids.add(d.debtAsset); ids.add(d.collateralAsset); }
    for (const c of defi?.calls ?? []) { ids.add(c.debtAsset.id); ids.add(c.backingAsset.id); }
    if (!ids.size) return;
    if (currency === 'none') { setPrices(null); return; }
    void send<{ assets: Record<string, { bts: number | null; CNY: number | null; USD: number | null; EUR: number | null }> }>({ type: 'getPrices', assetIds: [...ids] }).then(setPrices, () => setPrices(null));
  }, [balances, defi, currency, state.network]);
  const [showAllCalls, setShowAllCalls] = useState(false);
  const net = NETWORKS[state.network];
  if (!account) {
    return (
      <div className="home empty-home" data-testid="home-empty">
        <div className="hero-card">
          <h2>{t('还没有账户', 'No account yet')}</h2>
          <p className="muted">{t(`在 ${networkTitle(state.network, 'zh')} 上导入或创建一个 BitShares 账户。`, `Import or create a BitShares account on ${networkTitle(state.network, 'en')}.`)}</p>
          <button className="primary big" data-testid="home-add-account" onClick={() => nav.go('add-account')}>{t('添加账户', 'Add account')}</button>
        </div>
      </div>
    );
  }
  const core = balances?.find((b) => b.asset_id === '1.3.0');
  const hideZero = settings?.preferences.hideZeroBalances ?? false;
  const tokenBalances = tokenRowsExcludingLp(balances ?? [], defi?.lpShareAssetIds ?? []);
  const visible = tokenBalances.filter((b) => !hideZero || b.amount !== '0');
  const { main, small } = splitSmallHomeAssets(visible, prices?.assets ?? null);
  const shown = showSmall ? [...main, ...small] : main;
  const fiatOf = (b: BalanceView): string | null => {
    if (currency === 'none') return null;
    const unit = prices?.assets[b.asset_id];
    const amt = Number(b.amount) / 10 ** b.precision;
    if (!Number.isFinite(amt)) return null;
    if (currency === 'BTS') {
      if (b.asset_id === '1.3.0' || unit?.bts == null) return null;
      return `≈ ${formatAmount(Math.round(amt * unit.bts * 1e5).toString(), 5)} BTS`;
    }
    if (!isFiatCurrency(currency)) return null;
    const per = unit?.[currency];
    if (per == null) return null;
    return formatFiatFixed(amt * per, currency);
  };
  const totalFiat = (() => {
    if (!isFiatCurrency(currency) || !balances || !prices) return null;
    let sum = 0;
    let any = false;
    for (const b of balances) {
      const per = prices.assets[b.asset_id]?.[currency];
      const amt = Number(b.amount) / 10 ** b.precision;
      if (per != null && Number.isFinite(amt)) { sum += amt * per; any = true; }
    }
    return any ? formatFiatFixed(sum, currency) : null;
  })();
  return (
    <div className="home" data-testid="home">
      <div className="balance-block">
        <div className="balance-big" data-testid="core-balance">{balances ? formatAmount(core?.amount ?? '0', core?.precision ?? 5) : (balanceFailed || error ? t('读取失败', 'Could not load') : '…')} <span>{net.coreSymbol}</span></div>
        {balanceFailed || (!balances && error) ? (
          <button type="button" className="small-btn" data-testid="balance-retry" onClick={() => { setBalanceFailed(false); void loadBalances(account.id); }}>{t('重试', 'Retry')}</button>
        ) : null}
        {balanceStale && balances ? (
          <button type="button" className="link small" data-testid="balance-stale" onClick={() => { setBalanceStale(false); void loadBalances(account.id); }}>{t('数据可能已过期 · 重试', 'Data may be stale · Retry')}</button>
        ) : null}
        {totalFiat ? <div className="fiat-total" data-testid="fiat-total">{totalFiat}</div> : null}
        {account.watchOnly ? <div className="small muted" data-testid="watch-only-note">{watchOnlyNote(lang)}</div> : null}
      </div>
      <div className="action-row">
        <ActionButton icon="swap" label={t('兑换', 'Swap')} testid="act-swap" disabled={account.watchOnly} onClick={() => nav.tab('swap')} />
        <ActionButton icon="send" label={t('发送', 'Send')} testid="act-send" disabled={account.watchOnly} onClick={() => nav.go('send')} />
        <ActionButton icon="receive" label={t('接收', 'Receive')} testid="act-receive" onClick={() => nav.go('receive')} />
        <ActionButton icon="external" label={t('管理', 'Manage')} testid="act-manage" onClick={() => openManage({ account: account.name, network: state.network, section: 'overview' })} />
      </div>
      {alerts?.proposalAlerts && !account.watchOnly && alerts.proposals.some((p) => p.accountId === account.id) ? (
        <button type="button" className="home-alert" data-testid="proposal-banner" onClick={() => nav.go('defi', 'proposals')}>
          <b>{t(`${alerts.proposals.filter((p) => p.accountId === account.id).length} 笔提案待批准`, `${alerts.proposals.filter((p) => p.accountId === account.id).length} proposals need your approval`)}</b>
          <span className="small">{t('打开提案 / 多签', 'Open proposals')}</span>
        </button>
      ) : null}
      <VestingHint accountId={account.id} onOpen={() => nav.go('defi', 'vesting')} />
      {alerts?.callOrderAlerts && alerts.positions.some((p) => p.accountId === account.id) ? (
        <HomeCalls positions={alerts.positions.filter((p) => p.accountId === account.id)} expanded={showAllCalls} onExpand={() => setShowAllCalls(true)} onOpen={() => nav.go('defi', 'smartcoin')} />
      ) : null}
      <HomeActivity items={(alerts?.activity ?? []).filter((e) => e.accountId === account.id)} onOpen={(e) => openActivity(nav, e)} onHistory={() => nav.tab('history')} />
      <Tabs value={assetTab} onChange={setAssetTab} testid="home-asset-tabs" items={[['tokens', t('代币', 'Tokens')], ['defi', t('去中心化金融', 'DeFi')]]} />
      <div className="assets">
        {assetTab === 'defi' ? (
          <HomeDefiPanel
            view={defi}
            loading={defiLoading}
            error={defiError}
            currency={currency}
            prices={prices?.assets ?? null}
            onRetry={() => { setDefiError(null); setDefiLoading(true); refreshDefi(); }}
            onPool={(id) => openManage({ account: account.name, network: state.network, section: 'pools', pool: id })}
            onCredit={() => nav.go('defi', 'credit')}
            onSmartcoin={() => openManage({ account: account.name, network: state.network, section: 'stablecoin' })}
            onCreatePool={() => openManage({ account: account.name, network: state.network, section: 'pools', mode: 'create' })}
          />
        ) : (
          <>
            <ErrorBox error={error} />
            {balances === null && !error && !balanceFailed ? <div className="small muted center-text">{t('正在从节点读取余额…', 'Loading balances…')}</div> : null}
            {balances && shown.length === 0 && small.length === 0 ? <div className="empty">{t('没有余额', 'No balances')}</div> : null}
            <ul className="asset-list" data-testid="balances">
              {shown.map((b) => (
                <li key={b.asset_id}>
                  <button type="button" className="asset-row" data-testid="asset-row" data-asset={b.asset_id} onClick={() => nav.go('asset', b.asset_id)}>
                    <AssetIcon symbol={b.symbol} id={b.asset_id} size={28} />
                    <span className="asset-main"><span className="asset-sym-line"><b>{b.symbol}</b>{wlIds.has(b.asset_id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span></span>
                    <span className="amt">{formatAmount(b.amount, b.precision)}{fiatOf(b) ? <span className="fiat-value" data-testid="fiat-value">{fiatOf(b)}</span> : null}</span>
                  </button>
                </li>
              ))}
            </ul>
            {small.length ? (
              <button type="button" className="small-btn dust-toggle" data-testid="toggle-small-assets" onClick={() => setShowSmall((v) => !v)}>
                {showSmall ? t('收起小额资产', 'Hide small balances') : t(`显示小额资产 (${small.length})`, `Show small balances (${small.length})`)}
              </button>
            ) : null}
            {balances && hideZero && visible.length < tokenBalances.length ? <div className="small muted center-text">{t(`已隐藏 ${tokenBalances.length - visible.length} 个零余额资产`, `${tokenBalances.length - visible.length} zero balances hidden`)}</div> : null}
          </>
        )}
      </div>
    </div>
  );
}

const RISK_RANK: Record<RatioLevel, number> = { danger: 0, near: 1, nofeed: 2, ok: 3 };

function openActivity(nav: Nav, e: ActivityEvent) {
  if (e.kind === 'fill' && e.orderId && !e.full) nav.tab('defi', `orders/${e.orderId}`);
  else nav.tab('history', e.opId);
}

function HomeActivity({ items, onOpen, onHistory }: { items: ActivityEvent[]; onOpen: (e: ActivityEvent) => void; onHistory: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  if (!items.length) return null;
  const shown = items.slice(0, 6);
  return (
    <div className="defi-section home-activity" data-testid="home-activity">
      <div className="section-head"><h3 className="defi-sub">{t('最近到账和成交', 'Recent transfers and fills')}</h3></div>
      {shown.map((e) => (
        <button type="button" key={`${e.accountId}:${e.opId}`} className="home-alert" data-testid="home-activity-item" data-kind={e.kind} onClick={() => onOpen(e)}>
          <b>{activityEventLine(e, lang === 'en')}</b>
        </button>
      ))}
      <button type="button" className="small-btn" data-testid="home-activity-history" onClick={onHistory}>{t('在历史记录中查看', 'View in history')}</button>
    </div>
  );
}

function HomeCalls({ positions, expanded, onExpand, onOpen }: { positions: HomeAlerts['positions']; expanded: boolean; onExpand: () => void; onOpen: () => void }) {
  const t = useT();
  const sorted = [...positions].sort((a, b) => RISK_RANK[a.level] - RISK_RANK[b.level] || Number(a.crX1000 ?? '999999') - Number(b.crX1000 ?? '999999'));
  const shown = expanded ? sorted : sorted.slice(0, 3);
  return (
    <div className="defi-section" data-testid="home-call-orders">
      {shown.map((p) => (
        <button type="button" key={p.id} className={`position-card level-${p.level}`} data-testid="home-call-order" onClick={onOpen}>
          <b>{p.debtAsset.symbol}</b>
          <span className={`ratio ${p.level}`} data-testid="home-call-ratio">
            {p.level === 'nofeed' ? t('无喂价', 'No feed') : `${t('抵押率', 'Ratio')} ${p.crText} · MCR ${(p.mcr / 10).toFixed(1)}%`}
          </span>
          <span className="small muted">{p.level === 'nofeed' ? t('没有有效喂价,无法判断爆仓价。', 'No price feed, so the liquidation price is unknown.') : `${t('爆仓价', 'Liquidation')} ${p.callPriceText}`}</span>
        </button>
      ))}
      {!expanded && sorted.length > 3 ? (
        <button type="button" className="small-btn" data-testid="home-calls-more" onClick={onExpand}>{t(`查看全部 ${sorted.length} 个`, `Show all ${sorted.length}`)}</button>
      ) : null}
    </div>
  );
}

function VestingHint({ accountId, onOpen }: { accountId: string; onOpen: () => void }) {
  const t = useT();
  const [n, setN] = useState(0);
  useEffect(() => {
    let stop = false;
    void send<{ rows: { withdrawable: string; precision: number; assetId: string }[]; withdrawFee: string | null }>({ type: 'getVestingBalances', accountId }).then((v) => {
      if (stop) return;
      const fee = v.withdrawFee != null ? BigInt(v.withdrawFee) : null;
      setN(v.rows.filter((r) => {
        try { return !isVestingDust(BigInt(r.withdrawable), r.precision, r.assetId === '1.3.0' ? fee : null); } catch { return false; }
      }).length);
    }, () => { if (!stop) setN(0); });
    return () => { stop = true; };
  }, [accountId]);
  if (!n) return null;
  return (
    <button type="button" className="home-alert" data-testid="vesting-banner" onClick={onOpen}>
      <b>{t(`${n} 笔锁仓余额现在可以提取`, `${n} vesting balance${n > 1 ? 's' : ''} can be withdrawn now`)}</b>
      <span className="small">{t('打开锁仓余额', 'Open vesting balances')}</span>
    </button>
  );
}

function ActionButton({ icon, label, onClick, disabled, testid }: { icon: string; label: string; onClick: () => void; disabled?: boolean; testid?: string }) {
  return (
    <button type="button" className="action-btn" data-testid={testid} disabled={disabled} onClick={onClick}>
      <span className="action-icon"><Icon name={icon} size={20} /></span>
      <span>{label}</span>
    </button>
  );
}
