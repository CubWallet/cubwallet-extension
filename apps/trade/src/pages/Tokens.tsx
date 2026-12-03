import React, { useMemo, useState } from 'react';
import { useT } from '../lib/i18n';
import { useMarket, type Token } from '../lib/data';
import { fmtCompact, fmtPrice, fmtUsd } from '../lib/market';
import { href } from '../lib/router';
import { useSparks } from '../lib/sparks';
import { Sparkline } from '../components/Chart';
import { Icon, Pct, Skeleton, TokenIcon, Verified } from '../components/ui';

type SortKey = 'rank' | 'price' | 'change' | 'volume' | 'tvl';

export function useSparkFor(tokens: Token[]) {
  const m = useMarket();
  const usd = m.tokens.find((x) => x.symbol === 'HONEST.USD') ?? m.tokens.find((x) => x.symbol === 'USD');
  return useSparks(tokens, (id) => (id === '1.3.0' ? (usd ? { id: usd.id, precision: usd.precision } : null) : { id: '1.3.0', precision: 5 }), m.pools);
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
    <table className={`tbl tokens ${compact ? 'compact' : ''}`} data-testid={testid ?? 'token-table'}>
      <thead><tr>{th('rank', '#')}<th>{t('代币', 'Token')}</th>{th('price', t('价格', 'Price'), 'r')}{th('change', '24h %', 'r')}{!compact ? th('volume', t('24h 成交量', '24h volume'), 'r') : null}{th('tvl', t('流动池 TVL', 'Pool TVL'), 'r')}{!compact ? <th className="r">{t('24h 走势', '24h chart')}</th> : null}</tr></thead>
      <tbody>
        {!m.ready ? Array.from({ length: compact ? 10 : 14 }, (_, i) => <tr key={i}><td colSpan={7}><Skeleton h={22} /></td></tr>) : rows.map((x) => (
          <tr key={x.id} className="clickable" onClick={() => { location.hash = href({ page: 'token', symbol: x.symbol }); }} data-testid="token-row" data-symbol={x.symbol}>
            <td className="muted">{x.rank}</td>
            <td><div className="tok"><TokenIcon id={x.id} symbol={x.symbol} size={compact ? 24 : 28} /><div><b>{x.symbol}</b> <Verified title={t('已验证', 'Verified')} />{!compact ? <div className="muted small ellipsis">{x.name}</div> : null}</div></div></td>
            <td className="r"><div>{fmtUsd(x.priceUsd)}</div>{!compact ? <div className="muted small">{x.id === '1.3.0' ? '' : `${fmtPrice(x.priceBts)} BTS`}</div> : null}</td>
            <td className="r"><Pct v={x.change24h} /></td>
            {!compact ? <td className="r">{usd(x.volume24hBts)}</td> : null}
            <td className="r">{usd(x.tvlBts)}</td>
            {!compact ? <td className="r"><Sparkline values={spark(x.id)} /></td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TokensPage() {
  const t = useT();
  const m = useMarket();
  const [q, setQ] = useState('');
  const list = m.tokens.filter((x) => !q || x.symbol.includes(q.toUpperCase()) || x.name.toUpperCase().includes(q.toUpperCase()));
  return (
    <div className="page" data-testid="tokens-page">
      <div className="page-head">
        <div>
          <h1>{t('代币', 'Tokens')}</h1>
          <p className="muted">{t('白名单资产,按流动池 TVL 与近 7 天成交量排序。价格来自 BitShares 主网订单簿和流动池。', 'Whitelisted assets ranked by pool TVL and 7-day volume. Prices from BitShares mainnet order books and pools.')}</p>
        </div>
        <div className="filter"><Icon name="search" size={15} /><input placeholder={t('筛选', 'Filter')} value={q} onChange={(e) => setQ(e.target.value)} data-testid="tokens-filter" /></div>
      </div>
      <section className="panel"><TokenTable tokens={list} /></section>
      <p className="muted small">{t('想把资产加入白名单?', 'Want an asset listed?')} <a href="https://github.com/CubWallet/cubwallet-extension/blob/main/CONTRIBUTING.md" target="_blank" rel="noreferrer">{t('提交申请', 'Submit a request')}</a></p>
    </div>
  );
}
