import '../lib/hardening';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { send, useAsync, ErrorBox } from './common';
import { shownError } from '../lib/amount';
import type { WalletState } from '../lib/messages';
import { Onboarding } from './onboarding';
import { PrefsProvider, useT, usePrefs, LanguageSelect } from './prefs';
import { SwapScreen } from './swap';
import { BrandLogo, HelpTip, Icon } from './kit';
import { PasswordField, cooldownErrorText, usePasswordCooldown } from './unlock-fields';
import { Header, Home } from './home';
import { AccountsScreen, AddAccountScreen, RevealScreen } from './accounts';
import { AccountAddScreen, AccountDetailScreen, AccountExportScreen, AccountManageScreen } from './account-manage';
import { SendScreen, ReceiveScreen, ContactsScreen, PermissionsScreen } from './screens';
import { AssetDetailScreen } from './asset-detail';
import { AssetSettleScreen } from './asset-settle';
import { AssetHolderScreen } from './asset-holder';
import { NetworksScreen } from './networks';
import { SettingsScreen, SettingsPage } from './settings';
import { HelpScreen } from './help';
import { DefiScreen } from './defi';
import { AssetIssuerScreen } from './asset-issuer';
import { HistoryScreen } from './history';
import type { Nav } from './nav';
import { installOverlayScroll } from './overlay-scroll';
import { POPUP_ROUTE_KEY, TAB_ROUTES, historyMark, isHistoryMark, parseHash, reduceNav, routeAfterPopupLoad, seedFullHistory, topHash, type NavAction, type Route } from './route';

/** home.html = full-page view (onboarding + expanded wallet); popup.html = toolbar popup */
const FULL = document.body.classList.contains('full');

function App() {
  const [state, setState] = useState<WalletState | null>(null);
  const [savedPopupRoute, setSavedPopupRoute] = useState<string | null | undefined>(FULL ? null : undefined);
  const refresh = useCallback(async (passive = false) => setState(await send<WalletState>({ type: 'getState', passive })), []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(true), 15_000); // reflect auto-lock (passive: does not count as activity)
    return () => clearInterval(t);
  }, [refresh]);
  useEffect(() => {
    if (FULL) return;
    let cancel = false;
    void (async () => {
      let saved: string | null = null;
      try {
        const r = await chrome.storage.session.get(POPUP_ROUTE_KEY);
        saved = typeof r[POPUP_ROUTE_KEY] === 'string' ? r[POPUP_ROUTE_KEY] : null;
      } catch { /* open on the hash alone */ }
      if (!cancel) setSavedPopupRoute(saved);
    })();
    return () => { cancel = true; };
  }, []);

  // once the full-page onboarding starts, keep it on screen until the user finishes (the
  // wallet becomes "initialized" at the password step, before the account / done steps)
  const [onboarding, setOnboarding] = useState(false);
  useEffect(() => { if (FULL && state && !state.initialized) setOnboarding(true); }, [state?.initialized]);

  if (!state || savedPopupRoute === undefined) return <div className="center">…</div>;
  if (onboarding || (FULL && !state.initialized)) {
    return <Onboarding network={state.network} onFinished={() => { history.replaceState(null, '', location.pathname); setOnboarding(false); void refresh(); }} />;
  }
  if (!state.initialized) return <OpenOnboarding />;
  if (FULL && location.hash === '#onboarding') history.replaceState(null, '', location.pathname);
  if (!state.unlocked) return <Unlock onDone={setState} />;
  return <Wallet state={state} setState={setState} savedPopupRoute={savedPopupRoute} />;
}

function Wallet({ state, setState, savedPopupRoute }: { state: WalletState; setState: (s: WalletState) => void; savedPopupRoute: string | null }) {
  const [stack, setStack] = useState<Route[]>(() => (FULL ? parseHash(location.hash) : routeAfterPopupLoad(location.hash, savedPopupRoute)));
  const route = stack[stack.length - 1] as Route;
  const stackRef = useRef(stack);
  stackRef.current = stack;

  const writeUrl = useCallback((next: Route[], index: number, op: 'push' | 'replace') => {
    const h = topHash(next);
    const url = `${location.pathname}${h}`;
    if (FULL) {
      const mark = historyMark(index, next);
      if (op === 'push') history.pushState(mark, '', url);
      else history.replaceState(mark, '', url);
    } else if (location.hash !== h) {
      history.replaceState(null, '', url);
      try { void chrome.storage.session.set({ [POPUP_ROUTE_KEY]: h }); } catch { /* popup route is best-effort */ }
    } else {
      try { void chrome.storage.session.set({ [POPUP_ROUTE_KEY]: h }); } catch { /* */ }
    }
  }, []);

  const apply = useCallback((action: NavAction) => {
    const index = FULL && isHistoryMark(history.state) ? history.state.i : 0;
    const { next, op } = reduceNav({ stack: stackRef.current, index }, action, FULL);
    if (op === 'back') {
      history.back();
      return;
    }
    if (op === 'push' || op === 'replace') writeUrl(next.stack, next.index, op === 'push' ? 'push' : 'replace');
    setStack(next.stack);
    window.scrollTo(0, 0);
  }, [writeUrl]);

  useEffect(() => {
    if (FULL) {
      const seeded = seedFullHistory(location.hash, history.state);
      for (const w of seeded.writes) {
        const url = `${location.pathname}${w.hash}`;
        const mark = historyMark(w.index, w.stack);
        if (w.op === 'push') history.pushState(mark, '', url);
        else history.replaceState(mark, '', url);
      }
      setStack(seeded.stack);
      return;
    }
    const restored = routeAfterPopupLoad(location.hash, savedPopupRoute);
    const h = topHash(restored);
    if (location.hash !== h) history.replaceState(null, '', `${location.pathname}${h}`);
    setStack(restored);
    return;
  }, [savedPopupRoute]);

  useEffect(() => {
    if (!FULL) return;
    let fromPop = false;
    const onPop = (e: PopStateEvent) => {
      fromPop = true;
      // hashchange often follows popstate in the same turn; don't also adopt the hash.
      // If this browser does not emit hashchange, drop the flag on the next task.
      window.setTimeout(() => { fromPop = false; }, 0);
      const mark = isHistoryMark(e.state) ? e.state : null;
      setStack(mark ? mark.stack : parseHash(location.hash));
      window.scrollTo(0, 0);
    };
    const onHash = () => {
      if (fromPop) { fromPop = false; return; }
      apply({ type: 'hash', hash: location.hash });
    };
    const onMsg = (msg: unknown) => {
      if (!msg || typeof msg !== 'object') return;
      const m = msg as { type?: string; hash?: string; refresh?: boolean };
      if (m.type !== 'cw:navigate' || typeof m.hash !== 'string') return;
      const go = () => apply({ type: 'hash', hash: m.hash! });
      if (m.refresh) {
        void send<WalletState>({ type: 'getState' }).then((s) => { setState(s); go(); }, () => go());
        return;
      }
      go();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onHash);
    chrome.runtime.onMessage.addListener(onMsg);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onHash);
      chrome.runtime.onMessage.removeListener(onMsg);
    };
  }, [apply]);

  const nav: Nav = useMemo(() => ({
    go: (name, arg) => apply({ type: 'go', name, ...(arg !== undefined ? { arg } : {}) }),
    back: () => apply({ type: 'back' }),
    home: () => apply({ type: 'home' }),
    tab: (name, arg) => apply({ type: 'tab', name, ...(arg !== undefined ? { arg } : {}) }),
    setState,
  }), [apply, setState]);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const isTab = TAB_ROUTES.has(route.name) && stack.length === 1;
  const needsAccount = ['send', 'receive', 'asset'].includes(route.name) && !account;
  const swapEmbedded = isTab && route.name === 'swap';
  let body: React.ReactNode;
  switch (needsAccount ? 'home' : route.name) {
    case 'accounts': body = <AccountsScreen state={state} nav={nav} />; break;
    case 'account-manage': body = <AccountManageScreen state={state} nav={nav} />; break;
    case 'account-detail': body = <AccountDetailScreen state={state} nav={nav} accountId={route.arg ?? ''} />; break;
    case 'account-export': body = <AccountExportScreen state={state} nav={nav} arg={route.arg ?? ''} />; break;
    case 'account-add': body = <AccountAddScreen nav={nav} />; break;
    case 'add-account': body = <AddAccountScreen state={state} nav={nav} initial={route.arg} />; break;
    case 'reveal': body = <RevealScreen state={state} nav={nav} accountId={route.arg ?? ''} />; break;
    case 'send': body = <SendScreen state={state} nav={nav} assetId={route.arg} />; break;
    case 'receive': body = <ReceiveScreen state={state} nav={nav} assetId={route.arg} />; break;
    case 'swap': body = account ? <SwapScreen state={state} nav={nav} assetId={route.arg} embedded={swapEmbedded} /> : <Home state={state} nav={nav} />; break;
    case 'asset': body = <AssetDetailScreen state={state} nav={nav} assetId={route.arg ?? ''} />; break;
    case 'asset-settle': body = <AssetSettleScreen state={state} nav={nav} assetId={route.arg ?? ''} />; break;
    case 'asset-burn': body = <AssetHolderScreen state={state} nav={nav} assetId={route.arg ?? ''} kind="burn" />; break;
    case 'asset-blackhole': body = <AssetHolderScreen state={state} nav={nav} assetId={route.arg ?? ''} kind="blackhole" />; break;
    case 'contacts': body = <ContactsScreen nav={nav} />; break;
    case 'permissions': body = <PermissionsScreen nav={nav} state={state} focusOrigin={route.arg} />; break;
    case 'networks': body = <NetworksScreen state={state} onState={setState} onBack={nav.back} initialManage={route.arg === 'manage'} />; break;
    case 'settings': body = <SettingsScreen state={state} nav={nav} page={route.arg as SettingsPage | undefined} />; break;
    case 'help': body = <HelpScreen nav={nav} />; break;
    case 'defi': body = <DefiScreen state={state} nav={nav} initial={route.arg} />; break;
    case 'asset-tools': body = <AssetIssuerScreen state={state} nav={nav} assetId={route.arg} />; break;
    case 'history': body = <HistoryScreen state={state} nav={nav} focusId={route.arg} />; break;
    default: body = <Home state={state} nav={nav} />;
  }
  const column = (
    <div className={`app-col${isTab ? ' has-tabs' : ''}`}>
      {!FULL && isTab ? <Header state={state} nav={nav} full={false} /> : null}
      <div className={isTab ? 'tab-body' : (FULL ? 'screen-scroll' : undefined)}>{body}</div>
      {isTab ? <TabBar current={route.name} nav={nav} /> : null}
    </div>
  );
  return (
    <div className="app" data-route={route.name}>
      {FULL ? (
        <>
          <div className="full-top">
            <div className="full-top-inner">
              <div className="full-brand"><BrandLogo size={32} /> CubWallet</div>
              <Header state={state} nav={nav} full />
            </div>
          </div>
          <div className="full-stage">{column}</div>
        </>
      ) : column}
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
    send({ type: 'openOnboarding' }).then(() => window.close(), (e) => setErr(shownError(e, t)));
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
  const { lang } = usePrefs();
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAsync();
  const cooldown = usePasswordCooldown(error);
  const shownError = cooldownErrorText(error, cooldown, lang);
  return (
    <div className="unlock-wrap">
      <div className="unlock-lang"><LanguageSelect testid="unlock-lang" /></div>
      <form className="unlock" data-testid="unlock" onSubmit={(e) => { e.preventDefault(); if (cooldown > 0) return; void run(async () => onDone(await send({ type: 'unlock', password: pw }))); }}>
        <BrandLogo size={128} className="brand-logo-unlock" />
        <h1>{t('欢迎回来', 'Welcome back')}</h1>
        <PasswordField testid="unlock-pw" placeholder={t('输入密码', 'Enter your password')} value={pw} onChange={setPw} autoFocus />
        <ErrorBox error={shownError} />
        <button className="primary big" data-testid="unlock-submit" disabled={busy || !pw || cooldown > 0} type="submit">{busy ? t('解锁中…', 'Unlocking…') : t('解锁', 'Unlock')}</button>
        <p className="small muted page-title-row">{t('忘记密码', 'Forgot password')}<HelpTip text={t('可删除扩展后用账户名 + 密码 / 私钥重新导入。', 'Reinstall and re-import with account name + password or private key.')} /></p>
      </form>
    </div>
  );
}

if (!FULL) installOverlayScroll();
document.title = 'CubWallet';
createRoot(document.getElementById('root')!).render(<PrefsProvider><App /></PrefsProvider>);
