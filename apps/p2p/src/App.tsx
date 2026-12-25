import React from 'react';
import { Header } from './components/Header';
import { useT } from './lib/i18n';
import { useHashPage } from './lib/router';
import { useWallet } from './lib/wallet-ctx';
import { AdsPage, SoonPage } from './pages/Ads';
import { ArbiterPage } from './pages/Arbiter';
import { MerchantPublic } from './pages/MerchantPublic';
import { MerchantPage } from './pages/Merchant';
import { PlatformPage } from './pages/Platform';
import { OrderDetail } from './pages/OrderDetail';
import { OrdersPage } from './pages/Orders';

export function App() {
  const route = useHashPage();
  const t = useT();
  const wallet = useWallet();
  const nav = route.page === 'order' ? 'orders' : route.page === 'shop' ? 'ads' : route.page;
  return (
    <div className="app">
      <Header page={nav} />
      {wallet.wrongNetwork ? <div className="banner warn" data-testid="wrong-network">{t(`小熊钱包当前是 ${wallet.wrongNetwork}。本站只读 BitShares 主网。`, `CubWallet is on ${wallet.wrongNetwork}. This site reads BitShares mainnet only.`)}</div> : null}
      <main>
        {route.page === 'ads' ? <AdsPage /> : route.page === 'orders' ? <OrdersPage /> : route.page === 'order' ? <OrderDetail id={route.id} /> : route.page === 'merchant' ? <MerchantPage /> : route.page === 'platform' ? <PlatformPage id={route.id} /> : route.page === 'arbiter' ? <ArbiterPage /> : route.page === 'shop' ? <MerchantPublic id={route.id} /> : <SoonPage page={route.page} />}
      </main>
      <footer className="foot">
        <span className="muted small">BitShares {t('主网', 'mainnet')} · {t('订单服务', 'order service')}</span>
        <span className="grow" />
        <a className="small" href="https://github.com/CubWallet/cubwallet-extension" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
    </div>
  );
}
