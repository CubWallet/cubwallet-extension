import '../lib/hardening';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { send, useAsync, ErrorBox } from './common';
import type { WalletState } from '../lib/messages';
import { Onboarding } from './onboarding';
import { PrefsProvider, useT, LanguageSelect } from './prefs';
import { SwapScreen } from './swap';
import { BrandLogo, Icon } from './kit';
import { Header, Home } from './home';
import { AccountsScreen, AddAccountScreen, RevealScreen } from './accounts';
import { SendScreen, ReceiveScreen, ContactsScreen, PermissionsScreen } from './screens';
import { AssetDetailScreen } from './asset-detail';
import { NetworksScreen } from './networks';
import { SettingsScreen, SettingsPage } from './settings';
import { HelpScreen } from './help';
import { DefiScreen } from './defi';
import { AssetIssuerScreen } from './asset-issuer';
import { HistoryScreen } from './history';
import type { Nav } from './nav';
import { installOverlayScroll } from './overlay-scroll';

/** home.html = full-page view (onboarding + expanded wallet); popup.html = toolbar popup */
const FULL = document.body.classList.contains('full');

interface Route { name: string; arg?: string }

/** routes are mirrored in location.hash (#/settings/security) so the expanded view can be reloaded / linked */
const TAB_ROUTES = new Set(['home', 'swap', 'defi', 'history']);

function parseHash(): Route[] {
  const m = /^#\/([a-z-]+)(?:\/(.+))?$/.exec(location.hash);
  if (!m || m[1] === 'home') return [{ name: 'home' }];
  const r: Route = { name: m[1] as string, arg: m[2] ? decodeURIComponent(m[2]) : undefined };
  if (TAB_ROUTES.has(r.name) && !r.arg) return [r];
  return r.name === 'settings' && r.arg ? [{ name: 'home' }, { name: 'settings' }, r] : [{ name: 'home' }, r];
}

function App() {
  const [state, setState] = useState<WalletState | null>(null);
  const refresh = useCallback(async (passive = false) => setState(await send<WalletState>({ type: 'getState', passive })), []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(true), 15_000); // reflect auto-lock (passive: does not count as activity)
    return () => clearInterval(t);
  }, [refresh]);

  // once the full-page onboarding starts, keep it on screen until the user finishes (the
  // wallet becomes "initialized" at the password step, before the account / done steps)
  const [onboarding, setOnboarding] = useState(false);
  useEffect(() => { if (FULL && state && !state.initialized) setOnboarding(true); }, [state?.initialized]);

  if (!state) return <div className="center">…</div>;
  if (onboarding || (FULL && !state.initialized)) {
    return <Onboarding network={state.network} onFinished={() => { history.replaceState(null, '', location.pathname); setOnboarding(false); void refresh(); }} />;
  }
  if (!state.initialized) return <OpenOnboarding />;
  if (FULL && location.hash === '#onboarding') history.replaceState(null, '', location.pathname);
  if (!state.unlocked) return <Unlock onDone={setState} />;
  return <Wallet state={state} setState={setState} />;
}

function Wallet({ state, setState }: { state: WalletState; setState: (s: WalletState) => void }) {
  const [stack, setStack] = useState<Route[]>(parseHash);
  const route = stack[stack.length - 1] as Route;
  useEffect(() => {
    const h = route.name === 'home' ? '' : `#/${route.name}${route.arg ? `/${encodeURIComponent(route.arg)}` : ''}`;
    if (location.hash !== h) history.replaceState(null, '', `${location.pathname}${h}`);
    window.scrollTo(0, 0);
  }, [route]);
  const nav: Nav = useMemo(() => ({
    go: (name, arg) => setStack((s) => [...s, { name, arg }]),
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
    home: () => setStack([{ name: 'home' }]),
    tab: (name) => setStack([{ name }]),
    setState,
  }), [setState]);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const isTab = TAB_ROUTES.has(route.name) && stack.length === 1;
  const needsAccount = ['send', 'receive', 'asset'].includes(route.name) && !account;
  const swapEmbedded = isTab && route.name === 'swap';
  let body: React.ReactNode;
  switch (needsAccount ? 'home' : route.name) {
    case 'accounts': body = <AccountsScreen state={state} nav={nav} />; break;
    case 'add-account': body = <AddAccountScreen state={state} nav={nav} />; break;
    case 'reveal': body = <RevealScreen state={state} nav={nav} accountId={route.arg ?? ''} />; break;
    case 'send': body = <SendScreen state={state} nav={nav} assetId={route.arg} />; break;
    case 'receive': body = <ReceiveScreen state={state} nav={nav} assetId={route.arg} />; break;
    case 'swap': body = account ? <SwapScreen state={state} nav={nav} assetId={route.arg} embedded={swapEmbedded} /> : <Home state={state} nav={nav} />; break;
    case 'asset': body = <AssetDetailScreen state={state} nav={nav} assetId={route.arg ?? ''} />; break;
    case 'contacts': body = <ContactsScreen nav={nav} />; break;
    case 'permissions': body = <PermissionsScreen nav={nav} state={state} />; break;
    case 'networks': body = <NetworksScreen state={state} onState={setState} onBack={nav.back} initialManage={route.arg === 'manage'} />; break;
    case 'settings': body = <SettingsScreen state={state} nav={nav} page={route.arg as SettingsPage | undefined} />; break;
    case 'help': body = <HelpScreen nav={nav} />; break;
    case 'defi': body = <DefiScreen state={state} nav={nav} initial={route.arg} />; break;
    case 'asset-tools': body = <AssetIssuerScreen state={state} nav={nav} assetId={route.arg} />; break;
    case 'history': body = <HistoryScreen state={state} nav={nav} />; break;
    default: body = <Home state={state} nav={nav} />;
  }
  return (
    <div className="app" data-route={route.name}>
      {FULL ? <div className="full-brand"><BrandLogo size={32} /> CubWallet</div> : null}
      <div className={`app-col${isTab ? ' has-tabs' : ''}`}>
        {isTab ? <Header state={state} nav={nav} full={FULL} /> : null}
        <div className={isTab ? 'tab-body' : undefined}>{body}</div>
        {isTab ? <TabBar current={route.name} nav={nav} /> : null}
      </div>
    </div>
  );
}

function TabBar({ current, nav }: { current: string; nav: Nav }) {
  const t = useT();
  const items: [string, string, string][] = [
    ['home', 'home', t('首页', 'Home')],
    ['swap', 'swap', t('兑换', 'Swap')],
    ['defi', 'defi', t('去中心化金融', 'DeFi')],
    ['history', 'history', t('历史记录', 'History')],
  ];
  return (
    <nav className="tabbar" data-testid="tabbar">
      {items.map(([name, icon, label]) => (
        <button type="button" key={name} className={current === name ? 'active' : ''} data-testid={'tab-' + name} onClick={() => nav.tab(name)}>
          <Icon name={icon} size={20} /><span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

/** Popup before a wallet exists: hand over to the full-page onboarding tab (MetaMask-style). */
function OpenOnboarding() {
  const t = useT();
  const [err, setErr] = useState<string | null>(null);
  const open = useCallback(() => {
    send({ type: 'openOnboarding' }).then(() => window.close(), (e) => setErr((e as Error).message));
  }, []);
  useEffect(() => { open(); }, [open]);
  return (
    <div className="page center-text" data-testid="popup-onboarding">
      <h1>{t('欢迎使用小熊钱包', 'Welcome to CubWallet')}</h1>
      <p className="muted">{t('正在浏览器标签页中打开创建 / 导入钱包页面…', 'Opening the setup page in a browser tab…')}</p>
      <ErrorBox error={err} />
      <button className="primary" onClick={open}>{t('打开创建钱包页面', 'Open setup page')}</button>
    </div>
  );
}

function Unlock({ onDone }: { onDone: (s: WalletState) => void }) {
  const t = useT();
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAsync();
  return (
    <div className="unlock-wrap">
      <div className="unlock-lang"><LanguageSelect testid="unlock-lang" /></div>
      <form className="unlock" data-testid="unlock" onSubmit={(e) => { e.preventDefault(); void run(async () => onDone(await send({ type: 'unlock', password: pw }))); }}>
        <BrandLogo size={128} className="brand-logo-unlock" />
        <h1>{t('欢迎回来', 'Welcome back')}</h1>
        <p className="muted">{t('去中心化交易,从这里开始', 'The decentralized exchange awaits')}</p>
        <input type="password" data-testid="unlock-pw" placeholder={t('输入密码', 'Enter your password')} value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        <ErrorBox error={error} />
        <button className="primary big" data-testid="unlock-submit" disabled={busy || !pw} type="submit">{busy ? t('解锁中…', 'Unlocking…') : t('解锁', 'Unlock')}</button>
        <p className="small muted">{t('忘记密码?可删除扩展后用账户名 + 密码 / 私钥重新导入。', 'Forgot it? Reinstall and re-import with account name + password or private key.')}</p>
      </form>
    </div>
  );
}

if (!FULL) installOverlayScroll();
document.title = 'CubWallet';
createRoot(document.getElementById('root')!).render(<PrefsProvider><App /></PrefsProvider>);
