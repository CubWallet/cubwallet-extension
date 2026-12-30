import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, useTxSettled, useTxStatus, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { AssetIcon, ChainIdNote, ColumnLayer, HelpTip, Icon, PageHeader, TxSuccess, VerifiedBadge } from './kit';
import { AssetPicker, fiatLine, type AssetLite, type PriceMap } from './asset-picker';
import { ConfirmFooter, ConfirmSummaryCard, DetailsFold, FeeLine, RiskBanner } from './confirm-card';
import { ChangePreview } from './change-preview';
import { formatAmount, parseAmount, plainAmount, shownError } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { formatFiatFixed } from '../lib/prices';
import { flipSwapPair } from '../lib/swap-flip';
import { PRICE_IMPACT_HIGH_BPS, PRICE_IMPACT_WARN_BPS, PoolObject, SwapAsset } from '../lib/swap';
import { freezeSwapQuote, frozenSwapSubmit, swapQuoteChanged, type FrozenSwapQuote } from '../lib/swap-confirm';
import { accountNameConfirmed } from '../lib/risk-ack';
import { reserveNetworkFee } from '../lib/route';
import type { BalanceView, SwapRouteFee, SwapRouteView, SwapRoutesView, WalletState } from '../lib/messages';
import { useWhitelist } from './whitelist-store';
import type { SimulationView } from '../lib/simulate';
import type { Nav } from './nav';
import { OrdersScreen } from './orders';
import { amountExceedsBalance, preferSwapSource, swapQuoteWanted } from '../lib/aggregator';
import { AGGREGATOR_DEFAULT_HOPS, AggregatorConfirmScreen, AggregatorQuoteDetails, useAggregatorAssets, useAggregatorQuote } from './swap-aggregator';

const SLIPPAGES = [10, 50, 100]; // 0.1% / 0.5% / 1%
const CORE = '1.3.0';

function assetSymbol(assets: Record<string, SwapAsset> | undefined, id: string): string {
  return assets?.[id]?.symbol ?? id;
}

function routePath(route: SwapRouteView, assets: Record<string, SwapAsset> | undefined): string {
  return [route.fromAsset, ...route.hops.map((h) => h.receiveAsset)].map((id) => assetSymbol(assets, id)).join(' → ');
}

function RouteBreakdown({ route, assets, hops }: { route: SwapRouteView; assets: Record<string, SwapAsset> | undefined; hops: boolean }) {
  const t = useT();
  const prec = (id: string) => assets?.[id]?.precision ?? 5;
  const fmt = (v: string, id: string) => `${formatAmount(v, prec(id))} ${assetSymbol(assets, id)}`;
  const mid = route.intermediate ? assetSymbol(assets, route.intermediate) : '';
  return (
    <div className="swap-route" data-testid="swap-route">
      <div className="swap-route-path" data-testid="swap-route-path">{routePath(route, assets)}</div>
      {hops ? route.hops.map((h, i) => (
        <div className="swap-hop" key={h.poolId} data-testid={`swap-hop-${i}`}>
          <b>{t(`第 ${i + 1} 跳`, `Hop ${i + 1}`)}</b>
          <span>{t(`卖出 ${fmt(h.amountToSell, h.sellAsset)}，预计 ${fmt(h.expected, h.receiveAsset)}，最低 ${fmt(h.minReceive, h.receiveAsset)}`, `Sell ${fmt(h.amountToSell, h.sellAsset)}, expected ${fmt(h.expected, h.receiveAsset)}, minimum ${fmt(h.minReceive, h.receiveAsset)}`)}</span>
        </div>
      )) : null}
      {route.hops.length > 1 ? <div className="small muted page-title-row" data-testid="swap-dust">{t('中间资产', 'Intermediate asset')}<HelpTip text={t('第一跳若实际得到多于最低接收,多出的中间资产会留在账户里。', 'If the first hop pays more than its minimum, the extra intermediate asset stays in your account.')} /></div> : null}
      {route.unverified && route.intermediate ? <div className="warn" data-testid="swap-unverified">{t(`这条路径经过未验证资产 ${mid}。`, `This route goes through unverified asset ${mid}.`)}</div> : null}
    </div>
  );
}

function fmtRate(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1000) return v.toFixed(2);
  if (v >= 1) return v.toPrecision(6).replace(/\.?0+$/, '');
  return v.toPrecision(4);
}

function amountFiat(raw: string | bigint, precision: number, assetId: string, prices: PriceMap | null, currency: string): string | null {
  const dummy: BalanceView = { asset_id: assetId, symbol: '', precision, amount: raw.toString() };
  return fiatLine(dummy, prices, currency);
}

function SwapForm({ state, nav, assetId: initialAsset, embedded }: { state: WalletState; nav: Nav; assetId?: string; embedded?: boolean }) {
  const t = useT();
  const { lang, settings } = usePrefs();
  const explorer = useExplorer(state.network);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId)!;
  const currency = settings?.preferences.currency ?? 'CNY';
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [prices, setPrices] = useState<PriceMap | null>(null);
  const [fromId, setFromId] = useState(() => (initialAsset && initialAsset !== '1.3.0' ? initialAsset : '1.3.0'));
  const [toId, setToId] = useState<string | null>(() => (initialAsset && initialAsset !== '1.3.0' ? '1.3.0' : null));
  const [amount, setAmount] = useState('');
  const [slip, setSlip] = useState(50); // default 0.5%
  const [customSlip, setCustomSlip] = useState('');
  const [view, setView] = useState<SwapRoutesView | null>(null);
  const [routePick, setRoutePick] = useState<string | null>(null);
  const [picker, setPicker] = useState<'from' | 'to' | null>(null);
  const [ack, setAck] = useState(false);
  const [unverifiedAck, setUnverifiedAck] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [step, setStep] = useState<'form' | 'confirm' | 'success'>('form');
  const [frozen, setFrozen] = useState<FrozenSwapQuote | null>(null);
  const [quoteChanged, setQuoteChanged] = useState(false);
  const [txid, setTxid] = useState<string | null>(null);
  const [sim, setSim] = useState<SimulationView | null>(null);
  const [simFailed, setSimFailed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [rateInverted, setRateInverted] = useState(false);
  const [netFee, setNetFee] = useState<SwapRouteFee | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [aggHops, setAggHops] = useState(AGGREGATOR_DEFAULT_HOPS);
  const [aggSplit, setAggSplit] = useState(true);
  const [aggConfirm, setAggConfirm] = useState(false);
  const [aggTxid, setAggTxid] = useState<string | null>(null);
  const load = useAsync();
  const submit = useAsync();
  const whitelist = useWhitelist(state.network);
  const mainnet = state.network === 'mainnet';
  const aggAssets = useAggregatorAssets(mainnet);

  useEffect(() => { void load.run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id }))); }, [account.id]);
  const refreshBalances = () => send<BalanceView[]>({ type: 'getBalances', accountId: account.id }).then(setBalances, () => {});
  const [before, setBefore] = useState<{ from: BalanceView | null; to: BalanceView | null; fromId: string; toId: string } | null>(null);
  const txStatus = useTxStatus(txid);
  useEffect(() => {
    if (!balances.length || currency === 'none') { setPrices(null); return; }
    const ids = [...new Set(balances.map((b) => b.asset_id).concat(fromId || [], toId ? [toId] : []))];
    void send<{ assets: PriceMap }>({ type: 'getPrices', assetIds: ids }).then((r) => setPrices(r.assets), () => setPrices(null));
  }, [balances, currency, fromId, toId, state.network]);
  useEffect(() => { setRoutePick(null); setAck(false); setUnverifiedAck(false); setAggConfirm(false); if (step === 'confirm') { setStep('form'); setFrozen(null); setQuoteChanged(false); } setTxid(null); setAggTxid(null); }, [fromId, toId]);

  const assetOf = (id: string | null): AssetLite | null => {
    if (!id) return null;
    const a = view?.assets[id];
    if (a) return { id, symbol: a.symbol, precision: a.precision };
    const b = balances.find((x) => x.asset_id === id);
    if (b) return { id, symbol: b.symbol, precision: b.precision };
    const w = (whitelist?.assets ?? []).find((x) => x.id === id);
    if (id === CORE) return { id, symbol: w?.symbol ?? 'BTS', precision: 5 };
    if (w) return { id, symbol: w.symbol, precision: -1 };
    const ag = aggAssets.find((x) => x.id === id);
    if (ag) return { id, symbol: ag.symbol, precision: ag.precision };
    return null;
  };
  const from = assetOf(fromId), to = assetOf(toId);
  const balFrom = balances.find((b) => b.asset_id === fromId);
  const balTo = toId ? balances.find((b) => b.asset_id === toId) : undefined;
  const reachable = view && view.from === fromId ? view.reachable : null;

  let sell: bigint | null = null, amountErr: string | null = null;
  if (amount && from && from.precision >= 0) {
    try { sell = parseAmount(amount, from.precision); if (sell <= 0n) amountErr = t('数量必须大于 0', 'Amount must be > 0'); } catch (e) { amountErr = shownError(e, t); }
  }
  const sellKey = sell?.toString() ?? '';
  const agg = useAggregatorQuote({
    enabled: mainnet && !!from && from.precision >= 0 && swapQuoteWanted(amount, fromId, toId) && !!sell && !amountErr,
    assetIn: fromId,
    assetOut: toId,
    amountIn: amount,
    slippageBps: slip,
    maxHops: aggHops,
    split: aggSplit,
    paused: aggConfirm,
  });
  const quoteGen = useRef(0);
  const quoteBusy = useRef(false);
  const quoteAgain = useRef(false);
  const refreshRoutes = (fromPoll = false) => {
    if (!fromId) return Promise.resolve();
    if (quoteBusy.current) { if (!fromPoll) quoteAgain.current = true; return Promise.resolve(); }
    const gen = ++quoteGen.current;
    quoteBusy.current = true;
    return send<SwapRoutesView>({ type: 'swapRoutes', from: fromId, ...(toId ? { to: toId } : {}), ...(sellKey ? { amount: sellKey, slippageBps: slip } : {}) }).then((d) => { if (quoteGen.current !== gen) return; setView(d); }, () => {}).finally(() => {
      if (quoteGen.current !== gen) return;
      quoteBusy.current = false;
      if (quoteAgain.current) { quoteAgain.current = false; void refreshRoutes(); }
    });
  };
  useEffect(() => {
    if (!fromId) { setView(null); return; }
    let alive = true;
    setQuoting(true);
    const timer = setTimeout(() => {
      const gen = ++quoteGen.current;
      quoteBusy.current = true;
      void send<SwapRoutesView>({ type: 'swapRoutes', from: fromId, ...(toId ? { to: toId } : {}), ...(sellKey ? { amount: sellKey, slippageBps: slip } : {}) }).then((d) => {
        if (!alive || quoteGen.current !== gen) return;
        setView(d); setQuoting(false); load.setError(null);
      }, (e) => { if (alive && quoteGen.current === gen) { setQuoting(false); load.setError?.(shownError(e, t)); } }).finally(() => {
        if (quoteGen.current !== gen) return;
        quoteBusy.current = false;
        if (quoteAgain.current) { quoteAgain.current = false; void refreshRoutes(); }
      });
    }, sellKey ? 200 : 0);
    const poll = setInterval(() => { if (step !== 'confirm') void refreshRoutes(true); }, 1000);
    return () => { alive = false; quoteGen.current += 1; quoteBusy.current = false; quoteAgain.current = false; clearTimeout(timer); clearInterval(poll); };
  }, [fromId, toId, sellKey, slip, state.network, step]);
  // After a broadcast is included in a block: refresh balances and the route quote.
  useTxSettled(() => {
    void refreshBalances(); void refreshRoutes();
    setTimeout(() => { void refreshBalances(); void refreshRoutes(); }, 3000);
  });

  const quoted = view && view.from === fromId && view.to === (toId ?? null) && view.amount === (sellKey || null) && (sellKey ? view.slippageBps === slip : true) ? view : null;
  const routes = quoted?.routes ?? [];
  const liveChosen = routes.find((r) => r.id === routePick) ?? routes[0];
  const chosen = step === 'confirm' && frozen ? frozen.route : liveChosen;
  const hopCount = chosen?.hops.length ?? 1;
  useEffect(() => {
    let alive = true;
    setNetFee(null);
    void send<SwapRouteFee>({ type: 'estimateSwapRouteFee', account: account.id, hops: hopCount }).then((f) => { if (alive) setNetFee(f); }, () => { if (alive) setNetFee(null); });
    return () => { alive = false; };
  }, [account.id, state.network, hopCount]);
  useEffect(() => { setUnverifiedAck(false); }, [chosen?.id]);

  const min = chosen ? BigInt(chosen.minOut) : null;
  const expected = chosen ? BigInt(chosen.expectedOut) : null;
  const coreBal = BigInt(balances.find((b) => b.asset_id === CORE)?.amount ?? '0');
  const sellBal = BigInt(balFrom?.amount ?? '0');
  const feeTotal = netFee ? BigInt(netFee.amount) : 0n;
  const reserved = from ? reserveNetworkFee(sellBal, from.id, coreBal, feeTotal, 1) : null;
  const feeShort = !!netFee && !!reserved && !reserved.feeCovered;
  const insufficient = sell !== null && reserved ? sell > reserved.maxSell : sell !== null && !balFrom;
  const impact = chosen?.priceImpactBps ?? 0;
  const high = impact >= PRICE_IMPACT_HIGH_BPS;
  const needsUnverified = !!chosen?.unverified;
  const simHigh = !!(sim?.highRisk || sim?.risk === 'high');
  const nameOk = !simHigh || accountNameConfirmed(typedName, sim?.confirmName || account.name);
  const canSubmit = !!chosen && !!min && min > 0n && !!expected && expected > 0n && !insufficient && !feeShort && !amountErr && !account.watchOnly && (!high || ack) && (!needsUnverified || unverifiedAck) && !submit.busy && !!fromId && !!netFee && !(step === 'confirm' && quoteChanged) && (step !== 'confirm' || nameOk);
  const autoSource = preferSwapSource(chosen?.expectedOut, agg.quote?.amount_out);
  const useAgg = autoSource === 'aggregator' && !!agg.quote;
  const shortBalance = amountExceedsBalance(sell, sellBal);
  const aggFeeRaw = agg.quote?.network_fee_bts ? (() => { try { return BigInt(agg.quote!.network_fee_bts!); } catch { return 0n; } })() : 0n;
  const aggFeeShort = useAgg && aggFeeRaw > 0n && (fromId === CORE ? (sell ?? 0n) + aggFeeRaw > coreBal : aggFeeRaw > coreBal);
  const quotesSettled = !quoting && !agg.quoting;
  const canAggSubmit = useAgg && !!agg.quote && !amountErr && !account.watchOnly && !shortBalance && !aggFeeShort && mainnet && quotesSettled;
  const canPoolSubmit = canSubmit && quotesSettled;
  const shownOut = useAgg && agg.quote ? BigInt(agg.quote.amount_out) : expected;
  const quotingAny = quoting || agg.quoting;
  const noQuote = !!sell && !!toId && !chosen && !agg.quote && !quotingAny;
  const fmtA = (v: bigint | string, a: AssetLite | null) => (a ? `${formatAmount(v.toString(), a.precision)} ${a.symbol}` : v.toString());
  const rate = chosen && from && to && sell && sell > 0n ? Number(chosen.expectedOut) / 10 ** to.precision / (Number(sell) / 10 ** from.precision) : null;

  useEffect(() => {
    if (step !== 'confirm' || !frozen) { setSim(null); setSimFailed(false); return; }
    setSimFailed(false);
    void send<SimulationView>({ type: 'previewSwapRoute', account: account.id, fromAsset: frozen.fromId, toAsset: frozen.toId, amount: frozen.amount, slippageBps: frozen.slippageBps, pools: frozen.route.poolIds, minToReceive: frozen.route.minOut }).then((v) => setSim(v), () => { setSim(null); setSimFailed(true); });
  }, [step, frozen, account.id]);
  useEffect(() => {
    if (step !== 'confirm' || !frozen) { setQuoteChanged(false); return; }
    let stop = false;
    const check = () => {
      void send<SwapRoutesView>({ type: 'swapRoutes', from: frozen.fromId, to: frozen.toId, amount: frozen.amount, slippageBps: frozen.slippageBps }).then((d) => {
        if (!stop) setQuoteChanged(swapQuoteChanged(frozen, d));
      }, () => {});
    };
    check();
    const poll = setInterval(check, 1000);
    return () => { stop = true; clearInterval(poll); };
  }, [step, frozen]);

  const enterConfirm = () => {
    if (!chosen || !toId || !sellKey) return;
    setFrozen(freezeSwapQuote({ fromId, toId, amount: sellKey, slippageBps: slip, route: chosen, assets: view?.assets }));
    setQuoteChanged(false);
    setStep('confirm');
  };
  const leaveConfirm = () => { setStep('form'); setFrozen(null); setQuoteChanged(false); submit.setError(null); };

  const doSwap = () => submit.run(async () => {
    if (!frozen || quoteChanged) throw new Error(t('报价已变化，请返回刷新', 'The quote changed. Go back and refresh.'));
    setBefore({ from: balFrom ?? null, to: balTo ?? null, fromId: frozen.fromId, toId: frozen.toId });
    const payload = { ...frozenSwapSubmit(frozen, account.id, !!frozen.route.unverified && unverifiedAck, high && ack), ackHighImpact: high && ack, ...(simHigh ? { confirmName: typedName } : {}) };
    const r = await send<{ txid: string }>(payload);
    setTxid(r.txid);
    setStep('success');
  });
  const txUrl = txid ? explorer('tx', txid) : null;
  const flip = () => {
    const next = flipSwapPair(fromId, toId, balances.filter((b) => b.amount !== '0').map((b) => b.asset_id));
    const nextAmount = shownOut && to ? plainAmount(shownOut.toString(), to.precision) : amount;
    setFromId(next.fromId);
    setToId(next.toId);
    if (nextAmount) setAmount(nextAmount);
  };

  if (aggTxid) {
    return (
      <TxSuccess
        title={t('兑换已提交', 'Swap submitted')}
        message={t('交易已提交。可以在区块浏览器查看。', 'The transaction was submitted. You can view it in the explorer.')}
        txid={aggTxid}
        txUrl={explorer('tx', aggTxid)}
        pendingLabel={t('处理中', 'Pending')}
        doneLabel={t('完成', 'Done')}
        onBack={() => { setAggTxid(null); setAggConfirm(false); }}
        onDone={() => { setAggTxid(null); setAggConfirm(false); setAmount(''); void refreshBalances(); }}
        pageTestId="swap-agg-success-page"
        cardTestId="swap-agg-success"
        txidTestId="swap-agg-txid"
        doneTestId="swap-agg-done"
      />
    );
  }

  if (aggConfirm && agg.quote && from) {
    return (
      <AggregatorConfirmScreen
        accountId={account.id}
        accountName={account.name}
        amount={amount}
        paySymbol={from.symbol}
        quote={agg.quote}
        hops={aggHops}
        split={aggSplit}
        slippageBps={slip}
        quoteParams={agg.params}
        onBack={() => setAggConfirm(false)}
        onDone={(id) => { setAggConfirm(false); setAggTxid(id); }}
      />
    );
  }

  if (step === 'success' && txid) {
    return (
      <TxSuccess
        title={t('兑换成功', 'Swap submitted')}
        message={t('兑换已提交。可以点击下面的链接,在区块浏览器查看交易。', 'Swap submitted. Open the explorer to view this transaction.')}
        txid={txid}
        txUrl={txUrl}
        pendingLabel={t('处理中', 'Pending')}
        doneLabel={t('完成', 'Done')}
        onBack={() => { setStep('form'); setFrozen(null); setTxid(null); }}
        onDone={() => { setStep('form'); setFrozen(null); setTxid(null); setAmount(''); setAck(false); setUnverifiedAck(false); submit.setError(null); void refreshBalances(); void refreshRoutes(); }}
        status={txStatus}
        confirmedLabel={t('已上链', 'Confirmed')}
        failedLabel={t('失败', 'Failed')}
        pageTestId="swap-success-page"
        cardTestId="swap-success"
        txidTestId="swap-txid"
        doneTestId="swap-done"
      >
        {before ? (
          <dl className="kv-list small swap-after" data-testid="swap-balance-change">
            {[{ id: before.fromId, prev: before.from }, { id: before.toId, prev: before.to }].map(({ id, prev }) => {
              const a = assetOf(id);
              const now = balances.find((b) => b.asset_id === id);
              const prevTxt = prev ? formatAmount(prev.amount, prev.precision) : '0';
              const nowTxt = now ? formatAmount(now.amount, now.precision) : '0';
              const changed = (prev?.amount ?? '0') !== (now?.amount ?? '0');
              return (
                <React.Fragment key={id}>
                  <dt>{a?.symbol ?? id}</dt>
                  <dd data-testid={`swap-after-${a?.symbol ?? id}`}>{prevTxt} → {changed ? <b>{nowTxt}</b> : <span className="muted">{txStatus === 'completed' ? nowTxt : t('等待上链…', 'waiting…')}</span>}</dd>
                </React.Fragment>
              );
            })}
          </dl>
        ) : null}
      </TxSuccess>
    );
  }

  if (step === 'confirm' && frozen && chosen && expected && to && from && min) {
    const payDisp = fmtA(frozen.amount, from);
    const minDisp = fmtA(min, to);
    const expectDisp = fmtA(expected, to);
    const visual = {
      headlineZh: `用 ${payDisp} 换 约 ${expectDisp}`,
      headlineEn: `Swap ${payDisp} for about ${expectDisp}`,
      send: { assetId: from.id, symbol: from.symbol, display: payDisp, precision: from.precision, raw: frozen.amount },
      receive: { assetId: to.id, symbol: to.symbol, display: expectDisp, precision: to.precision, raw: expected.toString(), approx: true },
    };
    return (
      <ColumnLayer>
      <div className="screen confirm-cover" data-testid="swap-confirm-page">
        <PageHeader title={t('确认兑换', 'Confirm swap')} onBack={leaveConfirm} />
        <div className="screen-body approval-body" style={{ padding: '14px 16px 8px' }}>
          <div className="swap-confirm" data-testid="swap-confirm" style={{ border: 0, background: 'transparent', padding: 0, margin: 0 }}>
            <ChangePreview preview={simFailed ? null : sim ? (sim.preview ?? null) : undefined} lang={lang} />
            <ConfirmSummaryCard
              visual={visual}
              lang={lang}
              fiatSend={amountFiat(frozen.amount, from.precision, from.id, prices, currency)}
              fiatReceive={amountFiat(expected, to.precision, to.id, prices, currency)}
            />
            <RouteBreakdown route={chosen} assets={frozen.assets} hops />
            {quoteChanged ? <div className="warn" data-testid="swap-quote-changed">{t('报价已变化，请返回刷新', 'The quote changed. Go back and refresh.')}</div> : null}
            <div hidden>
              <span data-testid="swap-confirm-pay">{payDisp}</span>
              <span data-testid="swap-confirm-expect">{expectDisp}</span>
              <span data-testid="swap-confirm-min">{minDisp}</span>
              <span data-testid="swap-confirm-pool">{chosen.poolIds.join(',')}</span>
              <span data-testid="swap-confirm-impact">{(impact / 100).toFixed(2)}%</span>
            </div>
            {netFee ? <FeeLine display={`${formatAmount(netFee.amount, netFee.precision)} ${netFee.symbol}`} /> : null}
            {chosen.hops.length > 1 && netFee ? <div className="small muted">{t('网络手续费按两笔兑换操作合计。', 'The network fee is the sum of both exchange operations.')}</div> : null}
            {impact >= PRICE_IMPACT_WARN_BPS ? (
              <RiskBanner kind={high ? 'high' : 'caution'} testid="swap-impact-warn-confirm">
                {t(`价格影响 ${(impact / 100).toFixed(2)}%:这条路径相对这笔数量较浅,成交价明显差于当前价格。`, `Price impact ${(impact / 100).toFixed(2)}%: the route is shallow for this size.`)}
              </RiskBanner>
            ) : null}
            {high ? <label className="ack"><input type="checkbox" data-testid="swap-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t('我了解价格影响很大,仍然继续', 'I understand the high price impact')}</label> : null}
            {needsUnverified ? <label className="ack"><input type="checkbox" data-testid="swap-unverified-ack" checked={unverifiedAck} onChange={(e) => setUnverifiedAck(e.target.checked)} /> {t('我了解中间资产未经验证,仍然继续', 'I understand the intermediate asset is unverified')}</label> : null}
            {simHigh ? (
              <>
                <p className="risk-type-hint">{t(`请输入账户名「${sim?.confirmName || account.name}」以确认你了解后果。`, `Type the account name “${sim?.confirmName || account.name}” to confirm you understand the consequences.`)}</p>
                <input className="risk-name" data-testid="swap-confirm-name" autoComplete="off" spellCheck={false} value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder={sim?.confirmName || account.name} />
              </>
            ) : null}
            <ErrorBox error={submit.error} />
            <DetailsFold>
              <dl className="kv-list">
                <dt>{t('最低接收', 'Minimum received')}</dt><dd>{minDisp} <span className="small muted">({t('滑点', 'slippage')} {slip / 100}%)</span></dd>
                <dt>{t('路径', 'Route')}</dt><dd>{routePath(chosen, frozen.assets)}</dd>
                <dt>{t('流动池', 'Pool')}</dt><dd>{chosen.poolIds.join(' → ')}</dd>
                <dt>{t('价格影响', 'Price impact')}</dt><dd className={high ? 'bad-text' : impact >= PRICE_IMPACT_WARN_BPS ? 'warn-text' : ''}>{(impact / 100).toFixed(2)}%</dd>
              </dl>
            </DetailsFold>
          </div>
        </div>
        <ConfirmFooter
          onReject={leaveConfirm}
          onApprove={() => void doSwap()}
          rejectLabel={t('返回', 'Back')}
          approveLabel={submit.busy ? t('提交中…', 'Submitting…') : t('确认', 'Confirm')}
          disabled={!canSubmit}
          busy={submit.busy}
          rejectTestId="swap-confirm-back"
          approveTestId="swap-confirm-go"
        />
      </div>
      </ColumnLayer>
    );
  }

  const usd = (raw: bigint | string | null, a: AssetLite | null): string | null => {
    if (raw == null || !a) return null;
    const per = prices?.[a.id]?.USD;
    if (per == null) return null;
    const v = Number(raw.toString()) / 10 ** a.precision * per;
    return Number.isFinite(v) ? formatFiatFixed(v, 'USD').replace('≈ ', '') : null;
  };
  const spot = rate ?? (view && view.from === fromId && view.to === toId ? view.indicative : null);
  const aggRate = useAgg && agg.quote?.effective_rate != null ? Number(agg.quote.effective_rate) : null;
  const shownRate = aggRate ?? spot;
  const rateText = shownRate != null && from && to
    ? (rateInverted ? `1 ${to.symbol} = ${fmtRate(1 / shownRate)} ${from.symbol}` : `1 ${from.symbol} = ${fmtRate(shownRate)} ${to.symbol}`)
    : null;
  const feeUsdRaw = netFee && prices?.['1.3.0']?.USD != null ? Number(netFee.amount) / 10 ** netFee.precision * prices['1.3.0']!.USD! : null;
  const feeUsd = feeUsdRaw == null ? null : feeUsdRaw > 0 && feeUsdRaw < 0.01 ? '<$0.01' : formatFiatFixed(feeUsdRaw, 'USD').replace('≈ ', '');
  const feeBts = netFee ? `${formatAmount(netFee.amount, netFee.precision)} ${netFee.symbol}` : '';
  return (
    <div className="screen swap-form-screen" data-testid="swap-screen">
      {embedded ? null : <PageHeader title={t('兑换', 'Swap')} onBack={nav.back} />}
      <div className="screen-body swap-form-body">
        <div className="swap-card-head">
          <span className="small muted">{t(`滑点 ${slip / 100}%`, `Slippage ${slip / 100}%`)}</span>
          <button type="button" className="icon-btn swap-gear" data-testid="swap-settings" aria-label={t('兑换设置', 'Swap settings')} onClick={() => setShowSettings((v) => !v)}><Icon name="settings" size={18} /></button>
          {showSettings ? (
            <div className="swap-popover" data-testid="swap-settings-pop">
              <div className="pop-title">{t('最大滑点', 'Max slippage')}</div>
              <div className="chips">
                {SLIPPAGES.map((v) => <button type="button" key={v} className={`word-chip${slip === v && !customSlip ? ' on' : ''}`} data-testid={`slip-${v}`} onClick={() => { setSlip(v); setCustomSlip(''); }}>{v / 100}%</button>)}
                <input className="slip-input" data-testid="slip-custom" placeholder={t('自定义 %', 'Custom %')} value={customSlip} inputMode="decimal" onChange={(e) => { const v = e.target.value; setCustomSlip(v); const n = Math.round(Number(v) * 100); if (v && Number.isFinite(n) && n >= 0 && n <= 5000) setSlip(n); }} />
              </div>
              {slip > 300 ? <span className="hint warn-text">{t('滑点较大,成交价可能明显差于报价', 'High slippage: you may get a much worse price')}</span> : <span className="hint page-title-row">{t('滑点', 'Slippage')}<HelpTip text={t('实际得到少于“最低接收”时交易会失败。', 'The swap fails if you would receive less than the minimum.')} /></span>}
              {mainnet ? (
                <>
                  <div className="pop-title">{t('最多经过几跳', 'Max hops')}</div>
                  <div className="chips" data-testid="swap-agg-hops">
                    {[1, 2, 3].map((n) => <button type="button" key={n} className={`word-chip${aggHops === n ? ' on' : ''}`} data-testid={`swap-agg-hops-${n}`} onClick={() => setAggHops(n)}>{n}</button>)}
                  </div>
                  <label className="swap-agg-split" data-testid="swap-agg-split"><input type="checkbox" checked={aggSplit} onChange={(e) => setAggSplit(e.target.checked)} /> {t('允许拆成多条路径', 'Allow split routes')}</label>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="swap-box">
          <div className="swap-side">
            <div className="swap-side-head"><span className="small muted">{t('卖出', 'You pay')}</span></div>
            <div className="swap-row">
              <input className="swap-amount" data-testid="swap-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.trim())} />
              <button type="button" className="asset-pick" data-testid="swap-from" onClick={() => setPicker('from')}>
                {from ? <AssetIcon symbol={from.symbol} id={from.id} size={22} /> : null}
                <span className="asset-sym-line">{from?.symbol ?? t('选择资产', 'Select')}{from && (whitelist?.assets ?? []).some((w) => w.id === from.id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span> <Icon name="down" size={14} />
              </button>
            </div>
            <div className="swap-side-foot">
              <span className="small muted" data-testid="swap-fiat-from">{usd(sell, from) ?? (sell ? '' : '$0.00')}</span>
              {from ? <span className="small muted" data-testid="swap-bal-from">{t('余额', 'Balance')} {balFrom ? formatAmount(balFrom.amount, balFrom.precision) : '0'}{reserved && reserved.maxSell > 0n && from.precision >= 0 ? <> <button type="button" className="link" data-testid="swap-max" onClick={() => setAmount(plainAmount(reserved.maxSell.toString(), from.precision))}>{t('最大', 'Max')}</button></> : null}</span> : null}
            </div>
          </div>
          <button type="button" className="swap-flip" data-testid="swap-flip" title={t('上下互换', 'Flip')} onClick={flip}><span className="flip-arrows" aria-hidden>↑↓</span></button>
          <div className="swap-side">
            <div className="swap-side-head"><span className="small muted">{t('得到(预计)', 'You receive (est.)')}</span></div>
            <div className="swap-row">
              <div className="swap-amount out" data-testid="swap-out">{shownOut && to ? formatAmount(shownOut.toString(), to.precision) : '0'}</div>
              <button type="button" className="asset-pick" data-testid="swap-to" onClick={() => setPicker('to')}>
                {to ? <AssetIcon symbol={to.symbol} id={to.id} size={22} /> : null}
                <span className="asset-sym-line">{to?.symbol ?? t('选择资产', 'Select')}{to && (whitelist?.assets ?? []).some((w) => w.id === to.id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span> <Icon name="down" size={14} />
              </button>
            </div>
            <div className="swap-side-foot">
              <span className="small muted" data-testid="swap-fiat-to">{shownOut && to ? usd(shownOut, to) ?? '' : '$0.00'}</span>
              {to ? <span className="small muted" data-testid="swap-bal-to">{t('余额', 'Balance')} {balTo ? formatAmount(balTo.amount, balTo.precision) : '0'}</span> : null}
            </div>
          </div>
        </div>

        {amountErr ? <div className="error">{amountErr}</div> : null}
        {shortBalance ? <div className="error" data-testid="swap-insufficient">{t('余额不足', 'Insufficient balance')}</div> : null}
        {!shortBalance && !useAgg && feeShort ? <div className="error" data-testid="swap-fee-short">{t('BTS 余额不足以支付这条路径的网络手续费', 'Not enough BTS to pay this route\'s network fee')}</div> : null}
        {!shortBalance && useAgg && aggFeeShort ? <div className="error" data-testid="swap-fee-short">{fromId === CORE ? t('BTS 余额不足以支付卖出数量和网络手续费', 'Not enough BTS for the sell amount plus the network fee') : t('BTS 余额不足以支付网络手续费', 'Not enough BTS for the network fee')}</div> : null}
        {quotingAny && sell && !chosen && !agg.quote ? <div className="small muted" data-testid="swap-quoting">{t('正在询价…', 'Getting a quote…')}</div> : null}
        {noQuote && !agg.error ? <div className="warn" data-testid="swap-nopool">{quoted?.error ? localizeError(quoted.error, lang) : t('没有找到可用报价，请稍后重试。', 'No quote is available. Try again later.')}</div> : null}
        {agg.error && sell && !chosen && !agg.quote ? <div className="warn" data-testid="swap-agg-error">{agg.error}</div> : null}
        {useAgg && agg.quote ? <AggregatorQuoteDetails quote={agg.quote} /> : null}
        {!useAgg && chosen ? (
          <details className="swap-route-fold" data-testid="swap-route-fold">
            <summary>{t('路径明细', 'Route details')}</summary>
            <RouteBreakdown route={chosen} assets={view?.assets} hops={chosen.hops.length > 1} />
          </details>
        ) : null}

        {(rateText || (!useAgg && netFee)) ? (
          <div className="swap-info" data-testid="swap-info">
            <div className="swap-info-row">
              {rateText ? <button type="button" className="rate-btn" data-testid="swap-rate" title={t('点击切换方向', 'Tap to invert')} onClick={() => setRateInverted((v) => !v)}>{rateText}</button> : <span />}
              {!useAgg && netFee ? (
                <button type="button" className="fee-btn" data-testid="swap-fee-toggle" onClick={() => setShowDetails((v) => !v)}>
                  <Icon name="gas" size={14} />
                  <span>{feeBts}</span>
                  <Icon name="down" size={12} />
                </button>
              ) : null}
            </div>
            {showDetails ? (
              <dl className="kv-list swap-details" data-testid="swap-details">
                {netFee ? <><dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="swap-netfee">{formatAmount(netFee.amount, netFee.precision)} {netFee.symbol}{feeUsd ? <span className="muted"> ({feeUsd})</span> : null}{chosen && chosen.hops.length > 1 ? <span className="muted"> · {t('两笔操作', 'two operations')}</span> : null}</dd></> : null}
                {chosen && to && from && min ? (
                  <>
                    {chosen.hops.map((h, i) => (
                      <React.Fragment key={h.poolId}>
                        <dt>{chosen.hops.length > 1 ? t(`第 ${i + 1} 跳池费`, `Hop ${i + 1} pool fee`) : t('池兑换费', 'Pool fee')}</dt>
                        <dd>{fmtA(h.poolTakerFee, assetOf(h.receiveAsset))} ({h.takerFeePercent / 100}%)</dd>
                        {BigInt(h.makerMarketFee) > 0n ? <><dt>{t('卖出资产市场费', 'Market fee (sold)')}</dt><dd>{fmtA(h.makerMarketFee, assetOf(h.sellAsset))}</dd></> : null}
                        {BigInt(h.takerMarketFee) > 0n ? <><dt>{t('买入资产市场费', 'Market fee (bought)')}</dt><dd>{fmtA(h.takerMarketFee, assetOf(h.receiveAsset))}</dd></> : null}
                      </React.Fragment>
                    ))}
                    <dt>{t('最低接收', 'Minimum received')}</dt><dd><b>{fmtA(min, to)}</b> <span className="small muted">({t('滑点', 'slippage')} {slip / 100}%)</span></dd>
                    <dt>{t('价格影响', 'Price impact')}</dt><dd data-testid="swap-impact" className={high ? 'bad-text' : impact >= PRICE_IMPACT_WARN_BPS ? 'warn-text' : ''}>{(impact / 100).toFixed(2)}%</dd>
                    <dt>{t('流动池', 'Pool')}</dt><dd>{chosen.hops.map((h) => `${assetSymbol(view?.assets, h.assetA)} / ${assetSymbol(view?.assets, h.assetB)}`).join(' → ')}</dd>
                  </>
                ) : null}
              </dl>
            ) : null}
          </div>
        ) : null}

        {!useAgg && chosen && to && from && min ? (
          <>
            <div className="small" data-testid="swap-min-line">{t('最少获得', 'Minimum received')} <b data-testid="swap-min">{fmtA(min, to)}</b></div>
            {showDetails ? chosen.hops.map((h) => <PoolCard key={h.poolId} pool={hopPool(h)} assets={view?.assets ?? {}} explorer={explorer} />) : null}
            {routes.length > 1 && showDetails ? (
              <label className="field">
                <span className="field-label">{t(`可用路径(${routes.length} 条,默认选输出最多的)`, `Routes (${routes.length}; best output preselected)`)}</span>
                <select data-testid="swap-route-pick" value={chosen.id} onChange={(e) => setRoutePick(e.target.value)}>
                  {routes.map((r) => <option key={r.id} value={r.id}>{routePath(r, view?.assets)} · {formatAmount(r.expectedOut, to.precision)} {to.symbol}{r.unverified ? t(' · 未验证', ' · unverified') : ''}</option>)}
                </select>
              </label>
            ) : null}
            {impact >= PRICE_IMPACT_WARN_BPS ? <div className={high ? 'error' : 'warn'} data-testid="swap-impact-warn">{t(`价格影响 ${(impact / 100).toFixed(2)}%:这条路径相对这笔数量较浅,成交价明显差于当前价格。`, `Price impact ${(impact / 100).toFixed(2)}%: the route is shallow for this size.`)}</div> : null}
            {high ? <label className="ack"><input type="checkbox" data-testid="swap-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t('我了解价格影响很大,仍然继续', 'I understand the high price impact')}</label> : null}
            {needsUnverified ? <label className="ack"><input type="checkbox" data-testid="swap-unverified-ack" checked={unverifiedAck} onChange={(e) => setUnverifiedAck(e.target.checked)} /> {t('我了解中间资产未经验证,仍然继续', 'I understand the intermediate asset is unverified')}</label> : null}
          </>
        ) : null}

        <ErrorBox error={load.error ?? submit.error} />
      </div>
      <div className="swap-submit-bar">
        {account.watchOnly ? <div className="warn small" data-testid="swap-watch-only">{t('观察账户不能兑换', 'Watch-only accounts cannot swap')}</div> : null}
        <button type="button" className="primary" data-testid="swap-next" disabled={useAgg ? !canAggSubmit : !canPoolSubmit} onClick={() => { if (useAgg) setAggConfirm(true); else enterConfirm(); }}>{shortBalance ? t('余额不足', 'Insufficient balance') : quotingAny && sell && toId ? t('正在询价…', 'Getting a quote…') : t('兑换', 'Swap')}</button>
      </div>
      {picker ? (
        <AssetPicker
          mode={picker}
          balances={balances}
          reachable={reachable ? [...new Set([...reachable, ...aggAssets.map((a) => a.id)])] : reachable}
          prices={prices}
          currency={currency}
          exclude={picker === 'from' ? toId : fromId}
          whitelist={whitelist?.assets ?? []}
          onClose={() => setPicker(null)}
          onPick={(a) => {
            if (picker === 'from') {
              if (a.id === toId) { setFromId(a.id); setToId(fromId); }
              else setFromId(a.id);
            } else if (a.id === fromId && toId) { setFromId(toId); setToId(a.id); }
            else setToId(a.id);
            setPicker(null);
          }}
        />
      ) : null}
    </div>
  );
}

function hopPool(h: SwapRouteView['hops'][number]): PoolObject {
  return { id: h.poolId, asset_a: h.assetA, asset_b: h.assetB, balance_a: h.balanceA, balance_b: h.balanceB, share_asset: h.shareAsset, taker_fee_percent: h.takerFeePercent, withdrawal_fee_percent: h.withdrawalFeePercent, virtual_value: '0' };
}

function PoolCard({ pool, assets, explorer }: { pool: PoolObject; assets: Record<string, SwapAsset>; explorer: (k: any, id: string) => string | null }) {
  const t = useT();
  const a = assets[pool.asset_a], b = assets[pool.asset_b], s = assets[pool.share_asset];
  const url = explorer('pool', pool.id);
  return (
    <div className="pool-card" data-testid="swap-pool-card">
      <div className="pool-head"><b>{t('流动池', 'Pool')} {a?.symbol ?? ''} / {b?.symbol ?? ''}</b>{url ? <a href={url} target="_blank" rel="noreferrer noopener" data-testid="swap-pool-link"><Icon name="external" size={13} /></a> : null}</div>
      <ChainIdNote id={pool.id} />
      <dl className="kv-list small">
        <dt>{t('份额资产', 'Share asset')}</dt><dd>{s?.symbol ?? pool.share_asset}</dd>
        <dt>{t('池内余额', 'Balances')}</dt><dd>{a ? formatAmount(String(pool.balance_a), a.precision) : pool.balance_a} {a?.symbol}<br />{b ? formatAmount(String(pool.balance_b), b.precision) : pool.balance_b} {b?.symbol}</dd>
        <dt>{t('兑换费 / 撤出费', 'Taker / withdraw fee')}</dt><dd>{pool.taker_fee_percent / 100}% / {pool.withdrawal_fee_percent / 100}%</dd>
      </dl>
    </div>
  );
}

export function SwapScreen({ state, nav, assetId, embedded }: { state: WalletState; nav: Nav; assetId?: string; embedded?: boolean }) {
  const t = useT();
  const ordersMode = !!assetId && (assetId === 'orders' || assetId.startsWith('orders/'));
  const focusOrderId = ordersMode && assetId !== 'orders' ? assetId.slice('orders/'.length) : undefined;
  const swapAsset = ordersMode ? undefined : assetId;
  const [hub, setHub] = useState<'swap' | 'orders'>(ordersMode ? 'orders' : 'swap');
  useEffect(() => { if (ordersMode) setHub('orders'); }, [ordersMode, assetId]);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  if (!account) return <SwapForm state={state} nav={nav} assetId={swapAsset} embedded={embedded} />;
  return (
    <div className="swap-hub" data-testid="swap-hub">
      <div className="seg-tabs swap-hub-tabs" data-testid="swap-hub-tabs">
        <button type="button" className={`seg ${hub === 'swap' ? 'active' : ''}`} data-testid="swap-tab-swap" onClick={() => setHub('swap')}>{t('兑换', 'Swap')}</button>
        <button type="button" className={`seg ${hub === 'orders' ? 'active' : ''}`} data-testid="swap-tab-orders" onClick={() => setHub('orders')}>{t('限价', 'Limit')}</button>
      </div>
      {hub === 'orders' ? (
        <OrdersScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => setHub('swap')} embedded focusOrderId={focusOrderId} />
      ) : (
        <SwapForm state={state} nav={nav} assetId={swapAsset} embedded={embedded} />
      )}
    </div>
  );
}
