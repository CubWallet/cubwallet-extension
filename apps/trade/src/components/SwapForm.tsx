import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useMarket, wlById, type ChainAsset } from '../lib/data';
import { formatAmount, parseAmount, plainAmount } from '../../../../src/lib/amount';
import {
  AGGREGATOR_DEFAULT_HOPS, AGGREGATOR_QUOTE_DEBOUNCE_MS, AGGREGATOR_QUOTE_REFRESH_MS, AGGREGATOR_SLIPPAGES,
  aggregatorCheckFromQuote, aggregatorGainPositive, aggregatorQuoteBody, amountExceedsBalance, assertAggregatorOperations,
  abortAggregatorQuotes, fetchAggregatorAssets, fetchAggregatorBuild, fetchAggregatorQuote,
  parseSlippageBps, serviceFeeText, swapQuoteWanted,
  type AggregatorAsset, type AggregatorQuote, type AggregatorQuoteParams, type AggregatorRoute,
} from '../../../../src/lib/aggregator';
import { formatTradeError } from '../lib/errors';
import { fmtUsd } from '../lib/market';
import { amountUsdOf, priceBtsOf, swapPickerSearchText, usdValueOf, type PickerAsset } from '../lib/swap-picker';
import { ConnectButton } from './Header';
import { Icon, TokenIcon, Verified, explorer, useToast } from './ui';
import { TokenPicker } from './TokenPicker';
import { PairPriceChart } from './PairPriceChart';
import { createSubmitLock } from '../lib/submit-lock';

const FALLBACK_PAY: AggregatorAsset = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const FALLBACK_RECV: AggregatorAsset = { id: '1.3.113', symbol: 'CNY', precision: 4 };
const CORE = '1.3.0';

function formatTradeRoute(route: AggregatorRoute, lang: 'zh' | 'en'): string {
  return (route.hops ?? []).map((hop) => {
    const from = hop.from_symbol || hop.from;
    const to = hop.to_symbol || hop.to;
    const venue = hop.type === 'ob' || hop.type === 'book' || hop.type === 'orderbook'
      ? (lang === 'en' ? 'order book' : '订单簿')
      : hop.pool
        ? (lang === 'en' ? `pool ${hop.pool}` : `流动池 ${hop.pool}`)
        : (hop.venue || (lang === 'en' ? 'route' : '路径'));
    return `${from} → ${venue} → ${to}`;
  }).join(' · ');
}

function asLite(a: ChainAsset | AggregatorAsset): AggregatorAsset {
  return { id: a.id, symbol: a.symbol, precision: a.precision };
}

export function SwapForm({ payAsset, recvAsset, submitBlocked, showChart, onToggleChart }: { payAsset?: ChainAsset | null; recvAsset?: ChainAsset | null; submitBlocked?: string | null; showChart: boolean; onToggleChart: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const w = useWallet();
  const m = useMarket();
  const toast = useToast();
  const defaultIn = payAsset ? asLite(payAsset) : FALLBACK_PAY;
  const defaultOut = recvAsset ? asLite(recvAsset) : FALLBACK_RECV;
  const [assets, setAssets] = useState<AggregatorAsset[]>([]);
  const [assetErr, setAssetErr] = useState('');
  const [assetTick, setAssetTick] = useState(0);
  const [pay, setPay] = useState<AggregatorAsset>(() => defaultIn);
  const [recv, setRecv] = useState<AggregatorAsset>(() => defaultOut);
  const [amount, setAmount] = useState('');
  const [slip, setSlip] = useState(50);
  const [custom, setCustom] = useState('');
  const [hops, setHops] = useState(AGGREGATOR_DEFAULT_HOPS);
  const [split, setSplit] = useState(true);
  const [quoteData, setQuoteData] = useState<AggregatorQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [quoteErr, setQuoteErr] = useState('');
  const [quotedAt, setQuotedAt] = useState(0);
  const [picker, setPicker] = useState<'in' | 'out' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const lock = useRef(createSubmitLock());
  const gen = useRef(0);
  const quoteRef = useRef<AggregatorQuote | null>(null);
  const quotedBody = useRef<AggregatorQuoteParams | null>(null);
  const pauseRefresh = useRef(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  quoteRef.current = quoteData;

  useEffect(() => {
    setPay(payAsset ? asLite(payAsset) : FALLBACK_PAY);
    setRecv(recvAsset ? asLite(recvAsset) : FALLBACK_RECV);
    setAmount('');
    setQuoteData(null);
    setQuoteErr('');
  }, [payAsset?.id, recvAsset?.id]);

  useEffect(() => {
    let alive = true;
    void fetchAggregatorAssets().then((list) => {
      if (!alive) return;
      setAssets(list);
      setAssetErr('');
      setPay((cur) => list.find((a) => a.id === cur.id) ?? cur);
      setRecv((cur) => list.find((a) => a.id === cur.id) ?? cur);
    }, (e) => { if (alive) setAssetErr(formatTradeError(e, t)); });
    return () => { alive = false; };
  }, [assetTick]);

  useEffect(() => {
    const ids = [...new Set([pay.id, recv.id, ...assets.map((a) => a.id), ...w.balances.map((b) => b.asset_id)])];
    if (ids.length) void m.loadAssets(ids);
  }, [assets, pay.id, recv.id, w.balances, m.loadAssets]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) setSettingsOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [settingsOpen]);

  const slipBps = parseSlippageBps(custom, slip);
  const slipErr = custom && slipBps == null ? t('滑点须在 0% 到 50% 之间', 'Slippage must be between 0% and 50%') : '';

  const requestQuote = (keepPrevious: boolean) => {
    const my = ++gen.current;
    if (!keepPrevious) setQuoteData(null);
    if (!swapQuoteWanted(amount, pay.id, recv.id) || slipBps == null) {
      setQuoting(false);
      setRefreshing(false);
      setQuoteErr(pay.id === recv.id && amount ? (lang === 'zh' ? '不能兑换相同资产' : 'Cannot swap an asset for itself') : '');
      return;
    }
    if (keepPrevious) setRefreshing(true); else setQuoting(true);
    let body;
    try { body = aggregatorQuoteBody({ assetIn: pay.id, assetOut: recv.id, amountIn: amount, slippageBps: slipBps, maxHops: hops, split }); }
    catch (e) { if (gen.current === my) { setQuoting(false); setRefreshing(false); setQuoteErr(formatTradeError(e, t)); } return; }
    void fetchAggregatorQuote(body).then((q) => {
      if (gen.current !== my) return;
      quotedBody.current = body;
      setQuoteData(q); setQuoteErr(''); setQuoting(false); setRefreshing(false); setQuotedAt(Date.now());
    }, (e) => {
      if (gen.current !== my) return;
      if (!keepPrevious || !quoteRef.current) {
        setQuoteData(null);
        setQuoteErr(formatTradeError(e, t));
      }
      setQuoting(false); setRefreshing(false);
    });
  };

  useEffect(() => {
    setQuoteData(null);
    setQuoteErr('');
    const wanted = swapQuoteWanted(amount, pay.id, recv.id) && slipBps != null;
    setQuoting(wanted);
    const timer = setTimeout(() => requestQuote(false), wanted ? AGGREGATOR_QUOTE_DEBOUNCE_MS : 0);
    return () => { clearTimeout(timer); gen.current += 1; };
  }, [amount, pay.id, recv.id, slipBps, hops, split, lang]);

  useEffect(() => {
    if (!quoteData) return;
    const id = setInterval(() => {
      if (pauseRefresh.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      requestQuote(true);
    }, AGGREGATOR_QUOTE_REFRESH_MS);
    return () => clearInterval(id);
  }, [quoteData?.amount_out, amount, pay.id, recv.id, slipBps, hops, split]);

  const priceOf = (id: string) => priceBtsOf(id, m.tokens, m.liquidity);

  const pickerAssets = useMemo<PickerAsset[]>(() => {
    const source = assets.length ? assets : [pay, recv];
    return source.map((a) => {
      const wl = wlById.get(a.id);
      const bal = w.account ? w.balanceOf(a.id) : 0n;
      const units = Number(bal) / 10 ** a.precision;
      return {
        id: a.id,
        symbol: a.symbol,
        precision: a.precision,
        hub: a.hub,
        name: wl?.name ?? '',
        searchText: swapPickerSearchText({ verified: !!wl, whitelistName: wl?.name }),
        balanceRaw: bal,
        units: Number.isFinite(units) ? units : 0,
        usd: w.account && bal > 0n ? usdValueOf(units, priceOf(a.id), m.btsUsd) : null,
        verified: !!wl,
        tvlBts: m.liquidity.get(a.id)?.tvl_bts ?? null,
      };
    });
  }, [assets, pay, recv, w.account, w.balances, m.tokens, m.liquidity, m.btsUsd]);

  const bal = w.account ? w.balanceOf(pay.id) : null;
  const recvBal = w.account ? w.balanceOf(recv.id) : null;
  const btsBal = w.account ? w.balanceOf(CORE) : null;
  let sellRaw: bigint | null = null;
  let amountErr = '';
  if (amount) {
    try { sellRaw = parseAmount(amount, pay.precision); }
    catch (e) { amountErr = formatTradeError(e, t); }
  }
  const insufficient = !!w.account && amountExceedsBalance(sellRaw, bal);
  const netFee = quoteData?.network_fee_bts ? (() => { try { return BigInt(quoteData.network_fee_bts!); } catch { return 0n; } })() : 0n;
  const feeShort = !!w.account && !!quoteData && netFee > 0n && btsBal != null && (pay.id === CORE ? (sellRaw ?? 0n) + netFee > btsBal : netFee > btsBal);
  const payUsd = amountUsdOf(amount, priceOf(pay.id), m.btsUsd);
  const recvUsd = quoteData?.amount_out_human ? amountUsdOf(quoteData.amount_out_human, priceOf(recv.id), m.btsUsd) : null;
  const buildBody = () => quotedBody.current ?? aggregatorQuoteBody({ assetIn: pay.id, assetOut: recv.id, amountIn: amount, slippageBps: slipBps ?? slip, maxHops: hops, split });
  const canSubmit = !!w.account && !!quoteData && !quoteErr && !amountErr && !slipErr && !insufficient && !feeShort && !w.signBlocked && !submitBlocked && !busy && !quoting;

  const flip = () => {
    const nextAmount = quoteRef.current?.amount_out_human ?? '';
    setPay(recv);
    setRecv(pay);
    setAmount(nextAmount);
    setQuoteData(null);
  };

  const pickAsset = (a: { id: string; symbol: string; precision: number; hub?: boolean }) => {
    const next = assets.find((x) => x.id === a.id) ?? { id: a.id, symbol: a.symbol, precision: a.precision, hub: a.hub };
    if (picker === 'in') {
      if (next.id === recv.id) { setPay(recv); setRecv(pay); }
      else setPay(next);
    } else if (picker === 'out') {
      if (next.id === pay.id) { setPay(recv); setRecv(pay); }
      else setRecv(next);
    }
    setPicker(null);
  };

  const submit = async () => {
    if (!canSubmit || !w.account || !quoteData) return;
    if (!lock.current.tryAcquire()) return;
    setBusy(true);
    setPreparing(true);
    pauseRefresh.current = true;
    gen.current += 1;
    abortAggregatorQuotes();
    setQuoting(false);
    setRefreshing(false);
    try {
      const params = quotedBody.current ?? buildBody();
      const built = await fetchAggregatorBuild({ ...params, account_id: w.account.id });
      setPreparing(false);
      const q = built.quote ?? quoteData;
      const ops = assertAggregatorOperations(built.operations, aggregatorCheckFromQuote(w.account.id, q));
      const r = await w.sign(ops as unknown as Parameters<typeof w.sign>[0]);
      toast({ kind: 'ok', text: r.broadcasted ? `${t('兑换已提交', 'Swap submitted')} · ${t('交易号', 'Transaction')} ${r.txid.slice(0, 10)}…` : `${t('已在钱包中签名', 'Signed in wallet')} ${r.txid.slice(0, 10)}…`, link: explorer('tx', r.txid) });
      setAmount(''); setQuoteData(null); quotedBody.current = null;
      void w.refresh();
    } catch (e) {
      toast({ kind: 'err', text: formatTradeError(e, t) });
    } finally { pauseRefresh.current = false; lock.current.release(); setPreparing(false); setBusy(false); }
  };

  return (
    <div className={`swap-stage${showChart ? ' chart-open' : ''}`}>
      {showChart ? (
        <PairPriceChart
          sell={pay}
          receive={recv}
          sellSymbol={pay.symbol}
          receiveSymbol={recv.symbol}
        />
      ) : null}
    <div className="swap-card" data-testid="agg-form">
      <div className="swap-card-head">
        <h1>Swap</h1>
        <div className="swap-card-actions">
          <button type="button" className={`icon-btn limit-chart${showChart ? ' on' : ''}`} data-testid="agg-chart" aria-label={t('价格走势', 'Price chart')} onClick={onToggleChart}><Icon name="candles" size={18} /></button>
        <div className="swap-settings" ref={settingsRef}>
          <button type="button" className="swap-gear" data-testid="agg-settings" aria-expanded={settingsOpen} title={t('设置', 'Settings')} onClick={() => setSettingsOpen((x) => !x)}>
            <Icon name="settings" size={18} />
          </button>
          {settingsOpen ? (
            <div className="swap-settings-pop" data-testid="agg-settings-pop">
              <div className="slip" data-testid="agg-slippage">
                <span className="muted small">{t('滑点容忍度', 'Slippage')}</span>
                {AGGREGATOR_SLIPPAGES.map((s) => <button key={s} className={!custom && slip === s ? 'on' : ''} onClick={() => { setSlip(s); setCustom(''); }}>{s / 100}%</button>)}
                <input className={custom ? 'on' : ''} placeholder={t('自定义', 'Custom')} value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ''))} data-testid="agg-slip-custom" />%
              </div>
              <div className="slip" data-testid="agg-hops">
                <span className="muted small">{t('最多经过几步', 'Max steps')}</span>
                {[1, 2, 3].map((n) => <button key={n} className={hops === n ? 'on' : ''} data-testid={`agg-hops-${n}`} onClick={() => setHops(n)}>{n}</button>)}
              </div>
              <label className="check" data-testid="agg-split">
                <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
                {t('允许拆成多条路径，以获得更多', 'Allow split routes to receive more')}
              </label>
            </div>
          ) : null}
        </div>
        </div>
      </div>
      {assetErr ? (
        <div className="err-box small" data-testid="agg-asset-error">
          {assetErr}{' '}
          <button type="button" className="link" data-testid="agg-asset-retry" onClick={() => setAssetTick((n) => n + 1)}>{t('重试', 'Retry')}</button>
        </div>
      ) : null}
      <div className="amount-box swap-box" data-testid="agg-pay">
        <div className="ab-top"><span className="muted small">{t('支付', 'You pay')}</span></div>
        <div className="ab-main">
          <input inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} data-testid="agg-pay-input" />
          <button type="button" className="ab-asset" data-testid="agg-pay-asset" onClick={() => setPicker('in')}>
            <TokenIcon id={pay.id} symbol={pay.symbol} size={22} />{pay.symbol}{wlById.has(pay.id) ? <Verified title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}<Icon name="down" size={14} />
          </button>
        </div>
        <div className="ab-foot">
          <span className="muted small" data-testid="agg-pay-usd">{amount ? fmtUsd(payUsd) : ''}</span>
          {bal != null ? <span className="muted small">{t('余额', 'Balance')} {formatAmount(bal, pay.precision)} <button className="link" data-testid="agg-pay-max" onClick={() => setAmount(plainAmount(bal, pay.precision))}>{t('最大', 'Max')}</button></span> : null}
        </div>
      </div>
      <button type="button" className="swap-arrow" data-testid="agg-flip" title={t('交换方向', 'Swap direction')} onClick={flip}><Icon name="swap" size={16} /></button>
      <div className="amount-box swap-box ro" data-testid="agg-recv">
        <div className="ab-top"><span className="muted small">{t('获得（预计）', 'You receive (est.)')}</span></div>
        <div className="ab-main">
          <input readOnly value={quoteData?.amount_out_human ?? ''} placeholder={quoting ? '…' : '0'} data-testid="agg-recv-input" />
          <button type="button" className="ab-asset" data-testid="agg-recv-asset" onClick={() => setPicker('out')}>
            <TokenIcon id={recv.id} symbol={recv.symbol} size={22} />{recv.symbol}{wlById.has(recv.id) ? <Verified title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}<Icon name="down" size={14} />
          </button>
        </div>
        <div className="ab-foot">
          <span className="muted small" data-testid="agg-recv-usd">{quoteData ? fmtUsd(recvUsd) : ''}</span>
          {recvBal != null ? <span className="muted small">{t('余额', 'Balance')} {formatAmount(recvBal, recv.precision)}</span> : null}
        </div>
      </div>
      {amountErr ? <div className="err-box small" data-testid="agg-amount-error">{amountErr}</div> : null}
      {slipErr ? <div className="err-box small" data-testid="agg-slip-error">{slipErr}</div> : null}
      {quoting ? <div className="muted small" data-testid="agg-quoting">{t('正在询价…', 'Getting a quote…')}</div> : null}
      {refreshing && quoteData ? <div className="muted small" data-testid="agg-refreshing">{t('正在刷新报价…', 'Refreshing quote…')}</div> : null}
      {quoteErr ? <div className="err-box small" data-testid="agg-error">{quoteErr} <button type="button" className="link" data-testid="agg-quote-retry" onClick={() => requestQuote(!!quoteData)}>{t('重试', 'Retry')}</button></div> : null}
      {insufficient ? <div className="err-box small" data-testid="agg-insufficient">{t('余额不足', 'Insufficient balance')}</div> : null}
      {feeShort && !insufficient ? <div className="err-box small" data-testid="agg-fee-short">{pay.id === CORE ? t('BTS 余额不足以支付这笔兑换和网络手续费', 'Not enough BTS for this swap and the network fee') : t('BTS 余额不足以支付网络手续费', 'Not enough BTS for the network fee')}</div> : null}
      {quoteData ? (
        <dl className="kv small" data-testid="agg-details">
          <dt>{t('预计获得', 'Expected receive')}</dt><dd data-testid="agg-out">{quoteData.amount_out_human} {quoteData.asset_out.symbol}</dd>
          <dt>{t('最少获得', 'Minimum received')}</dt><dd data-testid="agg-min">{quoteData.min_amount_out_human} {quoteData.asset_out.symbol}</dd>
          <dt>{t('有效汇率', 'Rate')}</dt><dd>1 {quoteData.asset_in.symbol} ≈ {quoteData.effective_rate == null ? '—' : Number(quoteData.effective_rate).toPrecision(6)} {quoteData.asset_out.symbol}</dd>
          <dt>{t('服务费', 'Service fee')}</dt><dd data-testid="agg-service-fee">{serviceFeeText(quoteData, t('无', 'None'))}</dd>
          <dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="agg-net-fee">{quoteData.network_fee_bts_human ?? '—'} BTS</dd>
        </dl>
      ) : null}
      {quoteData ? (
        <details className="agg-fold" data-testid="agg-routes-fold">
          <summary data-testid="agg-routes-toggle">{t('路径明细', 'Route details')}</summary>
          <dl className="kv small" data-testid="agg-routes-body">
            <dt>{t('方式', 'How')}</dt><dd data-testid="agg-strategy">{quoteData.strategy === 'split' ? t('拆成多条路径', 'Split across routes') : t('单一路径', 'Single route')}</dd>
            <dt>{t('比单条路径', 'Compared with one route')}</dt><dd data-testid="agg-gain">{aggregatorGainPositive(quoteData) ? `${t('多获得', 'Extra')} ${quoteData.aggregation_gain_human} ${quoteData.asset_out.symbol}${quoteData.aggregation_gain_percent != null ? `（+${quoteData.aggregation_gain_percent}%）` : ''}` : t('与最佳单一路径相同', 'Same as the best single route')}</dd>
            <dt>{t('路径', 'Routes')}</dt>
            <dd data-testid="agg-routes">{(quoteData.routes ?? []).map((r, i) => (
              <div key={i} className="agg-leg">{r.percent != null ? `${r.percent}% · ` : ''}{t('支付', 'Pay')} {r.amount_in_human ?? ''} {quoteData.asset_in.symbol} · {t('获得', 'Receive')} {r.amount_out_human ?? ''} {quoteData.asset_out.symbol}<div className="muted">{formatTradeRoute(r, lang)}</div></div>
            ))}</dd>
          </dl>
        </details>
      ) : null}
      {quoteData && quotedAt ? <div className="muted small" data-testid="agg-quote-age">{t('报价会自动刷新', 'Quotes refresh automatically')}</div> : null}
      {submitBlocked ? <div className="err-box small" data-testid="trade-blocked">{submitBlocked}</div> : null}
      {!w.account ? <ConnectButton big /> : (
        <button className="cta buy" disabled={!canSubmit} onClick={() => void submit()} data-testid="agg-submit">
          {w.networkUnknown ? t('无法确认钱包网络，请重新检测', 'Could not confirm the wallet network. Please re-detect.') : w.wrongNetwork ? t('请将钱包切换到主网', 'Switch wallet to mainnet') : submitBlocked ? submitBlocked : insufficient ? t('余额不足', 'Insufficient balance') : preparing ? t('正在准备…', 'Preparing…') : busy ? t('请在钱包中确认…', 'Confirm in wallet…') : quoting ? t('正在询价…', 'Getting a quote…') : t('兑换', 'Swap')}
        </button>
      )}
      {picker ? <TokenPicker assets={pickerAssets} connected={!!w.account} mode={picker === 'in' ? 'from' : 'to'} onPick={pickAsset} onClose={() => setPicker(null)} /> : null}
    </div>
    </div>
  );
}
