import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { chain } from '../lib/chain';
import { useMarket, wlById, type ChainAsset } from '../lib/data';
import { formatAmount, plainAmount, amountFromPrice, parseAmount } from '../../../../src/lib/amount';
import { formatOrderPrice, markupLimitPrice, marketMid, displayPrice, type MarketMid } from '../../../../src/lib/market-mid';
import { cancelOrderOp, limitOrderOp } from '../lib/wallet';
import {
  assetWithExactSymbol, parseGraphenePercent, takeProfitExpirationSeconds, type TakeProfitMode,
} from '../../../../src/lib/limit-order';
import {
  DEFAULT_LIMIT_RECV_SYMBOL, DEFAULT_LIMIT_SELL_SYMBOL, LIMIT_ORDER_DAY_CHIPS, LIMIT_ORDER_PCT_CHIPS,
  applyInvertedPriceInput, canPlaceLimitOrder, describeOpenLimitOrder, invertLimitPriceText,
  isLimitDayChip, limitDaysFromInput, limitExpirationFromDays, resolveLimitPlaceAmounts,
  sellAmountFromReceive, shownLimitPrice, typedLimitPrice,
} from '../../../../src/lib/limit-order-form';
import { HelpTip } from '../../../../src/lib/help-tip';
import { createSubmitLock } from '../lib/submit-lock';
import { formatTradeError } from '../lib/errors';
import { priceBtsOf, swapPickerSearchText, usdValueOf, type PickerAsset } from '../lib/swap-picker';
import { fetchAggregatorAssets, type AggregatorAsset } from '../../../../src/lib/aggregator';
import { bucketToPairCandle, type MarketCandle } from '../../../../src/lib/market-candles';
import { invertCandle } from '../../../../src/lib/market-candles';
import { ConnectButton } from './Header';
import { Icon, TokenIcon, Verified, explorer, useToast } from './ui';
import { TokenPicker } from './TokenPicker';
import { PriceChart } from './Chart';
import { EditOrder } from './EditOrder';
import { CancelOrdersDialog } from './CancelOrdersDialog';
import type { LimitOrder } from '../lib/wallet-ctx';

function asChain(a: AggregatorAsset | ChainAsset): ChainAsset {
  return {
    id: a.id,
    symbol: a.symbol,
    precision: a.precision,
    issuer: 'issuer' in a ? a.issuer : '',
    options: 'options' in a && a.options ? a.options : { flags: 0, market_fee_percent: 0, max_market_fee: 0 },
  };
}

export function SwapLimitForm({ submitBlocked }: { submitBlocked?: string | null }) {
  const t = useT();
  const { lang } = useLang();
  const w = useWallet();
  const m = useMarket();
  const toast = useToast();
  const [assets, setAssets] = useState<AggregatorAsset[]>([]);
  const [sell, setSell] = useState<ChainAsset | null>(null);
  const [recv, setRecv] = useState<ChainAsset | null>(null);
  const [picker, setPicker] = useState<'sell' | 'buy' | null>(null);
  const [amount, setAmount] = useState('');
  const [buyAmt, setBuyAmt] = useState('');
  const [price, setPrice] = useState('');
  const [priceInv, setPriceInv] = useState(false);
  const [side, setSide] = useState<'sell' | 'buy'>('sell');
  const [pctPick, setPctPick] = useState<'market' | '1' | '5' | '10' | null>('market');
  const [showChart, setShowChart] = useState(false);
  const [candles, setCandles] = useState<MarketCandle[]>([]);
  const [chartBusy, setChartBusy] = useState(false);
  const [days, setDays] = useState('forever');
  const [fok, setFok] = useState(false);
  const [tpMode, setTpMode] = useState<TakeProfitMode>('none');
  const [tpSpread, setTpSpread] = useState('1');
  const [tpSize, setTpSize] = useState('100');
  const [tpDays, setTpDays] = useState('forever');
  const [mid, setMid] = useState<MarketMid | null>(null);
  const [midBusy, setMidBusy] = useState(false);
  const [priceAuto, setPriceAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [cancelOrders, setCancelOrders] = useState<LimitOrder[] | null>(null);
  const lock = useRef(createSubmitLock());

  useEffect(() => {
    let alive = true;
    void fetchAggregatorAssets().then((list) => { if (alive) setAssets(list); }, () => { if (alive) setAssets([]); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const ids = [...new Set([DEFAULT_LIMIT_SELL_SYMBOL, DEFAULT_LIMIT_RECV_SYMBOL, ...assets.map((a) => a.id), ...w.balances.map((b) => b.asset_id), ...w.orders.flatMap((o) => [o.sell_price.base.asset_id, o.sell_price.quote.asset_id])])];
    if (ids.length) void m.loadAssets(ids);
  }, [assets, w.balances, w.orders, m.loadAssets]);

  useEffect(() => {
    if (sell && recv) return;
    const sellHit = assetWithExactSymbol([...m.assets.values()], DEFAULT_LIMIT_SELL_SYMBOL) ?? [...m.assets.values()].find((a) => a.symbol === DEFAULT_LIMIT_SELL_SYMBOL);
    const recvHit = assetWithExactSymbol([...m.assets.values()], DEFAULT_LIMIT_RECV_SYMBOL) ?? [...m.assets.values()].find((a) => a.symbol === DEFAULT_LIMIT_RECV_SYMBOL);
    if (!sell && sellHit) setSell(sellHit);
    if (!recv && recvHit && recvHit.symbol === DEFAULT_LIMIT_RECV_SYMBOL) setRecv(recvHit);
  }, [m.assets, sell, recv]);

  const loadMid = (applyPrice: boolean) => {
    if (!sell || !recv || sell.id === recv.id) { setMid(null); return; }
    const pair = `${sell.id}/${recv.id}`;
    setMidBusy(true);
    void Promise.all([
      chain.db<any>('get_ticker', recv.id, sell.id).catch(() => null),
      chain.db<any[]>('get_liquidity_pools_by_both_assets', sell.id, recv.id, 20).catch(() => [] as any[]),
    ]).then(([ticker, pools]) => {
      if (`${sell.id}/${recv.id}` !== pair) return;
      let pool: number | null = null, depth = 0n;
      for (const p of pools ?? []) {
        const bs = BigInt(p.asset_a === sell.id ? p.balance_a : p.balance_b);
        const br = BigInt(p.asset_a === sell.id ? p.balance_b : p.balance_a);
        if (bs > 0n && br > 0n && bs > depth) {
          depth = bs;
          pool = (Number(br) / 10 ** recv.precision) / (Number(bs) / 10 ** sell.precision);
        }
      }
      const next = marketMid({ bid: ticker?.highest_bid, ask: ticker?.lowest_ask, last: ticker?.latest, pool });
      setMid(next);
      if (applyPrice && next.mid != null) {
        setPrice(formatOrderPrice(next.mid, recv.precision));
        setPriceAuto(true);
        setPctPick('market');
        setPriceInv(false);
      }
    }, () => setMid(null)).finally(() => setMidBusy(false));
  };

  useEffect(() => { setPriceAuto(true); loadMid(true); }, [sell?.id, recv?.id]);

  useEffect(() => {
    if (!showChart || !sell || !recv || sell.id === recv.id) { setCandles([]); return; }
    let alive = true;
    setChartBusy(true);
    const end = Date.now();
    const start = end - 7 * 86400_000;
    const toChain = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19);
    void chain.history<any[]>('get_market_history', sell.id, recv.id, 3600, toChain(start), toChain(end)).then((rows) => {
      if (!alive) return;
      const precision = { [sell.id]: sell.precision, [recv.id]: recv.precision };
      const out: MarketCandle[] = [];
      for (const b of rows ?? []) {
        const c = bucketToPairCandle(b, sell.id, recv.id, precision);
        if (c && !out.some((x) => x.t === c.t)) out.push(c);
      }
      out.sort((a, b) => a.t - b.t);
      setCandles(out);
    }, () => { if (alive) setCandles([]); }).finally(() => { if (alive) setChartBusy(false); });
    return () => { alive = false; };
  }, [showChart, sell?.id, recv?.id, sell?.precision, recv?.precision]);

  const pickerAssets = useMemo<PickerAsset[]>(() => {
    const source = assets.length ? assets : [sell, recv].filter(Boolean) as ChainAsset[];
    return source.map((a) => {
      const chainA = m.assets.get(a.id);
      const precision = chainA?.precision ?? a.precision;
      const wl = wlById.get(a.id);
      const bal = w.account ? w.balanceOf(a.id) : 0n;
      const units = Number(bal) / 10 ** precision;
      return {
        id: a.id,
        symbol: a.symbol,
        precision,
        hub: 'hub' in a ? a.hub : undefined,
        name: wl?.name ?? '',
        searchText: swapPickerSearchText({ verified: !!wl, whitelistName: wl?.name }),
        balanceRaw: bal,
        units: Number.isFinite(units) ? units : 0,
        usd: w.account && bal > 0n ? usdValueOf(units, priceBtsOf(a.id, m.tokens, m.liquidity), m.btsUsd) : null,
        verified: !!wl,
        tvlBts: m.liquidity.get(a.id)?.tvl_bts ?? null,
      };
    });
  }, [assets, sell, recv, w.account, w.balances, m.assets, m.tokens, m.liquidity, m.btsUsd]);

  const px = typedLimitPrice(price, priceInv, recv?.precision ?? 8);
  let recvEst = '';
  let sellEst = '';
  try {
    if (sell && recv && amount && px && side === 'sell') recvEst = formatAmount(amountFromPrice(parseAmount(amount, sell.precision), sell.precision, recv.precision, px).toString(), recv.precision);
  } catch { recvEst = ''; }
  try {
    if (sell && recv && buyAmt && px && side === 'buy') sellEst = formatAmount(sellAmountFromReceive(parseAmount(buyAmt, recv.precision), sell.precision, recv.precision, px).toString(), sell.precision);
  } catch { sellEst = ''; }

  const sellBal = sell && w.account ? w.balanceOf(sell.id) : null;
  const buyBal = recv && w.account ? w.balanceOf(recv.id) : null;
  const canPlace = !!w.account && canPlaceLimitOrder({
    sellId: sell?.id, receiveId: recv?.id, price: px, side, sellAmount: amount, buyAmount: buyAmt,
  }) && !w.signBlocked && !submitBlocked && !busy;

  const applyPct = (pct: number | 'market') => {
    if (mid?.mid == null || !recv) return;
    const next = pct === 'market' ? mid.mid : markupLimitPrice(mid.mid, pct);
    setPrice(formatOrderPrice(next, recv.precision));
    setPriceAuto(pct === 'market');
    setPriceInv(false);
    setPctPick(pct === 'market' ? 'market' : String(pct) as '1' | '5' | '10');
  };
  const shownPrice = shownLimitPrice(price, priceInv, sell?.precision ?? 8);
  const onPriceInput = (raw: string) => {
    setPriceAuto(false);
    setPctPick(null);
    const next = applyInvertedPriceInput(raw, priceInv, recv?.precision ?? 8);
    if (!priceInv) { setPrice(next); return; }
    if (!raw.trim()) { setPrice(''); return; }
    if (next) setPrice(next);
  };
  const quoteSym = priceInv ? (sell?.symbol ?? '—') : (recv?.symbol ?? '—');
  const baseAst = priceInv ? recv : sell;

  const swapPair = () => {
    const nextSell = recv, nextRecv = sell;
    setSell(nextSell); setRecv(nextRecv);
    setAmount(side === 'buy' ? buyAmt : recvEst.replace(/,/g, ''));
    setBuyAmt(side === 'sell' ? amount : sellEst.replace(/,/g, ''));
    if (price) setPrice(invertLimitPriceText(typedLimitPrice(price, priceInv, recv?.precision ?? 8), nextRecv?.precision ?? 8) || price);
    setPriceInv(false);
    setSide((s) => (s === 'sell' ? 'buy' : 'sell'));
    setPctPick(null);
  };

  const applyPicked = async (which: 'sell' | 'buy', picked: PickerAsset) => {
    const loaded = (await m.loadAssets([picked.id]))[0];
    const ast = loaded ?? asChain(picked);
    if (which === 'sell') {
      if (recv && ast.id === recv.id) { swapPair(); setPicker(null); return; }
      setSell(ast);
    } else {
      if (sell && ast.id === sell.id) { swapPair(); setPicker(null); return; }
      setRecv(ast);
    }
    setPicker(null);
  };

  const resetForm = () => {
    setAmount(''); setBuyAmt(''); setFormError(null); setDays('forever'); setFok(false);
    setTpMode('none'); setTpSpread('1'); setTpSize('100'); setTpDays('forever');
    setPriceInv(false); setPctPick('market');
    loadMid(true);
  };

  const submit = async () => {
    if (!canPlace || !w.account || !sell || !recv) return;
    if (!lock.current.tryAcquire()) return;
    setBusy(true);
    setFormError(null);
    try {
      const { sellAmt, recvAmt } = resolveLimitPlaceAmounts({
        side, sellAmount: amount, buyAmount: buyAmt, price: px,
        sellPrecision: sell.precision, receivePrecision: recv.precision,
      });
      let takeProfit: { mode: 'once' | 'loop'; spreadPercent: number; sizePercent: number; expirationSeconds: number } | null = null;
      if (tpMode !== 'none') {
        takeProfit = {
          mode: tpMode,
          spreadPercent: parseGraphenePercent(tpSpread, t('止盈价差', 'Take-profit spread')),
          sizePercent: parseGraphenePercent(tpSize, t('止盈数量', 'Take-profit size')),
          expirationSeconds: tpDays === 'forever' ? takeProfitExpirationSeconds('forever') : takeProfitExpirationSeconds(Number(tpDays) || 28),
        };
      }
      const op = limitOrderOp(
        w.account.id,
        { amount: sellAmt, asset_id: sell.id },
        { amount: recvAmt, asset_id: recv.id },
        limitExpirationFromDays(days),
        takeProfit,
        fok,
      );
      const r = await w.sign([op]);
      toast({ kind: 'ok', text: r.broadcasted ? `${t('挂单已提交', 'Order placed')} · ${t('交易号', 'Transaction')} ${r.txid.slice(0, 10)}…` : `${t('已在钱包中签名', 'Signed in wallet')} ${r.txid.slice(0, 10)}…`, link: explorer('tx', r.txid) });
      setAmount(''); setBuyAmt('');
      void w.refresh();
    } catch (e) {
      setFormError(formatTradeError(e, t));
      toast({ kind: 'err', text: formatTradeError(e, t) });
    } finally { lock.current.release(); setBusy(false); }
  };

  const cancel = async (id: string) => {
    if (!w.account) return;
    try {
      const r = await w.sign([cancelOrderOp(w.account.id, id)]);
      toast({ kind: 'ok', text: t('取消挂单已提交', 'Cancel submitted'), link: explorer('tx', r.txid) });
      void w.refresh();
    } catch (e) { toast({ kind: 'err', text: formatTradeError(e, t) }); }
  };

  const look = (id: string) => {
    const a = m.assets.get(id);
    return a ? { symbol: a.symbol, precision: a.precision } : undefined;
  };

  return (
    <div className="swap-card swap-limit-card" data-testid="swap-limit-form">
      <div className="limit-form" data-testid="limit-form">
        {showChart ? (
          <div className="limit-chart-panel" data-testid="order-chart-panel">
            {chartBusy ? <div className="chart chart-empty muted">{t('加载图表…', 'Loading chart…')}</div> : (
              <PriceChart compact candles={priceInv ? candles.map(invertCandle) : candles} mode="line" span={7 * 86400} bucket={3600} lang={lang === 'en' ? 'en' : 'zh'} quote={priceInv ? (sell?.symbol ?? '') : (recv?.symbol ?? '')} />
            )}
          </div>
        ) : null}
        <div className="limit-card" data-testid="order-price-card">
          <div className="limit-card-head">
            {baseAst ? (
              <span className="small muted limit-price-label" data-testid="order-price-label">
                {t('当 1', 'When 1')}
                <span className="limit-price-base">
                  <TokenIcon id={baseAst.id} symbol={baseAst.symbol} size={16} />
                  <b data-testid="order-price-base">{baseAst.symbol}</b>
                </span>
                {t('价值', 'is worth')}
              </span>
            ) : <span className="small muted" data-testid="order-price-label">{t('限价', 'Limit price')}</span>}
            <span className="limit-price-actions">
              <button type="button" className={`icon-btn limit-chart${showChart ? ' on' : ''}`} data-testid="order-chart" aria-label={t('价格走势', 'Price chart')} onClick={() => setShowChart((v) => !v)}><Icon name="candles" size={18} /></button>
              <button type="button" className="icon-btn" data-testid="order-price-invert" aria-label={t('翻转价格方向', 'Invert price')} onClick={() => setPriceInv((v) => !v)}><Icon name="swap" size={16} /></button>
            </span>
          </div>
          <div className="limit-card-row">
            <input className="limit-hero" data-testid="order-price" value={shownPrice} onChange={(e) => onPriceInput(e.target.value)} inputMode="decimal" placeholder="0" />
            <span className="unit-pill">{quoteSym}</span>
          </div>
          <div className="limit-pcts">
            <button type="button" className={`limit-chip${pctPick === 'market' ? ' on' : ''}`} data-testid="order-pct-market" disabled={mid?.mid == null} onClick={() => applyPct('market')}>{t('市价', 'Market')}</button>
            {LIMIT_ORDER_PCT_CHIPS.map((p) => <button type="button" key={p} className={`limit-chip${pctPick === String(p) ? ' on' : ''}`} data-testid={`order-pct-${p}`} disabled={mid?.mid == null} onClick={() => applyPct(p)}>+{p}%</button>)}
          </div>
          <div className="swap-side-foot order-mid limit-mid" data-testid="order-mid">
            <span className="small muted">
              {mid?.mid != null ? (
                <>
                  {mid.source === 'book' ? t('中间价', 'Mid') : mid.source === 'last' ? t('最新成交价', 'Last price') : t('流动池价格', 'Pool price')} <b data-testid="order-mid-value">{displayPrice(priceInv && mid.mid ? 1 / mid.mid : mid.mid)}</b>
                  {priceInv && sell && recv ? <span> {sell.symbol}/{recv.symbol}</span> : recv && sell ? <span> {recv.symbol}/{sell.symbol}</span> : null}
                </>
              ) : midBusy ? t('读取市场价格…', 'Loading market price…') : t('这个市场暂无价格', 'No market price')}
            </span>
            {mid?.mid != null ? <button type="button" className="link small" data-testid="order-mid-reset" disabled={priceAuto && !!recv && price === formatOrderPrice(mid.mid, recv.precision)} onClick={() => loadMid(true)} title={t('重新读取并填入中间价', 'Reload and use the mid price')}>↺ {t('中间价', 'Mid')}</button> : null}
          </div>
        </div>
        <div className="limit-pair">
          <div className="limit-card">
            <div className="limit-card-head">
              <span className="small muted">{t('卖出', 'Sell')}</span>
              {sellBal != null && sell ? <span className="small muted" data-testid="order-bal">{t('余额', 'Balance')} {formatAmount(sellBal, sell.precision)} <button type="button" className="link" onClick={() => { setSide('sell'); setAmount(plainAmount(sellBal, sell.precision)); }}>{t('最大', 'Max')}</button></span> : null}
            </div>
            <div className="limit-card-row">
              <input className="limit-hero" data-testid="order-amount" value={side === 'sell' ? amount : (sellEst || '')} onChange={(e) => { setSide('sell'); setAmount(e.target.value.trim()); }} inputMode="decimal" placeholder="0" />
              <button type="button" className="asset-pick" data-testid="order-sell-asset" onClick={() => setPicker('sell')}>
                {sell ? <TokenIcon id={sell.id} symbol={sell.symbol} size={20} /> : null}
                <span className="asset-sym-line">{sell?.symbol ?? t('选择资产', 'Select')}{sell && wlById.has(sell.id) ? <Verified title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span>
                <Icon name="down" size={14} />
              </button>
            </div>
          </div>
          <button type="button" className="limit-flip" data-testid="order-flip" title={t('上下互换', 'Flip')} onClick={swapPair}><Icon name="down" size={16} /></button>
          <div className="limit-card">
            <div className="limit-card-head">
              <span className="small muted">{t('买入', 'Buy')}</span>
              {buyBal != null && recv ? <span className="small muted">{t('余额', 'Balance')} {formatAmount(buyBal, recv.precision)}</span> : null}
            </div>
            <div className="limit-card-row">
              <input className="limit-hero" data-testid="order-receive" value={side === 'buy' ? buyAmt : (recvEst || '')} onChange={(e) => { setSide('buy'); setBuyAmt(e.target.value.trim()); }} inputMode="decimal" placeholder="0" />
              <button type="button" className="asset-pick" data-testid="order-recv-asset" onClick={() => setPicker('buy')}>
                {recv ? <TokenIcon id={recv.id} symbol={recv.symbol} size={20} /> : null}
                <span className="asset-sym-line">{recv?.symbol ?? t('选择资产', 'Select')}{recv && wlById.has(recv.id) ? <Verified title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span>
                <Icon name="down" size={14} />
              </button>
            </div>
          </div>
        </div>
        <div className="limit-expiry" data-testid="order-expiry">
          <span className="small muted">{t('有效期', 'Expiry')}</span>
          <div className="limit-pcts">
            {LIMIT_ORDER_DAY_CHIPS.map((d) => <button type="button" key={d} className={`limit-chip${days === d ? ' on' : ''}`} data-testid={`order-days-${d}`} onClick={() => setDays(d)}>{t(`${d} 天`, `${d} d`)}</button>)}
            <button type="button" className={`limit-chip${days === 'forever' ? ' on' : ''}`} data-testid="order-days-forever" onClick={() => setDays('forever')}>{t('永久', 'Never')}</button>
            <input className="slip-input" data-testid="order-days" value={isLimitDayChip(days) || days === 'forever' ? '' : days} onChange={(e) => setDays(limitDaysFromInput(e.target.value))} inputMode="numeric" placeholder={t('自定义天数', 'Custom days')} />
          </div>
        </div>
        <div className="swap-slip" data-testid="order-tp">
          <span className="small muted page-title-row">{t('止盈', 'Take profit')}<HelpTip text={t('成交后按更好的价格挂出止盈单。循环止盈会在止盈成交后再次挂回原方向。1 表示 1%。', 'After a fill, a take-profit order is placed at a better price. Repeating take profit places the original side again after the take-profit fill. 1 means 1%.')} /></span>
          <div className="limit-pcts">
            <button type="button" className={`limit-chip${tpMode === 'none' ? ' on' : ''}`} data-testid="order-tp-none" onClick={() => setTpMode('none')}>{t('不设止盈', 'None')}</button>
            <button type="button" className={`limit-chip${tpMode === 'once' ? ' on' : ''}`} data-testid="order-tp-once" onClick={() => setTpMode('once')}>{t('一次性止盈', 'One-time')}</button>
            <button type="button" className={`limit-chip${tpMode === 'loop' ? ' on' : ''}`} data-testid="order-tp-loop" onClick={() => setTpMode('loop')}>{t('循环止盈', 'Repeating')}</button>
          </div>
          {tpMode !== 'none' ? (
            <div className="order-tp-fields" data-testid="order-tp-fields">
              <label className="field grow"><span className="field-label">{t('价差 %', 'Spread %')}</span>
                <input data-testid="order-tp-spread" value={tpSpread} onChange={(e) => setTpSpread(e.target.value.trim())} inputMode="decimal" /></label>
              <label className="field grow"><span className="field-label">{t('数量 %', 'Size %')}</span>
                <input data-testid="order-tp-size" value={tpSize} onChange={(e) => setTpSize(e.target.value.trim())} inputMode="decimal" /></label>
              <div className="swap-slip">
                <span className="small muted">{t('止盈单有效期', 'Take-profit expires in')}</span>
                <div className="limit-pcts">
                  {LIMIT_ORDER_DAY_CHIPS.map((d) => <button type="button" key={d} className={`limit-chip${tpDays === d ? ' on' : ''}`} data-testid={`order-tp-days-${d}`} onClick={() => setTpDays(d)}>{t(`${d} 天`, `${d} d`)}</button>)}
                  <button type="button" className={`limit-chip${tpDays === 'forever' ? ' on' : ''}`} data-testid="order-tp-days-forever" onClick={() => setTpDays('forever')}>{t('永久', 'Never')}</button>
                  <input className="slip-input" data-testid="order-tp-days" value={isLimitDayChip(tpDays) || tpDays === 'forever' ? '' : tpDays} onChange={(e) => setTpDays(limitDaysFromInput(e.target.value))} inputMode="numeric" placeholder={t('自定义天数', 'Custom days')} />
                </div>
              </div>
            </div>
          ) : null}
        </div>
        <label className="check"><input type="checkbox" data-testid="order-fok" checked={fok} onChange={(e) => setFok(e.target.checked)} /> {t('全部成交或取消 (fill_or_kill)', 'Fill or kill')}</label>
        {formError ? <div className="err-box small" data-testid="limit-error">{formError}</div> : null}
        {submitBlocked ? <div className="err-box small">{submitBlocked}</div> : null}
        {!w.account ? <ConnectButton big /> : (
          <button className="cta buy limit-cta" disabled={!canPlace} onClick={() => void submit()} data-testid="order-continue">
            {w.networkUnknown ? t('无法确认钱包网络，请重新检测', 'Could not confirm the wallet network. Please re-detect.') : w.wrongNetwork ? t('请将钱包切换到主网', 'Switch wallet to mainnet') : busy ? t('请在钱包中确认…', 'Confirm in wallet…') : t('挂单', 'Place order')}
          </button>
        )}
        <button type="button" className="link small limit-reset" onClick={resetForm}>{t('重置', 'Reset')}</button>
        <p className="fine muted">{t('限价单不一定在价格到达时立即成交。挂单会冻结资产，直到成交、取消或过期。', 'Limit orders may not fill as soon as the price is reached. Funds stay locked until the order fills, is cancelled, or expires.')}</p>
      </div>
      <div className="section-head">
        <h3>{t('我的挂单', 'My open orders')}</h3>
        <div className="section-head-actions">
          {w.orders.length ? <span className="small muted" data-testid="order-count">{w.orders.length}</span> : null}
          {w.orders.length ? <button type="button" className="small-btn" data-testid="order-cancel-all" onClick={() => setCancelOrders(w.orders)}>{t('全撤', 'Cancel all')}</button> : null}
        </div>
      </div>
      {!w.account ? <div className="muted small">{t('连接钱包后可查看挂单', 'Connect a wallet to see open orders')}</div> : !w.orders.length ? <div className="empty-card small muted" data-testid="orders-empty">{t('没有未成交的挂单。', 'No open orders.')}</div> : (
        <ul className="card-list" data-testid="orders-list">
          {w.orders.map((o) => {
            const sellA = m.assets.get(o.sell_price.base.asset_id);
            const recvA = m.assets.get(o.sell_price.quote.asset_id);
            const view = describeOpenLimitOrder(o, sellA, recvA, lang === 'en' ? 'en' : 'zh');
            return (
              <li key={o.id} data-testid="order-row" data-order-id={o.id} className={editing === o.id ? 'order-li' : undefined}>
                <div className="grow left">
                  <b>{t('卖出', 'Sell')} {view.sellText}</b>
                  <span className="menu-sub" data-testid="order-min-receive">{t('至少买入', 'Min receive')} {view.minReceiveText} · {view.priceText}</span>
                  <span className="menu-sub">{t('过期', 'Expires')} {view.expirationLabel}</span>
                  {view.takeProfitText ? <span className="menu-sub" data-testid="order-tp-label">{view.takeProfitText}</span> : null}
                </div>
                <div className="row">
                  <button type="button" className="small-btn" data-testid="order-edit" onClick={() => setEditing(editing === o.id ? null : o.id)}>{t('改单', 'Update')}</button>
                  <button type="button" className="small-btn" data-testid="order-cancel" onClick={() => void cancel(o.id)}>{t('撤单', 'Cancel')}</button>
                </div>
                {editing === o.id && w.account ? (
                  <EditOrder
                    order={o}
                    accountId={w.account.id}
                    precision={(id) => m.assets.get(id)?.precision ?? null}
                    symbols={(id) => m.assets.get(id)?.symbol}
                    onSubmit={async (op) => {
                      const r = await w.sign([op]);
                      toast({ kind: 'ok', text: t('改单已提交', 'Update submitted'), link: explorer('tx', r.txid) });
                      setEditing(null);
                      void w.refresh();
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {cancelOrders && w.account ? <CancelOrdersDialog accountId={w.account.id} orders={cancelOrders} look={look} onClose={() => setCancelOrders(null)} /> : null}
      {picker ? <TokenPicker assets={pickerAssets} connected={!!w.account} mode={picker === 'sell' ? 'from' : 'to'} onPick={(a) => void applyPicked(picker, a)} onClose={() => setPicker(null)} /> : null}
    </div>
  );
}
