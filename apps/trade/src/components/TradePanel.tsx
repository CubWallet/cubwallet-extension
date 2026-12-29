import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { chain } from '../lib/chain';
import type { ChainAsset } from '../lib/data';
import { useMarket, usePoll } from '../lib/data';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { marketRestriction, PRICE_IMPACT_WARN_BPS, PRICE_IMPACT_HIGH_BPS, type PoolObject, type SwapAsset } from '../../../../src/lib/swap';
import { formatOrderPrice, markupLimitPrice, marketMid } from '../../../../src/lib/market-mid';
import { expirationIn, fmtPrice, limitOrderAmounts } from '../lib/market';
import { swapOp, limitOrderOp } from '../lib/wallet';
import { parseGraphenePercent, takeProfitExpirationSeconds, type TakeProfitMode } from '../../../../src/lib/limit-order';
import { canonicalFromInvertedInput, invertDecimalPrice, shownLimitPrice } from '../lib/price-invert';
import { createSubmitLock } from '../lib/submit-lock';
import { assertTradeSwapConfirm, highImpactNeedsAck } from '../lib/swap-gate';
import { CORE_ASSET, estimateOpFee, feeBalanceIssue, loadGlobalProperties, maxSellAfterFee, OP_LIMIT_ORDER_CREATE, OP_LIQUIDITY_POOL_EXCHANGE, opFeeParams } from '../lib/fees';
import { findBestTradeRoute, twoHopSellWithinHop1Min, type TradeRoute } from '../lib/swap-route';
import { formatTradeError } from '../lib/errors';
import { ConnectButton } from './Header';
import { Icon, Tabs, TokenIcon, explorer, useToast } from './ui';

type Side = 'buy' | 'sell';
export interface PanelProps {
  token: ChainAsset; quote: ChainAsset; poolIds: string[];
  book: { bid?: number; ask?: number } ; last?: number | null; poolPrice?: number | null;
  pickedPrice?: { v: number; amount: string; n: number } | null;
  mode: 'swap' | 'limit'; setMode: (m: 'swap' | 'limit') => void;
  submitBlocked?: string | null;
}

/** Pool object refresh interval; matches the 3s order-book poll. */
export const POOL_POLL_MS = 3000;

function pairRestriction(a: ChainAsset, b: ChainAsset): string | null {
  if (!a?.options || !b?.options) return null;
  try { return marketRestriction(a, b); } catch { return null; }
}

const SLIPPAGES = [50, 100, 200];

function useSubmit() {
  const t = useT();
  const w = useWallet();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const lock = useRef(createSubmitLock());
  const run = async (ops: Parameters<typeof w.sign>[0], okText: string) => {
    if (!lock.current.tryAcquire()) return false;
    setBusy(true);
    try {
      const r = await w.sign(ops);
      toast({ kind: 'ok', text: r.broadcasted ? `${okText} · ${t('交易号', 'Transaction')} ${r.txid.slice(0, 10)}…` : `${t('已在钱包中签名', 'Signed in wallet')} ${r.txid.slice(0, 10)}…`, link: explorer('tx', r.txid) });
      return true;
    } catch (e) {
      toast({ kind: 'err', text: formatTradeError(e, t) });
      return false;
    } finally { lock.current.release(); setBusy(false); }
  };
  return { busy, run };
}

function useOpFee(opId: number, hops = 1): bigint | null {
  const [fee, setFee] = useState<bigint | null>(null);
  useEffect(() => {
    let alive = true;
    void loadGlobalProperties().then((gp) => {
      if (!alive) return;
      setFee(estimateOpFee(opFeeParams(gp, opId), hops));
    });
    return () => { alive = false; };
  }, [opId, hops]);
  return fee;
}

function routeOps(account: string, route: TradeRoute) {
  return route.hops.map((h) => swapOp(
    account, h.pool.id,
    { amount: h.amountToSell, asset_id: h.sellAsset },
    { amount: h.minReceive, asset_id: h.receiveAsset },
  ));
}

function routeSymbols(route: TradeRoute, sell: ChainAsset, recv: ChainAsset): string {
  if (route.kind === 'direct') return `${sell.symbol} → ${recv.symbol}`;
  return `${sell.symbol} → BTS → ${recv.symbol}`;
}

export function TradePanel(p: PanelProps) {
  const t = useT();
  const [side, setSide] = useState<Side>('buy');
  return (
    <section className="panel trade-panel" data-testid="trade-panel">
      <Tabs value={p.mode} onChange={p.setMode} testid="trade-mode" className="trade-mode" items={[{ id: 'swap', label: t('兑换', 'Swap') }, { id: 'limit', label: t('限价', 'Limit') }]} />
      <div className="side-toggle" data-testid="side-toggle">
        <button className={side === 'buy' ? 'on buy' : ''} onClick={() => setSide('buy')} data-testid="side-buy">{t('买入', 'Buy')} {p.token.symbol}</button>
        <button className={side === 'sell' ? 'on sell' : ''} onClick={() => setSide('sell')} data-testid="side-sell">{t('卖出', 'Sell')} {p.token.symbol}</button>
      </div>
      {p.mode === 'swap' ? <SwapForm {...p} side={side} /> : <LimitForm {...p} side={side} />}
    </section>
  );
}

function AmountBox({ label, asset, value, onChange, balance, onMax, readOnly, testid }: { label: string; asset: ChainAsset; value: string; onChange?: (v: string) => void; balance?: bigint | null; onMax?: () => void; readOnly?: boolean; testid: string }) {
  const t = useT();
  return (
    <div className={`amount-box ${readOnly ? 'ro' : ''}`} data-testid={testid}>
      <div className="ab-top"><span className="muted small">{label}</span>
        {balance != null ? <span className="muted small">{t('余额', 'Balance')} {formatAmount(balance, asset.precision)} {onMax ? <button className="link" onClick={onMax} data-testid={`${testid}-max`}>{t('最大', 'Max')}</button> : null}</span> : null}
      </div>
      <div className="ab-main">
        <input inputMode="decimal" placeholder="0" value={value} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value.replace(/[^\d.]/g, ''))} data-testid={`${testid}-input`} />
        <span className="ab-asset"><TokenIcon id={asset.id} symbol={asset.symbol} size={22} />{asset.symbol}</span>
      </div>
    </div>
  );
}

function SwapForm({ token, quote, poolIds, side, submitBlocked }: PanelProps & { side: Side }) {
  const t = useT();
  const w = useWallet();
  const m = useMarket();
  const [amount, setAmount] = useState('');
  const [slip, setSlip] = useState(50); // default 0.5%
  const [custom, setCustom] = useState('');
  const [ackHigh, setAckHigh] = useState(false);
  const sell = side === 'buy' ? quote : token, recv = side === 'buy' ? token : quote;
  useEffect(() => { setAmount(''); setAckHigh(false); }, [side, token.id, quote.id]);
  useEffect(() => { setAckHigh(false); }, [amount, slip, custom]);
  useEffect(() => { void m.loadAssets([CORE_ASSET]); }, [m.loadAssets]);
  const pools = usePoll(
    () => (poolIds.length ? chain.db<PoolObject[]>('get_objects', poolIds) : Promise.resolve([] as PoolObject[])),
    [poolIds.join(',')],
    POOL_POLL_MS,
    true,
  );
  const bts = m.assets.get(CORE_ASSET);
  const assets = useMemo(() => {
    const map: Record<string, SwapAsset> = { [token.id]: token, [quote.id]: quote };
    if (bts) map[CORE_ASSET] = bts;
    return map;
  }, [token, quote, bts]);
  const slipBps = custom ? Math.round(Number(custom) * 100) : slip;
  const calc = useMemo(() => {
    if (!amount) return null;
    let raw: bigint;
    try { raw = parseAmount(amount, sell.precision); } catch (e) { return { error: formatTradeError(e, t) }; }
    const list = (pools.data ?? []).filter(Boolean);
    if (!list.length) return { error: t('这个交易对没有可用的流动池，也没有经 BTS 中转的路径。请改用限价单。', 'No pool or BTS route is available for this pair. Use a limit order.') };
    const found = findBestTradeRoute(list, sell.id, recv.id, raw, slipBps, assets);
    if (!found.route) return { error: found.error ? formatTradeError(found.error, t) : t('暂时无法报价', 'Cannot get a quote right now') };
    if (!twoHopSellWithinHop1Min(found.route)) return { error: t('这条兑换路径暂时不可用，请减少数量或改用限价单。', 'This swap route is not available. Reduce the amount or use a limit order.') };
    return { raw, route: found.route, min: found.route.minOut, alternatives: found.compared };
  }, [amount, sell, recv, pools.data, assets, slipBps, t]);
  const hops = calc && 'route' in calc && calc.route ? calc.route.hops.length : 1;
  const feeRaw = useOpFee(OP_LIQUIDITY_POOL_EXCHANGE, hops);
  const bal = w.account ? w.balanceOf(sell.id) : null;
  const btsBal = w.account ? w.balanceOf(CORE_ASSET) : null;
  const feeIssue = calc && 'raw' in calc && w.account && bal != null && btsBal != null
    ? feeBalanceIssue({ sellAssetId: sell.id, sellAmount: calc.raw!, sellBalance: bal, btsBalance: btsBal, fee: feeRaw })
    : null;
  const insufficient = feeIssue === 'sell';
  const insufficientFee = feeIssue === 'fee';
  const { busy, run } = useSubmit();
  const route = calc && 'route' in calc ? calc.route : null;
  const rate = route ? (Number(route.expectedOut) / 10 ** recv.precision) / (Number(calc && 'raw' in calc ? calc.raw : 0n) / 10 ** sell.precision) : null;
  const impact = route ? route.priceImpactBps : 0;
  const needHighAck = highImpactNeedsAck(impact, ackHigh);
  const restriction = route
    ? route.hops.map((h) => {
      const a = assets[h.sellAsset], b = assets[h.receiveAsset];
      return a && b ? pairRestriction(a as ChainAsset, b as ChainAsset) : null;
    }).find(Boolean) ?? null
    : (sell.id !== CORE_ASSET && recv.id !== CORE_ASSET ? null : pairRestriction(token, quote));
  const submit = async () => {
    if (!w.account || !calc || !('route' in calc) || !calc.route || restriction || submitBlocked || insufficientFee) return;
    try { assertTradeSwapConfirm({ priceImpactBps: impact, ackHighImpact: ackHigh }); } catch { return; }
    const ok = await run(routeOps(w.account.id, calc.route), t('兑换已提交', 'Swap submitted'));
    if (ok) { setAmount(''); setAckHigh(false); }
  };
  const maxSell = bal != null ? maxSellAfterFee(sell.id, bal, feeRaw) : null;
  return (
    <div className="form" data-testid="swap-form">
      <AmountBox label={t('支付', 'You pay')} asset={sell} value={amount} onChange={setAmount} balance={bal} onMax={maxSell != null ? () => setAmount(formatAmount(maxSell, sell.precision).replace(/,/g, '')) : undefined} testid="swap-pay" />
      <div className="swap-arrow"><Icon name="swap" size={16} /></div>
      <AmountBox label={t('获得（预计）', 'You receive (est.)')} asset={recv} value={route ? formatAmount(route.expectedOut, recv.precision).replace(/,/g, '') : ''} readOnly testid="swap-recv" />
      <div className="slip" data-testid="slippage">
        <span className="muted small">{t('滑点容忍度', 'Slippage')}</span>
        {SLIPPAGES.map((s) => <button key={s} className={!custom && slip === s ? 'on' : ''} onClick={() => { setSlip(s); setCustom(''); }}>{s / 100}%</button>)}
        <input className={custom ? 'on' : ''} placeholder={t('自定义', 'Custom')} value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ''))} />%
      </div>
      {calc && 'error' in calc && calc.error ? <div className="err-box small" data-testid="swap-error">{calc.error}</div> : null}
      {route ? (
        <dl className="kv small" data-testid="swap-details">
          <dt>{t('价格', 'Rate')}</dt><dd>1 {sell.symbol} ≈ {fmtPrice(rate)} {recv.symbol}</dd>
          <dt>{t('最少获得', 'Minimum received')}</dt><dd data-testid="min-receive">{formatAmount(route.minOut, recv.precision)} {recv.symbol}</dd>
          <dt>{t('价格影响', 'Price impact')}</dt><dd className={impact >= PRICE_IMPACT_HIGH_BPS ? 'down' : impact >= PRICE_IMPACT_WARN_BPS ? 'warn-t' : ''}>{(impact / 100).toFixed(2)}%</dd>
          <dt>{t('路径', 'Route')}</dt><dd data-testid="swap-route">{t(`路径：${routeSymbols(route, sell, recv)}`, `Route: ${routeSymbols(route, sell, recv)}`)}</dd>
          <dt>{t('流动池', 'Pool')}</dt><dd data-testid="swap-pools">{route.hops.map((h) => (
            <span key={h.pool.id}><a href={explorer('pool', h.pool.id)} target="_blank" rel="noreferrer">{h.pool.id}</a>{' · '}{t('流动池手续费', 'Pool fee')} {(h.pool.taker_fee_percent / 100).toFixed(2)}%{route.hops.length > 1 ? ' ' : ''}</span>
          ))}{calc && 'alternatives' in calc && calc.alternatives! > 1 ? ` · ${t(`已比较 ${calc.alternatives} 条路径`, `Best of ${calc.alternatives} routes`)}` : ''}</dd>
          <dt>{t('预估网络手续费', 'Est. network fee')}</dt><dd data-testid="swap-fee">{feeRaw != null ? `${formatAmount(feeRaw, 5)} BTS` : '—'}</dd>
        </dl>
      ) : (
        <dl className="kv small" data-testid="swap-fee-idle">
          <dt>{t('预估网络手续费', 'Est. network fee')}</dt><dd data-testid="swap-fee">{feeRaw != null ? `${formatAmount(feeRaw, 5)} BTS` : '—'}</dd>
        </dl>
      )}
      {restriction ? <div className="err-box small" data-testid="market-restriction">{formatTradeError(restriction, t)}</div> : null}
      {submitBlocked ? <div className="err-box small" data-testid="trade-blocked">{submitBlocked}</div> : null}
      {insufficientFee ? <div className="err-box small" data-testid="swap-fee-short">{sell.id === CORE_ASSET ? t('BTS 余额不足以支付这笔兑换和网络手续费', 'Not enough BTS for this swap and the network fee') : t('BTS 余额不足以支付网络手续费', 'Not enough BTS for the network fee')}</div> : null}
      {impact >= PRICE_IMPACT_HIGH_BPS ? <div className="err-box small">{t('价格影响很大，建议减少数量或改用限价单。', 'Price impact is high. Reduce the amount or use a limit order.')}</div> : null}
      {impact >= PRICE_IMPACT_HIGH_BPS && route ? (
        <label className="check high-impact-ack" data-testid="high-impact-ack">
          <input type="checkbox" checked={ackHigh} onChange={(e) => setAckHigh(e.target.checked)} />
          {t(
            `我确认继续兑换：预计获得 ${formatAmount(route.expectedOut, recv.precision)} ${recv.symbol}，最少获得 ${formatAmount(route.minOut, recv.precision)} ${recv.symbol}，价格影响 ${(impact / 100).toFixed(2)}%`,
            `I confirm this swap: expected ${formatAmount(route.expectedOut, recv.precision)} ${recv.symbol}, minimum ${formatAmount(route.minOut, recv.precision)} ${recv.symbol}, price impact ${(impact / 100).toFixed(2)}%`,
          )}
        </label>
      ) : null}
      {!w.account ? <ConnectButton big /> : (
        <button className={`cta ${side}`} disabled={busy || !calc || !('route' in calc) || !!insufficient || !!insufficientFee || w.signBlocked || !!restriction || !!submitBlocked || needHighAck} onClick={() => void submit()} data-testid="swap-submit">
          {w.networkUnknown ? t('无法确认钱包网络，请重新检测', 'Could not confirm the wallet network. Please re-detect.') : w.wrongNetwork ? t('请将钱包切换到主网', 'Switch wallet to mainnet') : restriction ? t('该市场受限制，无法兑换', 'This market is restricted') : submitBlocked ? submitBlocked : needHighAck ? t('请先确认价格影响很大', 'Confirm the high price impact first') : insufficient ? t(`${sell.symbol} 余额不足`, `Insufficient ${sell.symbol}`) : insufficientFee ? t('BTS 不足以支付网络手续费', 'Not enough BTS for the network fee') : busy ? t('请在钱包中确认…', 'Confirm in wallet…') : side === 'buy' ? t(`买入 ${token.symbol}`, `Buy ${token.symbol}`) : t(`卖出 ${token.symbol}`, `Sell ${token.symbol}`)}
        </button>
      )}
      <p className="fine muted">{t('交易由小熊钱包签名，网页不接触私钥。预估网络手续费仅供参考，实际费用以钱包确认为准。', 'CubWallet signs this trade. This page never sees your keys. The estimated network fee is a guide. The wallet shows the exact fee.')}</p>
    </div>
  );
}

function LimitForm({ token, quote, side, book, last, poolPrice, pickedPrice, submitBlocked }: PanelProps & { side: Side }) {
  const t = useT();
  const w = useWallet();
  const mid = marketMid({ bid: book.bid, ask: book.ask, last, pool: poolPrice });
  const priceDecimals = Math.max(quote.precision, token.precision, 8);
  const restriction = pairRestriction(token, quote);
  const [price, setPrice] = useState('');
  const [touched, setTouched] = useState(false);
  const [amount, setAmount] = useState('');
  const [days, setDays] = useState('28');
  const [forever, setForever] = useState(true);
  const [priceInv, setPriceInv] = useState(false);
  const [invDraft, setInvDraft] = useState<string | null>(null);
  const [pctPick, setPctPick] = useState<'market' | '1' | '5' | '10' | null>('market');
  const [tpMode, setTpMode] = useState<TakeProfitMode>('none');
  const [tpSpread, setTpSpread] = useState('1');
  const [tpSize, setTpSize] = useState('100');
  const [tpDays, setTpDays] = useState('28');
  const [tpForever, setTpForever] = useState(true);
  useEffect(() => { if (!touched) { setPrice(formatOrderPrice(mid.mid, Math.max(quote.precision, 8))); setPctPick('market'); setPriceInv(false); setInvDraft(null); } }, [mid.mid, touched, quote.precision]);
  useEffect(() => { setTouched(false); setAmount(''); setPriceInv(false); setInvDraft(null); setPctPick('market'); }, [token.id, quote.id]);
  useEffect(() => { if (pickedPrice) { setPrice(formatOrderPrice(pickedPrice.v, Math.max(quote.precision, 8))); if (pickedPrice.amount) setAmount(pickedPrice.amount); setTouched(true); setPriceInv(false); setInvDraft(null); } }, [pickedPrice, quote.precision]);
  let calc: { sell: bigint; receive: bigint } | null = null, err = '';
  try { if (amount && price) calc = limitOrderAmounts(side, parseAmount(amount, token.precision), price, token.precision, quote.precision); } catch (e) { err = formatTradeError(e, t); }
  let takeProfit: { mode: 'once' | 'loop'; spreadPercent: number; sizePercent: number; expirationSeconds: number } | null = null;
  if (tpMode !== 'none') {
    try {
      takeProfit = {
        mode: tpMode,
        spreadPercent: parseGraphenePercent(tpSpread, t('止盈价差', 'Take-profit spread')),
        sizePercent: parseGraphenePercent(tpSize, t('止盈数量', 'Take-profit size')),
        expirationSeconds: tpForever ? takeProfitExpirationSeconds('forever') : takeProfitExpirationSeconds(Number(tpDays) || 28),
      };
    } catch (e) { if (!err) err = formatTradeError(e, t); }
  }
  const sellAsset = side === 'buy' ? quote : token;
  const bal = w.account ? w.balanceOf(sellAsset.id) : null;
  const btsBal = w.account ? w.balanceOf(CORE_ASSET) : null;
  const feeRaw = useOpFee(OP_LIMIT_ORDER_CREATE, 1);
  const feeIssue = calc && w.account && bal != null && btsBal != null
    ? feeBalanceIssue({ sellAssetId: sellAsset.id, sellAmount: calc.sell, sellBalance: bal, btsBalance: btsBal, fee: feeRaw })
    : null;
  const insufficient = feeIssue === 'sell';
  const insufficientFee = feeIssue === 'fee';
  const { busy, run } = useSubmit();
  const total = calc ? formatAmount(side === 'buy' ? calc.sell : calc.receive, quote.precision) : '';
  const maxSell = bal != null ? maxSellAfterFee(sellAsset.id, bal, feeRaw) : null;
  const setPct = (pct: number) => {
    if (maxSell == null || !price || Number(price) <= 0) return;
    const b = Number(maxSell) / 10 ** sellAsset.precision * pct;
    const tokenAmt = side === 'sell' ? b : b / Number(price);
    setAmount(String(Math.floor(tokenAmt * 10 ** token.precision) / 10 ** token.precision));
  };
  const submit = async () => {
    if (!w.account || !calc || err || restriction || submitBlocked || insufficientFee || (tpMode !== 'none' && !takeProfit)) return;
    const sellA = side === 'buy' ? { amount: calc.sell, asset_id: quote.id } : { amount: calc.sell, asset_id: token.id };
    const recvA = side === 'buy' ? { amount: calc.receive, asset_id: token.id } : { amount: calc.receive, asset_id: quote.id };
    const ok = await run([limitOrderOp(w.account.id, sellA, recvA, expirationIn(forever ? 'forever' : (Number(days) || 28)), takeProfit)], t('挂单已提交', 'Order placed'));
    if (ok) setAmount('');
  };
  const applyMarket = () => {
    setTouched(false);
    setPriceInv(false);
    setInvDraft(null);
    setPctPick('market');
    setPrice(formatOrderPrice(mid.mid, Math.max(quote.precision, 8)));
  };
  const applyPct = (pct: number) => {
    if (mid.mid == null) return;
    setTouched(true);
    setPriceInv(false);
    setInvDraft(null);
    setPctPick(String(pct) as '1' | '5' | '10');
    setPrice(formatOrderPrice(markupLimitPrice(mid.mid, pct), Math.max(quote.precision, 8)));
  };
  const shownPrice = shownLimitPrice(price, priceInv, invDraft, priceDecimals);
  const quoteSym = priceInv ? token.symbol : quote.symbol;
  const sellAmt = side === 'buy' ? (calc ? formatAmount(calc.sell, quote.precision).replace(/,/g, '') : '') : amount;
  const buyAmt = side === 'sell' ? (calc ? formatAmount(calc.receive, quote.precision).replace(/,/g, '') : '') : amount;
  const dev = mid.mid && Number(price) > 0 ? (Number(price) / mid.mid - 1) * 100 : 0;
  return (
    <div className="form limit-form" data-testid="limit-form">
      <div className="limit-card" data-testid="limit-price">
        <div className="limit-card-head">
          <span className="muted small">{t('限价', 'Limit price')}</span>
          <button type="button" className="link small" data-testid="limit-price-invert" onClick={() => { setPriceInv((v) => !v); setInvDraft(null); }}>{t('翻转', 'Invert')}</button>
        </div>
        <div className="limit-card-row">
          <input className="limit-hero" inputMode="decimal" value={shownPrice} onChange={(e) => {
            const v = e.target.value.replace(/[^\d.]/g, '');
            setTouched(true); setPctPick(null);
            if (!priceInv) { setPrice(v); return; }
            setInvDraft(v);
            const canon = canonicalFromInvertedInput(v, priceDecimals);
            if (canon) setPrice(canon);
          }} data-testid="limit-price-input" />
          <span className="ab-asset">{quoteSym}</span>
        </div>
        <div className="limit-pcts">
          <button type="button" className={`limit-chip${pctPick === 'market' ? ' on' : ''}`} data-testid="limit-pct-market" disabled={mid.mid == null} onClick={applyMarket}>{t('中间价', 'Mid')}</button>
          {[1, 5, 10].map((p) => <button type="button" key={p} className={`limit-chip${pctPick === String(p) ? ' on' : ''}`} data-testid={`limit-pct-${p}`} disabled={mid.mid == null} onClick={() => applyPct(p)}>+{p}%</button>)}
        </div>
        <div className="mid-row small muted" data-testid="mid-row">
          <span>{t('中间价', 'Mid')} {mid.mid != null ? (priceInv ? invertDecimalPrice(formatOrderPrice(mid.mid, Math.max(quote.precision, 8)), priceDecimals) || fmtPrice(mid.mid) : fmtPrice(mid.mid)) : '—'}</span>
          <button className="link small" onClick={applyMarket} data-testid="limit-mid">↺ {t('中间价', 'Mid')}</button>
        </div>
      </div>
      <div className="limit-card">
        <div className="limit-card-head"><span className="muted small">{t('卖出', 'Sell')}</span></div>
        <div className="limit-card-row">
          {side === 'sell' ? <input className="limit-hero" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} data-testid="limit-amount-input" /> : <div className="limit-hero">{sellAmt || '0'}</div>}
          <span className="ab-asset"><TokenIcon id={sellAsset.id} symbol={sellAsset.symbol} size={22} />{sellAsset.symbol}</span>
        </div>
      </div>
      <div className="limit-card">
        <div className="limit-card-head"><span className="muted small">{t('买入', 'Buy')}</span></div>
        <div className="limit-card-row">
          {side === 'buy' ? <input className="limit-hero" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} data-testid="limit-amount-input" /> : <div className="limit-hero">{buyAmt || '0'}</div>}
          <span className="ab-asset"><TokenIcon id={(side === 'buy' ? token : quote).id} symbol={(side === 'buy' ? token : quote).symbol} size={22} />{(side === 'buy' ? token : quote).symbol}</span>
        </div>
      </div>
      <div className="pct-row">{[0.25, 0.5, 0.75, 1].map((x) => <button key={x} onClick={() => setPct(x)} disabled={bal == null}>{x * 100}%</button>)}</div>
      <dl className="kv small" data-testid="limit-details">
        <dt>{side === 'buy' ? t('需支付', 'You pay') : t('将获得', 'You receive')}</dt><dd data-testid="limit-total">{total || '—'} {quote.symbol}</dd>
        <dt>{t('可用', 'Available')}</dt><dd>{bal != null ? `${formatAmount(bal, sellAsset.precision)} ${sellAsset.symbol}` : '—'}</dd>
        <dt>{t('预估网络手续费', 'Est. network fee')}</dt><dd data-testid="limit-fee">{feeRaw != null ? `${formatAmount(feeRaw, 5)} BTS` : '—'}</dd>
        <dt>{t('有效期', 'Expires in')}</dt><dd className="limit-exp">
          <label className="check"><input type="checkbox" checked={forever} onChange={(e) => setForever(e.target.checked)} data-testid="limit-forever" /> {t('永久', 'Never')}</label>
          {forever ? null : <><input className="days" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} data-testid="limit-days" /> {t('天', 'days')}</>}
        </dd>
        <dt>{t('止盈', 'Take profit')}</dt><dd className="limit-tp" data-testid="limit-tp">
          <select value={tpMode} onChange={(e) => setTpMode(e.target.value as TakeProfitMode)} data-testid="limit-tp-mode">
            <option value="none">{t('不设止盈', 'None')}</option>
            <option value="once">{t('一次性止盈', 'One-time')}</option>
            <option value="loop">{t('循环止盈', 'Repeating')}</option>
          </select>
        </dd>
      </dl>
      {tpMode !== 'none' ? (
        <dl className="kv small" data-testid="limit-tp-fields">
          <dt>{t('价差 %', 'Spread %')}</dt><dd><input className="days" value={tpSpread} onChange={(e) => setTpSpread(e.target.value.replace(/[^\d.]/g, ''))} data-testid="limit-tp-spread" /></dd>
          <dt>{t('数量 %', 'Size %')}</dt><dd><input className="days" value={tpSize} onChange={(e) => setTpSize(e.target.value.replace(/[^\d.]/g, ''))} data-testid="limit-tp-size" /></dd>
          <dt>{t('止盈单有效期', 'Take-profit expires in')}</dt><dd className="limit-exp">
            <label className="check"><input type="checkbox" checked={tpForever} onChange={(e) => setTpForever(e.target.checked)} data-testid="limit-tp-forever" /> {t('永久', 'Never')}</label>
            {tpForever ? null : <><input className="days" value={tpDays} onChange={(e) => setTpDays(e.target.value.replace(/\D/g, ''))} data-testid="limit-tp-days" /> {t('天', 'days')}</>}
          </dd>
        </dl>
      ) : null}
      {Math.abs(dev) >= 10 ? <div className="warn-box small" data-testid="price-dev">{t(`价格偏离中间价 ${dev.toFixed(1)}%`, `Price is ${dev.toFixed(1)}% from mid`)}{(side === 'buy' && dev > 0) || (side === 'sell' && dev < 0) ? t('，会立即以更差的价格成交', '. It will fill immediately at a worse price.') : ''}</div> : null}
      {restriction ? <div className="err-box small" data-testid="market-restriction">{formatTradeError(restriction, t)}</div> : null}
      {submitBlocked ? <div className="err-box small" data-testid="trade-blocked">{submitBlocked}</div> : null}
      {err ? <div className="err-box small" data-testid="limit-error">{err}</div> : null}
      {insufficientFee ? <div className="err-box small" data-testid="limit-fee-short">{sellAsset.id === CORE_ASSET ? t('BTS 余额不足以支付卖出数量和网络手续费', 'Not enough BTS for the sell amount plus the network fee') : t('BTS 余额不足以支付网络手续费', 'Not enough BTS for the network fee')}</div> : null}
      {!w.account ? <ConnectButton big /> : (
        <button className={`cta ${side}`} disabled={busy || !calc || !!err || !!insufficient || !!insufficientFee || w.signBlocked || !!restriction || !!submitBlocked} onClick={() => void submit()} data-testid="limit-submit">
          {w.networkUnknown ? t('无法确认钱包网络，请重新检测', 'Could not confirm the wallet network. Please re-detect.') : w.wrongNetwork ? t('请将钱包切换到主网', 'Switch wallet to mainnet') : restriction ? t('该市场受限制，无法挂单', 'This market is restricted') : submitBlocked ? submitBlocked : insufficient ? t(`${sellAsset.symbol} 余额不足`, `Insufficient ${sellAsset.symbol}`) : insufficientFee ? t('BTS 不足以支付网络手续费', 'Not enough BTS for the network fee') : busy ? t('请在钱包中确认…', 'Confirm in wallet…') : side === 'buy' ? t(`限价买入 ${token.symbol}`, `Limit buy ${token.symbol}`) : t(`限价卖出 ${token.symbol}`, `Limit sell ${token.symbol}`)}
        </button>
      )}
      <p className="fine muted">{t('挂单会冻结资产，直到成交、取消或过期。预估网络手续费仅供参考，实际费用以钱包确认为准。', 'Funds stay locked in the order until it fills, is cancelled or expires. The estimated network fee is a guide. The wallet shows the exact fee.')}</p>
    </div>
  );
}
