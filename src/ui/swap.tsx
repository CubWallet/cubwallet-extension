import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, useTxSettled, useTxStatus, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { AssetIcon, ColumnLayer, Icon, Modal, PageHeader, TxSuccess, VerifiedBadge } from './kit';
import { ConfirmFooter, ConfirmSummaryCard, DetailsFold, FeeLine, RiskBanner } from './confirm-card';
import { ChangePreview } from './change-preview';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { formatFiatFixed } from '../lib/prices';
import { flipSwapPair } from '../lib/swap-flip';
import { minToReceive, rankPools, marketRestriction, PRICE_IMPACT_HIGH_BPS, PRICE_IMPACT_WARN_BPS, Quote, PoolObject } from '../lib/swap';
import type { BalanceView, RankedAsset, SwapPoolsView, WalletState, WhitelistItem } from '../lib/messages';
import { useWhitelist } from './whitelist-store';
import type { SimulationView } from '../lib/simulate';
import type { Nav } from './nav';
import { OrdersScreen } from './orders';
import { PoolLpScreen } from './pool-lp';

type AssetLite = { id: string; symbol: string; precision: number };
type PriceMap = Record<string, { bts: number | null; CNY: number | null; USD: number | null }>;
const SLIPPAGES = [10, 50, 100]; // 0.1% / 0.5% / 1%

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
  const [data, setData] = useState<SwapPoolsView | null>(null);
  const [poolPick, setPoolPick] = useState<string | null>(null);
  const [picker, setPicker] = useState<'from' | 'to' | null>(null);
  const [ack, setAck] = useState(false);
  const [step, setStep] = useState<'form' | 'confirm' | 'success'>('form');
  const [txid, setTxid] = useState<string | null>(null);
  const [updated, setUpdated] = useState<number>(0);
  const [sim, setSim] = useState<SimulationView | null>(null);
  const [simFailed, setSimFailed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [rateInverted, setRateInverted] = useState(false);
  const [netFee, setNetFee] = useState<{ amount: string; asset_id: string; symbol: string; precision: number } | null>(null);
  useEffect(() => { void send<{ amount: string; asset_id: string; symbol: string; precision: number }>({ type: 'estimateSwapFee', account: account.id }).then(setNetFee, () => setNetFee(null)); }, [account.id, state.network]);
  const load = useAsync();
  const submit = useAsync();
  const whitelist = useWhitelist(state.network);

  useEffect(() => { void load.run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id }))); }, [account.id]);
  const refreshBalances = () => send<BalanceView[]>({ type: 'getBalances', accountId: account.id }).then(setBalances, () => {});
  const refreshPools = () => (fromId ? send<SwapPoolsView>({ type: 'swapPools', asset: fromId }).then((d) => { setData(d); setUpdated(Date.now()); }, () => {}) : Promise.resolve());
  // After a broadcast is included in a block: refresh balances (paid and received asset) and pool state.
  // A second pass a few seconds later covers nodes that serve the new block slightly late.
  useTxSettled(() => {
    void refreshBalances(); void refreshPools();
    setTimeout(() => { void refreshBalances(); void refreshPools(); }, 3000);
  });
  const [before, setBefore] = useState<{ from: BalanceView | null; to: BalanceView | null; fromId: string; toId: string } | null>(null);
  const txStatus = useTxStatus(txid);
  useEffect(() => {
    if (!balances.length || currency === 'none') { setPrices(null); return; }
    const ids = [...new Set(balances.map((b) => b.asset_id).concat(fromId || [], toId ? [toId] : []))];
    void send<{ assets: PriceMap }>({ type: 'getPrices', assetIds: ids }).then((r) => setPrices(r.assets), () => setPrices(null));
  }, [balances, currency, fromId, toId, state.network]);
  useEffect(() => {
    if (!fromId) { setData(null); return; }
    let alive = true;
    const fetchPools = () => send<SwapPoolsView>({ type: 'swapPools', asset: fromId }).then((d) => { if (alive) { setData(d); setUpdated(Date.now()); } });
    setData(null);
    void load.run(fetchPools);
    const timer = setInterval(() => { void fetchPools().catch(() => {}); }, 20000);
    return () => { alive = false; clearInterval(timer); };
  }, [fromId, state.network]);
  useEffect(() => { setPoolPick(null); setAck(false); if (step === 'confirm') setStep('form'); setTxid(null); }, [fromId, toId]);

  const assetOf = (id: string | null): AssetLite | null => {
    if (!id) return null;
    const a = data?.assets[id];
    if (a) return a;
    const b = balances.find((x) => x.asset_id === id);
    return b ? { id, symbol: b.symbol, precision: b.precision } : null;
  };
  const from = assetOf(fromId), to = assetOf(toId);
  const balFrom = balances.find((b) => b.asset_id === fromId);
  const balTo = toId ? balances.find((b) => b.asset_id === toId) : undefined;
  const pairPools = useMemo(() => (data && toId && fromId ? data.pools.filter((p) => (p.asset_a === toId || p.asset_b === toId) && (p.asset_a === fromId || p.asset_b === fromId)) : []), [data, toId, fromId]);
  const counterparts = useMemo(() => {
    if (!data || !fromId) return [];
    const ids = [...new Set(data.pools.map((p) => (p.asset_a === fromId ? p.asset_b : p.asset_a)))];
    return ids.map((id) => data.assets[id]).filter(Boolean).sort((a, b) => a!.symbol.localeCompare(b!.symbol)) as AssetLite[];
  }, [data, fromId]);

  let sell: bigint | null = null, amountErr: string | null = null;
  if (amount && from) {
    try { sell = parseAmount(amount, from.precision); if (sell <= 0n) amountErr = t('数量必须大于 0', 'Amount must be > 0'); } catch (e) { amountErr = shownError(e, t); }
  }
  const ranked = useMemo(() => (data && sell && sell > 0n && pairPools.length ? rankPools(pairPools, fromId, sell, data.assets) : []), [data, sell, pairPools, fromId]);
  const chosen = ranked.find((r) => r.pool.id === poolPick) ?? ranked[0];
  const q: Quote | undefined = chosen?.quote;
  const restricted = data && toId && fromId && data.assets[fromId] && data.assets[toId] ? marketRestriction(data.assets[fromId]!, data.assets[toId]!) : null;
  const min = q ? minToReceive(q.receive, slip) : null;
  const insufficient = sell !== null && balFrom ? sell > BigInt(balFrom.amount) : sell !== null && !balFrom;
  const impact = q?.priceImpactBps ?? 0;
  const high = impact >= PRICE_IMPACT_HIGH_BPS;
  const canSubmit = !!q && !!min && min > 0n && q.receive > 0n && !insufficient && !amountErr && !restricted && !account.watchOnly && (!high || ack) && !submit.busy && !!fromId;
  const fmtA = (v: bigint | string, a: AssetLite | null) => (a ? `${formatAmount(v.toString(), a.precision)} ${a.symbol}` : v.toString());
  const rate = q && from && to && q.amountToSell > 0n ? Number(q.receive) / 10 ** to.precision / (Number(q.amountToSell) / 10 ** from.precision) : null;

  useEffect(() => {
    if (step !== 'confirm' || !sell || !min || !chosen) { setSim(null); setSimFailed(false); return; }
    setSimFailed(false);
    void send<SimulationView>({ type: 'previewSwap', account: account.id, pool: chosen.pool.id, sellAsset: fromId, amountToSell: sell.toString(), minToReceive: min.toString() }).then((v) => setSim(v), () => { setSim(null); setSimFailed(true); });
  }, [step, sell?.toString(), min?.toString(), chosen?.pool.id, fromId, account.id]);

  const doSwap = () => submit.run(async () => {
    setBefore({ from: balFrom ?? null, to: balTo ?? null, fromId: fromId, toId: toId! });
    const r = await send<{ txid: string }>({ type: 'executeSwap', account: account.id, pool: chosen!.pool.id, sellAsset: fromId, amountToSell: sell!.toString(), minToReceive: min!.toString() });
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
        onDone={() => { setStep('form'); setTxid(null); setAmount(''); setAck(false); submit.setError(null); void refreshBalances(); void refreshPools(); }}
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

  if (step === 'confirm' && q && chosen && to && from && min) {
    const payDisp = fmtA(sell!, from);
    const minDisp = fmtA(min, to);
    const expectDisp = fmtA(q.receive, to);
    const visual = {
      headlineZh: `用 ${payDisp} 换 约 ${expectDisp}`,
      headlineEn: `Swap ${payDisp} for about ${expectDisp}`,
      send: { assetId: from.id, symbol: from.symbol, display: payDisp, precision: from.precision, raw: sell!.toString() },
      receive: { assetId: to.id, symbol: to.symbol, display: expectDisp, precision: to.precision, raw: q.receive.toString(), approx: true },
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
              fiatReceive={amountFiat(q.receive, to.precision, to.id, prices, currency)}
            />
            <div hidden>
              <span data-testid="swap-confirm-pay">{payDisp}</span>
              <span data-testid="swap-confirm-min">{minDisp}</span>
              <span data-testid="swap-confirm-pool">{chosen.pool.id}</span>
              <span data-testid="swap-confirm-impact">{(impact / 100).toFixed(2)}%</span>
            </div>
            {netFee ? <FeeLine display={`${formatAmount(netFee.amount, netFee.precision)} ${netFee.symbol}`} /> : null}
            {impact >= PRICE_IMPACT_WARN_BPS ? (
              <RiskBanner kind={high ? 'high' : 'caution'} testid="swap-impact-warn-confirm">
                {t(`价格影响 ${(impact / 100).toFixed(2)}%:池子相对这笔数量较浅,成交价明显差于当前价格。`, `Price impact ${(impact / 100).toFixed(2)}%: the pool is shallow for this size.`)}
              </RiskBanner>
            ) : null}
            {high ? <label className="ack"><input type="checkbox" data-testid="swap-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t('我了解价格影响很大,仍然继续', 'I understand the high price impact')}</label> : null}
            <ErrorBox error={submit.error} />
            <DetailsFold>
              <dl className="kv-list">
                <dt>{t('最低接收', 'Minimum received')}</dt><dd>{minDisp} <span className="small muted">({t('滑点', 'slippage')} {slip / 100}%)</span></dd>
                <dt>{t('流动池', 'Pool')}</dt><dd>{chosen.pool.id}</dd>
                <dt>{t('池兑换费', 'Pool fee')}</dt><dd>{fmtA(q.poolTakerFee, to)} ({chosen.pool.taker_fee_percent / 100}%)</dd>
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
  // spot rate from the best pair pool when there is no amount yet
  const spot = (() => {
    if (rate != null) return rate;
    const p = pairPools[0];
    if (!p || !from || !to) return null;
    const bf = BigInt(p.asset_a === fromId ? p.balance_a : p.balance_b), bt = BigInt(p.asset_a === fromId ? p.balance_b : p.balance_a);
    if (bf <= 0n) return null;
    return Number(bt) / 10 ** to.precision / (Number(bf) / 10 ** from.precision);
  })();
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
              {from ? <span className="small muted" data-testid="swap-bal-from">{t('余额', 'Balance')} {balFrom ? formatAmount(balFrom.amount, balFrom.precision) : '0'}{balFrom && balFrom.amount !== '0' ? <> <button type="button" className="link" data-testid="swap-max" onClick={() => setAmount(formatAmount(balFrom.amount, balFrom.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button></> : null}</span> : null}
            </div>
          </div>
          <button type="button" className="swap-flip" data-testid="swap-flip" title={t('上下互换', 'Flip')} onClick={flip}><span className="flip-arrows" aria-hidden>↑↓</span></button>
          <div className="swap-side">
            <div className="swap-side-head"><span className="small muted">{t('得到(预计)', 'You receive (est.)')}</span></div>
            <div className="swap-row">
              <div className="swap-amount out" data-testid="swap-out">{q && to ? formatAmount(q.receive.toString(), to.precision) : '0'}</div>
              <button type="button" className="asset-pick" data-testid="swap-to" onClick={() => setPicker('to')}>
                {to ? <AssetIcon symbol={to.symbol} id={to.id} size={22} /> : null}
                <span className="asset-sym-line">{to?.symbol ?? t('选择资产', 'Select')}{to && (whitelist?.assets ?? []).some((w) => w.id === to.id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span> <Icon name="down" size={14} />
              </button>
            </div>
            <div className="swap-side-foot">
              <span className="small muted" data-testid="swap-fiat-to">{q && to ? usd(q.receive, to) ?? '' : '$0.00'}</span>
              {to ? <span className="small muted" data-testid="swap-bal-to">{t('余额', 'Balance')} {balTo ? formatAmount(balTo.amount, balTo.precision) : '0'}</span> : null}
            </div>
          </div>
        </div>

        {amountErr ? <div className="error">{amountErr}</div> : null}
        {insufficient ? <div className="error" data-testid="swap-insufficient">{t('余额不足', 'Insufficient balance')}</div> : null}
        {restricted ? <div className="error">{restricted}</div> : null}
        {toId && fromId && data && pairPools.length === 0 ? <div className="warn" data-testid="swap-nopool">{t('这两个资产之间没有可用的流动池(本钱包只做单池兑换,不做多跳路由)。', 'No liquidity pool for this pair (single-pool swaps only, no multi-hop).')}</div> : null}
        {chosen?.error ? <div className="error">{localizeError(chosen.error, lang)}</div> : null}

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
                {netFee ? <><dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="swap-netfee">{formatAmount(netFee.amount, netFee.precision)} {netFee.symbol}{feeUsd ? <span className="muted"> ({feeUsd})</span> : null}</dd></> : null}
                {q && chosen && to && from && min ? (
                  <>
                    <dt>{t('池兑换费', 'Pool fee')}</dt><dd>{fmtA(q.poolTakerFee, to)} ({chosen.pool.taker_fee_percent / 100}%)</dd>
                    {q.makerMarketFee > 0n ? <><dt>{t('卖出资产市场费', 'Market fee (sold)')}</dt><dd>{fmtA(q.makerMarketFee, from)}</dd></> : null}
                    {q.takerMarketFee > 0n ? <><dt>{t('买入资产市场费', 'Market fee (bought)')}</dt><dd>{fmtA(q.takerMarketFee, to)}</dd></> : null}
                    <dt>{t('最低接收', 'Minimum received')}</dt><dd data-testid="swap-min"><b>{fmtA(min, to)}</b> <span className="small muted">({t('滑点', 'slippage')} {slip / 100}%)</span></dd>
                    <dt>{t('价格影响', 'Price impact')}</dt><dd data-testid="swap-impact" className={high ? 'bad-text' : impact >= PRICE_IMPACT_WARN_BPS ? 'warn-text' : ''}>{(impact / 100).toFixed(2)}%</dd>
                    <dt>{t('流动池', 'Pool')}</dt><dd>{chosen.pool.id}</dd>
                  </>
                ) : <><dt>{t('报价', 'Quote')}</dt><dd className="muted">{t('输入数量后显示池费、最低接收和价格影响', 'Enter an amount to see pool fee, minimum received and price impact')}</dd></>}
              </dl>
            ) : null}
          </div>
        ) : null}

        {q && chosen && to && from && min ? (
          <>
            {showDetails ? <PoolCard pool={chosen.pool} data={data!} explorer={explorer} /> : null}
            {ranked.length > 1 && showDetails ? (
              <label className="field">
                <span className="field-label">{t(`可用流动池(${ranked.length} 个,默认选输出最多的)`, `Pools (${ranked.length}; best output preselected)`)}</span>
                <select data-testid="swap-pool" value={chosen.pool.id} onChange={(e) => setPoolPick(e.target.value)}>
                  {ranked.map((r) => <option key={r.pool.id} value={r.pool.id}>{r.pool.id} · {r.quote ? `${formatAmount(r.quote.receive.toString(), to.precision)} ${to.symbol}` : localizeError(r.error ?? '', lang)}</option>)}
                </select>
              </label>
            ) : null}
            {impact >= PRICE_IMPACT_WARN_BPS ? <div className={high ? 'error' : 'warn'} data-testid="swap-impact-warn">{t(`价格影响 ${(impact / 100).toFixed(2)}%:池子相对这笔数量较浅,成交价明显差于当前价格。`, `Price impact ${(impact / 100).toFixed(2)}%: the pool is shallow for this size.`)}</div> : null}
            {high ? <label className="ack"><input type="checkbox" data-testid="swap-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t('我了解价格影响很大,仍然继续', 'I understand the high price impact')}</label> : null}
            <div className="small muted">{t(`报价按池子当前链上状态精确计算,${Math.max(0, Math.round((Date.now() - updated) / 1000))} 秒前更新;确认时钱包会再次核对。`, `Exact quote from the pool's on-chain state, updated ${Math.max(0, Math.round((Date.now() - updated) / 1000))}s ago; re-checked before signing.`)}</div>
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
          counterparts={counterparts}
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

function PoolCard({ pool, data, explorer }: { pool: PoolObject; data: SwapPoolsView; explorer: (k: any, id: string) => string | null }) {
  const t = useT();
  const a = data.assets[pool.asset_a], b = data.assets[pool.asset_b], s = data.assets[pool.share_asset];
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

function AssetPicker({ mode, balances, counterparts, prices, currency, exclude, whitelist, onPick, onClose }: {
  mode: 'from' | 'to'; balances: BalanceView[]; counterparts: AssetLite[]; prices: PriceMap | null; currency: string;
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
  const counterIds = new Set(counterparts.map((c) => c.id));
  const held = balances.filter((b) => b.amount !== '0');
  const heldIds = new Set(held.map((b) => b.asset_id));
  const wlRow = (w: WhitelistItem): PickRow => {
    const b = balances.find((x) => x.asset_id === w.id);
    const noPool = mode === 'to' && !counterIds.has(w.id) && w.id !== exclude;
    return { id: w.id, symbol: b?.symbol ?? w.symbol, precision: b?.precision ?? counterparts.find((c) => c.id === w.id)?.precision ?? 5, name: w.name, verified: true, note: noPool ? t('无流动池', 'no pool') : undefined, dim: noPool };
  };
  const plainRow = (a: AssetLite, extra: Partial<PickRow> = {}): PickRow => ({ ...a, note: mode === 'to' && !counterIds.has(a.id) && extra.tvl == null ? t('无流动池', 'no pool') : undefined, ...extra });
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
        <PoolLpScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => setHub('swap')} embedded />
      ) : (
        <SwapForm state={state} nav={nav} assetId={assetId} embedded={embedded} />
      )}
    </div>
  );
}
