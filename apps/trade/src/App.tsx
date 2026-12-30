import React, { useEffect } from 'react';
import { useRoute } from './lib/router';
import { useLang, useT } from './lib/i18n';
import { useMarket } from './lib/data';
import { useWallet } from './lib/wallet-ctx';
import { formatTradeError } from './lib/errors';
import { Header } from './components/Header';
import { DiscoverPage } from './pages/Discover';
import { TokensPage } from './pages/Tokens';
import { TokenPage } from './pages/Token';
import { PortfolioPage } from './pages/Portfolio';
import { PerpsPage } from './pages/Perps';
import { SwapPage } from './pages/Swap';
import { PoolsPage } from './pages/Pools';
import { Icon, WALLET_URL } from './components/ui';

export function App() {
  const r = useRoute();
  const t = useT();
  const { lang } = useLang();
  const m = useMarket();
  const w = useWallet();
  useEffect(() => {
    document.title = r.page === 'swap'
      ? 'Swap · CubWallet Trade'
      : (lang === 'zh' ? 'CubWallet Trade · 小熊钱包交易' : 'CubWallet Trade');
  }, [r.page, lang]);
  return (
    <div className="app">
      <Header route={r} />
      {w.networkUnknown ? <div className="banner warn" data-testid="unknown-network">{t('无法确认钱包网络，已暂停签名。请重新检测。', 'Could not confirm the wallet network, so signing is paused. Please re-detect.')} <button type="button" className="link" onClick={() => void w.recheckNetwork()} data-testid="recheck-network">{t('重新检测', 'Re-detect')}</button></div> : null}
      {w.wrongNetwork ? <div className="banner warn" data-testid="wrong-network">{t(`小熊钱包当前连接的是 ${w.wrongNetwork}。本站只支持 BitShares 主网，请在钱包中切换网络。`, `CubWallet is on ${w.wrongNetwork}. This site supports BitShares mainnet only. Switch networks in the wallet.`)}</div> : null}
      {m.error && !m.ready ? <div className="banner bad">{t('暂时连不上 BitShares 节点。', 'Cannot reach a BitShares node right now.')} {formatTradeError(m.error, t)}</div> : null}
      <main>
        {r.page === 'discover' ? <DiscoverPage /> : r.page === 'swap' ? <SwapPage pay={r.pay} recv={r.recv} /> : r.page === 'tokens' ? <TokensPage /> : r.page === 'token' ? <TokenPage key={r.symbol + (r.quote ?? '')} symbol={r.symbol} quoteSym={r.quote} /> : r.page === 'portfolio' ? <PortfolioPage /> : r.page === 'pools' || r.page === 'pool' ? <PoolsPage route={r} /> : <PerpsPage />}
      </main>
      <footer className="foot">
        <span className="muted small"><span className={`dot ${m.connected ? 'ok' : ''}`} /> BitShares {t('主网', 'Mainnet')} · {m.node.replace(/^(wss|ws|https|http):\/\//, '') || '—'}</span>
        <span className="grow" />
        <a className="small" href={WALLET_URL} target="_blank" rel="noreferrer"><Icon name="wallet" size={13} /> CubWallet</a>
        <a className="small" href="https://github.com/CubWallet/cubwallet-extension" target="_blank" rel="noreferrer">GitHub</a>
        <span className="muted small">{t('数据仅供参考，交易有风险。', 'Data is for reference only. Trading involves risk.')}</span>
      </footer>
    </div>
  );
}
