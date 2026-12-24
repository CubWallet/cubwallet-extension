import React, { useState } from 'react';
import { useLang, useT } from './lib/i18n';
import { networkLabel, useSession } from './lib/session';
import type { Section } from './lib/router';
import { Icon } from './components/ui';
import { OverviewPage } from './pages/Overview';
import { StablecoinPage } from './pages/Stablecoin';
import { PoolsPage } from './pages/Pools';
import { AssetsPage } from './pages/Assets';
import { FlashPage } from './pages/Flash';
import { CreditPage } from './pages/Credit';
import { HtlcPage } from './pages/Htlc';
import { ProposalsPage } from './pages/Proposals';
import { GovernancePage } from './pages/Governance';
import { VestingPage } from './pages/Vesting';
import { PermissionsPage } from './pages/Permissions';
import { WithdrawPage } from './pages/Withdraw';
import { ActivityPage } from './pages/Activity';
import { OrdersPage } from './pages/Orders';
import { BatchTransferPage } from './pages/BatchTransfer';
import { CustomStoragePage } from './pages/CustomStorage';
import { TxBuilderPage } from './pages/TxBuilder';
import { ProposeBar } from './components/propose';

const NAV: { id: Section; zh: string; en: string; icon: string; group: 'portfolio' | 'manage' }[] = [
  { id: 'overview', zh: '总览', en: 'Overview', icon: 'home', group: 'portfolio' },
  { id: 'activity', zh: '交易记录', en: 'Activity', icon: 'history', group: 'portfolio' },
  { id: 'stablecoin', zh: '智能币', en: 'Smartcoins', icon: 'shield', group: 'manage' },
  { id: 'pools', zh: '流动池', en: 'Pools', icon: 'swap', group: 'manage' },
  { id: 'assets', zh: '资产发行', en: 'Asset issuance', icon: 'coins', group: 'manage' },
  { id: 'flash', zh: '闪电贷', en: 'Flash loans', icon: 'loop', group: 'manage' },
  { id: 'credit', zh: '借贷', en: 'Credit', icon: 'handshake', group: 'manage' },
  { id: 'htlc', zh: '哈希时间锁', en: 'Hash time lock', icon: 'hourglass', group: 'manage' },
  { id: 'proposals', zh: '提案 / 多签', en: 'Proposals', icon: 'contacts', group: 'manage' },
  { id: 'governance', zh: '治理', en: 'Governance', icon: 'ballot', group: 'manage' },
  { id: 'vesting', zh: '锁仓余额', en: 'Vesting balances', icon: 'lock', group: 'manage' },
  { id: 'permissions', zh: '账户权限', en: 'Permissions', icon: 'key', group: 'manage' },
  { id: 'withdraw', zh: '定期提款', en: 'Withdrawals', icon: 'history', group: 'manage' },
  { id: 'orders', zh: '挂单管理', en: 'Open orders', icon: 'order', group: 'manage' },
  { id: 'batch-transfer', zh: '批量转账', en: 'Batch transfer', icon: 'send', group: 'manage' },
  { id: 'custom-storage', zh: '自定义存储', en: 'Custom storage', icon: 'list', group: 'manage' },
  { id: 'tx-builder', zh: '交易构建器', en: 'Tx builder', icon: 'sliders', group: 'manage' },
];

export function App() {
  const t = useT();
  const { lang, setLang } = useLang();
  const s = useSession();
  const [q, setQ] = useState('');
  const page = s.route.section === 'stablecoin' ? <StablecoinPage />
    : s.route.section === 'activity' ? <ActivityPage />
    : s.route.section === 'pools' ? <PoolsPage />
    : s.route.section === 'assets' ? <AssetsPage />
    : s.route.section === 'flash' ? <FlashPage />
    : s.route.section === 'credit' ? <CreditPage />
    : s.route.section === 'htlc' ? <HtlcPage />
    : s.route.section === 'proposals' ? <ProposalsPage />
    : s.route.section === 'governance' ? <GovernancePage />
    : s.route.section === 'vesting' ? <VestingPage />
    : s.route.section === 'permissions' ? <PermissionsPage />
    : s.route.section === 'withdraw' ? <WithdrawPage />
    : s.route.section === 'orders' ? <OrdersPage />
    : s.route.section === 'batch-transfer' ? <BatchTransferPage />
    : s.route.section === 'custom-storage' ? <CustomStoragePage />
    : s.route.section === 'tx-builder' ? <TxBuilderPage />
    : <OverviewPage />;

  const nav = (group: 'portfolio' | 'manage') => NAV.filter((item) => item.group === group).map((item) => (
    <button key={item.id} type="button" className={`nav-btn ${s.route.section === item.id ? 'on' : ''}`} data-testid={`nav-${item.id}`} onClick={() => s.go(item.id)}>
      <Icon name={item.icon} />{t(item.zh, item.en)}
    </button>
  ));

  return (
    <div className="shell" data-testid="manage-app">
      <aside className="side" data-testid="manage-side">
        <div className="brand-card">
          <div className="brand"><img src="./logo.png" alt="" /><b>{t('小熊钱包', 'CubWallet')}</b></div>
          <p>{t('在宽屏上管理智能币、流动池、借贷、治理和账户权限。', 'Manage smartcoins, pools, credit, governance and permissions on a wide screen.')}</p>
        </div>
        <div className="nav-group"><div className="nav-label">{t('投资组合', 'Portfolio')}</div>{nav('portfolio')}</div>
        <div className="nav-group"><div className="nav-label">{t('管理', 'Manage')}</div>{nav('manage')}</div>
        <div className="side-foot">{t('页面不接触私钥。每笔交易都在扩展里确认。', 'This page never sees private keys. Every transaction is confirmed in the extension.')}</div>
      </aside>
      <div className="main">
        <header className="top">
          <div />
          <form className="search" onSubmit={(e) => { e.preventDefault(); void s.setAccountQuery(q); }}>
            <Icon name="search" size={16} />
            <input data-testid="account-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('搜索账户名或 1.2.x', 'Search account name or 1.2.x')} />
          </form>
          <div className="top-right">
            <label className="capsule">
              <Icon name="globe" size={15} />
              <select data-testid="network-select" value={s.network} onChange={(e) => s.setNetwork(e.target.value === 'testnet' ? 'testnet' : 'mainnet')}>
                <option value="mainnet">{networkLabel('mainnet', lang !== 'en')}</option>
                <option value="testnet">{networkLabel('testnet', lang !== 'en')}</option>
              </select>
            </label>
            <label className="capsule currency-capsule">
              <select data-testid="currency-select" aria-label={t('估值货币', 'Valuation currency')} value={s.currency} onChange={(e) => s.setCurrency(e.target.value === 'CNY' ? 'CNY' : 'USD')}>
                <option value="USD">USD</option>
                <option value="CNY">CNY</option>
              </select>
            </label>
            <button type="button" className="icon-btn" data-testid="lang-toggle" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{lang === 'zh' ? 'EN' : '中'}</button>
            {s.connected ? <span className="capsule" data-testid="connected-account">{s.connected.name}</span> : (
              <button type="button" className="connect" data-testid="connect-wallet" disabled={s.walletStatus !== 'ready' || s.connecting} onClick={() => void s.connect()}>
                {s.walletStatus === 'none' ? t('未安装扩展', 'Wallet not installed') : t('连接钱包', 'Connect wallet')}
              </button>
            )}
          </div>
        </header>
        <div className="content">
          {s.walletStatus === 'none' ? <div className="banner" data-testid="readonly-banner">{t('未安装小熊钱包。可以按网址中的账户只读查看，不能签名。', 'CubWallet is not installed. You can view the account in the URL, but you cannot sign.')}</div> : null}
          {s.connected && s.viewed && s.connected.id !== s.viewed.id ? <div className="banner">{t('正在查看其他账户，当前为只读。', 'Viewing another account. This page is read-only.')}</div> : null}
          {s.walletNetwork && s.walletNetwork !== s.network ? <div className="banner" data-testid="network-mismatch">{t('钱包当前网络与本页不一致。页面继续使用网址中的网络，签名已暂停。请在钱包中切换到相同网络。', 'The wallet network differs from this page. The page keeps the network in the URL and signing is paused. Switch the wallet to the same network.')}</div> : null}
          {s.chainError ? <div className="banner bad">{s.chainError}</div> : null}
          {s.lookupError ? <div className="banner bad">{s.lookupError}</div> : null}
          {s.txPending ? <div className="banner" data-testid="tx-pending">{t('交易已广播，正在等待链上确认…', 'Transaction broadcast. Waiting for chain confirmation…')} {s.txNote ?? ''}</div> : null}
          {!s.txPending && s.txNote ? <div className="banner ok" data-testid="tx-note">{t('交易已提交', 'Transaction submitted')} {s.txNote}</div> : null}
          {!s.viewed ? <div className="card"><p>{t('请在上方搜索账户，或从钱包打开本页。', 'Search for an account above, or open this page from the wallet.')}</p></div> : (
            <>
              {s.route.section !== 'overview' && s.route.section !== 'proposals' && s.route.section !== 'activity' ? <ProposeBar /> : null}
              {page}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
