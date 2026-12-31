import React, { useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { useMarket } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { usePortfolio } from '../lib/portfolio';
import { fmtCompact, fmtPrice, fmtUsd } from '../lib/market';
import { href } from '../lib/router';
import { tokensHref } from '../lib/pages';
import { ConnectButton } from '../components/Header';
import { Sparkline } from '../components/Chart';
import { Icon, Panel, Pct, Skeleton, Tabs, TokenIcon, Verified } from '../components/ui';
import { TokenList, TokenTable, useSparkFor } from './Tokens';
import { formatAmount } from '../../../../src/lib/amount';
import { formatTradeError } from '../lib/errors';
import { listedAssetName } from '../lib/swap-picker';
import { lpTitleOf } from '../lib/portfolio-lp';

function NodeForm({ idPrefix = '' }: { idPrefix?: string }) {
  const t = useT();
  const m = useMarket();
  const [draft, setDraft] = useState(m.customNode);
  const [err, setErr] = useState('');
  const inputId = `${idPrefix}trade-node`;
  return (
    <form className="node-form" data-testid={`${idPrefix}trade-node-form`} onSubmit={(e) => {
      e.preventDefault();
      try { m.setCustomNode(draft); setErr(''); setDraft(draft.trim()); }
      catch (ex) { setErr(formatTradeError(ex, t)); }
    }}>
      <label className="muted small" htmlFor={inputId}>{t('自定义节点（可以填本机地址）', 'Custom node (this computer is allowed)')}</label>
      <div className="node-form-row">
        <input id={inputId} data-testid={inputId} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="ws://127.0.0.1:8090" spellCheck={false} />
        <button type="submit" data-testid={`${idPrefix}trade-node-save`}>{t('使用', 'Use')}</button>
        {m.customNode ? <button type="button" data-testid={`${idPrefix}trade-node-clear`} onClick={() => { m.setCustomNode(''); setDraft(''); setErr(''); }}>{t('默认', 'Default')}</button> : null}
      </div>
      <div className="muted small">{t('公共节点请使用 wss://；本机可以使用 ws:// 或 http://。本地节点不可用时，会改连公共节点。', 'Public nodes use wss://. This computer can use ws:// or http://. If the local node is down, a public node is used.')}</div>
      {err ? <div className="down small" data-testid={`${idPrefix}trade-node-error`}>{err}</div> : null}
    </form>
  );
}

export function AccountCard() {
  const t = useT();
  const { lang } = useLang();
  const w = useWallet();
  const m = useMarket();
  const pf = usePortfolio();
  const [tab, setTab] = useState<'holdings' | 'orders'>('holdings');
  return (
    <div className="col-left">
      <Panel className="balance-card" testid="balance-card">
        <div className="muted small">{t('总资产', 'Total balance')}</div>
        <div className="huge" data-testid="total-balance">{w.account ? fmtUsd(pf.total) : '$0.00'}</div>
        <div className="small">{w.account ? <><Pct v={pf.total ? (pf.change24hUsd / (pf.total - pf.change24hUsd)) * 100 : null} /> <span className="muted">24h</span></> : <span className="muted">{t('连接钱包查看', 'Connect to view')}</span>}</div>
        {w.account && pf.inOrders > 0 ? <div className="muted small">{t('挂单中', 'In orders')} {fmtUsd(pf.inOrders)}</div> : null}
      </Panel>
      <Panel className="positions">
        <Tabs value={tab} onChange={setTab} testid="left-tabs" items={[{ id: 'holdings', label: t('持仓', 'Holdings') }, { id: 'orders', label: `${t('挂单', 'Orders')}${w.account ? t(`（${w.orders.length}）`, ` (${w.orders.length})`) : ''}` }]} />
        {!w.account ? (
          <div className="empty-state" data-testid="no-wallet">
            <img src={`${import.meta.env.BASE_URL}logo.png`} width={56} height={56} alt="" />
            <p className="muted">{w.status === 'none' ? t('未检测到小熊钱包', 'CubWallet was not detected') : t('连接钱包开始交易', 'Connect your wallet to trade')}</p>
            <ConnectButton />
          </div>
        ) : tab === 'holdings' ? (
          <div className="hold-list" data-testid="holdings-mini">
            {pf.holdings.slice(0, 12).map((h) => {
              const lp = h.lp;
              const title = lp ? lpTitleOf(lp, lang === 'en' ? 'en' : 'zh') : h.displayName;
              const to = lp?.href ?? (h.kind === 'lp' ? '#/portfolio' : href({ page: 'token', symbol: h.symbol }));
              return (
                <a key={h.id} className="hold-row" href={to} data-testid={h.kind === 'lp' ? 'holding-mini-lp' : 'holding-mini'}>
                  {lp?.left && lp.right ? (
                    <span className="pool-icons"><TokenIcon id={lp.left.id} symbol={lp.left.symbol} size={22} /><TokenIcon id={lp.right.id} symbol={lp.right.symbol} size={22} /></span>
                  ) : <TokenIcon id={h.id} symbol={h.kind === 'lp' ? 'LP' : h.symbol} size={28} />}
                  <span className="grow"><b>{title}</b><br /><span className="muted small">{h.kind === 'lp' ? (lp?.breakdown || (lp?.status === 'loading' ? t('读取流动池…', 'Loading pool…') : t('LPTOKEN', 'LPTOKEN'))) : formatAmount(h.amount, h.precision)}</span></span>
                  <span className="r"><span>{fmtUsd(h.usd)}</span><br /><Pct v={h.change24h} /></span>
                </a>
              );
            })}
            {!pf.holdings.length ? <div className="empty-state muted small">{t('没有余额', 'No balances')}</div> : null}
          </div>
        ) : (
          <div className="hold-list">
            {w.orders.slice(0, 20).map((o) => <div key={o.id} className="hold-row small"><span className="grow">{o.id}</span><span className="muted">{m.assets.get(o.sell_price.base.asset_id)?.symbol ?? o.sell_price.base.asset_id} → {m.assets.get(o.sell_price.quote.asset_id)?.symbol ?? o.sell_price.quote.asset_id}</span></div>)}
            {!w.orders.length ? <div className="empty-state muted small">{t('没有挂单', 'No open orders')}</div> : null}
            <a className="small" href="#/portfolio">{t('在资产页管理挂单 →', 'Manage orders in Portfolio →')}</a>
          </div>
        )}
      </Panel>
    </div>
  );
}

export function DiscoverPage() {
  const t = useT();
  const m = useMarket();
  const [mTab, setMTab] = useState<'hot' | 'tokens' | 'gainers'>('tokens');
  const trending = m.tokens.filter((x) => x.id !== '1.3.0').slice().sort((a, b) => b.volume24hBts - a.volume24hBts).slice(0, 8);
  const gainers = m.tokens.filter((x) => x.change24h != null && x.change24h > 0 && x.volume24hBts > 0).slice().sort((a, b) => (b.change24h ?? 0) - (a.change24h ?? 0)).slice(0, 5);
  const spark = useSparkFor(trending);
  const usd = (bts: number) => (m.btsUsd ? fmtCompact(bts * m.btsUsd, '$') : '—');
  return (
    <div className="page discover" data-testid="discover-page">
      <div className="m-discover m-only" data-testid="m-discover">
        <Tabs value={mTab} onChange={setMTab} testid="m-discover-tabs" className="m-seg" items={[
          { id: 'hot', label: t('热门', 'Trending') },
          { id: 'tokens', label: t('代币', 'Tokens') },
          { id: 'gainers', label: t('涨幅', 'Gainers') },
        ]} />
        {mTab === 'hot' ? <TokenList tokens={trending} metric="vol" testid="m-hot-list" />
          : mTab === 'gainers' ? <TokenList tokens={gainers} metric="price" testid="m-gainers-list" />
          : <TokenList tokens={m.tokens} metric="price" testid="m-discover-tokens" />}
        <Panel title={t('网络', 'Network')} className="net-card m-net-card">
          <div className="mini-row small"><span className={`dot ${m.connected ? 'ok' : ''}`} /><span className="grow">BitShares {t('主网', 'Mainnet')}</span></div>
          <div className="muted small ellipsis" data-testid="m-node">{m.node || '—'}</div>
          <NodeForm idPrefix="m-" />
        </Panel>
      </div>
      <div className="discover-grid desk-only">
        <AccountCard />
        <Panel className="col-trending" testid="trending" title={<><Icon name="bolt" size={15} /> {t('热门', 'Trending')}</>} right={<span className="muted small">{t('按 24h 成交量', 'By 24h volume')}</span>}>
          <div className="trend-list">
            {!m.ready ? Array.from({ length: 8 }, (_, i) => <div key={i} className="trend-card"><Skeleton h={44} /></div>) : trending.map((x) => (
              <a key={x.id} className="trend-card" href={href({ page: 'token', symbol: x.symbol })} data-testid="trend-card">
                <TokenIcon id={x.id} symbol={x.symbol} size={40} />
                <div className="grow">
                  <div><b>{x.symbol}</b> <Verified title={t('已验证', 'Verified')} /></div>
                  <div className="muted small ellipsis">{listedAssetName(x.symbol, x.name)}</div>
                  <div className="small tc-stats"><span className="muted">{t('量', 'Vol')}</span> {usd(x.volume24hBts)} <span className="muted">TVL</span> {usd(x.tvlBts)}</div>
                </div>
                <div className="r">
                  <Sparkline values={spark(x.id)} w={72} h={24} />
                  <div>{fmtUsd(x.priceUsd)}</div>
                  <Pct v={x.change24h} />
                </div>
              </a>
            ))}
          </div>
        </Panel>
        <Panel className="col-tokens" testid="tokens-panel" title={t('代币', 'Tokens')} right={<a className="small" href={tokensHref()}>{t('全部 →', 'All →')}</a>}>
          <TokenTable tokens={m.tokens.slice(0, 14)} compact testid="token-table-compact" />
        </Panel>
        <div className="col-right">
          <Panel title={<>{t('涨幅榜', 'Top gainers')}</>} testid="gainers">
            {gainers.map((x) => (
              <a key={x.id} className="mini-row" href={href({ page: 'token', symbol: x.symbol })}>
                <TokenIcon id={x.id} symbol={x.symbol} size={22} /><span className="grow">{x.symbol}</span><span className="muted small">{fmtPrice(x.priceBts)} BTS</span><Pct v={x.change24h} />
              </a>
            ))}
            {m.ready && !gainers.length ? <div className="muted small">{t('暂无数据', 'No data')}</div> : null}
          </Panel>
          <a className="panel perps-teaser" href="#/perps" data-testid="perps-teaser">
            <div className="pt-badge">{t('即将推出', 'Coming soon')}</div>
            <h3>{t('BTS 永续合约', 'BTS Perpetuals')}</h3>
            <p className="muted small">{t('杠杆做多做空，链上结算。', 'Long or short with leverage, settled on chain.')}</p>
            <div className="pt-chart"><svg viewBox="0 0 200 60" preserveAspectRatio="none"><path d="M0 45 L20 40 L40 44 L60 30 L80 34 L100 20 L120 26 L140 14 L160 18 L180 8 L200 12" fill="none" stroke="currentColor" strokeWidth="2" /></svg></div>
            <span className="small">{t('了解更多 →', 'Learn more →')}</span>
          </a>
          <Panel title={t('网络', 'Network')} className="net-card">
            <div className="mini-row small"><span className={`dot ${m.connected ? 'ok' : ''}`} /><span className="grow">BitShares {t('主网', 'Mainnet')}</span></div>
            <div className="muted small ellipsis" data-testid="node">{m.node || '—'}</div>
            <div className="muted small">{m.updatedAt ? `${t('更新于', 'Updated')} ${new Date(m.updatedAt).toLocaleTimeString()}` : ''}</div>
            <NodeForm />
          </Panel>
        </div>
      </div>
    </div>
  );
}
