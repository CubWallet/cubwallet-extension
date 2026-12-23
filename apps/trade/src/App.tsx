import React from 'react';
import { useRoute } from './lib/router';
import { useT } from './lib/i18n';
import { useMarket } from './lib/data';
import { useWallet } from './lib/wallet-ctx';
import { Header } from './components/Header';
import { DiscoverPage } from './pages/Discover';
import { TokensPage } from './pages/Tokens';
import { TokenPage } from './pages/Token';
import { PortfolioPage } from './pages/Portfolio';
import { PerpsPage } from './pages/Perps';
import { Icon, WALLET_URL } from './components/ui';

export function App() {
  const r = useRoute();
  const t = useT();
  const m = useMarket();
  const w = useWallet();
  return (
    <div className="app">
      <Header route={r} />
      {w.wrongNetwork ? <div className="banner warn" data-testid="wrong-network">{t(`小熊钱包当前连接的是 ${w.wrongNetwork}。本站只支持 BitShares 主网,请在钱包中切换网络。`, `CubWallet is on ${w.wrongNetwork}. This site supports BitShares mainnet only; switch networks in the wallet.`)}</div> : null}
      {m.error && !m.ready ? <div className="banner bad">{t('无法连接 BitShares 节点:', 'Cannot reach BitShares nodes: ')}{m.error}</div> : null}
      <main>
        {r.page === 'discover' ? <DiscoverPage /> : r.page === 'tokens' ? <TokensPage /> : r.page === 'token' ? <TokenPage key={r.symbol + (r.quote ?? '')} symbol={r.symbol} quoteSym={r.quote} /> : r.page === 'portfolio' ? <PortfolioPage /> : <PerpsPage />}
      </main>
      <footer className="foot">
        <span className="muted small"><span className={`dot ${m.connected ? 'ok' : ''}`} /> BitShares {t('主网', 'mainnet')} · {m.node.replace(/^(wss|ws|https|http):\/\//, '') || '—'}</span>
        <span className="grow" />
        <a className="small" href={WALLET_URL} target="_blank" rel="noreferrer"><Icon name="wallet" size={13} /> CubWallet</a>
        <a className="small" href="https://github.com/CubWallet/cubwallet-extension" target="_blank" rel="noreferrer">GitHub</a>
        <span className="muted small">{t('数据仅供参考,交易有风险。', 'Data for reference only. Trading involves risk.')}</span>
      </footer>
    </div>
  );
}
