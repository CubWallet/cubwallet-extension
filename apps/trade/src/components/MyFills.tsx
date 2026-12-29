import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import { useMarket, type ChainAsset } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { chain } from '../lib/chain';
import { assetIds, ES_URL } from '../lib/activity';
import { FILL_FIRST_PAGES, FILL_SCAN_PAGES, fmtFillTime, loadMarketFills, MARKET_FILL_OPS, type MarketFill } from '../lib/fills';
import { fmtPrice } from '../lib/market';
import { fetchHistory } from '../../../../src/lib/history';
import { formatAmount } from '../../../../src/lib/amount';
import { Icon, explorer } from './ui';
import { formatTradeError } from '../lib/errors';

/** Connected account's fills and pool swaps in this market, next to recent trades. */
export function MyFills({ token, quote }: { token: ChainAsset; quote: ChainAsset }) {
  const t = useT();
  const m = useMarket();
  const w = useWallet();
  const accountId = w.account?.id ?? '';
  const [rows, setRows] = useState<MarketFill[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [phase, setPhase] = useState<'idle' | 'load' | 'search'>('idle');
  const [searched, setSearched] = useState(0);
  const [limitNote, setLimitNote] = useState<'none' | 'empty' | 'more' | 'stopped'>('none');
  const [stoppedPages, setStoppedPages] = useState(0);
  const [err, setErr] = useState('');
  const gen = useRef(0);
  const stop = useRef(false);
  const meta = useRef(new Map<string, { symbol: string; precision: number }>());
  const tz = useMemo(() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  }, []);

  const load = useCallback(async (before: number | null, reset: boolean) => {
    if (!accountId) return;
    const g = reset ? ++gen.current : gen.current;
    stop.current = false;
    setPhase(reset ? 'load' : 'search');
    setSearched(0);
    setLimitNote('none');
    setStoppedPages(0);
    setErr('');
    meta.current.set(token.id, { symbol: token.symbol, precision: token.precision });
    meta.current.set(quote.id, { symbol: quote.symbol, precision: quote.precision });
    try {
      const page = await loadMarketFills({
        tokenId: token.id,
        quoteId: quote.id,
        before,
        look: (id) => meta.current.get(id),
        onProgress: ({ pages }) => {
          if (g !== gen.current) return;
          setSearched(pages);
          if (pages > 1) setPhase('search');
        },
        maxPages: reset ? FILL_FIRST_PAGES : FILL_SCAN_PAGES,
        shouldStop: () => stop.current || g !== gen.current,
        prepare: async (items) => {
          const ids = [...new Set(items.flatMap(assetIds))];
          if (!ids.length) return;
          const loaded = await m.loadAssets(ids);
          for (const a of loaded) meta.current.set(a.id, { symbol: a.symbol, precision: a.precision });
        },
        fetchPage: (cursor, limit) => fetchHistory(
          { esUrl: ES_URL, call: (api, method, params) => chain.call(api, method, params), esTimeoutMs: 10000 },
          { accountId, limit, before: cursor, opTypes: [...MARKET_FILL_OPS] },
        ),
      });
      if (g !== gen.current) return;
      setRows((old) => {
        if (reset) return page.rows;
        const seen = new Set(old.map((r) => r.id));
        return old.concat(page.rows.filter((r) => !seen.has(r.id)));
      });
      setNext(page.next);
      if (page.stopped) {
        setStoppedPages(page.pages);
        setLimitNote('stopped');
      } else {
        setStoppedPages(0);
        setLimitNote(page.capped ? (page.rows.length ? 'more' : 'empty') : 'none');
      }
    } catch (e) {
      if (g === gen.current) setErr(formatTradeError(e, t));
    } finally {
      if (g === gen.current) setPhase('idle');
    }
  }, [accountId, token.id, token.symbol, token.precision, quote.id, quote.symbol, quote.precision, m.loadAssets]);

  useEffect(() => {
    setRows([]);
    setNext(null);
    setErr('');
    setLimitNote('none');
    setStoppedPages(0);
    if (accountId) void load(null, true);
    else setPhase('idle');
  }, [load, accountId]);

  const look = (id: string) => meta.current.get(id);
  const show = (a?: { raw: bigint; id: string }) => {
    if (!a) return '—';
    const metaRow = look(a.id);
    return metaRow ? `${formatAmount(a.raw, metaRow.precision)} ${metaRow.symbol}` : `${a.raw.toString()} ${a.id}`;
  };
  const sideLabel = (side: 'buy' | 'sell') => (side === 'buy' ? t('买', 'Buy') : t('卖', 'Sell'));
  const roleLabel = (row: MarketFill) => {
    if (row.kind === 'swap') return t('流动池', 'Pool');
    if (row.role === 'maker') return t('挂单成交', 'Filled from your order');
    if (row.role === 'taker') return t('主动成交', 'You took the order');
    return '';
  };

  if (!accountId) {
    return <div className="empty-state small muted" data-testid="fills-disconnected">{t('连接钱包后查看你在此市场的成交', 'Connect your wallet to see your fills in this market')}</div>;
  }

  return (
    <div className="fills" data-testid="my-fills">
      {rows.map((r) => {
        const tag = roleLabel(r);
        return (
          <article key={r.id} className="fill-card" data-testid="fill-row" data-kind={r.kind} data-side={r.side} data-role={r.role ?? ''}>
            <header className="fill-top">
              <div className="fill-side">
                <b className={r.side === 'buy' ? 'up' : 'down'}>{sideLabel(r.side)}</b>
                {tag ? <span className="src-tag">{tag}</span> : null}
              </div>
              <div className="fill-meta">
                <time className="fill-time-full muted" dateTime={r.time != null ? new Date(r.time).toISOString() : undefined}>{r.time != null ? fmtFillTime(r.time, tz) : `#${r.block_num}`}</time>
                <time className="fill-time-short muted" dateTime={r.time != null ? new Date(r.time).toISOString() : undefined}>{r.time != null ? fmtFillTime(r.time, tz, 'compact') : `#${r.block_num}`}</time>
                {r.trx_id ? <a className="icon-link fill-link" href={explorer('tx', r.trx_id)} target="_blank" rel="noreferrer" title={r.trx_id}><Icon name="external" size={13} /></a> : null}
              </div>
            </header>
            <dl className="fill-grid">
              <div><dt>{t('价格', 'Price')}</dt><dd>{r.price != null ? <>{fmtPrice(r.price)} <span className="muted">{quote.symbol}</span></> : '—'}</dd></div>
              <div><dt>{t('数量', 'Amount')}</dt><dd>{show(r.amount)}</dd></div>
              <div><dt>{t('成交额', 'Total')}</dt><dd>{show(r.total)}</dd></div>
              {r.kind === 'swap' ? (
                <>
                  <div className="fill-fee-row"><dt>{t('流动池手续费', 'Pool fee')}</dt><dd>{r.poolFee ? show(r.poolFee) : '—'}</dd></div>
                  <div className="fill-fee-row"><dt>{t('网络手续费', 'Network fee')}</dt><dd>{r.networkFee ? show(r.networkFee) : '—'}</dd></div>
                </>
              ) : (
                <div className="fill-fee-row"><dt>{t('成交手续费', 'Fill fee')}</dt><dd>{show(r.fee)}</dd></div>
              )}
            </dl>
          </article>
        );
      })}
      {phase === 'idle' && !rows.length && !err && limitNote === 'none' && next == null ? <div className="empty-state small muted fill-phrase" data-testid="fills-empty">{t('此市场还没有你的成交', 'No fills in this market yet')}</div> : null}
      {phase === 'idle' && limitNote === 'stopped' ? <div className="fill-note empty-state small muted" data-testid="fills-stopped"><p>{t('已停止查找。', 'Search stopped.')}</p><p>{t(`已查找 ${stoppedPages} 页。`, `Searched ${stoppedPages} pages.`)}</p><p>{t('可以继续查找。', 'You can continue.')}</p></div> : null}
      {phase === 'idle' && limitNote === 'more' ? <div className="fill-note empty-state small muted" data-testid="fills-capped"><p>{t('已达到本次查找上限，', 'This search hit its limit.')}</p><p>{t('后面可能还有更早的成交。', 'Earlier fills may still be there.')}</p><p>{t('可以继续查找。', 'You can keep searching.')}</p></div> : null}
      {phase === 'idle' && limitNote === 'empty' ? <div className="fill-note empty-state small muted" data-testid="fills-capped"><p>{t('已达到本次查找上限，', 'This search hit its limit.')}</p><p>{t('还没有此市场的成交。', 'No fills in this market yet.')}</p><p>{t('可以继续查找。', 'You can keep searching.')}</p></div> : null}
      {err ? <div className="empty-state small down">{err}</div> : null}
      <div className="activity-foot">
        {phase !== 'idle' ? <span className="fills-search"><span className="muted small fills-status" data-testid="fills-status">{phase === 'search' ? <>
          <span className="fill-phrase">{t('正在查找更早的记录…', 'Searching earlier history…')}</span>
          {searched > 0 ? <span className="fill-phrase">{t(`已查找 ${searched} 页`, `Searched ${searched} pages`)}</span> : null}
        </> : <span className="fill-phrase">{t('加载中…', 'Loading…')}</span>}</span><button type="button" className="small-btn fills-stop" onClick={() => { stop.current = true; }} data-testid="fills-stop">{t('停止', 'Stop')}</button></span> : next != null ? <button type="button" className="small-btn" onClick={() => void load(next, false)} data-testid="fills-more">{t('加载更多', 'Load more')}</button> : rows.length ? <span className="muted small fill-phrase">{t('没有更多了', 'No more')}</span> : null}
      </div>
    </div>
  );
}
