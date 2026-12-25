import React, { useEffect, useMemo, useState } from 'react';
import { parseAmount } from '../../../../src/lib/amount';
import { formatDisplayAmount } from '../lib/display';
import { asBig } from '../../../../src/lib/smartcoin';
import { buildAssetSettle, estimateSettlePayout } from '../../../../src/lib/holder-ops';
import { loadFull, loadOverview, loadSmartMarket, lookupDefaultSmartcoins, searchBitassets, settleBlocked, type AssetRef, type CallRow, type SmartMarket } from '../lib/data';
import { loadPendingSettles, type PendingSettleRow } from '../lib/account-lists';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { AmountField, AssetIcon, CapsuleTabs, HelpTip, Icon, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import {
  applyFillAllShortcut, applyRepayShortcut, DEFAULT_RATIO_X1000, defaultFormState, fillAllAvailableAmount, formatCallPriceText,
  classifyCollateralRisk, collateralRiskLabel, debtPerCollateral, formatFeedPriceText, formatInitialRatio, formatRatioPercent, formatTargetAmount, isDefaultSmartSymbol,
  orderDefaultSmartcoins, parseTargetAmount, pickInitialSmartAsset, positionDeltas, ratioSliderBounds,
  sliderFromTcr, syncAfterCollateralChange, syncAfterDebtChange, syncAfterRatioChange, tabFromRouteMode,
  tcrExtensions, tcrFromSlider, type LockField,
} from '../lib/smartcoin-form';
import { shouldApplyRefreshDraft } from '../lib/draft-guard';
import { mapSmartcoinHealthBar } from '../lib/health-bar';
import { HealthMeter } from '../components/HealthBar';
import { PageSkeleton } from '../components/PageSkeleton';

type Tab = 'borrow' | 'settle' | 'bid';

function LockBtn({ locked, onClick, testid, label }: { locked: boolean; onClick: () => void; testid: string; label: string }) {
  return (
    <button type="button" className={`lock-btn ${locked ? 'on' : ''}`} data-testid={testid} aria-pressed={locked} aria-label={label} title={label} onClick={onClick}>
      {locked ? <Icon name="lock" size={16} /> : (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 11h12v9H6zM8 11V8a4 4 0 017.5-2" />
        </svg>
      )}
    </button>
  );
}

export function StablecoinPage() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const submitText = useSubmitText(t('调整债仓', 'Adjust position'));
  const settleSubmit = useSubmitText();
  const [defaults, setDefaults] = useState<AssetRef[]>([]);
  const [hits, setHits] = useState<AssetRef[]>([]);
  const [query, setQuery] = useState('');
  const [assetId, setAssetId] = useState(s.route.asset);
  const [tab, setTab] = useState<Tab>(tabFromRouteMode(s.route.mode, false));
  const [market, setMarket] = useState<SmartMarket | null>(null);
  const [col, setCol] = useState('');
  const [debt, setDebt] = useState('');
  const [ratioX1000, setRatioX1000] = useState(DEFAULT_RATIO_X1000);
  const [tcrSlider, setTcrSlider] = useState(0);
  const [lock, setLock] = useState<LockField>('ratio');
  const [settleAmt, setSettleAmt] = useState('');
  const [bidCol, setBidCol] = useState('');
  const [bidDebt, setBidDebt] = useState('');
  const [pos, setPos] = useState<{ collateral: string; debt: string; target?: number } | null>(null);
  const [debtBal, setDebtBal] = useState('0');
  const [backBal, setBackBal] = useState('0');
  const [pending, setPending] = useState<PendingSettleRow[]>([]);
  const [mine, setMine] = useState<CallRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [picked, setPicked] = useState(false);
  const dirtyRef = React.useRef(false);
  const formKeyRef = React.useRef('');
  const forceReloadRef = React.useRef(true);
  const markDirty = () => { dirtyRef.current = true; };

  const applyLinked = (next: { collateral: bigint; debt: bigint; ratioX1000: number }, m: SmartMarket | null) => {
    if (!m) return;
    setCol(formatTargetAmount(next.collateral, m.backing.precision));
    setDebt(formatTargetAmount(next.debt, m.asset.precision));
    setRatioX1000(next.ratioX1000);
  };

  const readLinked = (m: SmartMarket) => ({
    collateral: parseTargetAmount(col, m.backing.precision),
    debt: parseTargetAmount(debt, m.asset.precision),
    ratioX1000,
  });

  useEffect(() => {
    void lookupDefaultSmartcoins().then((rows) => setDefaults(orderDefaultSmartcoins(rows))).catch(() => setDefaults([]));
  }, [s.network]);

  useEffect(() => {
    if (!s.viewed) { setMine([]); return; }
    void loadOverview(s.viewed).then((d) => setMine(d.calls)).catch(() => setMine([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);

  useEffect(() => {
    if (s.route.asset) { setAssetId(s.route.asset); setPicked(true); }
  }, [s.route.asset]);

  useEffect(() => {
    if (s.route.mode === 'settle' || s.route.mode === 'bid') setTab(s.route.mode);
  }, [s.route.mode]);

  useEffect(() => {
    if (picked || s.route.asset) return;
    const next = pickInitialSmartAsset({
      routeAsset: s.route.asset,
      positionIds: mine.map((c) => c.debt.id),
      defaults,
    });
    if (next) setAssetId(next);
  }, [picked, s.route.asset, mine, defaults]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void searchBitassets(query).then(setHits).catch(() => setHits([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [s.network, query]);

  useEffect(() => {
    setSettleAmt(''); setBidCol(''); setBidDebt(''); setErr(null);
  }, [tab, assetId]);

  useEffect(() => {
    if (!assetId) return;
    let alive = true;
    setErr(null);
    const formKey = `${assetId}:${s.viewed?.id ?? ''}:${s.network}`;
    const assetChanged = formKeyRef.current !== formKey;
    formKeyRef.current = formKey;
    const dirtyAtStart = dirtyRef.current;
    const force = forceReloadRef.current;
    forceReloadRef.current = false;
    void (async () => {
      const m = await loadSmartMarket(assetId);
      const debtId = m.asset.id;
      const full = s.viewed ? await loadFull(s.viewed.id) : {};
      const calls = (full.call_orders as Array<Record<string, unknown>>) ?? [];
      const hit = calls.find((c) => String((c.call_price as { quote?: { asset_id?: string } })?.quote?.asset_id) === debtId);
      const bals = (full.balances as Array<{ asset_type?: string; balance?: string }>) ?? [];
      if (!alive) return;
      setMarket(m);
      const nextPos = hit ? {
        collateral: String(hit.collateral ?? 0),
        debt: String(hit.debt ?? 0),
        target: hit.target_collateral_ratio != null ? Number(hit.target_collateral_ratio) : undefined,
      } : null;
      setPos(nextPos);
      setDebtBal(String(bals.find((b) => b.asset_type === debtId)?.balance ?? 0));
      setBackBal(String(bals.find((b) => b.asset_type === m.backing.id)?.balance ?? 0));
      const seeded = defaultFormState({
        position: nextPos ? { collateral: asBig(nextPos.collateral), debt: asBig(nextPos.debt), target: nextPos.target } : null,
        feed: m.feed,
        debtAssetId: m.asset.id,
        mcr: m.mcr,
      });
      if (shouldApplyRefreshDraft({
        dirtyAtStart, dirtyNow: dirtyRef.current, accountChanged: false, assetChanged, force,
      })) {
        setLock(seeded.lock);
        setCol(formatTargetAmount(seeded.collateral, m.backing.precision));
        setDebt(formatTargetAmount(seeded.debt, m.asset.precision));
        setRatioX1000(seeded.ratioX1000);
        setTcrSlider(sliderFromTcr(seeded.tcr));
        dirtyRef.current = false;
      }
      if (s.viewed) {
        const waits = await loadPendingSettles(s.viewed.id, debtId).catch(() => [] as PendingSettleRow[]);
        if (!alive) return;
        setPending(waits);
      } else setPending([]);
      setTab((cur) => {
        if (s.route.mode === 'settle' || s.route.mode === 'bid') return s.route.mode as Tab;
        if (cur === 'settle') return 'settle';
        if (cur === 'bid' && m.globallySettled) return 'bid';
        return 'borrow';
      });
    })().catch((e) => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [assetId, s.viewed?.id, s.network, s.refreshKey]);

  const parsed = useMemo(() => {
    if (!market) return null;
    try {
      return {
        collateral: parseTargetAmount(col, market.backing.precision),
        debt: parseTargetAmount(debt, market.asset.precision),
      };
    } catch (e) { return { error: (e as Error).message }; }
  }, [market, col, debt]);

  const feedText = market ? formatFeedPriceText(market.feed, market.asset.id, market.asset.precision, market.backing.precision) : '--';
  const callText = market && parsed && !('error' in parsed)
    ? formatCallPriceText(parsed.collateral, parsed.debt, market.mcr, market.asset.id, market.backing.id, market.asset.precision, market.backing.precision)
    : '--';
  const feedPrice = (() => {
    if (!market?.feed) return null;
    try { return debtPerCollateral(market.feed, market.asset.id, market.asset.precision, market.backing.precision); }
    catch { return null; }
  })();
  const callPriceNum = callText !== '--' ? Number(callText) : null;
  const risk = classifyCollateralRisk({
    crX1000: parsed && !('error' in parsed) && parsed.debt > 0n ? ratioX1000 : null,
    mcr: market?.mcr ?? 1750,
    feedPrice,
    callPrice: callPriceNum != null && Number.isFinite(callPriceNum) ? callPriceNum : null,
  });
  const tcrValue = market ? tcrFromSlider(tcrSlider, market.mcr) : null;
  const bounds = ratioSliderBounds(market?.mcr ?? 1750);
  const ratioSlider = Math.min(bounds.max, Math.max(bounds.min, ratioX1000 || DEFAULT_RATIO_X1000));

  const selectAsset = (id: string) => {
    setAssetId(id);
    setPicked(true);
    setCustomOpen(false);
    setQuery('');
  };

  const onLock = (field: LockField) => { markDirty(); setLock(field); };

  const onColChange = (value: string) => {
    markDirty();
    setCol(value);
    if (!market) return;
    try {
      const next = syncAfterCollateralChange({ ...readLinked(market), collateral: parseTargetAmount(value, market.backing.precision) }, lock, market.feed, market.asset.id);
      if (lock === 'ratio') setDebt(formatTargetAmount(next.debt, market.asset.precision));
      else setRatioX1000(next.ratioX1000);
    } catch { /* keep typing */ }
  };

  const onDebtChange = (value: string) => {
    markDirty();
    setDebt(value);
    if (!market) return;
    try {
      const next = syncAfterDebtChange({ ...readLinked(market), debt: parseTargetAmount(value, market.asset.precision) }, lock, market.feed, market.asset.id);
      if (lock === 'ratio') setCol(formatTargetAmount(next.collateral, market.backing.precision));
      else setRatioX1000(next.ratioX1000);
    } catch { /* keep typing */ }
  };

  const onRatioSlide = (mult: number) => {
    markDirty();
    const nextRatio = Math.round(mult * 1000);
    setRatioX1000(nextRatio);
    if (!market) return;
    try {
      applyLinked(syncAfterRatioChange({ ...readLinked(market), ratioX1000: nextRatio }, lock, market.feed, market.asset.id), market);
    } catch { /* ignore */ }
  };

  const onRepay = () => {
    if (!market) return;
    markDirty();
    try {
      const typed = parseTargetAmount(debt, market.asset.precision);
      const currentDebt = typed > 0n ? typed : (pos ? asBig(pos.debt) : 0n);
      const start = { ...readLinked(market), debt: currentDebt };
      applyLinked(applyRepayShortcut(start, asBig(debtBal), lock, market.feed, market.asset.id), market);
    } catch (e) { setErr((e as Error).message); }
  };

  const onFillAll = () => {
    if (!market) return;
    markDirty();
    try {
      applyLinked(applyFillAllShortcut(readLinked(market), pos ? asBig(pos.collateral) : 0n, asBig(backBal), lock, market.feed, market.asset.id), market);
    } catch (e) { setErr((e as Error).message); }
  };

  const onReset = () => {
    if (!market) return;
    const seeded = defaultFormState({
      position: pos ? { collateral: asBig(pos.collateral), debt: asBig(pos.debt), target: pos.target } : null,
      feed: market.feed,
      debtAssetId: market.asset.id,
      mcr: market.mcr,
    });
    setLock('ratio');
    setCol(formatTargetAmount(seeded.collateral, market.backing.precision));
    setDebt(formatTargetAmount(seeded.debt, market.asset.precision));
    setRatioX1000(seeded.ratioX1000);
    setTcrSlider(sliderFromTcr(seeded.tcr));
    dirtyRef.current = false;
    setErr(null);
  };

  const submitBorrow = async () => {
    if (!s.viewed || !market || !parsed || 'error' in parsed) return;
    setBusy(true); setErr(null);
    try {
      let targetCol = parsed.collateral;
      let targetDebt = parsed.debt;
      if (targetDebt === 0n) targetCol = 0n;
      if (targetCol === 0n && targetDebt !== 0n) throw new Error(t('关闭仓位时须同时还清债务', 'Close a position by clearing both collateral and debt'));
      if (targetDebt === 0n && targetCol !== 0n) throw new Error(t('还清债务时须同时取回抵押', 'Repaying all debt also withdraws collateral'));
      const curCol = asBig(pos?.collateral ?? 0);
      const curDebt = asBig(pos?.debt ?? 0);
      const { deltaCollateral, deltaDebt } = positionDeltas(targetCol, targetDebt, curCol, curDebt);
      const ext = tcrExtensions(tcrValue, pos?.target);
      const currentTcr = pos?.target && pos.target > 0 ? pos.target : null;
      if (deltaCollateral === 0n && deltaDebt === 0n && tcrValue === currentTcr) throw new Error(t('请调整借款、抵押或目标抵押率', 'Change the debt, collateral, or target ratio'));
      const mcr = market.mcr ?? 1750;
      if (targetDebt > 0n && (risk === 'danger' || ratioX1000 < mcr)) {
        if (!(await confirmAction(t('当前抵押率低于维持线，提交后仓位可能被强制清算。确认继续？', 'The collateral ratio is below the maintenance line. This position may be liquidated. Continue?'), { danger: true }))) return;
      }
      await s.sign([['call_order_update', {
        fee: FEE, funding_account: s.viewed.id,
        delta_collateral: { amount: deltaCollateral.toString(), asset_id: market.backing.id },
        delta_debt: { amount: deltaDebt.toString(), asset_id: market.asset.id },
        extensions: ext,
      }]]);
      dirtyRef.current = false;
      forceReloadRef.current = true;
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const submitSettle = async () => {
    if (!s.viewed || !market) return;
    setBusy(true); setErr(null);
    try {
      const blocked = settleBlocked(market);
      if (blocked) throw new Error(lang === 'en' ? blocked.en : blocked.zh);
      const amount = parseAmount(settleAmt, market.asset.precision);
      if (!(await confirmAction(t('确认发起强制清算？', 'Confirm force settlement?'), { danger: true }))) return;
      await s.sign([buildAssetSettle(s.viewed.id, market.asset.id, amount)]);
      dirtyRef.current = false;
      forceReloadRef.current = true;
      setSettleAmt('');
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const submitBid = async () => {
    if (!s.viewed || !market) return;
    setBusy(true); setErr(null);
    try {
      if (!market.globallySettled) throw new Error(t('只有全局清算后才能竞价抵押', 'Collateral can be bid only after global settlement'));
      const dCol = bidCol ? parseAmount(bidCol, market.backing.precision) : 0n;
      const dDebt = bidDebt ? parseAmount(bidDebt, market.asset.precision) : 0n;
      if (dCol <= 0n || dDebt <= 0n) throw new Error(t('请填写竞价数量', 'Enter bid amounts'));
      await s.sign([['bid_collateral', {
        fee: FEE, bidder: s.viewed.id,
        additional_collateral: { amount: dCol.toString(), asset_id: market.backing.id },
        debt_covered: { amount: dDebt.toString(), asset_id: market.asset.id },
        extensions: [],
      }]]);
      dirtyRef.current = false;
      forceReloadRef.current = true;
      setBidCol(''); setBidDebt('');
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const tabs: Array<[Tab, string]> = [
    ['borrow', t('智能币借贷', 'Smartcoin loan')],
    ['settle', t('强制清算', 'Force settle')],
    ...(market?.globallySettled || tab === 'bid' ? [['bid', t('竞拍抵押物', 'Bid collateral')] as [Tab, string]] : []),
  ];

  const currentSymbol = market?.asset.symbol ?? defaults.find((d) => d.id === assetId)?.symbol ?? '';
  const selectValue = isDefaultSmartSymbol(currentSymbol) ? currentSymbol.toUpperCase() : (assetId ? 'custom-current' : '');

  return (
    <div className="stack" data-testid="page-stablecoin">
      <section className="card">
        <div className="page-head">
          <div>
            <h2 className="page-title-row">{t('智能币', 'Smartcoins')}<HelpTip text={t('用抵押资产借入 USD、EUR、CNY 或其他链上智能币。当喂价下降到强平触发价时，系统将会自动出售您的抵押资产用于归还借款。锁定借款金额时，抵押率会随抵押物数量变化；锁定抵押率时，借款金额会随抵押物数量变化。', 'Borrow USD, EUR, CNY or another smartcoin against collateral. When the feed falls to the call price, the system sells your collateral to repay the debt. Locking the borrow amount lets the ratio follow collateral; locking the ratio lets the borrow amount follow collateral.')} /></h2>
          </div>
        </div>
        <CapsuleTabs value={tab} onChange={setTab} items={tabs} testid="smartcoin-tabs" />
        {mine.length > 1 ? (
          <div className="chip-row" data-testid="smartcoin-mine">
            {mine.map((c) => (
              <button key={c.debt.id} type="button" className={`chip ${assetId === c.debt.id ? 'on' : ''}`} data-testid="smartcoin-mine-row" onClick={() => selectAsset(c.debt.id)}>
                {c.debt.symbol}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {tab === 'borrow' ? (
        <section className="card smart-card" data-testid="smartcoin-borrow">
          <div className="price-overview" data-testid="smartcoin-prices">
            <div>
              {t('当前喂价', 'Feed price')} <b className={`risk-${risk}`} data-testid="smartcoin-feed" title={feedPrice != null ? String(feedPrice) : undefined}>{feedText}</b> {market ? `${market.asset.symbol} / ${market.backing.symbol}` : ''}
              <HelpTip text={t('喂价是 1 单位抵押资产可兑换的智能币数量。', 'The feed is how many smartcoin units one collateral unit is worth.')} />
            </div>
            <div>
              {t('强平价格', 'Call price')} <b className={`risk-${risk}`} data-testid="smartcoin-call" title={callPriceNum != null && Number.isFinite(callPriceNum) ? String(callPriceNum) : undefined}>{callText}</b> {market ? `${market.asset.symbol} / ${market.backing.symbol}` : ''}
            </div>
            {parsed && !('error' in parsed) && parsed.debt > 0n ? (
              <div className={`risk-badge risk-${risk}`} data-testid="smartcoin-risk">{collateralRiskLabel(risk, lang !== 'en')}</div>
            ) : null}
          </div>
          {risk === 'danger' && parsed && !('error' in parsed) && parsed.debt > 0n ? (
            <div className="banner bad" data-testid="smartcoin-liq-warn">{t('当前喂价已低于或接近强平价，仓位可能被强制平仓。请增加抵押或偿还债务。', 'The feed is at or near the call price. This position may be liquidated. Add collateral or repay debt.')}</div>
          ) : risk === 'warn' && parsed && !('error' in parsed) && parsed.debt > 0n ? (
            <div className="banner" data-testid="smartcoin-liq-warn">{t('抵押率接近维持抵押率，请留意喂价与强平价。', 'The collateral ratio is close to the maintenance ratio. Watch the feed and call price.')}</div>
          ) : null}
          {market && pos ? (
            <div className="smart-position-card" data-testid="smartcoin-position">
              <div className="smart-position-grid">
                <div>
                  <div className="muted small">{t('抵押', 'Collateral')}</div>
                  <div className="row-title">{formatDisplayAmount(pos.collateral, market.backing.precision)} {market.backing.symbol}</div>
                </div>
                <div>
                  <div className="muted small">{t('债务', 'Debt')}</div>
                  <div className="row-title">{formatDisplayAmount(pos.debt, market.asset.precision)} {market.asset.symbol}</div>
                </div>
                <div>
                  <div className="muted small">{t('健康度', 'Health')}</div>
                  <div className="row-title">{formatRatioPercent(ratioX1000)}</div>
                </div>
              </div>
            </div>
          ) : null}
          {!market && !err ? <PageSkeleton label={t('正在读取智能币…', 'Loading smartcoin…')} testid="smartcoin-skeleton" rows={3} /> : null}
          {parsed && !('error' in parsed) && parsed.debt > 0n ? (
            <HealthMeter
              model={mapSmartcoinHealthBar({ crX1000: ratioX1000, mcr: market?.mcr ?? 1750 })}
              zh={lang !== 'en'}
              caption={`${t('当前抵押率', 'Current ratio')} ${formatRatioPercent(ratioX1000)} · ${t('维持抵押率', 'Maintenance')} ${formatRatioPercent(market?.mcr ?? 1750)}`}
              testid="smartcoin-health"
            />
          ) : (
            <HealthMeter
              model={mapSmartcoinHealthBar({ crX1000: ratioX1000 || DEFAULT_RATIO_X1000, mcr: market?.mcr ?? 1750 })}
              zh={lang !== 'en'}
              caption={`${t('调整后抵押率', 'Adjusted ratio')} ${formatRatioPercent(ratioX1000 || DEFAULT_RATIO_X1000)} · ${t('维持抵押率', 'Maintenance')} ${formatRatioPercent(market?.mcr ?? 1750)}`}
              testid="smartcoin-health"
            />
          )}

          <div className="smart-block">
            <div className="smart-block-head">
              <div className="smart-block-title">
                <LockBtn locked={lock === 'debt'} onClick={() => onLock('debt')} testid="smartcoin-lock-debt" label={t('锁定借款金额', 'Lock borrow amount')} />
                <span>{t('借款金额', 'Borrow amount')}</span>
              </div>
              <span className="muted">{t('可用余额', 'Available')} {market ? formatDisplayAmount(debtBal, market.asset.precision) : '0'} {market?.asset.symbol ?? ''}</span>
            </div>
            <div className="smart-input">
              <input data-testid="smartcoin-debt" value={debt} onChange={(e) => onDebtChange(e.target.value.trim())} inputMode="decimal" placeholder={t('请输入借款金额', 'Enter borrow amount')} />
              <select
                data-testid="smartcoin-asset"
                value={selectValue}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'custom') { setCustomOpen(true); return; }
                  if (v === 'custom-current') return;
                  const hit = defaults.find((d) => d.symbol.toUpperCase() === v);
                  if (hit) selectAsset(hit.id);
                }}
              >
                {defaults.map((d) => <option key={d.id} value={d.symbol.toUpperCase()}>{d.symbol}</option>)}
                {!isDefaultSmartSymbol(currentSymbol) && currentSymbol ? <option value="custom-current">{currentSymbol}</option> : null}
                <option value="custom">{t('自定义...', 'Custom...')}</option>
              </select>
              <span className="smart-split">|</span>
              <button type="button" className="linkish" data-testid="smartcoin-repay" onClick={onRepay}>{t('还款', 'Repay')}</button>
            </div>
          </div>

          {customOpen ? (
            <div className="asset-pick-panel" data-testid="smartcoin-custom">
              <TextField label={t('搜索智能币', 'Search smartcoins')} value={query} onChange={setQuery} testid="smartcoin-search" placeholder={t('输入 USD、CNY 等名称', 'Type a name such as USD or CNY')} />
              <div className="picker" data-testid="smartcoin-hits">
                {hits.map((h) => (
                  <button key={h.id} type="button" className={`pick-row ${assetId === h.id ? 'on' : ''}`} onClick={() => selectAsset(h.id)}>
                    <AssetIcon symbol={h.symbol} />
                    <div><div className="row-title">{h.symbol}</div></div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="smart-block">
            <div className="smart-block-head">
              <div className="smart-block-title"><span>{t('抵押物', 'Collateral')}</span></div>
              <span className="muted">{t('可用余额', 'Available')} {market ? formatDisplayAmount(backBal, market.backing.precision) : '0'} {market?.backing.symbol ?? ''}</span>
            </div>
            <div className="smart-input">
              <input data-testid="smartcoin-col" value={col} onChange={(e) => onColChange(e.target.value.trim())} inputMode="decimal" placeholder={t('请输入抵押物数量', 'Enter collateral amount')} />
              <b>{market?.backing.symbol ?? ''}</b>
              <span className="smart-split">|</span>
              <button type="button" className="linkish" data-testid="smartcoin-all" onClick={onFillAll}>{t('全部', 'All')}</button>
            </div>
          </div>

          <div className="smart-block">
            <div className="smart-block-head">
              <div className="smart-block-title">
                <LockBtn locked={lock === 'ratio'} onClick={() => onLock('ratio')} testid="smartcoin-lock-ratio" label={t('锁定抵押率', 'Lock collateral ratio')} />
                <span>{t('抵押率', 'Collateral ratio')} <b className={`risk-${risk}`} data-testid="smartcoin-ratio">{formatRatioPercent(ratioX1000)}</b></span>
              </div>
              <span className="muted">
                {t('初始抵押率', 'Initial ratio')} <b data-testid="smartcoin-icr">{formatInitialRatio(market?.icr ?? market?.mcr)}</b>
                <HelpTip text={t('初始抵押率是开仓时要求达到的抵押百分比；没有单独设置时显示维持抵押率。', 'The initial ratio is the collateral percent required to open a position. If unset, the maintenance ratio is shown.')} />
              </span>
            </div>
            <input
              className="smart-slider"
              data-testid="smartcoin-ratio-slider"
              type="range"
              min={Math.min(bounds.min, ratioX1000 || bounds.min) / 1000}
              max={bounds.max / 1000}
              step={0.01}
              value={ratioSlider / 1000}
              onChange={(e) => onRatioSlide(Number(e.target.value))}
            />
          </div>

          <div className="smart-block">
            <button type="button" className="ghost smart-advanced-toggle" data-testid="smartcoin-advanced" onClick={() => setAdvancedOpen((v) => !v)}>
              {advancedOpen ? t('收起高级设置', 'Hide advanced settings') : t('目标抵押率等高级设置', 'Target ratio and advanced settings')}
            </button>
            {advancedOpen ? (
              <>
                <div className="smart-block-head">
                  <div className="smart-block-title">
                    <span>{t('目标抵押率', 'Target ratio')} <b data-testid="smartcoin-tcr-label">{tcrValue == null ? t('未设置', 'Not set') : formatRatioPercent(tcrValue)}</b></span>
                    <HelpTip text={t('目标抵押率用于链上自动调整债仓。滑到最左侧表示不设置。', 'The target ratio lets the chain adjust the position. The leftmost slider value leaves it unset.')} />
                  </div>
                </div>
                <input
                  className="smart-slider"
                  data-testid="smartcoin-tcr"
                  type="range"
                  min={0}
                  max={bounds.max / 1000}
                  step={0.01}
                  value={tcrSlider / 1000}
                  onChange={(e) => {
                    markDirty();
                    const raw = Math.round(Number(e.target.value) * 1000);
                    setTcrSlider(raw <= 0 ? 0 : (tcrFromSlider(raw, market?.mcr ?? 1750) ?? 0));
                  }}
                />
              </>
            ) : (
              <span className="sr-only" data-testid="smartcoin-tcr-label">{tcrValue == null ? t('未设置', 'Not set') : formatRatioPercent(tcrValue)}</span>
            )}
          </div>

          {err ? <div className="banner bad">{err}</div> : null}
          {market?.globallySettled ? <p className="warn">{t('该智能币已全局清算，请使用竞拍抵押物。', 'This smartcoin is globally settled. Use Bid collateral.')}</p> : null}
          <div className="smart-actions">
            <button type="button" className="primary smart-submit" data-testid="smartcoin-submit" disabled={!s.canSign || busy || !market || market.globallySettled} onClick={() => void submitBorrow()}>
              {busy ? t('等待钱包确认…', 'Waiting for wallet…') : submitText}
            </button>
            <button type="button" className="ghost smart-reset" data-testid="smartcoin-reset" onClick={onReset}>{t('重置', 'Reset')}</button>
          </div>
          <SubmitHint hint={!s.canSign ? s.signHint : null} />
        </section>
      ) : null}

      {tab === 'settle' ? (
        <section className="card">
          <h3 className="page-title-row">{t('强制清算', 'Force settle')}<HelpTip text={t('清算是持有人发起的强制清算，只有智能币支持。', 'Settle is holder-initiated force settlement. Only smartcoins support it.')} /></h3>
          <div className="stack" style={{ marginTop: 16 }}>
            <AmountField label={t('清算数量', 'Amount to settle')} value={settleAmt} onChange={(v) => { markDirty(); setSettleAmt(v); }} unit={market?.asset.symbol} icon={market?.asset.symbol} testid="settle-amount" hint={`${t('可用', 'Available')} ${market ? formatDisplayAmount(debtBal, market.asset.precision) : '0'}`} />
            <div className="pct-row"><button type="button" className="ghost" data-testid="settle-amount-all" disabled={!market} onClick={() => {
              if (!market) return;
              markDirty();
              setSettleAmt(fillAllAvailableAmount(debtBal, market.asset.precision));
            }}>{t('全部', 'All')}</button></div>
            {market && settleAmt ? <p className="small muted">{t('预计取回抵押', 'Estimated collateral')} {(() => { try { const p = estimateSettlePayout({ amount: parseAmount(settleAmt, market.asset.precision), debtAssetId: market.asset.id, globallySettled: market.globallySettled, offsetPercent: market.offsetPercent, feed: market.feed }); return p != null ? formatDisplayAmount(p.toString(), market.backing.precision) : '—'; } catch { return '—'; } })()} {market.backing.symbol}</p> : null}
            <h3>{t('待处理的强制清算', 'Pending force settlements')}</h3>
            <div className="stack" data-testid="settle-pending">
              {pending.length === 0 ? <p className="muted">{t('当前没有待处理的强制清算。', 'No pending force settlements.')}</p> : pending.map((row) => (
                <div key={row.id || row.settlementDate} className="subcard" data-testid="settle-pending-row">
                  <div className="row-title">{market ? `${formatDisplayAmount(row.amount, market.asset.precision)} ${market.asset.symbol}` : row.amount}</div>
                  <div className="row-sub">{row.id || t('清算单', 'Settlement')} · {t('到期', 'Due')} {row.settlementDate ? formatProposalExpiration(row.settlementDate).local : '—'}</div>
                </div>
              ))}
            </div>
            {err ? <div className="banner bad">{err}</div> : null}
            <div className="actions"><button type="button" className="primary" data-testid="smartcoin-submit" disabled={!s.canSign || busy || !market} onClick={() => void submitSettle()}>{busy ? t('等待钱包确认…', 'Waiting for wallet…') : settleSubmit}</button></div>
            <SubmitHint hint={!s.canSign ? s.signHint : null} />
          </div>
        </section>
      ) : null}

      {tab === 'bid' ? (
        <section className="card">
          <h3>{t('竞拍抵押物', 'Bid collateral')}</h3>
          <div className="stack" style={{ marginTop: 16 }}>
            <AmountField label={t('抵押数量', 'Collateral amount')} value={bidCol} onChange={(v) => { markDirty(); setBidCol(v); }} unit={market?.backing.symbol} icon={market?.backing.symbol} testid="smartcoin-col" />
            <AmountField label={t('债务数量', 'Debt amount')} value={bidDebt} onChange={(v) => { markDirty(); setBidDebt(v); }} unit={market?.asset.symbol} icon={market?.asset.symbol} testid="smartcoin-debt" />
            {market && !market.globallySettled ? <p className="warn">{t('当前没有全局清算，不能竞价抵押。', 'There is no global settlement, so collateral cannot be bid.')}</p> : null}
            {err ? <div className="banner bad">{err}</div> : null}
            <div className="actions"><button type="button" className="primary" data-testid="smartcoin-submit" disabled={!s.canSign || busy || !market || !market.globallySettled} onClick={() => void submitBid()}>{busy ? t('等待钱包确认…', 'Waiting for wallet…') : settleSubmit}</button></div>
            <SubmitHint hint={!s.canSign ? s.signHint : null} />
          </div>
        </section>
      ) : null}
    </div>
  );
}
