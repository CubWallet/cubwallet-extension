import React, { useEffect, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import type { PageId } from '../lib/router';
import { displayAccountName } from '../lib/account-names';
import { useAccountName } from '../lib/account-names-ctx';
import { useWallet } from '../lib/wallet-ctx';
import { useSession } from '../lib/session-ctx';

const WALLET_URL = 'https://github.com/CubWallet/cubwallet-extension/releases';

const NAV: { id: PageId; zh: string; en: string }[] = [
  { id: 'ads', zh: '交易', en: 'Trade' },
  { id: 'orders', zh: '订单', en: 'Orders' },
  { id: 'merchant', zh: '商家', en: 'Merchant' },
  { id: 'arbiter', zh: '仲裁', en: 'Arbiter' },
  { id: 'platform', zh: '平台', en: 'Platform' },
];

export function Header({ page }: { page: PageId }) {
  const t = useT();
  const { lang, setLang } = useLang();
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('bts-p2p-theme') === 'light' ? 'light' : 'dark'));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('bts-p2p-theme', theme);
  }, [theme]);
  return (
    <header className="topbar" data-testid="topbar">
      <a className="brand" href="#/">
        <img src={`${import.meta.env.BASE_URL}logo.png`} width={30} height={30} alt="" />
        <span>CubWallet <b>P2P</b></span>
      </a>
      <nav className="mainnav">
        {NAV.map((item) => (
          <a key={item.id} href={item.id === 'ads' ? '#/' : `#/${item.id}`} className={page === item.id ? 'on' : ''} data-testid={`nav-${item.id}`}>
            {t(item.zh, item.en)}
          </a>
        ))}
      </nav>
      <div className="top-right">
        <button type="button" className="lang" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} data-testid="theme-toggle">{theme === 'dark' ? t('浅色', 'Light') : t('深色', 'Dark')}</button>
        <button type="button" className="lang" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')} data-testid="lang-toggle">{lang === 'zh' ? 'EN' : '中文'}</button>
        <ConnectButton />
      </div>
    </header>
  );
}

function ConnectButton() {
  const t = useT();
  const w = useWallet();
  const session = useSession();
  const [menu, setMenu] = useState(false);
  const resolved = useAccountName(w.account?.id);
  const shown = w.account?.name?.trim() || resolved;
  if (w.status === 'detecting') return <button className="connect" disabled>{t('检测钱包…', 'Detecting…')}</button>;
  if (w.status === 'none') return <a className="connect" href={WALLET_URL} target="_blank" rel="noreferrer" data-testid="install-wallet">{t('安装小熊钱包', 'Install CubWallet')}</a>;
  if (!w.account) {
    return <button type="button" className="connect" onClick={() => void w.connect()} disabled={w.connecting} data-testid="connect">{w.connecting ? t('请在钱包中确认…', 'Confirm in wallet…') : t('连接钱包', 'Connect wallet')}</button>;
  }
  return (
    <div className="acct-wrap">
      {!session.session ? <button type="button" className="connect" data-testid="login" disabled={session.loggingIn} onClick={() => void session.login()}>{session.loggingIn ? t('请签名登录…', 'Sign to log in…') : t('登录', 'Log in')}</button> : null}
      <button type="button" className={`acct ${w.wrongNetwork ? 'warn' : ''}`} onClick={() => setMenu((open) => !open)} data-testid="account-chip">
        <span className="dot" />
        <span title={w.account.id}>{shown || displayAccountName(w.account.id)}</span>
      </button>
      {menu ? (
        <div className="acct-menu" data-testid="account-menu">
          <div className="muted small">{w.account.id}</div>
          {session.session ? <div className="muted small">{session.live ? t('实时已连接', 'Live') : t('实时未连接', 'Offline')}</div> : null}
          {session.error ? <div className="hint warn-t">{session.error}</div> : null}
          <button type="button" onClick={() => { session.logout(); w.disconnect(); setMenu(false); }} data-testid="disconnect">{t('断开（仅本页）', 'Disconnect on this page')}</button>
        </div>
      ) : null}
    </div>
  );
}
