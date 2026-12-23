import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, useTxSettled, useTxStatus, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { AssetIcon, ColumnLayer, Icon, Modal, PageHeader, TxSuccess, VerifiedBadge } from './kit';
import { ConfirmFooter, ConfirmSummaryCard, DetailsFold, FeeLine, RiskBanner } from './confirm-card';
import { ChangePreview } from './change-preview';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { formatFiatFixed } from '../lib/prices';
import { flipSwapPair } from '../lib/swap-flip';
import { PRICE_IMPACT_HIGH_BPS, PRICE_IMPACT_WARN_BPS, PoolObject, SwapAsset } from '../lib/swap';
import { reserveNetworkFee } from '../lib/route';
import type { BalanceView, RankedAsset, SwapRouteFee, SwapRouteView, SwapRoutesView, WalletState, WhitelistItem } from '../lib/messages';
import { useWhitelist } from './whitelist-store';
import type { SimulationView } from '../lib/simulate';
import type { Nav } from './nav';
import { OrdersScreen } from './orders';
import { PoolLpScreen } from './pool-lp';

type AssetLite = { id: string; symbol: string; precision: number };
type PriceMap = Record<string, { bts: number | null; CNY: number | null; USD: number | null }>;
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
          <b>{t(`第 ${i + 1} 跳`, `Hop ${i + 1}`)} {h.poolId}</b>
          <span>{t(`卖出 ${fmt(h.amountToSell, h.sellAsset)}，预计 ${fmt(h.expected, h.receiveAsset)}，最低 ${fmt(h.minReceive, h.receiveAsset)}`, `Sell ${fmt(h.amountToSell, h.sellAsset)}, expected ${fmt(h.expected, h.receiveAsset)}, minimum ${fmt(h.minReceive, h.receiveAsset)}`)}</span>
        </div>
      )) : null}
      {route.hops.length > 1 ? <div className="small muted" data-testid="swap-dust">{t('第一跳若实际得到多于最低接收,多出的中间资产会留在账户里。', 'If the first hop pays more than its minimum, the extra intermediate asset stays in your account.')}</div> : null}
      {route.unverified && route.intermediate ? <div className="warn" data-testid="swap-unverified">{t(`这条路径经过未验证资产 ${mid}（${route.intermediate}）。`, `This route goes through unverified asset ${mid} (${route.intermediate}).`)}</div> : null}
    </div>
  );
}

function fmtRate(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1000) return v.toFixed(2);
  if (v >= 1) return v.toPrecision(6).replace(/\.?0+$/, '');
  return v.toPrecision(4);
}

function fiatLine(b: BalanceView | undefined, prices: PriceMap | null, currency: string): string | null {
  if (!b || currency === 'none') return null;
  const unit = prices?.[b.asset_id];
  const amt = Number(b.amount) / 10 ** b.precision;
  if (!Number.isFinite(amt)) return null;
  if (currency === 'BTS') {
    if (b.asset_id === '1.3.0' || unit?.bts == null) return null;
    return `≈ ${formatAmount(Math.round(amt * unit.bts * 1e5).toString(), 5)} BTS`;
  }
  if (currency !== 'USD' && currency !== 'CNY') return null;
  const per = unit?.[currency];
  if (per == null) return null;
  return formatFiatFixed(amt * per, currency);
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
  const [step, setStep] = useState<'form' | 'confirm' | 'success'>('form');
  const [txid, setTxid] = useState<string | null>(null);
  const [updated, setUpdated] = useState<number>(0);
  const [sim, setSim] = useState<SimulationView | null>(null);
  const [simFailed, setSimFailed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [rateInverted, setRateInverted] = useState(false);
  const [netFee, setNetFee] = useState<SwapRouteFee | null>(null);
  const [quoting, setQuoting] = useState(false);
  const load = useAsync();
  const submit = useAsync();
  const whitelist = useWhitelist(state.network);

  useEffect(() => { void load.run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id }))); }, [account.id]);
  const refreshBalances = () => send<BalanceView[]>({ type: 'getBalances', accountId: account.id }).then(setBalances, () => {});
  const [before, setBefore] = useState<{ from: BalanceView | null; to: BalanceView | null; fromId: string; toId: string } | null>(null);
  const txStatus = useTxStatus(txid);
  useEffect(() => {
    if (!balances.length || currency === 'none') { setPrices(null); return; }
    const ids = [...new Set(balances.map((b) => b.asset_id).concat(fromId || [], toId ? [toId] : []))];
    void send<{ assets: PriceMap }>({ type: 'getPrices', assetIds: ids }).then((r) => setPrices(r.assets), () => setPrices(null));
  }, [balances, currency, fromId, toId, state.network]);
  useEffect(() => { setRoutePick(null); setAck(false); setUnverifiedAck(false); if (step === 'confirm') setStep('form'); setTxid(null); }, [fromId, toId]);

  const assetOf = (id: string | null): AssetLite | null => {
    if (!id) return null;
    const a = view?.assets[id];
    if (a) return { id, symbol: a.symbol, precision: a.precision };
    const b = balances.find((x) => x.asset_id === id);
    if (b) return { id, symbol: b.symbol, precision: b.precision };
    const w = (whitelist?.assets ?? []).find((x) => x.id === id);
    if (id === CORE) return { id, symbol: w?.symbol ?? 'BTS', precision: 5 };
    if (w) return { id, symbol: w.symbol, precision: -1 };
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
  const quoteGen = useRef(0);
  const quoteBusy = useRef(false);
  const quoteAgain = useRef(false);
  const refreshRoutes = (fromPoll = false) => {
    if (!fromId) return Promise.resolve();
    if (quoteBusy.current) { if (!fromPoll) quoteAgain.current = true; return Promise.resolve(); }
    const gen = ++quoteGen.current;
    quoteBusy.current = true;
    return send<SwapRoutesView>({ type: 'swapRoutes', from: fromId, ...(toId ? { to: toId } : {}), ...(sellKey ? { amount: sellKey, slippageBps: slip } : {}) }).then((d) => { if (quoteGen.current !== gen) return; setView(d); setUpdated(Date.now()); }, () => {}).finally(() => {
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
        setView(d); setUpdated(Date.now()); setQuoting(false); load.setError(null);
      }, (e) => { if (alive && quoteGen.current === gen) { setQuoting(false); load.setError?.(shownError(e, t)); } }).finally(() => {
        if (quoteGen.current !== gen) return;
        quoteBusy.current = false;
        if (quoteAgain.current) { quoteAgain.current = false; void refreshRoutes(); }
      });
    }, sellKey ? 200 : 0);
    const poll = setInterval(() => { void refreshRoutes(true); }, 1000);
    return () => { alive = false; quoteGen.current += 1; quoteBusy.current = false; quoteAgain.current = false; clearTimeout(timer); clearInterval(poll); };
  }, [fromId, toId, sellKey, slip, state.network]);
  // After a broadcast is included in a block: refresh balances and the route quote.
  useTxSettled(() => {
    void refreshBalances(); void refreshRoutes();
    setTimeout(() => { void refreshBalances(); void refreshRoutes(); }, 3000);
  });

  const quoted = view && view.from === fromId && view.to === (toId ?? null) && view.amount === (sellKey || null) && (sellKey ? view.slippageBps === slip : true) ? view : null;
  const routes = quoted?.routes ?? [];
  const chosen = routes.find((r) => r.id === routePick) ?? routes[0];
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
  const canSubmit = !!chosen && !!min && min > 0n && !!expected && expected > 0n && !insufficient && !feeShort && !amountErr && !account.watchOnly && (!high || ack) && (!needsUnverified || unverifiedAck) && !submit.busy && !!fromId && !!netFee;
  const fmtA = (v: bigint | string, a: AssetLite | null) => (a ? `${formatAmount(v.toString(), a.precision)} ${a.symbol}` : v.toString());
  const rate = chosen && from && to && sell && sell > 0n ? Number(chosen.expectedOut) / 10 ** to.precision / (Number(sell) / 10 ** from.precision) : null;

  useEffect(() => {
    if (step !== 'confirm' || !sell || !min || !chosen) { setSim(null); setSimFailed(false); return; }
    setSimFailed(false);
    void send<SimulationView>({ type: 'previewSwapRoute', account: account.id, fromAsset: fromId, toAsset: toId!, amount: sell.toString(), slippageBps: slip, pools: chosen.poolIds, minToReceive: min.toString() }).then((v) => setSim(v), () => { setSim(null); setSimFailed(true); });
  }, [step, sell?.toString(), min?.toString(), chosen?.id, fromId, toId, slip, account.id]);

  const doSwap = () => submit.run(async () => {
    setBefore({ from: balFrom ?? null, to: balTo ?? null, fromId: fromId, toId: toId! });
    const r = await send<{ txid: string }>({ type: 'executeSwapRoute', account: account.id, fromAsset: fromId, toAsset: toId!, amount: sell!.toString(), slippageBps: slip, pools: chosen!.poolIds, minToReceive: min!.toString(), allowUnverified: !!chosen!.unverified && unverifiedAck });
    setTxid(r.txid);
    setStep('success');
  });
  const txUrl = txid ? explorer('tx', txid) : null;
  const flip = () => {
    const next = flipSwapPair(fromId, toId, balances.filter((b) => b.amount !== '0').map((b) => b.asset_id));
    setFromId(next.fromId);
    setToId(next.toId);
    setAmount('');
  };

  if (step === 'success' && txid) {
    return (
      <TxSuccess
        title={t('兑换成功', 'Swap submitted')}
        message={t('兑换已提交。可以点击下面的链接,在区块浏览器查看交易。', 'Swap submitted. Open the explorer to view this transaction.')}
        txid={txid}
        txUrl={txUrl}
        pendingLabel={t('处理中', 'Pending')}
        doneLabel={t('完成', 'Done')}
        onBack={() => { setStep('form'); setTxid(null); }}
        onDone={() => { setStep('form'); setTxid(null); setAmount(''); setAck(false); setUnverifiedAck(false); submit.setError(null); void refreshBalances(); void refreshRoutes(); }}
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

  if (step === 'confirm' && chosen && expected && to && from && min) {
    const payDisp = fmtA(sell!, from);
    const minDisp = fmtA(min, to);
    const expectDisp = fmtA(expected, to);
    const visual = {
      headlineZh: `用 ${payDisp} 换 约 ${expectDisp}`,
      headlineEn: `Swap ${payDisp} for about ${expectDisp}`,
      send: { assetId: from.id, symbol: from.symbol, display: payDisp, precision: from.precision, raw: sell!.toString() },
      receive: { assetId: to.id, symbol: to.symbol, display: expectDisp, precision: to.precision, raw: expected.toString(), approx: true },
    };
    return (
      <ColumnLayer>
      <div className="screen confirm-cover" data-testid="swap-confirm-page">
        <PageHeader title={t('确认兑换', 'Confirm swap')} onBack={() => { setStep('form'); submit.setError(null); }} />
        <div className="screen-body approval-body" style={{ padding: '14px 16px 8px' }}>
          <div className="swap-confirm" data-testid="swap-confirm" style={{ border: 0, background: 'transparent', padding: 0, margin: 0 }}>
            <ChangePreview preview={simFailed ? null : sim ? (sim.preview ?? null) : undefined} lang={lang} />
            <ConfirmSummaryCard
              visual={visual}
              lang={lang}
              fiatSend={amountFiat(sell!, from.precision, from.id, prices, currency)}
              fiatReceive={amountFiat(expected, to.precision, to.id, prices, currency)}
            />
            <RouteBreakdown route={chosen} assets={view?.assets} hops />
            <div hidden>
              <span data-testid="swap-confirm-pay">{payDisp}</span>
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
            <ErrorBox error={submit.error} />
            <DetailsFold>
              <dl className="kv-list">
                <dt>{t('最低接收', 'Minimum received')}</dt><dd>{minDisp} <span className="small muted">({t('滑点', 'slippage')} {slip / 100}%)</span></dd>
                <dt>{t('路径', 'Route')}</dt><dd>{routePath(chosen, view?.assets)}</dd>
                <dt>{t('流动池', 'Pool')}</dt><dd>{chosen.poolIds.join(' → ')}</dd>
                <dt>{t('价格影响', 'Price impact')}</dt><dd className={high ? 'bad-text' : impact >= PRICE_IMPACT_WARN_BPS ? 'warn-text' : ''}>{(impact / 100).toFixed(2)}%</dd>
              </dl>
            </DetailsFold>
          </div>
        </div>
        <ConfirmFooter
          onReject={() => { setStep('form'); submit.setError(null); }}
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
  const rateText = spot != null && from && to
    ? (rateInverted ? `1 ${to.symbol} = ${fmtRate(1 / spot)} ${from.symbol}` : `1 ${from.symbol} = ${fmtRate(spot)} ${to.symbol}`)
    : null;
  const feeUsdRaw = netFee && prices?.['1.3.0']?.USD != null ? Number(netFee.amount) / 10 ** netFee.precision * prices['1.3.0']!.USD! : null;
  const feeUsd = feeUsdRaw == null ? null : feeUsdRaw > 0 && feeUsdRaw < 0.01 ? '<$0.01' : formatFiatFixed(feeUsdRaw, 'USD').replace('≈ ', '');
  const feeBts = netFee ? `${formatAmount(netFee.amount, netFee.precision)} ${netFee.symbol}` : '';
  return (
    <div className="screen" data-testid="swap-screen">
      {embedded ? null : <PageHeader title={t('兑换', 'Swap')} onBack={nav.back} />}
      <div className="screen-body">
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
              {slip > 300 ? <span className="hint warn-text">{t('滑点较大,成交价可能明显差于报价', 'High slippage: you may get a much worse price')}</span> : <span className="hint">{t('实际得到少于“最低接收”时交易会失败。', 'The swap fails if you would receive less than the minimum.')}</span>}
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
              {from ? <span className="small muted" data-testid="swap-bal-from">{t('余额', 'Balance')} {balFrom ? formatAmount(balFrom.amount, balFrom.precision) : '0'}{reserved && reserved.maxSell > 0n && from.precision >= 0 ? <> <button type="button" className="link" data-testid="swap-max" onClick={() => setAmount(formatAmount(reserved.maxSell.toString(), from.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button></> : null}</span> : null}
            </div>
          </div>
          <button type="button" className="swap-flip" data-testid="swap-flip" title={t('上下互换', 'Flip')} onClick={flip}><span className="flip-arrows" aria-hidden>↑↓</span></button>
          <div className="swap-side">
            <div className="swap-side-head"><span className="small muted">{t('得到(预计)', 'You receive (est.)')}</span></div>
            <div className="swap-row">
              <div className="swap-amount out" data-testid="swap-out">{expected && to ? formatAmount(expected.toString(), to.precision) : '0'}</div>
              <button type="button" className="asset-pick" data-testid="swap-to" onClick={() => setPicker('to')}>
                {to ? <AssetIcon symbol={to.symbol} id={to.id} size={22} /> : null}
                <span className="asset-sym-line">{to?.symbol ?? t('选择资产', 'Select')}{to && (whitelist?.assets ?? []).some((w) => w.id === to.id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span> <Icon name="down" size={14} />
              </button>
            </div>
            <div className="swap-side-foot">
              <span className="small muted" data-testid="swap-fiat-to">{expected && to ? usd(expected, to) ?? '' : '$0.00'}</span>
              {to ? <span className="small muted" data-testid="swap-bal-to">{t('余额', 'Balance')} {balTo ? formatAmount(balTo.amount, balTo.precision) : '0'}</span> : null}
            </div>
          </div>
        </div>

        {amountErr ? <div className="error">{amountErr}</div> : null}
        {feeShort ? <div className="error" data-testid="swap-fee-short">{t('BTS 余额不足以支付这条路径的网络手续费', 'Not enough BTS to pay this route\'s network fee')}</div> : null}
        {insufficient && !feeShort ? <div className="error" data-testid="swap-insufficient">{t('余额不足', 'Insufficient balance')}</div> : null}
        {quoting && sell && !chosen ? <div className="small muted">{t('报价中…', 'Quoting…')}</div> : null}
        {!quoting && toId && fromId && ((reachable != null && !reachable.includes(toId)) || (quoted && sell && routes.length === 0)) ? <div className="warn" data-testid="swap-nopool">{quoted?.error ? localizeError(quoted.error, lang) : t('没有找到兑换路径(没有直接流动池,也没有可用的两跳路径)。', 'No route found (no direct pool and no two-hop path).')}</div> : null}
        {chosen ? <RouteBreakdown route={chosen} assets={view?.assets} hops={chosen.hops.length > 1} /> : null}

        {rateText || netFee ? (
          <div className="swap-info" data-testid="swap-info">
            <div className="swap-info-row">
              {rateText ? <button type="button" className="rate-btn" data-testid="swap-rate" title={t('点击切换方向', 'Tap to invert')} onClick={() => setRateInverted((v) => !v)}>{rateText}</button> : <span />}
              {netFee ? (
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
                    <dt>{t('最低接收', 'Minimum received')}</dt><dd data-testid="swap-min"><b>{fmtA(min, to)}</b> <span className="small muted">({t('滑点', 'slippage')} {slip / 100}%)</span></dd>
                    <dt>{t('价格影响', 'Price impact')}</dt><dd data-testid="swap-impact" className={high ? 'bad-text' : impact >= PRICE_IMPACT_WARN_BPS ? 'warn-text' : ''}>{(impact / 100).toFixed(2)}%</dd>
                    <dt>{t('流动池', 'Pool')}</dt><dd>{chosen.poolIds.join(' → ')}</dd>
                  </>
                ) : <><dt>{t('报价', 'Quote')}</dt><dd className="muted">{t('输入数量后显示池费、最低接收和价格影响', 'Enter an amount to see pool fee, minimum received and price impact')}</dd></>}
              </dl>
            ) : null}
          </div>
        ) : null}

        {chosen && to && from && min ? (
          <>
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
            <div className="small muted">{t(`报价按池子当前链上状态精确计算,${Math.max(0, Math.round((Date.now() - updated) / 1000))} 秒前更新;确认时钱包会再次核对。`, `Exact quote from the pools' on-chain state, updated ${Math.max(0, Math.round((Date.now() - updated) / 1000))}s ago; re-checked before signing.`)}</div>
          </>
        ) : null}

        <ErrorBox error={load.error ?? submit.error} />
        {account.watchOnly ? <div className="warn">{t('观察账户不能兑换', 'Watch-only accounts cannot swap')}</div> : null}

        <div className="row">
          <button type="button" className="primary" data-testid="swap-next" disabled={!canSubmit} onClick={() => setStep('confirm')}>{t('兑换', 'Swap')}</button>
        </div>
      </div>
      {picker ? (
        <AssetPicker
          mode={picker}
          balances={balances}
          reachable={reachable}
          prices={prices}
          currency={currency}
          exclude={picker === 'from' ? toId : fromId}
          whitelist={whitelist?.assets ?? []}
          onClose={() => setPicker(null)}
          onPick={(a) => { if (picker === 'from') { setFromId(a.id); if (a.id === toId) setToId(null); setAmount(''); } else setToId(a.id); setPicker(null); }}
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
      <div className="pool-head"><b>{t('流动池', 'Pool')} {pool.id}</b>{url ? <a href={url} target="_blank" rel="noreferrer noopener" data-testid="swap-pool-link"><Icon name="external" size={13} /></a> : null}</div>
      <dl className="kv-list small">
        <dt>{t('份额资产', 'Share asset')}</dt><dd>{s?.symbol ?? ''} <span className="muted">{pool.share_asset}</span></dd>
        <dt>{t('池内余额', 'Balances')}</dt><dd>{a ? formatAmount(String(pool.balance_a), a.precision) : pool.balance_a} {a?.symbol}<br />{b ? formatAmount(String(pool.balance_b), b.precision) : pool.balance_b} {b?.symbol}</dd>
        <dt>{t('兑换费 / 撤出费', 'Taker / withdraw fee')}</dt><dd>{pool.taker_fee_percent / 100}% / {pool.withdrawal_fee_percent / 100}%</dd>
      </dl>
    </div>
  );
}

function fmtBts(v: number): string {
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return v.toFixed(0);
}

type PickRow = AssetLite & { name?: string; verified?: boolean; unverified?: boolean; custom?: boolean; note?: string; warn?: string; tvl?: number; dim?: boolean };

function AssetPicker({ mode, balances, reachable, prices, currency, exclude, whitelist, onPick, onClose }: {
  mode: 'from' | 'to'; balances: BalanceView[]; reachable: string[] | null; prices: PriceMap | null; currency: string;
  exclude: string | null; whitelist: WhitelistItem[]; onPick: (a: AssetLite) => void; onClose: () => void;
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ results: RankedAsset[]; more: number; hidden?: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [custom, setCustom] = useState<AssetLite[]>([]);
  useEffect(() => { void send<AssetLite[]>({ type: 'getCustomAssets' }).then(setCustom, () => setCustom([])); }, []);
  useEffect(() => {
    const s = q.trim();
    if (!s) { setFound(null); return; }
    setSearching(true);
    const h = setTimeout(() => {
      void send<{ results: RankedAsset[]; more: number; hidden?: number }>({ type: 'searchAssetsRanked', query: s }).then(setFound, () => setFound({ results: [], more: 0, hidden: 0 })).finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(h);
  }, [q]);
  const toggleCustom = (id: string, add: boolean) => void send<AssetLite[]>({ type: 'setCustomAsset', id, add }).then(setCustom, () => {});

  const raw = q.trim();
  const Q = raw.toUpperCase();
  const wlIds = new Set(whitelist.map((w) => w.id));
  const reachIds = reachable ? new Set(reachable) : null;
  const held = balances.filter((b) => b.amount !== '0');
  const heldIds = new Set(held.map((b) => b.asset_id));
  const unreachable = (id: string) => mode === 'to' && reachIds != null && !reachIds.has(id) && id !== exclude;
  const wlRow = (w: WhitelistItem): PickRow => {
    const b = balances.find((x) => x.asset_id === w.id);
    const noRoute = unreachable(w.id);
    return { id: w.id, symbol: b?.symbol ?? w.symbol, precision: b?.precision ?? 5, name: w.name, verified: true, note: noRoute ? t('无兑换路径', 'no route') : undefined, dim: noRoute };
  };
  const plainRow = (a: AssetLite, extra: Partial<PickRow> = {}): PickRow => {
    const noRoute = unreachable(a.id);
    return { ...a, ...extra, note: noRoute ? t('无兑换路径', 'no route') : extra.note, dim: noRoute || extra.dim };
  };
  const matchW = (w: WhitelistItem) => !Q || w.symbol.includes(Q) || w.name.toUpperCase().includes(Q) || w.id === raw;
  const matchA = (a: AssetLite) => !Q || a.symbol.includes(Q) || a.id === raw;

  const sections: { key: string; title: string; rows: PickRow[]; foot?: React.ReactNode }[] = [];
  if (mode === 'from') {
    const heldW = whitelist.filter((w) => heldIds.has(w.id) && matchW(w)).map(wlRow);
    const heldO = held.filter((b) => !wlIds.has(b.asset_id)).map((b) => ({ id: b.asset_id, symbol: b.symbol, precision: b.precision })).filter(matchA).map((a) => plainRow(a, { unverified: true }));
    sections.push({ key: 'held', title: t('你持有的资产', 'Your assets'), rows: [...heldW, ...heldO] });
  } else {
    const ws = whitelist.filter(matchW).map(wlRow);
    sections.push({ key: 'verified', title: Q ? t('已验证资产', 'Verified assets') : t('已验证资产 · 按流动性和成交量排序', 'Verified assets · by liquidity and volume'), rows: [...ws.filter((r) => !r.dim), ...ws.filter((r) => r.dim)] });
    const heldO = held.filter((b) => !wlIds.has(b.asset_id)).map((b) => ({ id: b.asset_id, symbol: b.symbol, precision: b.precision })).filter(matchA).map((a) => plainRow(a, { unverified: true }));
    if (heldO.length) sections.push({ key: 'held', title: t('你持有的其他资产', 'Other assets you hold'), rows: heldO });
  }
  const customRows = custom.filter((c) => !wlIds.has(c.id) && !heldIds.has(c.id) && matchA(c)).map((c) => plainRow(c, { custom: true, unverified: true }));
  if (mode === 'to' && customRows.length) sections.push({ key: 'custom', title: t('自定义资产(本机)', 'Custom assets (this device)'), rows: customRows });
  if (Q) {
    const shown = new Set(sections.flatMap((x) => x.rows.map((r) => r.id)));
    const rows = (found?.results ?? []).filter((r) => !shown.has(r.id)).map((r) => plainRow({ id: r.id, symbol: r.symbol, precision: r.precision }, {
      unverified: true, tvl: r.tvl_bts, custom: custom.some((c) => c.id === r.id),
      warn: r.lookalike ? t(`名称与已验证的 ${r.lookalike} 相似,注意辨别`, `Looks like verified ${r.lookalike}, check the id`) : undefined,
    }));
    sections.push({
      key: 'unverified',
      title: t('未验证 · 按流动性排序', 'Unverified · by liquidity'),
      rows,
      foot: searching ? <li className="muted small">{t('搜索中…', 'Searching…')}</li>
        : found && (found.more > 0 || (found.hidden ?? 0) > 0) ? (
          <li className="muted small" data-testid="picker-more">
            {found.more > 0 ? t(`还有 ${found.more} 个结果。`, `${found.more} more. `) : ''}
            {(found.hidden ?? 0) > 0 ? t(`另有 ${found.hidden} 个没有流动性的资产未显示。`, `${found.hidden} assets without liquidity hidden. `) : ''}
            {t('输入完整代号或 1.3.x 可直接找到。', 'Type the full symbol or a 1.3.x id to find one.')}
          </li>
        ) : null,
    });
  }
  for (const sec of sections) sec.rows = sec.rows.filter((r) => r.id !== exclude);
  const anyRows = sections.some((x) => x.rows.length);

  const row = (a: PickRow) => {
    const bal = balances.find((b) => b.asset_id === a.id);
    const amt = bal && bal.amount !== '0' ? formatAmount(bal.amount, bal.precision) : null;
    const fiat = fiatLine(bal, prices, currency);
    return (
      <li key={a.id} className={a.dim ? 'dim' : undefined}>
        <div className="picker-asset-wrap">
          <button type="button" className="picker-asset" data-testid="pick-asset" data-symbol={a.symbol} data-verified={a.verified ? '1' : '0'} onClick={() => onPick(a)}>
            <AssetIcon symbol={a.symbol} id={a.id} size={30} />
            <span className="grow left">
              <span className="pick-title"><b>{a.symbol}</b>{a.verified ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}{a.unverified ? <span className="uv-tag" data-testid="unverified-tag">{a.custom ? t('自定义', 'custom') : t('未验证', 'unverified')}</span> : null}</span>
              <span className="muted small">{a.name ? `${a.name} · ` : ''}{a.id}{a.note ? ` · ${a.note}` : ''}{a.tvl != null ? ` · ${a.tvl > 0 ? t(`流动性 ≈ ${fmtBts(a.tvl)} BTS`, `liquidity ≈ ${fmtBts(a.tvl)} BTS`) : t('无流动性', 'no liquidity')}` : ''}</span>
              {a.warn ? <span className="lookalike" data-testid="lookalike-warn">⚠ {a.warn}</span> : null}
            </span>
            <span className="picker-amt">{amt ?? ''}{fiat ? <span className="fiat-value">{fiat}</span> : null}</span>
          </button>
          {a.unverified && !heldIds.has(a.id) ? (
            <button type="button" className="icon-btn star-btn" data-testid="custom-toggle" title={a.custom ? t('从自定义资产移除', 'Remove from custom assets') : t('加入自定义资产(只保存在本机)', 'Add to custom assets (this device only)')} onClick={() => toggleCustom(a.id, !a.custom)}>{a.custom ? '★' : '☆'}</button>
          ) : null}
        </div>
      </li>
    );
  };
  return (
    <Modal onClose={onClose} title={mode === 'from' ? t('选择卖出资产', 'Select asset to sell') : t('选择买入资产', 'Select asset to receive')} testid="asset-picker">
      <input autoFocus data-testid="asset-search" placeholder={t('搜索代号、名称或 1.3.x', 'Search symbol, name or 1.3.x')} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} />
      <div className="picker-sections">
        {sections.map((sec) => (sec.rows.length || sec.foot ? (
          <div key={sec.key} className="picker-section" data-testid={`picker-sec-${sec.key}`}>
            <div className="small muted picker-sec-title">{sec.title}</div>
            {sec.key === 'unverified' && sec.rows.length ? <div className="small warn-text picker-uv-note">{t('未验证资产可能是仿冒币,请核对资产 ID 和发行方。', 'Unverified assets may be imitations; check the id and issuer.')}</div> : null}
            <ul className="picker-list">{sec.rows.slice(0, 200).map(row)}{sec.foot}</ul>
          </div>
        ) : null))}
        {!anyRows && !searching ? <div className="muted small">{t('没有匹配的资产', 'No matching assets')}</div> : null}
      </div>
    </Modal>
  );
}

export function SwapScreen({ state, nav, assetId, embedded }: { state: WalletState; nav: Nav; assetId?: string; embedded?: boolean }) {
  const t = useT();
  const [hub, setHub] = useState<'swap' | 'orders' | 'pool'>('swap');
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  if (!account) return <SwapForm state={state} nav={nav} assetId={assetId} embedded={embedded} />;
  return (
    <div className="swap-hub" data-testid="swap-hub">
      <div className="seg-tabs swap-hub-tabs" data-testid="swap-hub-tabs">
        <button type="button" className={`seg ${hub === 'swap' ? 'active' : ''}`} data-testid="swap-tab-swap" onClick={() => setHub('swap')}>{t('兑换', 'Swap')}</button>
        <button type="button" className={`seg ${hub === 'orders' ? 'active' : ''}`} data-testid="swap-tab-orders" onClick={() => setHub('orders')}>{t('挂单', 'Orders')}</button>
        <button type="button" className={`seg ${hub === 'pool' ? 'active' : ''}`} data-testid="swap-tab-pool" onClick={() => setHub('pool')}>{t('流动池', 'Pools')}</button>
      </div>
      {hub === 'orders' ? (
        <OrdersScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => setHub('swap')} embedded />
      ) : hub === 'pool' ? (
        <PoolLpScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => setHub('swap')} embedded onCreate={() => nav.go('defi', 'pool-create')} />
      ) : (
        <SwapForm state={state} nav={nav} assetId={assetId} embedded={embedded} />
      )}
    </div>
  );
}
