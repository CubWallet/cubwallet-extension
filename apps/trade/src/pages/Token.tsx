import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { chain } from '../lib/chain';
import { useMarket, usePoll, wlById, WHITELIST, type ChainAsset } from '../lib/data';
import { lookalikeOf } from '../../../../src/lib/whitelist';
import { createSubmitLock } from '../lib/submit-lock';
import { useWallet } from '../lib/wallet-ctx';
import { TIMEFRAMES, pickDenser, amountDecimals, fmtFixed, fmtTradeTime, priceDecimals, bookSide, bookClickFill, displayedBookLevel, displayedBookRows, bucketToCandle, fmtCompact, fmtPrice, fmtUsd, fromChainTime, groupCandles, orderPrice, spread, toChainTime, type BookClickFill, type Bucket, type Candle, type Timeframe } from '../lib/market';
import { href } from '../lib/router';
import { SHOW_TOKENS, tokensHref } from '../lib/pages';
import { PriceChart } from '../components/Chart';
import { TradePanel } from '../components/TradePanel';
import { Icon, Panel, Pct, Tabs, TokenIcon, Verified, explorer, useToast } from '../components/ui';
import { cancelOrderOp } from '../lib/wallet';
import { EditOrder } from '../components/EditOrder';
import { CancelOrdersDialog } from '../components/CancelOrdersDialog';
import { MyFills } from '../components/MyFills';
import type { LimitOrder } from '../lib/wallet-ctx';
import { formatAmount } from '../../../../src/lib/amount';
import { deepestPool, poolSwaps, swapsToCandles } from '../lib/poolhist';
import { isPermanentExpiration } from '../../../../src/lib/limit-order';
import type { PoolObject } from '../../../../src/lib/swap';
import { resolveTradeQuote, tradeQuoteChoices } from '../lib/quote';
import { tradeSwapPoolIds } from '../lib/swap-route';
import { formatTradeError } from '../lib/errors';
import { listedAssetName } from '../lib/swap-picker';

/** Token-page order book refresh interval. */
export const ORDER_BOOK_POLL_MS = 3000;

async function loadCandles(token: ChainAsset, quote: ChainAsset, tf: Timeframe, pools: PoolObject[]): Promise<{ candles: Candle[]; source: 'book' | 'pool' }> {
  // Load order-book candles and (if a pool exists) candles from the deepest pool's liquidity_pool_exchange
  // history, then show whichever has more points; ties go to the order book.
  const pool = deepestPool(pools, token.id, quote.id);
  const [book, pc] = await Promise.all([
    loadBookCandles(token, quote, tf).catch(() => [] as Candle[]),
    pool ? poolSwaps(pool.id, Date.now() - tf.span * 1000, token.id, quote.id, { [token.id]: token.precision, [quote.id]: quote.precision }).then((sw) => swapsToCandles(sw, tf.bucket * tf.group)).catch(() => [] as Candle[]) : Promise.resolve([] as Candle[]),
  ]);
  return pickDenser(book, pc);
}

async function loadBookCandles(token: ChainAsset, quote: ChainAsset, tf: Timeframe): Promise<Candle[]> {
  const end = Date.now();
  let start = end - tf.span * 1000;
  const prec = { [token.id]: token.precision, [quote.id]: quote.precision };
  const out: Candle[] = [];
  for (let i = 0; i < 5 && start < end; i++) {
    const page = await chain.history<Bucket[]>('get_market_history', token.id, quote.id, tf.bucket, toChainTime(start), toChainTime(end));
    if (!page.length) break;
    for (const b of page) { const c = bucketToCandle(b, token.id, prec); if (c && !out.some((x) => x.t === c.t)) out.push(c); }
    const lastT = fromChainTime(page[page.length - 1]!.key.open);
    if (page.length < 200) break;
    start = lastT + tf.bucket * 1000;
  }
  out.sort((a, b) => a.t - b.t);
  return groupCandles(out, tf.group, tf.bucket);
}

export function TokenPage({ symbol, quoteSym }: { symbol: string; quoteSym?: string }) {
  const t = useT();
  const { lang } = useLang();
  const m = useMarket();
  const w = useWallet();
  const toast = useToast();
  const [pair, setPair] = useState<{ token: ChainAsset; quote: ChainAsset } | null>(null);
  const [err, setErr] = useState('');
  const [tf, setTf] = useState<Timeframe['key']>('1W');
  const [chartMode, setChartMode] = useState<'candle' | 'line'>('candle');
  const [side, setSide] = useState<'book' | 'trades' | 'mine'>('book');
  const [mView, setMView] = useState<'book' | 'trades' | 'mine' | 'trade' | 'orders' | 'pools' | 'about'>('book');
  const [bottom, setBottom] = useState<'orders' | 'pools' | 'about'>('orders');
  const [mode, setMode] = useState<'swap' | 'limit'>('swap');
  const [picked, setPicked] = useState<{ v: number; amount: string; n: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [cancelOrders, setCancelOrders] = useState<LimitOrder[] | null>(null);
  const [lookalikeAck, setLookalikeAck] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const cancelLock = useRef(createSubmitLock());
  const orderKey = w.orders.map((o) => o.id).join(',');
  useEffect(() => {
    const live = new Set(orderKey ? orderKey.split(',') : []);
    setChecked((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) if (live.has(id)) next.add(id); else changed = true;
      return changed ? next : prev;
    });
  }, [orderKey]);

  const resolvedQuote = resolveTradeQuote(symbol, quoteSym);
  useEffect(() => {
    if (!quoteSym || !resolvedQuote.fallback) return;
    const next = href({ page: 'token', symbol: symbol.toUpperCase(), quote: resolvedQuote.quote });
    if (location.hash !== next) location.hash = next;
  }, [symbol, quoteSym, resolvedQuote.fallback, resolvedQuote.quote]);

  useEffect(() => {
    let alive = true;
    setPair(null); setErr('');
    const qs = resolvedQuote.quote;
    m.loadAssets([symbol, qs]).then((as) => {
      if (!alive) return;
      const match = (k: string) => as.find((a) => a.symbol === k || a.id === k || a.symbol === k.toUpperCase());
      const token = match(symbol), quote = match(qs);
      if (!token) setErr(t(`找不到资产 ${symbol}`, `Asset ${symbol} not found`));
      else if (!quote) setErr(t(`找不到资产 ${qs}`, `Asset ${qs} not found`));
      else setPair({ token, quote });
    }).catch((e) => alive && setErr(formatTradeError(e, t)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, quoteSym, resolvedQuote.quote]);

  const tid = pair?.token.id ?? '', qid = pair?.quote.id ?? '';
  useEffect(() => { setLookalikeAck(false); }, [tid, qid]);
  const ticker = usePoll(() => (pair ? chain.db('get_ticker', qid, tid) : Promise.resolve(null)), [tid, qid], 15000);
  const book = usePoll(() => (pair ? chain.db('get_order_book', qid, tid, 25) : Promise.resolve(null)), [tid, qid], ORDER_BOOK_POLL_MS);
  const trades = usePoll(() => (pair ? chain.db<any[]>('get_trade_history', qid, tid, toChainTime(Date.now()), toChainTime(Date.now() - 30 * 86400_000), 40) : Promise.resolve([])), [tid, qid], 15000);
  const tfObj = TIMEFRAMES.find((x) => x.key === tf)!;
  const poolsReady = m.pools.length > 0;
  const candles = usePoll(() => (pair ? loadCandles(pair.token, pair.quote, tfObj, m.pools) : Promise.resolve({ candles: [] as Candle[], source: 'book' as const })), [tid, qid, tf, poolsReady], 60000);

  const bids = useMemo(() => bookSide(book.data?.bids ?? []), [book.data]);
  const asks = useMemo(() => bookSide(book.data?.asks ?? []), [book.data]);
  const poolIds = useMemo(() => tradeSwapPoolIds(m.pools, tid, qid), [m.pools, tid, qid]);
  const pairPools = useMemo(() => m.pools.filter((p) => p.asset_a === tid || p.asset_b === tid), [m.pools, tid]);
  const poolPrice = useMemo(() => {
    let best: number | null = null, depth = 0;
    for (const p of m.pools) {
      if (!pair) break;
      const aIsT = p.asset_a === tid && p.asset_b === qid, bIsT = p.asset_b === tid && p.asset_a === qid;
      if (!aIsT && !bIsT) continue;
      const tb = Number(aIsT ? p.balance_a : p.balance_b) / 10 ** pair.token.precision, qb = Number(aIsT ? p.balance_b : p.balance_a) / 10 ** pair.quote.precision;
      if (qb > depth && tb > 0) { depth = qb; best = qb / tb; }
    }
    return best;
  }, [m.pools, pair, tid, qid]);

  // one fixed number of decimals per column for the whole market, so book + trades line up (tabular numerals)
  const dec = useMemo(() => {
    const tr = (trades.data ?? []) as any[];
    const prices = [...bids.slice(0, 12), ...asks.slice(0, 12)].map((r) => r.price).concat(tr.map((x) => Number(x.price)));
    const sizes = [...bids.slice(0, 12), ...asks.slice(0, 12)].map((r) => r.amount).concat(tr.map((x) => Number(x.amount)));
    const totals = [...bids.slice(0, 12), ...asks.slice(0, 12)].map((r) => r.total);
    return { p: priceDecimals(prices), a: amountDecimals(sizes, pair?.token.precision ?? 5), q: amountDecimals(totals, pair?.quote.precision ?? 5) };
  }, [bids, asks, trades.data, pair]);
  if (err) return <div className="page"><div className="empty-state"><Icon name="info" size={28} /><p>{err}</p><a href={tokensHref()}>{SHOW_TOKENS ? t('返回代币列表', 'Back to tokens') : t('返回 Swap', 'Back to Swap')}</a></div></div>;
  if (!pair) return <div className="page"><div className="empty-state muted">{t('加载中…', 'Loading…')}</div></div>;
  const { token, quote } = pair;
  const wl = wlById.get(token.id);
  const wlQuote = wlById.get(quote.id);
  const verified = WHITELIST.map((w) => ({ id: w.id, symbol: w.symbol }));
  const tokenLookalike = !wl ? lookalikeOf(token.symbol, verified, token.id) : null;
  const quoteLookalike = !wlQuote ? lookalikeOf(quote.symbol, verified, quote.id) : null;
  const lookalikeHit = tokenLookalike || quoteLookalike;
  const bookStale = !!(book.stale && book.data);
  const last = Number(ticker.data?.latest) || null;
  const quoteUsd = quote.id === '1.3.0' ? m.btsUsd : m.tokens.find((x) => x.id === quote.id)?.priceUsd ?? null;
  const priceUsd = last && quoteUsd ? last * quoteUsd : m.tokens.find((x) => x.id === token.id)?.priceUsd ?? null;
  const liq = m.liquidity.get(token.id);
  const tvlUsd = liq && m.btsUsd ? liq.tvl_bts * m.btsUsd : null;
  const tokRow = m.tokens.find((x) => x.id === token.id);
  const vol24Usd = quote.id === '1.3.0' && tokRow && m.btsUsd ? tokRow.volume24hBts * m.btsUsd : quoteUsd ? (Number(ticker.data?.base_volume) || 0) * quoteUsd : null;
  const sp = spread(bids[0]?.price, asks[0]?.price);
  const myOrders = w.orders.filter((o) => { const ids = [o.sell_price.base.asset_id, o.sell_price.quote.asset_id]; return ids.includes(tid) && ids.includes(qid); });
  const checkedOrders = myOrders.filter((o) => checked.has(o.id));
  const allOn = myOrders.length > 0 && myOrders.every((o) => checked.has(o.id));
  const toggleCheck = (id: string) => setChecked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const look = (id: string) => {
    if (id === token.id) return { symbol: token.symbol, precision: token.precision };
    if (id === quote.id) return { symbol: quote.symbol, precision: quote.precision };
    const a = m.assets.get(id);
    return a ? { symbol: a.symbol, precision: a.precision } : undefined;
  };
  const maxCum = Math.max(bids[bids.length - 1]?.cum ?? 0, asks[asks.length - 1]?.cum ?? 0, 1e-12);
  const pick = (fill: BookClickFill) => { if (bookStale) return; setMode('limit'); setPicked({ v: fill.price, amount: fill.amount, n: Date.now() }); };
  const shownAsks = displayedBookRows(asks, 'asks');
  const shownBids = displayedBookRows(bids, 'bids');
  const pickAsk = (displayIndex: number) => {
    const fill = bookClickFill(asks, displayedBookLevel('asks', displayIndex, shownAsks.length), token.precision);
    if (fill) pick(fill);
  };
  const pickBid = (displayIndex: number) => {
    const fill = bookClickFill(bids, displayedBookLevel('bids', displayIndex, shownBids.length), token.precision);
    if (fill) pick(fill);
  };
  const cancel = async (id: string) => {
    if (!cancelLock.current.tryAcquire()) return;
    setCancelBusy(true);
    try { const r = await w.sign([cancelOrderOp(w.account!.id, id)]); toast({ kind: 'ok', text: t('取消挂单已提交', 'Cancel submitted'), link: explorer('tx', r.txid) }); }
    catch (e) { toast({ kind: 'err', text: formatTradeError(e, t) }); }
    finally { cancelLock.current.release(); setCancelBusy(false); }
  };

  return (
    <div className={`page token-page m-view-${mView}`} data-testid="token-page" data-symbol={token.symbol}>
      <div className="token-head">
        <TokenIcon id={token.id} symbol={token.symbol} size={40} />
        <div className="th-name">
          <h1>{token.symbol} {wl ? <Verified title={t('已验证资产', 'Verified')} /> : <span className="tag-unverified">{t('未验证', 'Unverified')}</span>}</h1>
          <span className="muted small">{listedAssetName(token.symbol, wl?.name) || token.id} · <a href={explorer('asset', token.symbol)} target="_blank" rel="noreferrer">{token.id}</a>{!wl ? <> · {t('发行人', 'Issuer')} {token.issuer}</> : null}</span>
        </div>
        <div className="th-price" data-testid="token-price">
          <div className="big">{fmtPrice(last)} <span className="muted small">{quote.symbol}</span></div>
          <div className="small">{fmtUsd(priceUsd)} · <Pct v={ticker.data ? Number(ticker.data.percent_change) : null} /></div>
        </div>
        <div className="stats">
          <div><span className="muted small">{t('24h 成交量', '24h volume')}</span><b data-testid="token-vol">{vol24Usd != null ? fmtCompact(vol24Usd, '$') : '—'}</b></div>
          <div><span className="muted small">{t('流动池 TVL', 'Pool TVL')}</span><b data-testid="token-tvl">{tvlUsd != null ? fmtCompact(tvlUsd, '$') : '—'}</b></div>
          <div><span className="muted small">{t('流动池', 'Pools')}</span><b>{liq?.pools ?? 0}</b></div>
          <div><span className="muted small">{t('买卖价差', 'Spread')}</span><b>{sp ? `${sp.pct.toFixed(2)}%` : '—'}</b></div>
        </div>
        <label className="quote-select">
          <span className="muted small">{t('计价', 'Quote')}</span>
          <select value={quote.symbol} onChange={(e) => { location.hash = href({ page: 'token', symbol: token.symbol, quote: e.target.value }); }} data-testid="quote-select">
            {tradeQuoteChoices(token.symbol, quote.symbol).map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      </div>
      {!wl ? <div className="banner warn" data-testid="unverified-base">{t(`基础资产 ${token.symbol} 未验证。资产 ID ${token.id}，发行人 ${token.issuer}。请核对后再交易。`, `Base asset ${token.symbol} is unverified. Asset ID ${token.id}, issuer ${token.issuer}. Check both before trading.`)}</div> : null}
      {!wlQuote ? <div className="banner warn" data-testid="unverified-quote">{t(`计价资产 ${quote.symbol} 未验证。资产 ID ${quote.id}，发行人 ${quote.issuer}。请核对后再交易。`, `Quote asset ${quote.symbol} is unverified. Asset ID ${quote.id}, issuer ${quote.issuer}. Check both before trading.`)}</div> : null}
      {lookalikeHit ? (
        <div className="banner bad" data-testid="lookalike-warn">
          {tokenLookalike ? t(`${token.symbol} 的符号与已验证资产 ${tokenLookalike} 相似，可能是仿冒资产。`, `${token.symbol} looks like verified asset ${tokenLookalike} and may be an imitation.`) : null}
          {quoteLookalike ? t(` ${quote.symbol} 的符号与已验证资产 ${quoteLookalike} 相似，可能是仿冒资产。`, ` ${quote.symbol} looks like verified asset ${quoteLookalike} and may be an imitation.`) : null}
          <label className="check">
            <input type="checkbox" checked={lookalikeAck} onChange={(e) => setLookalikeAck(e.target.checked)} data-testid="lookalike-ack" />
            {t('我已核对该资产 ID 与发行人，确认继续交易', 'I checked the asset ID and issuer, and I want to continue')}
          </label>
        </div>
      ) : null}

      <div className={`trade-grid m-view-${mView}`}>
        <div className="col-main">
          <Panel className="chart-panel" testid="chart-panel" title={<span>{token.symbol}/{quote.symbol} {candles.data ? <span className="src-tag" data-testid="chart-source">{candles.data.source === 'pool' ? t('流动池成交', 'Pool swaps') : t('订单簿成交', 'Order book')}</span> : null}</span>} right={
            <div className="chart-tools">
              <Tabs value={tf} onChange={setTf} testid="tf" className="pill" items={TIMEFRAMES.map((x) => ({ id: x.key, label: x.key }))} />
              <Tabs value={chartMode} onChange={setChartMode} testid="chart-mode" className="pill" items={[{ id: 'candle', label: <Icon name="candle" size={14} /> }, { id: 'line', label: <Icon name="line" size={14} /> }]} />
            </div>
          }>
            {candles.data ? <PriceChart candles={candles.data.candles} mode={chartMode} span={tfObj.span} bucket={tfObj.bucket * tfObj.group} lang={lang} quote={quote.symbol} /> : <div className="chart"><div className="chart-empty muted">{candles.error ? formatTradeError(candles.error, t) : t('加载图表…', 'Loading chart…')}</div></div>}
          </Panel>
          <div className="m-token-tabs m-only" data-testid="m-token-tabs">
            <Tabs value={mView} onChange={(v) => { setMView(v); if (v === 'book' || v === 'trades' || v === 'mine') setSide(v); if (v === 'pools' || v === 'about' || v === 'orders') setBottom(v === 'about' ? 'about' : v === 'pools' ? 'pools' : 'orders'); }} testid="m-token-tab" className="m-seg" items={[
              { id: 'book', label: t('订单簿', 'Order book') },
              { id: 'trades', label: t('成交', 'Trades') },
              { id: 'mine', label: t('我的成交', 'My fills') },
              { id: 'trade', label: t('交易', 'Trade') },
              { id: 'orders', label: t('挂单', 'Orders') },
              { id: 'pools', label: t('流动池', 'Pools') },
              { id: 'about', label: t('关于', 'About') },
            ]} />
          </div>
          <Panel className="bottom-panel" testid="bottom-panel">
            <Tabs value={bottom} onChange={setBottom} testid="bottom" items={[
              { id: 'orders', label: `${t('我的挂单', 'Open orders')}${w.account ? t(`（${myOrders.length}）`, ` (${myOrders.length})`) : ''}` },
              { id: 'pools', label: `${t('流动池', 'Pools')}${t(`（${pairPools.length}）`, ` (${pairPools.length})`)}` },
              { id: 'about', label: t('关于', 'About') },
            ]} />
            {bottom === 'orders' ? (
              !w.account ? <div className="empty-state small muted">{t('连接钱包后查看你在此市场的挂单', 'Connect your wallet to see your orders in this market')}</div> : (
                <>
                  {w.orders.length || myOrders.length ? (
                    <div className="order-toolbar" data-testid="market-orders-toolbar">
                      {checkedOrders.length ? <button type="button" className="small-btn" onClick={() => setCancelOrders(checkedOrders)} data-testid="cancel-selected">{t(`撤销所选（${checkedOrders.length}）`, `Cancel selected (${checkedOrders.length})`)}</button> : null}
                      {myOrders.length ? <button type="button" className="small-btn" onClick={() => setCancelOrders(myOrders)} data-testid="cancel-market">{t('撤销本市场全部挂单', 'Cancel all in this market')}</button> : null}
                      {w.orders.length ? <button type="button" className="small-btn" onClick={() => setCancelOrders(w.orders)} data-testid="cancel-all">{t('全撤', 'Cancel all')}</button> : null}
                    </div>
                  ) : null}
                  {!myOrders.length ? <div className="empty-state small muted" data-testid="no-orders">{t('此市场没有挂单', 'No open orders in this market')}</div> : (
                  <div className="tbl-wrap"><table className="tbl" data-testid="open-orders">
                    <thead><tr>
                      <th className="check"><input ref={(el) => { if (el) el.indeterminate = checkedOrders.length > 0 && !allOn; }} type="checkbox" className="order-check" checked={allOn} onChange={() => setChecked(allOn ? new Set() : new Set(myOrders.map((o) => o.id)))} aria-label={t('全选挂单', 'Select all orders')} data-testid="market-check-all" /></th>
                      <th>{t('方向', 'Side')}</th><th>{t('价格', 'Price')}</th><th>{t('数量', 'Amount')}</th><th>{t('过期', 'Expires')}</th><th />
                    </tr></thead>
                    <tbody>{myOrders.map((o) => {
                      const op = orderPrice(o, tid, { [tid]: token.precision, [qid]: quote.precision });
                      const forSale = Number(o.for_sale) / 10 ** (o.sell_price.base.asset_id === tid ? token.precision : quote.precision);
                      const amt = op.side === 'sell' ? forSale : forSale / op.price;
                      return <tr key={o.id}>
                        <td className="check"><input type="checkbox" className="order-check" checked={checked.has(o.id)} onChange={() => toggleCheck(o.id)} aria-label={t('选择这笔挂单', 'Select this order')} data-testid="order-check" /></td>
                        <td className={op.side === 'buy' ? 'up' : 'down'}>{op.side === 'buy' ? t('买', 'Buy') : t('卖', 'Sell')}</td><td>{fmtPrice(op.price)}</td><td>{fmtPrice(amt)} {token.symbol}</td><td className="muted">{isPermanentExpiration(o.expiration) ? t('永久', 'Never') : new Date(fromChainTime(o.expiration)).toLocaleDateString()}</td><td>
                        <button type="button" className="small-btn" onClick={() => setEditing(editing === o.id ? null : o.id)} data-testid="edit-order">{t('改单', 'Update')}</button>
                        <button type="button" className="small-btn" disabled={cancelBusy} onClick={() => void cancel(o.id)} data-testid="cancel-order">{t('取消', 'Cancel')}</button>
                        {editing === o.id && w.account ? <EditOrder order={o} accountId={w.account.id} precision={(id) => (id === tid ? token.precision : quote.precision)} onSubmit={async (opn) => { const r = await w.sign([opn]); toast({ kind: 'ok', text: t('改单已提交', 'Update submitted'), link: explorer('tx', r.txid) }); setEditing(null); }} /> : null}
                      </td></tr>;
                    })}</tbody>
                  </table></div>
                  )}
                </>
              )
            ) : bottom === 'pools' ? (
              <table className="tbl" data-testid="pools-table">
                <thead><tr><th>{t('流动池', 'Pool')}</th><th>{t('交易对', 'Pair')}</th><th>{t('余额', 'Balances')}</th><th>{t('流动池手续费', 'Pool fee')}</th></tr></thead>
                <tbody>{pairPools.slice().sort((a, b) => Number(b.asset_a === tid ? b.balance_a : b.balance_b) - Number(a.asset_a === tid ? a.balance_a : a.balance_b)).slice(0, 12).map((p) => {
                  const A = m.assets.get(p.asset_a), B = m.assets.get(p.asset_b);
                  return <tr key={p.id}><td><a href={explorer('pool', p.id)} target="_blank" rel="noreferrer">{p.id}</a></td><td>{A?.symbol}/{B?.symbol}</td><td className="muted">{A ? fmtCompact(Number(p.balance_a) / 10 ** A.precision) : ''} {A?.symbol} · {B ? fmtCompact(Number(p.balance_b) / 10 ** B.precision) : ''} {B?.symbol}</td><td>{(p.taker_fee_percent / 100).toFixed(2)}%</td></tr>;
                })}</tbody>
              </table>
            ) : (
              <div className="about small">
                <p><b>{listedAssetName(token.symbol, wl?.name)}</b></p>
                <p className="muted">{t('发行账户', 'Issuer')}：{wl?.issuer ?? token.issuer} · {t('精度', 'Precision')}：{token.precision}{wl?.website ? <> · <a href={wl.website} target="_blank" rel="noreferrer">{wl.website}</a></> : null}</p>
                {!wl ? <p className="warn-box">{t(`此资产尚未验证。资产 ID ${token.id}，发行人 ${token.issuer}。请核对后再交易，谨防仿冒。`, `This asset is not verified. Asset ID ${token.id}, issuer ${token.issuer}. Check both before trading and beware of imitations.`)}</p> : null}
                {!wlQuote ? <p className="warn-box">{t(`计价资产 ${quote.symbol} 尚未验证。资产 ID ${quote.id}，发行人 ${quote.issuer}。`, `Quote asset ${quote.symbol} is not verified. Asset ID ${quote.id}, issuer ${quote.issuer}.`)}</p> : null}
              </div>
            )}
          </Panel>
        </div>

        <Panel className="col-book" testid="book-panel">
          <Tabs value={side} onChange={setSide} testid="book-tab" items={[{ id: 'book', label: t('订单簿', 'Order book') }, { id: 'trades', label: t('最近成交', 'Trades') }, { id: 'mine', label: t('我的成交', 'My fills') }]} />
          {side === 'book' ? (
            <div className={`book${bookStale ? ' stale' : ''}`} data-testid="order-book" data-stale={bookStale ? '1' : '0'}>
              {bookStale ? <div className="warn-box small" data-testid="book-stale">{t('盘口数据已过期，暂停点价填入，等待新数据。', 'The order book is out of date. Clicking a price is paused until new data arrives.')}</div> : null}
              <div className="book-row head muted small"><span>{t('价格', 'Price')} ({quote.symbol})</span><span>{t('数量', 'Size')} ({token.symbol})</span><span>{t('合计', 'Total')}</span></div>
              <div className="asks">{shownAsks.map((r, i) => (
                <button key={`a${r.price}`} className="book-row ask" disabled={bookStale} onClick={() => pickAsk(i)} style={{ ['--d' as any]: `${(r.cum / maxCum) * 100}%` }}>
                  <span className="down">{fmtFixed(r.price, dec.p)}</span><span>{fmtFixed(r.amount, dec.a)}</span><span className="muted">{fmtFixed(r.total, dec.q)}</span>
                </button>))}
              </div>
              <div className="book-mid"><b className={ticker.data && Number(ticker.data.percent_change) < 0 ? 'down' : 'up'}>{last ? fmtFixed(last, dec.p) : '—'}</b><span className="muted small">{fmtUsd(priceUsd)}</span>{sp ? <span className="muted small">{t('价差', 'Spread')} {sp.pct.toFixed(2)}%</span> : null}</div>
              <div className="bids">{shownBids.map((r, i) => (
                <button key={`b${r.price}`} className="book-row bid" disabled={bookStale} onClick={() => pickBid(i)} style={{ ['--d' as any]: `${(r.cum / maxCum) * 100}%` }}>
                  <span className="up">{fmtFixed(r.price, dec.p)}</span><span>{fmtFixed(r.amount, dec.a)}</span><span className="muted">{fmtFixed(r.total, dec.q)}</span>
                </button>))}
              </div>
              {!bids.length && !asks.length ? <div className="empty-state small muted">{t('订单簿为空', 'Order book is empty')}</div> : null}
            </div>
          ) : side === 'trades' ? (
            <div className="book trades" data-testid="trades">
              <div className="book-row head muted small"><span>{t('价格', 'Price')} ({quote.symbol})</span><span>{t('数量', 'Size')} ({token.symbol})</span><span>{t('时间', 'Time')}</span></div>
              {(trades.data ?? []).map((x: any) => (
                <div key={`${x.sequence}-${x.date}`} className="book-row">
                  <span className={x.type === 'buy' ? 'up' : 'down'}>{fmtFixed(Number(x.price), dec.p)}</span><span>{fmtFixed(Number(x.amount), dec.a)}</span>
                  <span className="muted" title={new Date(fromChainTime(x.date)).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', { hour12: false })}>{fmtTradeTime(fromChainTime(x.date))}</span>
                </div>
              ))}
              {trades.data && !trades.data.length ? <div className="empty-state small muted">{t('近 30 天没有订单簿成交', 'No order-book trades in 30 days')}</div> : null}
            </div>
          ) : <MyFills token={token} quote={quote} />}
        </Panel>

        <div className="col-trade">
          <TradePanel token={token} quote={quote} poolIds={poolIds} book={{ bid: bids[0]?.price, ask: asks[0]?.price }} last={last} poolPrice={poolPrice} pickedPrice={picked} mode={mode} setMode={setMode} submitBlocked={lookalikeHit && !lookalikeAck ? t('请先确认仿冒风险', 'Confirm the imitation warning first') : null} />
          <p className="fine muted"><a href={href({ page: 'swap', pay: quote.symbol, recv: token.symbol })} data-testid="token-swap-link">{t(`用 ${quote.symbol} 兑换 ${token.symbol}`, `Swap ${quote.symbol} for ${token.symbol}`)}</a></p>
          {w.account ? (
            <Panel className="mini-bal" testid="mini-balances" title={t('你的余额', 'Your balances')}>
              {[token, quote].map((a) => <div key={a.id} className="mini-row"><TokenIcon id={a.id} symbol={a.symbol} size={20} /><span className="grow">{a.symbol}</span><b>{formatAmount(w.balanceOf(a.id), a.precision)}</b></div>)}
            </Panel>
          ) : null}
        </div>
      </div>
      {cancelOrders && w.account ? <CancelOrdersDialog accountId={w.account.id} orders={cancelOrders} look={look} onClose={() => setCancelOrders(null)} /> : null}
    </div>
  );
}
