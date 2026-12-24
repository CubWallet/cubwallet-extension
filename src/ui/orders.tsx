import React, { useEffect, useState } from 'react';
import { send, useAsync, useTxSettled, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { AssetIcon, ChainIdNote, HelpTip, Icon, PageHeader, TxSuccess, VerifiedBadge } from './kit';
import { AssetPicker, type AssetLite, type PriceMap } from './asset-picker';
import { useWhitelist } from './whitelist-store';
import { amountFromPrice, formatAmount, parseAmount, shownError } from '../lib/amount';
import type { AssetRef, BalanceView, OpenOrderView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { formatProposalExpiration } from '../lib/proposal-wrap';
import type { ConfirmVisual } from '../lib/confirm-visual';
import { displayPrice, formatOrderPrice, markupLimitPrice, MarketMid } from '../lib/market-mid';
import { buildLimitOrderUpdate, humanPrice, knownAssetPrecision, previewLimitOrderUpdate } from '../lib/order-update';
import {
  assetWithExactSymbol, buildLimitOrderCreate, isPermanentExpiration, limitOrderExpiration, parseGraphenePercent,
  takeProfitExpirationSeconds, takeProfitFromOnFill, takeProfitSummary, type TakeProfitMode,
} from '../lib/limit-order';
import { usePropose } from './propose';
import { PriceChart } from './price-chart';
import { invertCandle, type MarketCandle } from '../lib/market-candles';

const DAY_CHIPS = ['1', '7', '28'] as const;
const PCT_CHIPS = [1, 5, 10] as const;
/** Default receive asset for Swap → Limit: the current network asset whose symbol is exactly USD. */
const DEFAULT_LIMIT_RECV_SYMBOL = 'USD';
const DEFAULT_LIMIT_SELL_SYMBOL = 'BTS';

function invertPriceText(price: string, precision: number): string {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return '';
  return formatOrderPrice(1 / n, precision);
}

function sellAmountFromReceive(recvRaw: bigint, sellPrecision: number, receivePrecision: number, price: string): bigint {
  const t = price.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('价格格式无效');
  const [i, f = ''] = t.split('.') as [string, string?];
  const num = BigInt(i + f);
  if (num <= 0n || recvRaw <= 0n) throw new Error('价格必须大于 0');
  const n = recvRaw * 10n ** BigInt(sellPrecision) * 10n ** BigInt(f.length);
  const d = num * 10n ** BigInt(receivePrecision);
  return (n + d - 1n) / d;
}

export function OrdersScreen({ state, accountId, watchOnly, onBack, embedded, focusOrderId, allowCreate = true }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void; embedded?: boolean; focusOrderId?: string; allowCreate?: boolean }) {
  const t = useT();
  const { lang, settings } = usePrefs();
  const explorer = useExplorer(state.network);
  const whitelist = useWhitelist(state.network);
  const currency = settings?.preferences.currency ?? 'CNY';
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const [editId, setEditId] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editAmt, setEditAmt] = useState('');
  const load = useAsync();
  const [orders, setOrders] = useState<OpenOrderView[]>([]);
  const [ordersReady, setOrdersReady] = useState(false);
  const [litOrder, setLitOrder] = useState<string | undefined>(focusOrderId);
  useEffect(() => {
    if (!focusOrderId) { setLitOrder(undefined); return; }
    setLitOrder(focusOrderId);
    const timer = window.setTimeout(() => setLitOrder(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [focusOrderId]);
  const [sellAst, setSellAst] = useState<AssetRef | null>(null);
  const [recvAst, setRecvAst] = useState<AssetRef | null>(null);
  const [picker, setPicker] = useState<'sell' | 'buy' | null>(null);
  const [prices, setPrices] = useState<PriceMap | null>(null);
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
  const [formError, setFormError] = useState<string | null>(null);
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [mid, setMid] = useState<MarketMid | null>(null);
  const [midBusy, setMidBusy] = useState(false);
  const [priceAuto, setPriceAuto] = useState(true);
  const [confirmHead, setConfirmHead] = useState('');
  const [confirmVisual, setConfirmVisual] = useState<ConfirmVisual | undefined>();
  const [confirmDetails, setConfirmDetails] = useState<React.ReactNode>(null);
  const loadBalances = () => send<BalanceView[]>({ type: 'getBalances', accountId }).then(setBalances, () => {});
  useEffect(() => { void loadBalances(); }, [accountId]);
  useEffect(() => {
    if (!balances.length || currency === 'none') { setPrices(null); return; }
    const ids = [...new Set(balances.map((b) => b.asset_id).concat(sellAst ? [sellAst.id] : [], recvAst ? [recvAst.id] : []))];
    void send<{ assets: PriceMap }>({ type: 'getPrices', assetIds: ids }).then((r) => setPrices(r.assets), () => setPrices(null));
  }, [balances, currency, sellAst?.id, recvAst?.id, state.network]);
  useTxSettled(() => { void loadBalances(); void reload(); setTimeout(() => { void loadBalances(); void reload(); }, 3000); });
  const loadMid = (applyPrice: boolean) => {
    if (!sellAst || !recvAst || sellAst.id === recvAst.id) { setMid(null); return; }
    const pair = `${sellAst.id}/${recvAst.id}`;
    setMidBusy(true);
    void send<MarketMid>({ type: 'getMarketMid', sell: sellAst.id, receive: recvAst.id }).then((m) => {
      if (`${sellAst.id}/${recvAst.id}` !== pair) return;
      setMid(m);
      if (applyPrice && m.mid != null) { setPrice(formatOrderPrice(m.mid, recvAst.precision)); setPriceAuto(true); setPctPick('market'); setPriceInv(false); }
    }, () => setMid(null)).finally(() => setMidBusy(false));
  };
  // new market pair: fetch its mid price and prefill (unless the user typed a price for this pair)
  useEffect(() => { setPriceAuto(true); loadMid(true); }, [sellAst?.id, recvAst?.id]);
  useEffect(() => {
    if (!showChart || !sellAst || !recvAst || sellAst.id === recvAst.id) { setCandles([]); return; }
    let alive = true;
    setChartBusy(true);
    void send<MarketCandle[]>({ type: 'getMarketCandles', sell: sellAst.id, receive: recvAst.id }).then((rows) => {
      if (alive) setCandles(rows);
    }, () => { if (alive) setCandles([]); }).finally(() => { if (alive) setChartBusy(false); });
    return () => { alive = false; };
  }, [showChart, sellAst?.id, recvAst?.id]);
  const reload = () => load.run(async () => { setOrders(await send<OpenOrderView[]>({ type: 'getOpenOrders', accountId })); setOrdersReady(true); });
  useEffect(() => {
    if (!focusOrderId) return;
    const el = document.querySelector(`[data-order-id="${focusOrderId}"]`);
    if (el && 'scrollIntoView' in el) el.scrollIntoView({ block: 'nearest' });
  }, [focusOrderId, orders]);
  useEffect(() => {
    setOrdersReady(false);
    setPicker(null);
    void reload();
    void resolve(DEFAULT_LIMIT_SELL_SYMBOL, setSellAst);
    void resolveDefaultReceive();
  }, [accountId, state.network]);
  const resolve = async (q: string, set: (a: AssetRef | null) => void) => {
    const query = q.trim();
    const rows = await send<AssetRef[]>({ type: 'searchAssets', query });
    const exact = assetWithExactSymbol(rows, query) ?? rows.find((a) => a.id === query) ?? null;
    set(exact ?? rows[0] ?? null);
  };
  const resolvePicked = async (picked: AssetLite): Promise<AssetRef> => {
    const rows = await send<AssetRef[]>({ type: 'searchAssets', query: picked.id });
    return rows.find((a) => a.id === picked.id) ?? { id: picked.id, symbol: picked.symbol, precision: picked.precision };
  };
  const resolveDefaultReceive = async () => {
    const ast = await send<AssetRef | null>({ type: 'lookupAssetSymbol', symbol: DEFAULT_LIMIT_RECV_SYMBOL });
    setRecvAst(ast && ast.symbol === DEFAULT_LIMIT_RECV_SYMBOL ? ast : null);
  };

  const expirationLabel = (expiration: string) => (
    isPermanentExpiration(expiration) ? t('永久', 'Never') : formatProposalExpiration(expiration).local
  );

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('挂单已提交', 'Order submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { flow.setStep('form'); void reload(); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认挂单', 'Confirm order')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} headline={confirmHead} visual={confirmVisual} details={confirmDetails} />;
  }

  const typedPrice = () => {
    if (!priceInv) return price;
    return invertPriceText(price, recvAst?.precision ?? 8);
  };
  const place = async () => {
    if (!sellAst || !recvAst || !price) return;
    const px = typedPrice();
    const sellAmt = side === 'buy'
      ? sellAmountFromReceive(parseAmount(buyAmt, recvAst.precision), sellAst.precision, recvAst.precision, px)
      : parseAmount(amount, sellAst.precision);
    const recvAmt = side === 'buy' ? parseAmount(buyAmt, recvAst.precision) : amountFromPrice(sellAmt, sellAst.precision, recvAst.precision, px);
    if (sellAmt <= 0n) throw new Error(t('卖出数量必须大于 0', 'Amount to sell must be greater than 0'));
    if (recvAmt <= 0n) throw new Error(t('买入数量必须大于 0', 'Amount to receive must be greater than 0'));
    const expiration = days === 'forever' ? limitOrderExpiration('forever') : limitOrderExpiration(Number(days) || 28);
    const sellDisp = `${formatAmount(sellAmt.toString(), sellAst.precision)} ${sellAst.symbol}`;
    const recvDisp = `${formatAmount(recvAmt.toString(), recvAst.precision)} ${recvAst.symbol}`;
    let takeProfit = null as null | { mode: 'once' | 'loop'; spreadPercent: number; sizePercent: number; expirationSeconds: number };
    if (tpMode !== 'none') {
      takeProfit = {
        mode: tpMode,
        spreadPercent: parseGraphenePercent(tpSpread, t('止盈价差', 'Take-profit spread')),
        sizePercent: parseGraphenePercent(tpSize, t('止盈数量', 'Take-profit size')),
        expirationSeconds: tpDays === 'forever' ? takeProfitExpirationSeconds('forever') : takeProfitExpirationSeconds(Number(tpDays) || 28),
      };
    }
    const raw = [buildLimitOrderCreate({
      seller: accountId,
      sellAmount: sellAmt.toString(),
      sellAssetId: sellAst.id,
      receiveAmount: recvAmt.toString(),
      receiveAssetId: recvAst.id,
      expiration,
      fillOrKill: fok,
      takeProfit,
    })];
    const tp = takeProfit ? takeProfitFromOnFill((raw[0]![1] as { extensions?: { on_fill?: unknown } }).extensions?.on_fill) : null;
    const tpText = tp ? takeProfitSummary(tp, lang === 'en' ? 'en' : 'zh') : t('不设止盈', 'No take profit');
    setConfirmHead(t(`挂单卖出 ${sellDisp}，至少买入 ${recvDisp}`, `Place order: sell ${sellDisp}, receive at least ${recvDisp}`));
    setConfirmVisual({
      headlineZh: `挂单卖出 ${sellDisp}，至少买入 ${recvDisp}`,
      headlineEn: `Place order: sell ${sellDisp}, receive at least ${recvDisp}`,
      send: { assetId: sellAst.id, symbol: sellAst.symbol, display: sellDisp, precision: sellAst.precision, raw: sellAmt.toString() },
      receive: { assetId: recvAst.id, symbol: recvAst.symbol, display: recvDisp, precision: recvAst.precision, raw: recvAmt.toString() },
    });
    setConfirmDetails(
      <dl className="kv-list" data-testid="order-confirm-details">
        <dt>{t('有效期', 'Expires')}</dt><dd data-testid="order-confirm-expiration">{expirationLabel(expiration)}</dd>
        <dt>{t('止盈', 'Take profit')}</dt><dd data-testid="order-confirm-tp">{tpText}</dd>
      </dl>,
    );
    const packed = await propose.wrap(raw);
    void flow.runPreview(packed.operations, packed.signer);
  };
  const cancelOp = (id: string): ['limit_order_cancel', Record<string, unknown>] => ['limit_order_cancel', {
    fee: { amount: 0, asset_id: '1.3.0' }, fee_paying_account: accountId, order: id, extensions: [],
  }];
  const cancel = async (id: string) => {
    setConfirmHead(t('撤单', 'Cancel order'));
    setConfirmVisual({ headlineZh: '撤单', headlineEn: 'Cancel order' });
    setConfirmDetails(null);
    const packed = await propose.wrap([cancelOp(id)]);
    void flow.runPreview(packed.operations, packed.signer);
  };
  const cancelAll = async () => {
    if (!orders.length) return;
    setConfirmHead(t('全撤', 'Cancel all'));
    setConfirmVisual({ headlineZh: '全撤', headlineEn: 'Cancel all' });
    setConfirmDetails(
      <dl className="kv-list" data-testid="order-cancel-all-details">
        <dt>{t('挂单数量', 'Orders')}</dt><dd data-testid="order-cancel-all-count">{orders.length}</dd>
      </dl>,
    );
    const packed = await propose.wrap(orders.map((o) => cancelOp(o.id)));
    void flow.runPreview(packed.operations, packed.signer);
  };
  const beginEdit = (o: OpenOrderView) => {
    setEditId(o.id);
    setEditAmt(formatAmount(o.forSale, o.sellAsset.precision).replace(/,/g, ''));
    try { setEditPrice(humanPrice(BigInt(o.priceBase), BigInt(o.priceQuote), o.sellAsset.precision, o.receiveAsset.precision)); }
    catch { setEditPrice(''); }
    setFormError(null);
  };
  const updateOrder = async (o: OpenOrderView) => {
    const nextForSale = parseAmount(editAmt, o.sellAsset.precision);
    const [name, data] = buildLimitOrderUpdate({
      seller: accountId, orderId: o.id,
      sellAssetId: o.sellAsset.id, receiveAssetId: o.receiveAsset.id,
      sellPrecision: o.sellAsset.precision, receivePrecision: o.receiveAsset.precision,
      forSale: BigInt(o.forSale), priceBase: BigInt(o.priceBase), priceQuote: BigInt(o.priceQuote),
      nextForSale, nextPrice: editPrice === humanPrice(BigInt(o.priceBase), BigInt(o.priceQuote), o.sellAsset.precision, o.receiveAsset.precision) ? null : editPrice,
    });
    const preview = previewLimitOrderUpdate({
      seller: accountId, orderId: o.id,
      sellAssetId: o.sellAsset.id, receiveAssetId: o.receiveAsset.id,
      sellPrecision: o.sellAsset.precision, receivePrecision: o.receiveAsset.precision,
      forSale: BigInt(o.forSale), priceBase: BigInt(o.priceBase), priceQuote: BigInt(o.priceQuote),
      nextForSale, nextPrice: editPrice,
    });
    setConfirmHead(t(`改单 ${o.id} · ${preview.humanPrice} ${o.receiveAsset.symbol}`, `Update ${o.id} · ${preview.humanPrice} ${o.receiveAsset.symbol}`));
    setConfirmVisual({
      headlineZh: `改单 ${o.id}`,
      headlineEn: `Update order ${o.id}`,
    });
    setConfirmDetails(null);
    const packed = await propose.wrap([[name, data]]);
    void flow.runPreview(packed.operations, packed.signer);
  };

  const sellBal = sellAst ? balances.find((b) => b.asset_id === sellAst.id) : undefined;
  const buyBal = recvAst ? balances.find((b) => b.asset_id === recvAst.id) : undefined;
  const px = typedPrice();
  let recvEst = '';
  let sellEst = '';
  try {
    if (sellAst && recvAst && amount && px && side === 'sell') recvEst = formatAmount(amountFromPrice(parseAmount(amount, sellAst.precision), sellAst.precision, recvAst.precision, px).toString(), recvAst.precision);
  } catch { recvEst = ''; }
  try {
    if (sellAst && recvAst && buyAmt && px && side === 'buy') sellEst = formatAmount(sellAmountFromReceive(parseAmount(buyAmt, recvAst.precision), sellAst.precision, recvAst.precision, px).toString(), sellAst.precision);
  } catch { sellEst = ''; }
  const canPlace = !watchOnly && !flow.previewRun.busy && !!sellAst && !!recvAst && !!px && (side === 'buy' ? !!buyAmt : !!amount);
  const go = () => { setFormError(null); void place().catch((e) => setFormError(shownError(e, t))); };
  const resetForm = () => {
    setAmount(''); setBuyAmt(''); setFormError(null); setDays('forever'); setFok(false);
    setTpMode('none'); setTpSpread('1'); setTpSize('100'); setTpDays('forever');
    setPriceInv(false); setPctPick('market');
    loadMid(true);
  };
  const swapPair = () => {
    const nextSell = recvAst, nextRecv = sellAst;
    setSellAst(nextSell); setRecvAst(nextRecv);
    setAmount(side === 'buy' ? buyAmt : recvEst.replace(/,/g, ''));
    setBuyAmt(side === 'sell' ? amount : sellEst.replace(/,/g, ''));
    if (price) setPrice(invertPriceText(typedPrice(), nextRecv?.precision ?? 8) || price);
    setPriceInv(false);
    setSide((s) => (s === 'sell' ? 'buy' : 'sell'));
    setPctPick(null);
  };
  const applyPicked = async (which: 'sell' | 'buy', picked: AssetLite) => {
    const ast = await resolvePicked(picked);
    if (which === 'sell') {
      if (recvAst && ast.id === recvAst.id) { swapPair(); setPicker(null); return; }
      setSellAst(ast);
    } else {
      if (sellAst && ast.id === sellAst.id) { swapPair(); setPicker(null); return; }
      setRecvAst(ast);
    }
    setPicker(null);
  };
  const applyPct = (pct: number | 'market') => {
    if (mid?.mid == null || !recvAst) return;
    const next = pct === 'market' ? mid.mid : markupLimitPrice(mid.mid, pct);
    setPrice(formatOrderPrice(next, recvAst.precision));
    setPriceAuto(pct === 'market');
    setPriceInv(false);
    setPctPick(pct === 'market' ? 'market' : String(pct) as '1' | '5' | '10');
  };
  const shownPrice = priceInv ? invertPriceText(price, sellAst?.precision ?? 8) : price;
  const onPriceInput = (raw: string) => {
    const v = raw.trim();
    setPriceAuto(false);
    setPctPick(null);
    if (!priceInv) { setPrice(v); return; }
    if (!v) { setPrice(''); return; }
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) setPrice(invertPriceText(v, recvAst?.precision ?? 8));
  };
  const quoteSym = priceInv ? (sellAst?.symbol ?? '—') : (recvAst?.symbol ?? '—');
  const baseAst = priceInv ? recvAst : sellAst;
  const verified = (id: string | undefined) => !!id && (whitelist?.assets ?? []).some((w) => w.id === id);
  const title = allowCreate ? t('限价挂单', 'Limit orders') : t('我的挂单', 'My open orders');
  return (
    <div className="screen" data-testid="defi-orders">
      {embedded ? null : <PageHeader title={title} hint={allowCreate ? t('限价单不一定在价格到达时立即成交。挂单会冻结资产，直到成交、取消或过期。', 'Limit orders may not fill as soon as the price is reached. Funds stay locked until the order fills, is cancelled, or expires.') : t('新建限价挂单请到「兑换 → 限价」。这里可以查看、改单、撤单和全撤。', 'Place new limit orders from Swap → Limit. You can still review, update, cancel, or cancel all open orders here.')} onBack={onBack} />}
      <div className="screen-body">
        {allowCreate ? (
          <div className="limit-form" data-testid="limit-form">
            {showChart ? (
              <div className="limit-chart-panel" data-testid="order-chart-panel">
                {chartBusy ? <div className="chart chart-empty muted">{t('加载图表…', 'Loading chart…')}</div> : (
                  <PriceChart compact candles={priceInv ? candles.map(invertCandle) : candles} mode="line" span={7 * 86400} bucket={3600} lang={lang === 'en' ? 'en' : 'zh'} quote={priceInv ? (sellAst?.symbol ?? '') : (recvAst?.symbol ?? '')} />
                )}
              </div>
            ) : null}
            <div className="limit-card" data-testid="order-price-card">
              <div className="limit-card-head">
                {baseAst ? (
                  <span className="small muted limit-price-label" data-testid="order-price-label">
                    {t('当 1', 'When 1')}
                    <span className="limit-price-base">
                      <AssetIcon symbol={baseAst.symbol} id={baseAst.id} size={16} />
                      <b data-testid="order-price-base">{baseAst.symbol}</b>
                    </span>
                    {t('价值', 'is worth')}
                  </span>
                ) : (
                  <span className="small muted" data-testid="order-price-label">{t('限价', 'Limit price')}</span>
                )}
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
                {PCT_CHIPS.map((p) => <button type="button" key={p} className={`limit-chip${pctPick === String(p) ? ' on' : ''}`} data-testid={`order-pct-${p}`} disabled={mid?.mid == null} onClick={() => applyPct(p)}>+{p}%</button>)}
              </div>
              <div className="swap-side-foot order-mid limit-mid" data-testid="order-mid">
                <span className="small muted">
                  {mid?.mid != null ? (
                    <>
                      {mid.source === 'book' ? t('中间价', 'Mid') : mid.source === 'last' ? t('最新成交价', 'Last price') : t('流动池价格', 'Pool price')} <b data-testid="order-mid-value">{displayPrice(priceInv && mid.mid ? 1 / mid.mid : mid.mid)}</b>
                      {priceInv && sellAst && recvAst ? <span> {sellAst.symbol}/{recvAst.symbol}</span> : recvAst && sellAst ? <span> {recvAst.symbol}/{sellAst.symbol}</span> : null}
                    </>
                  ) : midBusy ? t('读取市场价格…', 'Loading market price…') : t('这个市场暂无价格', 'No market price')}
                </span>
                {mid?.mid != null ? <button type="button" className="link small" data-testid="order-mid-reset" disabled={priceAuto && price === formatOrderPrice(mid.mid, recvAst?.precision ?? 8)} onClick={() => loadMid(true)} title={t('重新读取并填入中间价', 'Reload and use the mid price')}>↺ {t('中间价', 'Mid')}</button> : null}
              </div>
            </div>
            <div className="limit-pair">
              <div className="limit-card">
                <div className="limit-card-head">
                  <span className="small muted">{t('卖出', 'Sell')}</span>
                  {sellBal ? <span className="small muted" data-testid="order-bal">{t('余额', 'Balance')} {formatAmount(sellBal.amount, sellBal.precision)} <button type="button" className="link" onClick={() => { setSide('sell'); setAmount(formatAmount(sellBal.amount, sellBal.precision).replace(/,/g, '')); }}>{t('最大', 'Max')}</button></span> : null}
                </div>
                <div className="limit-card-row">
                  <input className="limit-hero" data-testid="order-amount" value={side === 'sell' ? amount : (sellEst || '')} onChange={(e) => { setSide('sell'); setAmount(e.target.value.trim()); }} inputMode="decimal" placeholder="0" />
                  <button type="button" className="asset-pick" data-testid="order-sell-asset" onClick={() => setPicker('sell')}>
                    {sellAst ? <AssetIcon symbol={sellAst.symbol} id={sellAst.id} size={20} /> : null}
                    <span className="asset-sym-line">{sellAst?.symbol ?? t('选择资产', 'Select')}{verified(sellAst?.id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span>
                    <Icon name="down" size={14} />
                  </button>
                </div>
              </div>
              <button type="button" className="limit-flip" data-testid="order-flip" title={t('上下互换', 'Flip')} onClick={swapPair}><Icon name="down" size={16} /></button>
              <div className="limit-card">
                <div className="limit-card-head">
                  <span className="small muted">{t('买入', 'Buy')}</span>
                  {buyBal ? <span className="small muted">{t('余额', 'Balance')} {formatAmount(buyBal.amount, buyBal.precision)}</span> : null}
                </div>
                <div className="limit-card-row">
                  <input className="limit-hero" data-testid="order-receive" value={side === 'buy' ? buyAmt : (recvEst || '')} onChange={(e) => { setSide('buy'); setBuyAmt(e.target.value.trim()); }} inputMode="decimal" placeholder="0" />
                  <button type="button" className="asset-pick" data-testid="order-recv-asset" onClick={() => setPicker('buy')}>
                    {recvAst ? <AssetIcon symbol={recvAst.symbol} id={recvAst.id} size={20} /> : null}
                    <span className="asset-sym-line">{recvAst?.symbol ?? t('选择资产', 'Select')}{verified(recvAst?.id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span>
                    <Icon name="down" size={14} />
                  </button>
                </div>
              </div>
            </div>
            <div className="limit-expiry">
              <span className="small muted">{t('有效期', 'Expiry')}</span>
              <div className="limit-pcts">
                {DAY_CHIPS.map((d) => <button type="button" key={d} className={`limit-chip${days === d ? ' on' : ''}`} data-testid={`order-days-${d}`} onClick={() => setDays(d)}>{t(`${d} 天`, `${d} d`)}</button>)}
                <button type="button" className={`limit-chip${days === 'forever' ? ' on' : ''}`} data-testid="order-days-forever" onClick={() => setDays('forever')}>{t('永久', 'Never')}</button>
                <input className="slip-input" data-testid="order-days" value={DAY_CHIPS.includes(days as typeof DAY_CHIPS[number]) || days === 'forever' ? '' : days} onChange={(e) => setDays(e.target.value.trim() || 'forever')} inputMode="numeric" placeholder={t('自定义天数', 'Custom days')} />
              </div>
            </div>
            <div className="swap-slip" data-testid="order-tp">
              <span className="small muted page-title-row">{t('止盈', 'Take profit')}<HelpTip text={t('成交后按更好的价格挂出止盈单。循环止盈会在止盈成交后再次挂回原方向。1 表示 1%。', 'After a fill, a take-profit order is placed at a better price. Repeating take profit places the original side again after the take-profit fill. 1 means 1%.')} /></span>
              <div className="chips">
                <button type="button" className={`word-chip${tpMode === 'none' ? ' on' : ''}`} data-testid="order-tp-none" onClick={() => setTpMode('none')}>{t('不设止盈', 'None')}</button>
                <button type="button" className={`word-chip${tpMode === 'once' ? ' on' : ''}`} data-testid="order-tp-once" onClick={() => setTpMode('once')}>{t('一次性止盈', 'One-time')}</button>
                <button type="button" className={`word-chip${tpMode === 'loop' ? ' on' : ''}`} data-testid="order-tp-loop" onClick={() => setTpMode('loop')}>{t('循环止盈', 'Repeating')}</button>
              </div>
              {tpMode !== 'none' ? (
                <div className="order-tp-fields" data-testid="order-tp-fields">
                  <label className="field grow"><span className="field-label">{t('价差 %', 'Spread %')}</span>
                    <input data-testid="order-tp-spread" value={tpSpread} onChange={(e) => setTpSpread(e.target.value.trim())} inputMode="decimal" /></label>
                  <label className="field grow"><span className="field-label">{t('数量 %', 'Size %')}</span>
                    <input data-testid="order-tp-size" value={tpSize} onChange={(e) => setTpSize(e.target.value.trim())} inputMode="decimal" /></label>
                  <div className="swap-slip">
                    <span className="small muted">{t('止盈单有效期', 'Take-profit expires in')}</span>
                    <div className="chips">
                      {DAY_CHIPS.map((d) => <button type="button" key={d} className={`word-chip${tpDays === d ? ' on' : ''}`} data-testid={`order-tp-days-${d}`} onClick={() => setTpDays(d)}>{t(`${d} 天`, `${d} d`)}</button>)}
                      <button type="button" className={`word-chip${tpDays === 'forever' ? ' on' : ''}`} data-testid="order-tp-days-forever" onClick={() => setTpDays('forever')}>{t('永久', 'Never')}</button>
                      <input className="slip-input" data-testid="order-tp-days" value={DAY_CHIPS.includes(tpDays as typeof DAY_CHIPS[number]) || tpDays === 'forever' ? '' : tpDays} onChange={(e) => setTpDays(e.target.value.trim() || 'forever')} inputMode="numeric" placeholder={t('自定义天数', 'Custom days')} />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <label className="check-line"><input type="checkbox" data-testid="order-fok" checked={fok} onChange={(e) => setFok(e.target.checked)} /> {t('全部成交或取消 (fill_or_kill)', 'Fill or kill')}</label>
            {propose.bar}
            {watchOnly ? <div className="warn">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
            <ErrorBox error={formError || flow.previewRun.error} />
            <button type="button" className="primary limit-cta" data-testid="order-continue" disabled={!canPlace} onClick={go}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : watchOnly ? t('观察账户不能挂单', 'Watch-only accounts cannot place orders') : t('挂单', 'Place order')}</button>
            <button type="button" className="link small limit-reset" onClick={resetForm}>{t('重置', 'Reset')}</button>
          </div>
        ) : (
          <>
            <p className="small muted page-title-row" data-testid="orders-manage-only">{t('挂单管理', 'Open orders')}<HelpTip text={t('新建限价挂单请到「兑换 → 限价」。这里可以查看、改单、撤单和全撤。', 'Place new limit orders from Swap → Limit. You can still review, update, cancel, or cancel all open orders here.')} /></p>
            {watchOnly ? <div className="warn">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
            <ErrorBox error={formError || flow.previewRun.error} />
          </>
        )}
        <div className="section-head">
          <h3 className="defi-sub">{t('我的挂单', 'My open orders')}</h3>
          <div className="section-head-actions">
            {orders.length ? <span className="small muted">{orders.length}</span> : null}
            {orders.length ? <button type="button" className="small-btn" data-testid="order-cancel-all" disabled={watchOnly} onClick={() => { setFormError(null); void cancelAll().catch((e) => setFormError(shownError(e, t))); }}>{t('全撤', 'Cancel all')}</button> : null}
          </div>
        </div>
        <ErrorBox error={load.error} />
        {ordersReady && focusOrderId && !orders.some((o) => o.id === focusOrderId) ? <div className="empty-card small muted" data-testid="order-focus-missing">{t('这笔挂单已经不在未成交列表里。', 'This order is no longer open.')}</div> : null}
        {orders.length === 0 && !(ordersReady && focusOrderId) ? <div className="empty-card small muted" data-testid="orders-empty">{t('没有未成交的挂单。', 'No open orders.')}</div> : orders.length === 0 ? null : (
          <ul className="card-list" data-testid="orders-list">
            {orders.map((o) => (
              <li key={o.id} data-testid="order-row" data-order-id={o.id} className={[editId === o.id ? 'order-li' : '', o.id === litOrder ? 'order-focus' : ''].filter(Boolean).join(' ') || undefined}>
                <div className="grow left">
                  <b>{t('卖出', 'Sell')} {formatAmount(o.forSale, o.sellAsset.precision)} {o.sellAsset.symbol}</b>
                  <span className="menu-sub">{t('至少买入', 'Min receive')} {formatAmount(o.minReceive, o.receiveAsset.precision)} {o.receiveAsset.symbol} · {o.priceText}</span>
                  <span className="menu-sub">{t('过期', 'Expires')} {expirationLabel(o.expiration)}</span>
                  {o.takeProfit ? <span className="menu-sub" data-testid="order-tp-label">{takeProfitSummary(o.takeProfit, lang === 'en' ? 'en' : 'zh')}</span> : null}
                </div>
                <div className="row">
                  <button type="button" className="small-btn" data-testid="order-edit" disabled={watchOnly || !knownAssetPrecision(o.sellAsset.precision) || !knownAssetPrecision(o.receiveAsset.precision)} onClick={() => beginEdit(o)}>{t('改单', 'Update')}</button>
                  <button type="button" className="small-btn" data-testid="order-cancel" disabled={watchOnly} onClick={() => void cancel(o.id).catch((e) => setFormError(shownError(e, t)))}>{t('撤单', 'Cancel')}</button>
                </div>
                {editId === o.id ? (
                  <div className="order-edit" data-testid="order-edit-form">
                    <label className="field grow"><span className="field-label">{t('新价格', 'New price')} ({o.receiveAsset.symbol}/{o.sellAsset.symbol})</span>
                      <input data-testid="order-edit-price" value={editPrice} onChange={(e) => setEditPrice(e.target.value.trim())} inputMode="decimal" /></label>
                    <label className="field grow"><span className="field-label">{t('卖出数量', 'Amount for sale')}</span>
                      <input data-testid="order-edit-amount" value={editAmt} onChange={(e) => setEditAmt(e.target.value.trim())} inputMode="decimal" /></label>
                    <ChainIdNote id={o.id} />
                    <OrderEditPreview o={o} price={editPrice} amount={editAmt} />
                    <button type="button" className="primary small-btn" data-testid="order-edit-go" onClick={() => { setFormError(null); void updateOrder(o).catch((e) => setFormError(shownError(e, t))); }}>{t('预览改单', 'Preview update')}</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      {picker ? (
        <AssetPicker
          mode={picker === 'sell' ? 'from' : 'to'}
          balances={balances}
          reachable={null}
          prices={prices}
          currency={currency}
          exclude={picker === 'sell' ? (recvAst?.id ?? null) : (sellAst?.id ?? null)}
          whitelist={whitelist?.assets ?? []}
          onClose={() => setPicker(null)}
          onPick={(a) => { void applyPicked(picker, a); }}
        />
      ) : null}
    </div>
  );
}

function OrderEditPreview({ o, price, amount }: { o: OpenOrderView; price: string; amount: string }) {
  const t = useT();
  let text = '';
  try {
    const next = parseAmount(amount, o.sellAsset.precision);
    const preview = previewLimitOrderUpdate({
      seller: '1.2.0', orderId: o.id, sellAssetId: o.sellAsset.id, receiveAssetId: o.receiveAsset.id,
      sellPrecision: o.sellAsset.precision, receivePrecision: o.receiveAsset.precision,
      forSale: BigInt(o.forSale), priceBase: BigInt(o.priceBase), priceQuote: BigInt(o.priceQuote),
      nextForSale: next, nextPrice: price,
    });
    const delta = preview.delta === 0n
      ? t('数量不变', 'Amount unchanged')
      : `${preview.delta > 0n ? '+' : ''}${formatAmount(preview.delta.toString(), o.sellAsset.precision)} ${o.sellAsset.symbol}`;
    text = `${t('价格', 'Price')} ${preview.humanPrice} ${o.receiveAsset.symbol}/${o.sellAsset.symbol} · ${t('数量变化', 'Amount change')} ${delta}`;
  } catch (e) {
    text = shownError(e, t);
  }
  return <p className="small muted" data-testid="order-edit-preview">{text}</p>;
}
