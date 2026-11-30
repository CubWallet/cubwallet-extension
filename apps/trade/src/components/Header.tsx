import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { href, type Route } from '../lib/router';
import { useMarket } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { fmtPrice, fmtUsd } from '../lib/market';
import { Icon, TokenIcon, Verified, explorer, WALLET_URL } from './ui';

export function Header({ route }: { route: Route }) {
  const t = useT();
  const { lang, setLang } = useLang();
  const nav: { id: Route['page']; label: string; to: Route }[] = [
    { id: 'discover', label: t('发现', 'Discover'), to: { page: 'discover' } },
    { id: 'tokens', label: t('代币', 'Tokens'), to: { page: 'tokens' } },
    { id: 'perps', label: t('合约', 'Perps'), to: { page: 'perps' } },
    { id: 'portfolio', label: t('资产', 'Portfolio'), to: { page: 'portfolio' } },
  ];
  const active = route.page === 'token' ? 'tokens' : route.page;
  return (
    <header className="topbar" data-testid="topbar">
      <a className="brand" href="#/" aria-label="CubWallet Trade">
        <img src={`${import.meta.env.BASE_URL}logo.png`} width={30} height={30} alt="" />
        <span>CubWallet <b>Trade</b></span>
      </a>
      <nav className="mainnav">
        {nav.map((n) => (
          <a key={n.id} href={href(n.to)} className={active === n.id ? 'on' : ''} data-testid={`nav-${n.id}`}>
            {n.label}{n.id === 'perps' ? <span className="soon-dot">{t('即将', 'Soon')}</span> : null}
          </a>
        ))}
      </nav>
      <Search />
      <div className="top-right">
        <BtsPrice />
        <button className="lang" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')} data-testid="lang-toggle" title={t('切换语言', 'Language')}>
          <Icon name="globe" size={15} />{lang === 'zh' ? 'EN' : '中文'}
        </button>
        <ConnectButton />
      </div>
    </header>
  );
}

function BtsPrice() {
  const m = useMarket();
  return <span className="bts-price" title="BTS / USD"><TokenIcon id="1.3.0" symbol="BTS" size={18} />{m.btsUsd ? fmtUsd(m.btsUsd) : '—'}</span>;
}

function Search() {
  const t = useT();
  const m = useMarket();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); ref.current?.focus(); }
      if (e.key === 'Escape') { setOpen(false); ref.current?.blur(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const results = useMemo(() => {
    const s = q.trim().toUpperCase();
    if (!s) return m.tokens.slice(0, 8);
    return m.tokens.filter((x) => x.symbol.includes(s) || x.name.toUpperCase().includes(s) || x.id === s.toLowerCase()).slice(0, 10);
  }, [q, m.tokens]);
  const go = (sym: string) => { location.hash = href({ page: 'token', symbol: sym }); setOpen(false); setQ(''); ref.current?.blur(); };
  const s = q.trim().toUpperCase();
  return (
    <div className="search" data-testid="search">
      <Icon name="search" size={15} />
      <input ref={ref} value={q} placeholder={t('搜索代币、代号或 1.3.x', 'Search tokens, symbol or 1.3.x')} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter') { if (results[0]) go(results[0].symbol); else if (s) go(s); } }} data-testid="search-input" />
      <kbd>/</kbd>
      {open ? (
        <div className="search-pop" data-testid="search-pop">
          <div className="pop-title">{q ? t('结果', 'Results') : t('热门代币', 'Top tokens')}</div>
          {results.map((x) => (
            <button key={x.id} className="search-row" onMouseDown={() => go(x.symbol)}>
              <TokenIcon id={x.id} symbol={x.symbol} size={26} />
              <span className="grow"><b>{x.symbol}</b> <Verified title={t('已验证', 'Verified')} /><br /><span className="muted small">{x.name}</span></span>
              <span className="right"><span>{fmtUsd(x.priceUsd)}</span><br /><span className="muted small">{fmtPrice(x.priceBts)} BTS</span></span>
            </button>
          ))}
          {s && !results.length ? <button className="search-row" onMouseDown={() => go(s)}><span className="grow">{t('打开未验证资产', 'Open unverified asset')} <b>{s}</b></span></button> : null}
        </div>
      ) : null}
    </div>
  );
}

export function ConnectButton({ big }: { big?: boolean }) {
  const t = useT();
  const w = useWallet();
  const [menu, setMenu] = useState(false);
  if (w.status === 'detecting') return <button className="connect" disabled>{t('检测钱包…', 'Detecting…')}</button>;
  if (w.status === 'none') return <a className={`connect ${big ? 'big' : ''}`} href={WALLET_URL} target="_blank" rel="noreferrer" data-testid="install-wallet"><Icon name="wallet" />{t('安装小熊钱包', 'Install CubWallet')}</a>;
  if (!w.account) {
    return <button className={`connect ${big ? 'big' : ''}`} onClick={() => void w.connect()} disabled={w.connecting} data-testid="connect">
      <Icon name="wallet" />{w.connecting ? t('请在钱包中确认…', 'Confirm in wallet…') : t('连接钱包', 'Connect wallet')}
    </button>;
  }
  return (
    <div className="acct-wrap">
      <button className={`acct ${w.wrongNetwork ? 'warn' : ''}`} onClick={() => setMenu((x) => !x)} data-testid="account-chip">
        <span className="dot" />{w.account.name}<Icon name="down" size={14} />
      </button>
      {menu ? (
        <div className="acct-menu" onMouseLeave={() => setMenu(false)} data-testid="account-menu">
          <div className="muted small">{w.account.id}</div>
          {w.wrongNetwork ? <div className="warn-box small">{t(`钱包当前在 ${w.wrongNetwork},请切换到主网`, `Wallet is on ${w.wrongNetwork}; switch to mainnet`)}</div> : null}
          <a href="#/portfolio" onClick={() => setMenu(false)}><Icon name="layers" />{t('我的资产', 'Portfolio')}</a>
          <button onClick={() => { void navigator.clipboard?.writeText(w.account!.name); setMenu(false); }}><Icon name="copy" />{t('复制账户名', 'Copy account name')}</button>
          <a href={explorer('account', w.account.name)} target="_blank" rel="noreferrer"><Icon name="external" />{t('在区块浏览器查看', 'View in explorer')}</a>
          <button onClick={() => { w.disconnect(); setMenu(false); }} data-testid="disconnect"><Icon name="logout" />{t('断开(本页面)', 'Disconnect (this page)')}</button>
        </div>
      ) : null}
    </div>
  );
}
