import React, { useMemo, useState } from 'react';
import { useT } from '../lib/i18n';
import { useMarket, type Token } from '../lib/data';
import { fmtCompact, fmtPrice, fmtUsd } from '../lib/market';
import { href } from '../lib/router';
import { useSparks } from '../lib/sparks';
import { Sparkline } from '../components/Chart';
import { Icon, Pct, Skeleton, TokenIcon, Verified } from '../components/ui';
import { listedAssetName } from '../lib/swap-picker';

type SortKey = 'rank' | 'price' | 'change' | 'volume' | 'tvl';

export function useSparkFor(tokens: Token[]) {
  const m = useMarket();
  const usd = m.tokens.find((x) => x.symbol === 'HONEST.USD') ?? m.tokens.find((x) => x.symbol === 'USD');
  return useSparks(tokens, (id) => (id === '1.3.0' ? (usd ? { id: usd.id, precision: usd.precision } : null) : { id: '1.3.0', precision: 5 }), m.pools);
}

/** Compact rows used on the phone home/token list (rank, icon+symbol, metric, 24h %). */
export function TokenList({ tokens, metric = 'price', testid }: { tokens: Token[]; metric?: 'price' | 'vol' | 'tvl'; testid?: string }) {
  const t = useT();
  const m = useMarket();
  const usd = (bts: number) => (m.btsUsd ? fmtCompact(bts * m.btsUsd, '$') : '—');
  const metricLabel = metric === 'vol' ? t('24h 成交量', '24h volume') : metric === 'tvl' ? t('流动池 TVL', 'Pool TVL') : t('价格', 'Price');
  const value = (x: Token) => (metric === 'vol' ? usd(x.volume24hBts) : metric === 'tvl' ? usd(x.tvlBts) : fmtUsd(x.priceUsd));
  return (
    <div className="m-token-list" data-testid={testid ?? 'm-token-list'}>
      <div className="m-token-head muted small">
        <span className="m-col-rank">#</span>
        <span className="m-col-token">{t('代币', 'Token')}</span>
        <span className="m-col-metric r">{metricLabel}</span>
        <span className="m-col-chg r">24h %</span>
      </div>
      {!m.ready ? Array.from({ length: 10 }, (_, i) => <div key={i} className="m-token-row"><Skeleton h={20} /></div>) : tokens.map((x, i) => (
        <a key={x.id} className="m-token-row" href={href({ page: 'token', symbol: x.symbol })} data-testid="m-token-row" data-symbol={x.symbol}>
          <span className="m-col-rank muted">{x.rank || i + 1}</span>
          <span className="m-col-token tok"><TokenIcon id={x.id} symbol={x.symbol} size={28} /><span className="grow"><b>{x.symbol}</b> <Verified title={t('已验证', 'Verified')} /></span></span>
          <span className="m-col-metric r">{value(x)}</span>
          <span className="m-col-chg r"><Pct v={x.change24h} /></span>
        </a>
      ))}
      {m.ready && !tokens.length ? <div className="empty-state muted small">{t('暂无数据', 'No data')}</div> : null}
    </div>
  );
}

export function TokenTable({ tokens, compact, testid }: { tokens: Token[]; compact?: boolean; testid?: string }) {
  const t = useT();
  const m = useMarket();
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean }>({ k: 'rank', desc: false });
  const spark = useSparkFor(tokens);
  const rows = useMemo(() => {
    const v = (x: Token) => sort.k === 'rank' ? -x.rank : sort.k === 'price' ? x.priceUsd ?? 0 : sort.k === 'change' ? x.change24h ?? -1e9 : sort.k === 'volume' ? x.volume24hBts : x.tvlBts;
    return tokens.slice().sort((a, b) => (sort.desc ? v(b) - v(a) : v(a) - v(b)) * (sort.k === 'rank' ? -1 : 1));
  }, [tokens, sort]);
  const th = (k: SortKey, label: string, cls = '') => (
    <th className={`sortable ${cls} ${sort.k === k ? 'on' : ''}`} onClick={() => setSort((s) => ({ k, desc: s.k === k ? !s.desc : k !== 'rank' }))}>{label}{sort.k === k ? (sort.desc ? ' ↓' : ' ↑') : ''}</th>
  );
  const usd = (bts: number) => (m.btsUsd ? fmtCompact(bts * m.btsUsd, '$') : '—');
  return (
    <div className="tbl-wrap">
      <table className={`tbl tokens ${compact ? 'compact' : ''}`} data-testid={testid ?? 'token-table'}>
        <thead><tr>{th('rank', '#', 'col-rank')}<th className="col-token">{t('代币', 'Token')}</th>{th('price', t('价格', 'Price'), 'r col-price')}{th('change', '24h %', 'r col-change')}{!compact ? th('volume', t('24h 成交量', '24h volume'), 'r col-vol') : null}{th('tvl', t('流动池 TVL', 'Pool TVL'), 'r col-tvl')}{!compact ? <th className="r col-spark">{t('24h 走势', '24h chart')}</th> : null}</tr></thead>
        <tbody>
          {!m.ready ? Array.from({ length: compact ? 10 : 14 }, (_, i) => <tr key={i}><td colSpan={7}><Skeleton h={22} /></td></tr>) : rows.map((x) => (
            <tr key={x.id} className="clickable" onClick={() => { location.hash = href({ page: 'token', symbol: x.symbol }); }} data-testid="token-row" data-symbol={x.symbol}>
              <td className="muted col-rank">{x.rank}</td>
              <td className="col-token"><div className="tok"><TokenIcon id={x.id} symbol={x.symbol} size={compact ? 24 : 28} /><div><b>{x.symbol}</b> <Verified title={t('已验证', 'Verified')} />{!compact ? <div className="muted small ellipsis">{listedAssetName(x.symbol, x.name)}</div> : null}</div></div></td>
              <td className="r col-price"><div>{fmtUsd(x.priceUsd)}</div>{!compact ? <div className="muted small">{x.id === '1.3.0' ? '' : `${fmtPrice(x.priceBts)} BTS`}</div> : null}</td>
              <td className="r col-change"><Pct v={x.change24h} /></td>
              {!compact ? <td className="r col-vol">{usd(x.volume24hBts)}</td> : null}
              <td className="r col-tvl">{usd(x.tvlBts)}</td>
              {!compact ? <td className="r col-spark"><Sparkline values={spark(x.id)} /></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TokensPage() {
  const t = useT();
  const m = useMarket();
  const [q, setQ] = useState('');
  const list = m.tokens.filter((x) => !q || x.symbol.includes(q.toUpperCase()) || listedAssetName(x.symbol, x.name).toUpperCase().includes(q.toUpperCase()) || x.name.toUpperCase().includes(q.toUpperCase()));
  return (
    <div className="page" data-testid="tokens-page">
      <div className="page-head">
        <div>
          <h1>{t('代币', 'Tokens')}</h1>
          <p className="muted">{t('已验证资产，按流动池 TVL 与近 7 天成交量排序。价格来自 BitShares 主网订单簿和流动池。', 'Verified assets ranked by pool TVL and 7-day volume. Prices come from BitShares mainnet order books and pools.')}</p>
        </div>
        <div className="filter"><Icon name="search" size={15} /><input placeholder={t('筛选', 'Filter')} value={q} onChange={(e) => setQ(e.target.value)} data-testid="tokens-filter" /></div>
      </div>
      <div className="m-only"><TokenList tokens={list} testid="m-tokens-list" /></div>
      <section className="panel desk-only"><TokenTable tokens={list} /></section>
      <p className="muted small">{t('想把资产加入已验证列表？', 'Want an asset verified?')} <a href="https://github.com/CubWallet/cubwallet-extension/blob/main/CONTRIBUTING.md" target="_blank" rel="noreferrer">{t('提交申请', 'Submit a request')}</a></p>
    </div>
  );
}
