import React from 'react';
import { Header } from './components/Header';
import { useT } from './lib/i18n';
import { useHashPage } from './lib/router';
import { useWallet } from './lib/wallet-ctx';
import { AdsPage, SoonPage } from './pages/Ads';

export function App() {
  const page = useHashPage();
  const t = useT();
  const wallet = useWallet();
  return (
    <div className="app">
      <Header page={page} />
      {wallet.wrongNetwork ? <div className="banner warn" data-testid="wrong-network">{t(`小熊钱包当前是 ${wallet.wrongNetwork}。本站只读 BitShares 主网。`, `CubWallet is on ${wallet.wrongNetwork}. This site reads BitShares mainnet only.`)}</div> : null}
      <main>
        {page === 'ads' ? <AdsPage /> : <SoonPage page={page} />}
      </main>
      <footer className="foot">
        <span className="muted small">BitShares {t('主网', 'mainnet')} · es.bitshares.dev</span>
        <span className="grow" />
        <a className="small" href="https://github.com/CubWallet/cubwallet-extension" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
    </div>
  );
}
