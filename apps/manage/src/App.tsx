import React, { useState } from 'react';
import { useLang, useT } from './lib/i18n';
import { networkLabel, useSession } from './lib/session';
import type { Section } from './lib/router';
import { OverviewPage } from './pages/Overview';
import { StablecoinPage } from './pages/Stablecoin';
import { PoolsPage } from './pages/Pools';
import { AssetsPage } from './pages/Assets';
import { FlashPage } from './pages/Flash';
import { PermissionsPage } from './pages/Permissions';

const NAV: { id: Section; zh: string; en: string }[] = [
  { id: 'overview', zh: '总览', en: 'Overview' },
  { id: 'stablecoin', zh: '稳定币', en: 'Stablecoins' },
  { id: 'pools', zh: '流动池', en: 'Pools' },
  { id: 'assets', zh: '资产发行', en: 'Asset issuance' },
  { id: 'flash', zh: '闪电贷', en: 'Flash loans' },
  { id: 'permissions', zh: '账户权限', en: 'Permissions' },
];

export function App() {
  const t = useT();
  const { lang, setLang } = useLang();
  const s = useSession();
  const [q, setQ] = useState('');
  const page = s.route.section === 'stablecoin' ? <StablecoinPage />
    : s.route.section === 'pools' ? <PoolsPage />
    : s.route.section === 'assets' ? <AssetsPage />
    : s.route.section === 'flash' ? <FlashPage />
    : s.route.section === 'permissions' ? <PermissionsPage />
    : <OverviewPage />;

  return (
    <div className="shell" data-testid="manage-app">
      <aside className="side" data-testid="manage-side">
        <div className="brand"><img src="./logo.png" alt="" /><b>{t('小熊钱包管理', 'CubWallet Manage')}</b></div>
        {NAV.map((item) => (
          <button key={item.id} type="button" className={`nav-btn ${s.route.section === item.id ? 'on' : ''}`} data-testid={`nav-${item.id}`} onClick={() => s.go(item.id)}>
            {t(item.zh, item.en)}
          </button>
        ))}
        <div className="side-foot">{t('页面不接触私钥。每笔交易都在扩展里确认。', 'This page never sees private keys. Every transaction is confirmed in the extension.')}</div>
      </aside>
      <div className="main">
        <header className="top">
          <form className="search" onSubmit={(e) => { e.preventDefault(); void s.setAccountQuery(q); }}>
            <input data-testid="account-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('搜索账户名或 1.2.x', 'Search account name or 1.2.x')} />
          </form>
          <div className="top-right">
            <select data-testid="network-select" value={s.network} disabled={!!s.connected} onChange={(e) => s.setNetwork(e.target.value === 'testnet' ? 'testnet' : 'mainnet')}>
              <option value="mainnet">{networkLabel('mainnet', lang !== 'en')}</option>
              <option value="testnet">{networkLabel('testnet', lang !== 'en')}</option>
            </select>
            <button type="button" data-testid="lang-toggle" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{lang === 'zh' ? 'EN' : '中文'}</button>
            {s.connected ? <span data-testid="connected-account">{s.connected.name}</span> : (
              <button type="button" className="primary" data-testid="connect-wallet" disabled={s.walletStatus !== 'ready' || s.connecting} onClick={() => void s.connect()}>
                {s.walletStatus === 'none' ? t('未安装扩展', 'Wallet not installed') : t('连接钱包', 'Connect wallet')}
              </button>
            )}
          </div>
        </header>
        <div className="content">
          {s.walletStatus === 'none' ? <div className="banner" data-testid="readonly-banner">{t('未安装小熊钱包。可以按网址中的账户只读查看，不能签名。', 'CubWallet is not installed. You can view the account in the URL, but you cannot sign.')}</div> : null}
          {s.connected && s.viewed && s.connected.id !== s.viewed.id ? <div className="banner">{t('正在查看其他账户，当前为只读。', 'Viewing another account. This page is read-only.')}</div> : null}
          {s.chainError ? <div className="banner bad">{s.chainError}</div> : null}
          {s.lookupError ? <div className="banner bad">{s.lookupError}</div> : null}
          {s.txNote ? <div className="banner ok" data-testid="tx-note">{t('交易已提交', 'Transaction submitted')} {s.txNote}</div> : null}
          {!s.viewed ? <div className="panel"><p>{t('请在上方搜索账户，或从钱包打开本页。', 'Search for an account above, or open this page from the wallet.')}</p></div> : page}
        </div>
      </div>
    </div>
  );
}
