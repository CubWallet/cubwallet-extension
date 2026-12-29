import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import type { ChainAsset } from '../lib/data';
import { formatAmount, shownError } from '../../../../src/lib/amount';
import {
  AGGREGATOR_DEFAULT_HOPS, AGGREGATOR_QUOTE_DEBOUNCE_MS, AGGREGATOR_SLIPPAGES,
  aggregatorCheckFromQuote, aggregatorGainPositive, aggregatorQuoteBody, assertAggregatorOperations,
  fetchAggregatorAssets, fetchAggregatorBuild, fetchAggregatorQuote, filterAggregatorAssets,
  formatAggregatorRoute, type AggregatorAsset, type AggregatorQuote,
} from '../../../../src/lib/aggregator';
import { formatTradeError } from '../lib/errors';
import { ConnectButton } from './Header';
import { Icon, TokenIcon, explorer, useToast } from './ui';
import { createSubmitLock } from '../lib/submit-lock';

const FALLBACK_PAY: AggregatorAsset = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const FALLBACK_RECV: AggregatorAsset = { id: '1.3.113', symbol: 'CNY', precision: 4 };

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
  const [pay, setPay] = useState<AggregatorAsset>(() => defaultIn);
  const [recv, setRecv] = useState<AggregatorAsset>(() => defaultOut);
  const [amount, setAmount] = useState('');
  const [slip, setSlip] = useState(50);
  const [custom, setCustom] = useState('');
  const [hops, setHops] = useState(AGGREGATOR_DEFAULT_HOPS);
  const [split, setSplit] = useState(true);
  const [quoteData, setQuoteData] = useState<AggregatorQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState('');
  const [picker, setPicker] = useState<'in' | 'out' | null>(null);
  const [search, setSearch] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(createSubmitLock());
  const gen = useRef(0);

  useEffect(() => {
    setPay(payAsset ? asLite(payAsset) : FALLBACK_PAY);
    setRecv(recvAsset ? asLite(recvAsset) : FALLBACK_RECV);
    setAmount('');
    setQuoteData(null);
    setQuoteErr('');
    setJsonText('');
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
  }, []);

  const slipBps = custom ? Math.round(Number(custom) * 100) : slip;
  useEffect(() => {
    const my = ++gen.current;
    setQuoteData(null);
    setJsonText('');
    if (!amount || !(Number(amount) > 0) || pay.id === recv.id) {
      setQuoting(false);
      setQuoteErr(pay.id === recv.id && amount ? (lang === 'zh' ? '不能兑换相同资产' : 'Cannot swap an asset for itself') : '');
      return;
    }
    setQuoting(true);
    const timer = setTimeout(() => {
      let body;
      try { body = aggregatorQuoteBody({ assetIn: pay.id, assetOut: recv.id, amountIn: amount, slippageBps: slipBps, maxHops: hops, split }); }
      catch (e) { if (gen.current === my) { setQuoting(false); setQuoteErr(shownError(e, t)); } return; }
      void fetchAggregatorQuote(body).then((q) => {
        if (gen.current !== my) return;
        setQuoteData(q); setQuoteErr(''); setQuoting(false);
      }, (e) => {
        if (gen.current !== my) return;
        setQuoteData(null); setQuoteErr(shownError(e, t)); setQuoting(false);
      });
    }, AGGREGATOR_QUOTE_DEBOUNCE_MS);
    return () => { clearTimeout(timer); };
  }, [amount, pay.id, recv.id, slipBps, hops, split, lang]);

  const bal = w.account ? w.balanceOf(pay.id) : null;
  const listed = useMemo(() => filterAggregatorAssets(assets.length ? assets : [pay, recv], search), [assets, pay, recv, search]);

  const buildBody = () => aggregatorQuoteBody({ assetIn: pay.id, assetOut: recv.id, amountIn: amount, slippageBps: slipBps, maxHops: hops, split });

  const showJson = async () => {
    try {
      const built = await fetchAggregatorBuild({ ...buildBody(), account_id: w.account?.id ?? '1.2.0' });
      const q = built.quote ?? quoteData;
      if (!q) throw new Error(t('没有可用报价', 'No quote available'));
      assertAggregatorOperations(built.operations, aggregatorCheckFromQuote(w.account?.id ?? '1.2.0', q));
      setJsonText(JSON.stringify({ operations: built.operations, warnings: built.warnings ?? [] }, null, 2));
    } catch (e) {
      toast({ kind: 'err', text: shownError(e, t) });
    }
  };

  const submit = async () => {
    if (!w.account || !quoteData || submitBlocked) return;
    if (!lock.current.tryAcquire()) return;
    setBusy(true);
    try {
      const built = await fetchAggregatorBuild({ ...buildBody(), account_id: w.account.id });
      const q = built.quote ?? quoteData;
      const ops = assertAggregatorOperations(built.operations, aggregatorCheckFromQuote(w.account.id, q));
      const r = await w.sign(ops as unknown as Parameters<typeof w.sign>[0]);
      toast({ kind: 'ok', text: r.broadcasted ? `${t('聚合兑换已提交', 'Aggregator swap submitted')} · ${t('已广播', 'broadcast')} ${r.txid.slice(0, 10)}…` : `${t('已签名', 'Signed')} ${r.txid.slice(0, 10)}…`, link: explorer('tx', r.txid) });
      setAmount(''); setQuoteData(null); setJsonText('');
    } catch (e) {
      const bi = e && typeof e === 'object' && 'en' in e && typeof (e as { en?: unknown }).en === 'string';
      toast({ kind: 'err', text: bi ? shownError(e, t) : formatTradeError(e, t) });
    } finally { lock.current.release(); setBusy(false); }
  };

  return (
    <div className="form" data-testid="agg-form">
      <p className="fine muted" data-testid="agg-lead">{t('自动比较流动性池与订单簿，支持多跳与拆单，一笔交易原子成交。', 'Compares pools and the order book, supports multi-hop routes and splits, and settles atomically in one transaction.')}</p>
      {assetErr ? <div className="err-box small" data-testid="agg-asset-error">{assetErr}</div> : null}
      <div className="amount-box" data-testid="agg-pay">
        <div className="ab-top"><span className="muted small">{t('支付', 'You pay')}</span>
          {bal != null ? <span className="muted small">{t('余额', 'Balance')} {formatAmount(bal, pay.precision)} <button className="link" data-testid="agg-pay-max" onClick={() => setAmount(formatAmount(bal, pay.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button></span> : null}
        </div>
        <div className="ab-main">
          <input inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} data-testid="agg-pay-input" />
          <button type="button" className="ab-asset" data-testid="agg-pay-asset" onClick={() => { setPicker('in'); setSearch(''); }}><TokenIcon id={pay.id} symbol={pay.symbol} size={22} />{pay.symbol}</button>
        </div>
      </div>
      <button type="button" className="swap-arrow" data-testid="agg-flip" title={t('交换方向', 'Flip')} onClick={() => { setPay(recv); setRecv(pay); setQuoteData(null); }}><Icon name="swap" size={16} /></button>
      <div className="amount-box ro" data-testid="agg-recv">
        <div className="ab-top"><span className="muted small">{t('获得(预计)', 'You receive (est.)')}</span></div>
        <div className="ab-main">
          <input readOnly value={quoteData?.amount_out_human ?? ''} placeholder="0" data-testid="agg-recv-input" />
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
        {t('拆单路由', 'Split routes')}
      </label>
      {quoting ? <div className="muted small" data-testid="agg-quoting">{t('报价中…', 'Quoting…')}</div> : null}
      {quoteErr ? <div className="err-box small" data-testid="agg-error">{quoteErr}</div> : null}
      {quoteData ? (
        <dl className="kv small" data-testid="agg-details">
          <dt>{t('预计获得', 'Expected')}</dt><dd data-testid="agg-out">{quoteData.amount_out_human} {quoteData.asset_out.symbol}</dd>
          <dt>{t('最少获得', 'Minimum received')}</dt><dd data-testid="agg-min">{quoteData.min_amount_out_human} {quoteData.asset_out.symbol}</dd>
          <dt>{t('有效汇率', 'Rate')}</dt><dd>1 {quoteData.asset_in.symbol} ≈ {quoteData.effective_rate == null ? '—' : Number(quoteData.effective_rate).toPrecision(6)} {quoteData.asset_out.symbol}</dd>
          <dt>{t('服务费', 'Service fee')}</dt><dd data-testid="agg-service-fee">{quoteData.service_fee && quoteData.service_fee.bps > 0 ? `${quoteData.service_fee.amount_human ?? quoteData.service_fee.amount} ${quoteData.asset_in.symbol}（${quoteData.service_fee.bps / 100}%）` : t('无', 'None')}</dd>
          <dt>{t('策略', 'Strategy')}</dt><dd data-testid="agg-strategy">{quoteData.strategy === 'split' ? t('拆单聚合', 'Split aggregation') : t('单一路径', 'Single route')}</dd>
          <dt>{t('聚合增益', 'Aggregation gain')}</dt><dd data-testid="agg-gain">{aggregatorGainPositive(quoteData) ? `${t('多获得', 'Extra')} ${quoteData.aggregation_gain_human} ${quoteData.asset_out.symbol}${quoteData.aggregation_gain_percent != null ? `（+${quoteData.aggregation_gain_percent}%）` : ''}` : t('与最佳单一路径相同', 'Same as the best single route')}</dd>
          <dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="agg-net-fee">{quoteData.network_fee_bts_human ?? '—'} BTS</dd>
          <dt>{t('路由', 'Routes')}</dt>
          <dd data-testid="agg-routes">{(quoteData.routes ?? []).map((r, i) => (
            <div key={i} className="agg-leg">{r.percent != null ? `${r.percent}% · ` : ''}{t('投入', 'In')} {r.amount_in_human ?? ''} {quoteData.asset_in.symbol} · {t('获得', 'Out')} {r.amount_out_human ?? ''} {quoteData.asset_out.symbol}<div className="muted">{formatAggregatorRoute(r, lang)}</div></div>
          ))}</dd>
        </dl>
      ) : null}
      {submitBlocked ? <div className="err-box small" data-testid="trade-blocked">{submitBlocked}</div> : null}
      <div className="agg-actions">
        <button type="button" className="link" data-testid="agg-json" disabled={!quoteData} onClick={() => void showJson()}>{t('查看/复制交易 JSON', 'View / copy transaction JSON')}</button>
      </div>
      {jsonText ? (
        <div data-testid="agg-json-view">
          <pre className="agg-json">{jsonText}</pre>
          <button type="button" className="link" data-testid="agg-copy-json" onClick={() => { void navigator.clipboard.writeText(jsonText).then(() => toast({ kind: 'ok', text: t('已复制交易 JSON', 'Transaction JSON copied') }), () => toast({ kind: 'err', text: t('复制失败，请手动选择文本', 'Copy failed; select the text manually') })); }}>{t('复制', 'Copy')}</button>
        </div>
      ) : null}
      {!w.account ? <ConnectButton big /> : (
        <button className="cta buy" disabled={busy || !quoteData || !!quoteErr || w.signBlocked || !!submitBlocked} onClick={() => void submit()} data-testid="agg-submit">
          {w.networkUnknown ? t('无法确认钱包网络,请重新检测', 'Wallet network unknown; re-detect') : w.wrongNetwork ? t('请将钱包切换到主网', 'Switch wallet to mainnet') : submitBlocked ? submitBlocked : busy ? t('请在钱包中确认…', 'Confirm in wallet…') : t('聚合兑换', 'Aggregator swap')}
        </button>
      )}
      <p className="fine muted">{t('报价来自聚合服务。服务费从支付资产中扣除，并会在确认页单独列出。签名与广播由小熊钱包完成。', 'Quotes come from the aggregator. The service fee is taken from the asset you pay and is listed on the confirmation screen. CubWallet signs and broadcasts.')}</p>
      {picker ? (
        <div className="agg-picker" data-testid="agg-picker">
          <div className="agg-picker-card">
            <div className="ab-top"><b>{picker === 'in' ? t('选择支付资产', 'Select asset to pay') : t('选择获得资产', 'Select asset to receive')}</b><button className="link" onClick={() => setPicker(null)}>{t('关闭', 'Close')}</button></div>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('搜索符号或 1.3.x', 'Search symbol or 1.3.x')} data-testid="agg-asset-search" />
            <ul>
              {listed.map((a) => (
                <li key={a.id}><button type="button" data-testid={`agg-asset-${a.id}`} onClick={() => { if (picker === 'in') setPay(a); else setRecv(a); setPicker(null); }}>{a.symbol}{a.hub ? ` · ${t('枢纽', 'hub')}` : ''} <span className="muted">{a.id}</span></button></li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
