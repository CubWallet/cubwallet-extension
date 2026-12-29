import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import type { ChainAsset } from '../lib/data';
import { formatAmount, parseAmount, plainAmount, shownError } from '../../../../src/lib/amount';
import {
  AGGREGATOR_DEFAULT_HOPS, AGGREGATOR_QUOTE_DEBOUNCE_MS, AGGREGATOR_QUOTE_REFRESH_MS, AGGREGATOR_SLIPPAGES,
  aggregatorCheckFromQuote, aggregatorGainPositive, aggregatorQuoteBody, amountExceedsBalance, assertAggregatorOperations,
  fetchAggregatorAssets, fetchAggregatorBuild, fetchAggregatorQuote, filterAggregatorAssets,
  formatAggregatorRoute, parseSlippageBps, serviceFeeText, swapQuoteWanted,
  type AggregatorAsset, type AggregatorQuote,
} from '../../../../src/lib/aggregator';
import { formatTradeError } from '../lib/errors';
import { ConnectButton } from './Header';
import { Icon, TokenIcon, explorer, useToast } from './ui';
import { createSubmitLock } from '../lib/submit-lock';

const FALLBACK_PAY: AggregatorAsset = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const FALLBACK_RECV: AggregatorAsset = { id: '1.3.113', symbol: 'CNY', precision: 4 };
const CORE = '1.3.0';

function asLite(a: ChainAsset | AggregatorAsset): AggregatorAsset {
  return { id: a.id, symbol: a.symbol, precision: a.precision };
}

export function AggregatorForm({ payAsset, recvAsset, submitBlocked }: { payAsset?: ChainAsset | null; recvAsset?: ChainAsset | null; submitBlocked?: string | null }) {
  const t = useT();
  const { lang } = useLang();
  const w = useWallet();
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
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(createSubmitLock());
  const gen = useRef(0);
  const quoteRef = useRef<AggregatorQuote | null>(null);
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
    }, (e) => { if (alive) setAssetErr(shownError(e, t)); });
    return () => { alive = false; };
  }, [assetTick]);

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
    catch (e) { if (gen.current === my) { setQuoting(false); setRefreshing(false); setQuoteErr(shownError(e, t)); } return; }
    void fetchAggregatorQuote(body).then((q) => {
      if (gen.current !== my) return;
      setQuoteData(q); setQuoteErr(''); setQuoting(false); setRefreshing(false); setQuotedAt(Date.now());
    }, (e) => {
      if (gen.current !== my) return;
      if (!keepPrevious || !quoteRef.current) {
        setQuoteData(null);
        setQuoteErr(shownError(e, t));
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
      if (typeof document !== 'undefined' && document.hidden) return;
      requestQuote(true);
    }, AGGREGATOR_QUOTE_REFRESH_MS);
    return () => clearInterval(id);
  }, [quoteData?.amount_out, amount, pay.id, recv.id, slipBps, hops, split]);

  const bal = w.account ? w.balanceOf(pay.id) : null;
  const btsBal = w.account ? w.balanceOf(CORE) : null;
  let sellRaw: bigint | null = null;
  let amountErr = '';
  if (amount) {
    try { sellRaw = parseAmount(amount, pay.precision); }
    catch (e) { amountErr = shownError(e, t); }
  }
  const insufficient = !!w.account && amountExceedsBalance(sellRaw, bal);
  const netFee = quoteData?.network_fee_bts ? (() => { try { return BigInt(quoteData.network_fee_bts!); } catch { return 0n; } })() : 0n;
  const feeShort = !!w.account && !!quoteData && netFee > 0n && btsBal != null && (pay.id === CORE ? (sellRaw ?? 0n) + netFee > btsBal : netFee > btsBal);
  const listed = useMemo(() => filterAggregatorAssets(assets.length ? assets : [pay, recv], search), [assets, pay, recv, search]);
  const buildBody = () => aggregatorQuoteBody({ assetIn: pay.id, assetOut: recv.id, amountIn: amount, slippageBps: slipBps ?? slip, maxHops: hops, split });
  const canSubmit = !!w.account && !!quoteData && !quoteErr && !amountErr && !slipErr && !insufficient && !feeShort && !w.signBlocked && !submitBlocked && !busy && !quoting;

  const flip = () => {
    const nextAmount = quoteRef.current?.amount_out_human ?? '';
    setPay(recv);
    setRecv(pay);
    setAmount(nextAmount);
    setQuoteData(null);
  };

  const pickAsset = (a: AggregatorAsset) => {
    if (picker === 'in') {
      if (a.id === recv.id) { setPay(recv); setRecv(pay); }
      else setPay(a);
    } else if (picker === 'out') {
      if (a.id === pay.id) { setPay(recv); setRecv(pay); }
      else setRecv(a);
    }
    setPicker(null);
  };

  const submit = async () => {
    if (!canSubmit || !w.account || !quoteData) return;
    if (!lock.current.tryAcquire()) return;
    setBusy(true);
    try {
      const built = await fetchAggregatorBuild({ ...buildBody(), account_id: w.account.id });
      const q = built.quote ?? quoteData;
      const ops = assertAggregatorOperations(built.operations, aggregatorCheckFromQuote(w.account.id, q));
      const r = await w.sign(ops as unknown as Parameters<typeof w.sign>[0]);
      toast({ kind: 'ok', text: r.broadcasted ? `${t('兑换已提交', 'Swap submitted')} · ${t('已广播', 'broadcast')} ${r.txid.slice(0, 10)}…` : `${t('已签名', 'Signed')} ${r.txid.slice(0, 10)}…`, link: explorer('tx', r.txid) });
      setAmount(''); setQuoteData(null);
      void w.refresh();
    } catch (e) {
      const bi = e && typeof e === 'object' && 'en' in e && typeof (e as { en?: unknown }).en === 'string';
      toast({ kind: 'err', text: bi ? shownError(e, t) : formatTradeError(e, t) });
    } finally { lock.current.release(); setBusy(false); }
  };

  return (
    <div className="form" data-testid="agg-form">
      {assetErr ? (
        <div className="err-box small" data-testid="agg-asset-error">
          {assetErr}{' '}
          <button type="button" className="link" data-testid="agg-asset-retry" onClick={() => setAssetTick((n) => n + 1)}>{t('重试', 'Retry')}</button>
        </div>
      ) : null}
      <div className="amount-box" data-testid="agg-pay">
        <div className="ab-top"><span className="muted small">{t('支付', 'You pay')}</span>
          {bal != null ? <span className="muted small">{t('余额', 'Balance')} {formatAmount(bal, pay.precision)} <button className="link" data-testid="agg-pay-max" onClick={() => setAmount(plainAmount(bal, pay.precision))}>{t('最大', 'Max')}</button></span> : null}
        </div>
        <div className="ab-main">
          <input inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} data-testid="agg-pay-input" />
          <button type="button" className="ab-asset" data-testid="agg-pay-asset" onClick={() => { setPicker('in'); setSearch(''); }}><TokenIcon id={pay.id} symbol={pay.symbol} size={22} />{pay.symbol}</button>
        </div>
      </div>
      <button type="button" className="swap-arrow" data-testid="agg-flip" title={t('交换方向', 'Flip')} onClick={flip}><Icon name="swap" size={16} /></button>
      <div className="amount-box ro" data-testid="agg-recv">
        <div className="ab-top"><span className="muted small">{t('获得(预计)', 'You receive (est.)')}</span></div>
        <div className="ab-main">
          <input readOnly value={quoteData?.amount_out_human ?? ''} placeholder={quoting ? '…' : '0'} data-testid="agg-recv-input" />
          <button type="button" className="ab-asset" data-testid="agg-recv-asset" onClick={() => { setPicker('out'); setSearch(''); }}><TokenIcon id={recv.id} symbol={recv.symbol} size={22} />{recv.symbol}</button>
        </div>
      </div>
      <div className="slip" data-testid="agg-slippage">
        <span className="muted small">{t('滑点容忍度', 'Slippage')}</span>
        {AGGREGATOR_SLIPPAGES.map((s) => <button key={s} className={!custom && slip === s ? 'on' : ''} onClick={() => { setSlip(s); setCustom(''); }}>{s / 100}%</button>)}
        <input className={custom ? 'on' : ''} placeholder={t('自定义', 'Custom')} value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ''))} data-testid="agg-slip-custom" />%
      </div>
      <div className="slip" data-testid="agg-hops">
        <span className="muted small">{t('最大跳数', 'Max hops')}</span>
        {[1, 2, 3].map((n) => <button key={n} className={hops === n ? 'on' : ''} data-testid={`agg-hops-${n}`} onClick={() => setHops(n)}>{n}</button>)}
      </div>
      <label className="check" data-testid="agg-split">
        <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
        {t('允许拆成多条路径，以获得更多币', 'Allow split routes to receive more')}
      </label>
      {amountErr ? <div className="err-box small" data-testid="agg-amount-error">{amountErr}</div> : null}
      {slipErr ? <div className="err-box small" data-testid="agg-slip-error">{slipErr}</div> : null}
      {quoting ? <div className="muted small" data-testid="agg-quoting">{t('正在询价…', 'Getting a quote…')}</div> : null}
      {refreshing && quoteData ? <div className="muted small" data-testid="agg-refreshing">{t('正在刷新报价…', 'Refreshing quote…')}</div> : null}
      {quoteErr ? <div className="err-box small" data-testid="agg-error">{quoteErr} <button type="button" className="link" data-testid="agg-quote-retry" onClick={() => requestQuote(!!quoteData)}>{t('重试', 'Retry')}</button></div> : null}
      {insufficient ? <div className="err-box small" data-testid="agg-insufficient">{t('余额不足', 'Insufficient balance')}</div> : null}
      {feeShort && !insufficient ? <div className="err-box small" data-testid="agg-fee-short">{pay.id === CORE ? t('BTS 余额不足以支付卖出数量和网络手续费', 'Not enough BTS for the sell amount plus the network fee') : t('BTS 余额不足以支付网络手续费', 'Not enough BTS for the network fee')}</div> : null}
      {quoteData ? (
        <dl className="kv small" data-testid="agg-details">
          <dt>{t('预计获得', 'Expected')}</dt><dd data-testid="agg-out">{quoteData.amount_out_human} {quoteData.asset_out.symbol}</dd>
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
            <dt>{t('策略', 'Strategy')}</dt><dd data-testid="agg-strategy">{quoteData.strategy === 'split' ? t('拆成多条路径', 'Split across routes') : t('单一路径', 'Single route')}</dd>
            <dt>{t('相对单路径', 'Vs single route')}</dt><dd data-testid="agg-gain">{aggregatorGainPositive(quoteData) ? `${t('多获得', 'Extra')} ${quoteData.aggregation_gain_human} ${quoteData.asset_out.symbol}${quoteData.aggregation_gain_percent != null ? `（+${quoteData.aggregation_gain_percent}%）` : ''}` : t('与最佳单一路径相同', 'Same as the best single route')}</dd>
            <dt>{t('路径', 'Routes')}</dt>
            <dd data-testid="agg-routes">{(quoteData.routes ?? []).map((r, i) => (
              <div key={i} className="agg-leg">{r.percent != null ? `${r.percent}% · ` : ''}{t('投入', 'In')} {r.amount_in_human ?? ''} {quoteData.asset_in.symbol} · {t('获得', 'Out')} {r.amount_out_human ?? ''} {quoteData.asset_out.symbol}<div className="muted">{formatAggregatorRoute(r, lang)}</div></div>
            ))}</dd>
          </dl>
        </details>
      ) : null}
      {quoteData && quotedAt ? <div className="muted small" data-testid="agg-quote-age">{t('报价会自动刷新', 'Quotes refresh automatically')}</div> : null}
      {submitBlocked ? <div className="err-box small" data-testid="trade-blocked">{submitBlocked}</div> : null}
      {!w.account ? <ConnectButton big /> : (
        <button className="cta buy" disabled={!canSubmit} onClick={() => void submit()} data-testid="agg-submit">
          {w.networkUnknown ? t('无法确认钱包网络,请重新检测', 'Wallet network unknown; re-detect') : w.wrongNetwork ? t('请将钱包切换到主网', 'Switch wallet to mainnet') : submitBlocked ? submitBlocked : insufficient ? t('余额不足', 'Insufficient balance') : busy ? t('请在钱包中确认…', 'Confirm in wallet…') : quoting ? t('正在询价…', 'Getting a quote…') : t('兑换', 'Swap')}
        </button>
      )}
      <p className="fine muted">{t('服务费从支付资产中扣除，确认时会单独列出。签名与广播由小熊钱包完成。', 'The service fee is taken from the asset you pay and listed on confirmation. CubWallet signs and broadcasts.')}</p>
      {picker ? (
        <div className="agg-picker" data-testid="agg-picker">
          <div className="agg-picker-card">
            <div className="ab-top"><b>{picker === 'in' ? t('选择支付资产', 'Select asset to pay') : t('选择获得资产', 'Select asset to receive')}</b><button className="link" onClick={() => setPicker(null)}>{t('关闭', 'Close')}</button></div>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('搜索符号或 1.3.x', 'Search symbol or 1.3.x')} data-testid="agg-asset-search" />
            <ul>
              {listed.map((a) => (
                <li key={a.id}><button type="button" data-testid={`agg-asset-${a.id}`} onClick={() => pickAsset(a)}>{a.symbol}{a.hub ? ` · ${t('常用', 'popular')}` : ''} <span className="muted">{a.id}</span></button></li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
