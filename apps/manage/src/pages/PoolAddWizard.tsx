import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { quoteDeposit } from '../../../../src/lib/swap';
import { GridOrderBook } from '../components/grid-order-book';
import { AmountField, AssetIcon, AssetPickerField, HelpTip, SubmitHint, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { ProposeToggle } from '../components/propose';
import { loadPool, lookupAsset, type AssetRef, type PoolChoice } from '../lib/data';
import { estimateGridFees, estimateRequiredBtsFee, loadAccountAssetBalances, loadGridAccountState, loadLiveGridOrders, loadPairPrice } from '../lib/grid-chain';
import { GRID_PREVIEW_ACCOUNT, isGridNftPreview, previewGridPositions } from '../lib/grid-preview';
import {
  GRID_MAX_CELLS, GRID_MIN_CELLS, allocateMarkBase, buildGridConfig, buildGridOperations,
  formatGridNftLabel, newGridId, nextGridSeq, planGridFromDeposits, type GridPlan,
} from '../lib/grid-v3';
import { useT } from '../lib/i18n';
import {
  amountInputHint, canonicalFromDisplay, corePercentBalance, displayFromCanonical, exceedsBalance, findPoolForPair, formatDisplayPrice, formatQuotedPrice, priceUnitLabel,
  gridSideCounts, gridSpread, listPoolsForPair, nudgePrice, offsetPercent, percentAmountText,
  presetRangeCanonical, priceToSlider, pricesFromOffsets, rangeFromPreset, reserveCoreFee, sliderToPrice, sliderWindow,
  v2ApplyPercent, v2DepositQuote, v2Insufficient, v2OtherAmount, v2PoolPrice, v2SyncAfterRefresh, v3ApplyPercent,
  v3LinkedDeposit, v3SyncAfterRefresh, type ExactField,
} from '../lib/pool-add';
import { hundredthsToPercent } from '../lib/fees';
import { filterEmptyPools } from '../lib/pool-metrics';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import type { PoolObject } from '../../../../src/lib/swap';

type Protocol = 'v2' | 'v3';
type InputMode = 'price' | 'percent';

const PRESETS = [5, 10, 20, 50] as const;
const QUICK_PAIRS: Array<[string, string]> = [['BTS', 'CNY'], ['BTS', 'USD'], ['BTS', 'BTC']];

export function PoolAddWizard({
  pools, initialA, initialB, initialProtocol, startStep, onClose, onCreateNative,
}: {
  pools: PoolChoice[];
  initialA?: AssetRef | null;
  initialB?: AssetRef | null;
  initialProtocol?: Protocol;
  startStep?: 1 | 2;
  onClose: () => void;
  onCreateNative: () => void;
}) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [step, setStep] = useState<1 | 2>(startStep ?? 1);
  const [assetA, setAssetA] = useState<AssetRef | null>(initialA ?? null);
  const [assetB, setAssetB] = useState<AssetRef | null>(initialB ?? null);
  const [protocol, setProtocol] = useState<Protocol>(initialProtocol ?? 'v2');
  const [rangeMode, setRangeMode] = useState<'full' | 'custom'>(initialProtocol === 'v3' ? 'custom' : 'full');
  const [inverted, setInverted] = useState(false);
  const [inputMode, setInputMode] = useState<InputMode>('price');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [minOff, setMinOff] = useState('-20');
  const [maxOff, setMaxOff] = useState('20');
  const [rangeTouched, setRangeTouched] = useState(false);
  const [currentPrice, setCurrentPrice] = useState('');
  const [gridN, setGridN] = useState('12');
  const [customGrid, setCustomGrid] = useState(false);
  const [amountA, setAmountA] = useState('');
  const [amountB, setAmountB] = useState('');
  const [exactField, setExactField] = useState<ExactField>('A');
  const [linked, setLinked] = useState(true);
  const [balances, setBalances] = useState<Record<string, string>>({});
  const [poolRow, setPoolRow] = useState<Awaited<ReturnType<typeof loadPool>> | null>(null);
  const [plan, setPlan] = useState<GridPlan | null>(null);
  const [planErr, setPlanErr] = useState<string | null>(null);
  const [feeRaw, setFeeRaw] = useState<string | null>(null);
  const [showOrders, setShowOrders] = useState(false);
  const [usedMarks, setUsedMarks] = useState<number[]>([]);
  const [nextSeq, setNextSeq] = useState(1);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedPoolId, setSelectedPoolId] = useState('');
  const [amountHint, setAmountHint] = useState<string | null>(null);
  const [feeReserved, setFeeReserved] = useState(false);
  const [v2FeeRaw, setV2FeeRaw] = useState<string | null>(null);
  const sliderWinRef = useRef<{ min: number; max: number } | null>(null);
  const preview = isGridNftPreview();
  const accountName = preview ? GRID_PREVIEW_ACCOUNT : (s.viewed?.name ?? '');

  const pairPools = useMemo(() => (assetA && assetB ? filterEmptyPools(listPoolsForPair(pools, assetA.id, assetB.id), true) : []), [pools, assetA, assetB]);
  const native = useMemo(() => {
    if (!assetA || !assetB) return null;
    return pairPools.find((p) => p.id === selectedPoolId) ?? findPoolForPair(pairPools, assetA.id, assetB.id);
  }, [pairPools, selectedPoolId, assetA, assetB]);

  useEffect(() => {
    if (!pairPools.length) { setSelectedPoolId(''); return; }
    if (!pairPools.some((p) => p.id === selectedPoolId)) setSelectedPoolId(pairPools[0]!.id);
  }, [pairPools, selectedPoolId]);

  useEffect(() => {
    if (initialA || initialB) return;
    if (preview) {
      setAssetA({ id: '1.3.0', symbol: 'BTS', precision: 5 });
      setAssetB({ id: '1.3.113', symbol: 'CNY', precision: 4 });
      return;
    }
    void Promise.all([lookupAsset('BTS'), lookupAsset('CNY')]).then(([a, b]) => {
      if (a) setAssetA({ id: a.id, symbol: a.symbol, precision: a.precision });
      if (b) setAssetB({ id: b.id, symbol: b.symbol, precision: b.precision });
    }).catch(() => {});
  }, [s.network, initialA, initialB, preview]);

  useEffect(() => {
    if (preview) { setBalances(previewGridPositions().balances); return; }
    if (!s.viewed) { setBalances({}); return; }
    void loadAccountAssetBalances(s.viewed.id).then(setBalances).catch(() => setBalances({}));
  }, [s.viewed?.id, s.network, s.refreshKey, preview]);

  useEffect(() => {
    if (preview) {
      const mock = previewGridPositions();
      setUsedMarks([...mock.orders.map((o) => o.mark), ...mock.positions.flatMap((p) => Array.from({ length: p.gridCount }, (_, i) => p.markerBase + i))]);
      setNextSeq(nextGridSeq(mock.positions.map((p) => p.config), mock.lastSeq));
      setBalances(mock.balances);
      return;
    }
    if (!s.viewed) { setUsedMarks([]); setNextSeq(1); return; }
    void Promise.all([loadGridAccountState(s.viewed.id), loadLiveGridOrders(s.viewed.id)]).then(([state, orders]) => {
      setUsedMarks([...orders.map((o) => o.mark), ...state.configs.flatMap((c) => Array.from({ length: c.grid_n }, (_, i) => c.mark_base + i))]);
      setNextSeq(nextGridSeq(state.configs, state.lastSeq));
    }).catch(() => { setUsedMarks([]); setNextSeq(1); });
  }, [s.viewed?.id, s.network, s.refreshKey, preview]);

  useEffect(() => {
    if (!native || !s.viewed) { setPoolRow(null); return; }
    void loadPool(native.id, s.viewed.id).then(setPoolRow, () => setPoolRow(null));
  }, [native?.id, s.viewed?.id, s.refreshKey]);

  useEffect(() => {
    if (!s.viewed || !poolRow) { setV2FeeRaw(null); return; }
    void estimateRequiredBtsFee([['liquidity_pool_deposit', {
      fee: FEE, account: s.viewed.id, pool: poolRow.pool.id,
      amount_a: { amount: '1', asset_id: poolRow.pool.asset_a },
      amount_b: { amount: '1', asset_id: poolRow.pool.asset_b },
      extensions: [],
    }]]).then(setV2FeeRaw);
  }, [s.viewed?.id, poolRow?.pool.id]);

  useEffect(() => {
    if (!assetA || !assetB) { setCurrentPrice(''); return; }
    if (preview) {
      setCurrentPrice(previewGridPositions().price);
      return;
    }
    void loadPairPrice(assetA, assetB).then((price) => {
      if (price) setCurrentPrice(price);
      else if (poolRow) setCurrentPrice(v2PoolPrice(poolRow.pool, assetA, assetB));
    }).catch(() => {
      if (poolRow && assetA && assetB) setCurrentPrice(v2PoolPrice(poolRow.pool, assetA, assetB));
    });
  }, [assetA?.id, assetB?.id, s.network, s.refreshKey, poolRow, preview]);

  useEffect(() => {
    if (rangeTouched || !currentPrice || protocol !== 'v3') return;
    try {
      const next = rangeFromPreset(currentPrice, 20);
      setMinPrice(next.min);
      setMaxPrice(next.max);
    } catch { /* keep */ }
  }, [currentPrice, protocol, rangeTouched]);

  useEffect(() => {
    if (protocol !== 'v2' || !poolRow || !assetA || !assetB) return;
    try {
      const next = v2SyncAfterRefresh({
        pool: poolRow.pool, userA: assetA, userB: assetB, amountA, amountB, exactField,
      });
      if (exactField === 'A' && next.amountB !== amountB) setAmountB(next.amountB);
      if (exactField === 'B' && next.amountA !== amountA) setAmountA(next.amountA);
      setAmountHint(null);
    } catch (e) {
      setAmountHint((e as Error).message);
    }
  }, [protocol, poolRow, assetA, assetB, s.refreshKey]);

  useEffect(() => {
    if (protocol !== 'v3' || !assetA || !assetB || !minPrice || !maxPrice || !currentPrice) return;
    const exactAmount = exactField === 'A' ? amountA : amountB;
    if (!exactAmount) return;
    try {
      const next = v3SyncAfterRefresh({
        minPrice, maxPrice, currentPrice, gridN: Number(gridN) || 12,
        amountA, amountB, exactField, assetA, assetB, linked,
      });
      if (next.amountA !== amountA) setAmountA(next.amountA);
      if (next.amountB !== amountB) setAmountB(next.amountB);
      setAmountHint(null);
    } catch (e) {
      setAmountHint((e as Error).message);
    }
  }, [protocol, currentPrice, s.refreshKey]);

  const counts = useMemo(() => {
    try {
      if (!minPrice || !maxPrice || !currentPrice) return null;
      return gridSideCounts(minPrice, maxPrice, currentPrice, Number(gridN) || 12);
    } catch { return null; }
  }, [minPrice, maxPrice, currentPrice, gridN]);

  useEffect(() => {
    setPlan(null);
    setFeeRaw(null);
    if (protocol !== 'v3' || !assetA || !assetB || !minPrice || !maxPrice || !currentPrice || (!amountA && !amountB)) {
      setPlanErr(null);
      return;
    }
    try {
      const n = Math.floor(Number(gridN) || 0);
      const markBase = allocateMarkBase(usedMarks, n);
      const next = planGridFromDeposits({
        base: assetA, quote: assetB, minPrice, maxPrice, currentPrice, gridN: n,
        depositA: amountA, depositB: amountB, markBase,
      });
      setPlan(next);
      setPlanErr(null);
      if (s.viewed) {
        const config = buildGridConfig(next, '0'.repeat(32), 0, { seq: nextSeq });
        void estimateGridFees(buildGridOperations(next, s.viewed.id, config)).then(setFeeRaw);
      }
    } catch (e) {
      setPlanErr((e as Error).message);
    }
  }, [protocol, assetA, assetB, minPrice, maxPrice, currentPrice, gridN, amountA, amountB, usedMarks, s.viewed?.id, nextSeq]);

  const balA = assetA ? (balances[assetA.id] ?? (poolRow ? (assetA.id === poolRow.assetA.id ? poolRow.balanceA : poolRow.balanceB) : '0')) : '0';
  const balB = assetB ? (balances[assetB.id] ?? (poolRow ? (assetB.id === poolRow.assetB.id ? poolRow.balanceB : poolRow.balanceA) : '0')) : '0';
  const shortA = !!(assetA && exceedsBalance(amountA, String(balA), assetA.precision));
  const shortB = !!(assetB && exceedsBalance(amountB, String(balB), assetB.precision));
  const v2Short = !!(assetA && assetB && v2Insufficient({ amountA, amountB, balanceA: String(balA), balanceB: String(balB), userA: assetA, userB: assetB }));
  const displayPrice = displayFromCanonical(currentPrice, inverted);
  const displayMin = displayFromCanonical(inverted ? maxPrice : minPrice, inverted);
  const displayMax = displayFromCanonical(inverted ? minPrice : maxPrice, inverted);
  const unit = assetA && assetB ? (inverted ? t(`每 1 ${assetB.symbol} 的 ${assetA.symbol}`, `${assetA.symbol} per ${assetB.symbol}`) : t(`每 1 ${assetA.symbol} 的 ${assetB.symbol}`, `${assetB.symbol} per ${assetA.symbol}`)) : '';
  const spread = minPrice && maxPrice && currentPrice ? gridSpread(minPrice, maxPrice, Number(gridN) || 12, currentPrice) : null;
  const quote = poolRow && assetA && assetB ? v2DepositQuote({
    pool: poolRow.pool, userA: assetA, userB: assetB, amountA, amountB,
    shareSupply: poolRow.shareSupply, maxSupply: poolRow.maxSupply,
  }) : null;

  const pickQuick = (symA: string, symB: string) => {
    void Promise.all([lookupAsset(symA), lookupAsset(symB)]).then(([a, b]) => {
      if (a) setAssetA({ id: a.id, symbol: a.symbol, precision: a.precision });
      if (b) setAssetB({ id: b.id, symbol: b.symbol, precision: b.precision });
    }).catch(() => {});
  };

  const setCanonicalRange = (min: string, max: string) => {
    setRangeTouched(true);
    setMinPrice(min);
    setMaxPrice(max);
  };

  const applyPreset = (pct: number) => {
    if (!currentPrice) return;
    const next = presetRangeCanonical(currentPrice, pct, inverted);
    setCanonicalRange(next.min, next.max);
    setMinOff(String(-pct));
    setMaxOff(String(pct));
  };

  const onDisplayMin = (v: string) => {
    const canonical = canonicalFromDisplay(v, inverted);
    if (inverted) setCanonicalRange(minPrice, canonical);
    else setCanonicalRange(canonical, maxPrice);
  };
  const onDisplayMax = (v: string) => {
    const canonical = canonicalFromDisplay(v, inverted);
    if (inverted) setCanonicalRange(canonical, maxPrice);
    else setCanonicalRange(minPrice, canonical);
  };

  const nudgeDisplay = (which: 'min' | 'max', dir: 1 | -1) => {
    const shown = which === 'min' ? displayMin : displayMax;
    if (!shown) return;
    const nextShown = nudgePrice(shown, dir);
    if (which === 'min') onDisplayMin(nextShown);
    else onDisplayMax(nextShown);
  };

  const onAmountA = (v: string) => {
    setExactField('A');
    setAmountA(v);
    const hint = assetA ? amountInputHint(v, assetA.precision) : null;
    setAmountHint(hint);
    if (hint) return;
    try {
      if (protocol === 'v2' && poolRow && assetA && assetB) {
        setAmountB(v ? v2OtherAmount({ pool: poolRow.pool, userA: assetA, userB: assetB, exactField: 'A', exactAmount: v }) : '');
        return;
      }
      if (protocol === 'v3' && assetA && assetB && minPrice && maxPrice && currentPrice) {
        const next = v3LinkedDeposit({
          minPrice, maxPrice, currentPrice, gridN: Number(gridN) || 12, exactField: 'A', exactAmount: v,
          assetA, assetB, linked,
        });
        if (next.side !== 'inside' || linked) setAmountB(next.amountB);
      }
    } catch (e) {
      setAmountHint((e as Error).message);
    }
  };

  const onAmountB = (v: string) => {
    setExactField('B');
    setAmountB(v);
    const hint = assetB ? amountInputHint(v, assetB.precision) : null;
    setAmountHint(hint);
    if (hint) return;
    try {
      if (protocol === 'v2' && poolRow && assetA && assetB) {
        setAmountA(v ? v2OtherAmount({ pool: poolRow.pool, userA: assetA, userB: assetB, exactField: 'B', exactAmount: v }) : '');
        return;
      }
      if (protocol === 'v3' && assetA && assetB && minPrice && maxPrice && currentPrice) {
        const next = v3LinkedDeposit({
          minPrice, maxPrice, currentPrice, gridN: Number(gridN) || 12, exactField: 'B', exactAmount: v,
          assetA, assetB, linked,
        });
        if (next.side !== 'inside' || linked) setAmountA(next.amountA);
      }
    } catch (e) {
      setAmountHint((e as Error).message);
    }
  };

  const applyPct = (field: ExactField, percent: number) => {
    if (!assetA || !assetB) return;
    const fee = protocol === 'v3' ? feeRaw : v2FeeRaw;
    const nextBalA = corePercentBalance(assetA.id, String(balA), percent, fee);
    const nextBalB = corePercentBalance(assetB.id, String(balB), percent, fee);
    const reserved = (field === 'A' && assetA.id === '1.3.0' && percent === 100) || (field === 'B' && assetB.id === '1.3.0' && percent === 100);
    setFeeReserved(!!reserved && reserveCoreFee(field === 'A' ? String(balA) : String(balB), fee).reserved);
    try {
      if (protocol === 'v2' && poolRow) {
        const next = v2ApplyPercent({
          pool: poolRow.pool, userA: assetA, userB: assetB, field, percent,
          balanceA: nextBalA, balanceB: nextBalB,
        });
        setAmountA(next.amountA); setAmountB(next.amountB); setExactField(next.exactField);
        return;
      }
      if (protocol === 'v3' && minPrice && maxPrice && currentPrice) {
        const next = v3ApplyPercent({
          minPrice, maxPrice, currentPrice, gridN: Number(gridN) || 12, field, percent,
          balanceA: nextBalA, balanceB: nextBalB, assetA, assetB, linked, amountA, amountB,
        });
        setAmountA(next.amountA); setAmountB(next.amountB); setExactField(next.exactField);
      } else {
        const asset = field === 'A' ? assetA : assetB;
        const raw = field === 'A' ? nextBalA : nextBalB;
        const text = percentAmountText(raw, asset.precision, percent);
        if (field === 'A') onAmountA(text); else onAmountB(text);
      }
    } catch (e) {
      setAmountHint((e as Error).message);
    }
  };

  const goStep2 = () => {
    if (!assetA || !assetB) return;
    if (protocol === 'v2') setRangeMode('full');
    else setRangeMode('custom');
    setStep(2);
  };

  const submitV2 = async () => {
    if (!s.viewed || !poolRow || !assetA || !assetB) return;
    setBusy(true); setErr(null);
    try {
      const rawA = parseAmount(amountA, assetA.precision);
      const rawB = parseAmount(amountB, assetB.precision);
      const poolA = assetA.id === poolRow.pool.asset_a ? rawA : rawB;
      const poolB = assetA.id === poolRow.pool.asset_a ? rawB : rawA;
      const q = quoteDeposit(poolRow.pool, poolA, poolB, BigInt(poolRow.shareSupply), BigInt(poolRow.maxSupply));
      await s.sign([['liquidity_pool_deposit', {
        fee: FEE, account: s.viewed.id, pool: poolRow.pool.id,
        amount_a: { amount: q.paidA.toString(), asset_id: poolRow.pool.asset_a },
        amount_b: { amount: q.paidB.toString(), asset_id: poolRow.pool.asset_b },
        extensions: [],
      }]]);
      onClose();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const submitV3 = async () => {
    if (!s.viewed || !plan) return;
    setBusy(true); setErr(null);
    try {
      const id = newGridId();
      const config = buildGridConfig(plan, id, Math.floor(Date.now() / 1000), { seq: nextSeq });
      await s.sign(buildGridOperations(plan, s.viewed.id, config));
      onClose();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const canContinue = !!(assetA && assetB && assetA.id !== assetB.id);
  const lockA = protocol === 'v3' && counts?.side === 'above';
  const lockB = protocol === 'v3' && counts?.side === 'below';

  return (
    <div className="uni-wizard" data-testid={step === 1 ? 'wizard-step1' : protocol === 'v2' ? 'wizard-step2-v2' : 'wizard-step2-v3'}>
      <aside className="uni-steps">
        <button type="button" className="ghost" data-testid="wizard-back" onClick={onClose}>{t('返回仓位', 'Back to positions')}</button>
        <div className={`uni-step ${step === 1 ? 'on' : 'done'}`}>
          <b>1</b>
          <div>
            <div className="row-title">{t('选择交易对与协议', 'Select pair and protocol')}</div>
            <div className="row-sub">{t('资产 A / 资产 B，以及 V2 或 V3', 'Asset A / asset B, then V2 or V3')}</div>
          </div>
        </div>
        <div className={`uni-step ${step === 2 ? 'on' : ''}`}>
          <b>2</b>
          <div>
            <div className="row-title">{t('设置区间与存入金额', 'Set range and deposit')}</div>
            <div className="row-sub">{t('价格区间、余额和快捷比例', 'Price range, balances and percent shortcuts')}</div>
          </div>
        </div>
      </aside>
      <section className="card uni-main stack">
        {step === 1 ? (
          <>
            <h2 className="page-title-row">{t('新建仓位', 'New position')}<HelpTip text={gloss(t, 'poolV3')} /></h2>
            <div className="quick-pairs">
              {QUICK_PAIRS.map(([a, b]) => (
                <button key={`${a}-${b}`} type="button" className="ghost" data-testid={`quick-pair-${a}-${b}`} onClick={() => pickQuick(a, b)}>{a}/{b}</button>
              ))}
            </div>
            <div className="two-col">
              <AssetPickerField label={t('资产 A', 'Asset A')} value={assetA} onChange={setAssetA} testid="wizard-asset-a" exclude={assetB?.id} />
              <AssetPickerField label={t('资产 B', 'Asset B')} value={assetB} onChange={setAssetB} testid="wizard-asset-b" exclude={assetA?.id} />
            </div>
            <div className="protocol-grid">
              <button type="button" className={`protocol-card ${protocol === 'v2' ? 'on' : ''}`} data-testid="protocol-v2" onClick={() => setProtocol('v2')}>
                <div className="row-title">{t('V2 · 全区间', 'V2 · Full range')}</div>
                <p className="muted">{t('BitShares 原生 AMM 流动池，覆盖全部价格。', 'Native BitShares AMM pool covering every price.')}</p>
                {assetA && assetB ? (
                  native && poolRow ? (
                    <div className="small" data-testid="v2-pool-live">
                      {pairPools.length > 1 ? (
                        <label className="amount-field" data-testid="v2-pool-picker">
                          <span className="amount-label">{t('选择流动池', 'Choose pool')}</span>
                          <span className="amount-box">
                            <select data-testid="v2-pool-select" value={native.id} onClick={(e) => e.stopPropagation()} onChange={(e) => { e.stopPropagation(); setSelectedPoolId(e.target.value); }}>
                              {pairPools.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.id} · {formatAmount(p.balanceA ?? '0', p.assetA.precision)} {p.assetA.symbol} / {formatAmount(p.balanceB ?? '0', p.assetB.precision)} {p.assetB.symbol} · {hundredthsToPercent(p.takerFeePercent ?? 0)}%
                                </option>
                              ))}
                            </select>
                          </span>
                        </label>
                      ) : null}
                      <div>{t('池 ID', 'Pool id')} {poolRow.pool.id}</div>
                      <div>{t('储备', 'Reserves')} {formatAmount(poolRow.pool.balance_a, poolRow.assetA.precision)} {poolRow.assetA.symbol} · {formatAmount(poolRow.pool.balance_b, poolRow.assetB.precision)} {poolRow.assetB.symbol}</div>
                      <div title={formatQuotedPrice(v2PoolPrice(poolRow.pool, assetA, assetB), assetA.symbol, assetB.symbol).title}>{t('当前池价', 'Pool price')} {formatQuotedPrice(v2PoolPrice(poolRow.pool, assetA, assetB), assetA.symbol, assetB.symbol).text} · {priceUnitLabel(assetA.symbol, assetB.symbol)}</div>
                      <div>{t('手续费率', 'Fee')} {hundredthsToPercent(poolRow.pool.taker_fee_percent)}%</div>
                    </div>
                  ) : (
                    <div className="banner" data-testid="v2-missing-pool">
                      {t('该交易对还没有原生流动池。可以创建原生池，或改用 V3 网格。', 'This pair has no native pool yet. Create one, or use a V3 grid.')}
                      <div className="actions">
                        <button type="button" className="ghost" onClick={onCreateNative}>{t('创建原生池', 'Create native pool')}</button>
                        <button type="button" className="ghost" onClick={() => setProtocol('v3')}>{t('改用 V3 网格', 'Use V3 grid')}</button>
                      </div>
                    </div>
                  )
                ) : null}
              </button>
              <button type="button" className={`protocol-card ${protocol === 'v3' ? 'on' : ''}`} data-testid="protocol-v3" onClick={() => setProtocol('v3')}>
                <div className="row-title">{t('V3 · 自定义区间', 'V3 · Custom range')}</div>
                <p className="muted">{t('用链上限价单网格模拟集中流动性，支持任意两个链上资产。', 'On-chain limit-order grids simulate concentrated liquidity for any two assets.')}</p>
                {currentPrice && assetA && assetB ? <div className="small" title={formatQuotedPrice(currentPrice, assetA.symbol, assetB.symbol).title}>{t('参考市价', 'Reference market')} {formatQuotedPrice(currentPrice, assetA.symbol, assetB.symbol).text} · {priceUnitLabel(assetA.symbol, assetB.symbol)}</div> : null}
              </button>
            </div>
            <div className="actions">
              <button type="button" className="primary" data-testid="wizard-continue" disabled={!canContinue || (protocol === 'v2' && !native)} onClick={goStep2}>{t('继续', 'Continue')}</button>
            </div>
          </>
        ) : (
          <>
            <div className="uni-summary" data-testid="wizard-summary">
              <div className="pool-pair">
                <span className="icons"><AssetIcon symbol={assetA?.symbol ?? ''} size={28} /><AssetIcon symbol={assetB?.symbol ?? ''} size={28} /></span>
                <div>
                  <div className="row-title">{assetA?.symbol}/{assetB?.symbol}</div>
                  <div className="row-sub">{protocol === 'v2' ? t('V2 全区间', 'V2 full range') : `${t('V3 自定义区间', 'V3 custom range')} · ${formatGridNftLabel(accountName, nextSeq)}`}</div>
                </div>
              </div>
              <div className="uni-summary-price">
                <div className="price-stack" data-testid="wizard-price-stack">
                  <div className="price-stack-row">
                    <span className="muted">{t('参考市价', 'Reference market')}</span>
                    <span data-testid="wizard-live-price" title={displayPrice || undefined}>{assetA && assetB ? (inverted ? formatQuotedPrice(displayPrice, assetB.symbol, assetA.symbol).text : formatQuotedPrice(displayPrice, assetA.symbol, assetB.symbol).text) : '—'}</span>
                  </div>
                  {protocol === 'v2' && poolRow && assetA && assetB ? (
                    <div className="price-stack-row">
                      <span className="muted">{t('当前池价', 'Pool price')}</span>
                      <span data-testid="wizard-pool-price" title={v2PoolPrice(poolRow.pool, inverted ? assetB : assetA, inverted ? assetA : assetB) || undefined}>
                        {formatQuotedPrice(v2PoolPrice(poolRow.pool, inverted ? assetB : assetA, inverted ? assetA : assetB), inverted ? assetB.symbol : assetA.symbol, inverted ? assetA.symbol : assetB.symbol).text}
                      </span>
                    </div>
                  ) : protocol === 'v3' && poolRow && assetA && assetB ? (
                    <div className="price-stack-row">
                      <span className="muted">{t('当前池价', 'Pool price')}</span>
                      <span data-testid="wizard-pool-price" title={v2PoolPrice(poolRow.pool, inverted ? assetB : assetA, inverted ? assetA : assetB) || undefined}>
                        {formatQuotedPrice(v2PoolPrice(poolRow.pool, inverted ? assetB : assetA, inverted ? assetA : assetB), inverted ? assetB.symbol : assetA.symbol, inverted ? assetA.symbol : assetB.symbol).text}
                      </span>
                    </div>
                  ) : null}
                </div>
                <button type="button" className="ghost" data-testid="price-invert" onClick={() => setInverted((v) => !v)}>{t('反转价格', 'Invert price')}</button>
                <button type="button" className="ghost" data-testid="wizard-edit-step1" onClick={() => setStep(1)}>{t('编辑', 'Edit')}</button>
              </div>
            </div>

            {protocol === 'v2' ? (
              <div className="stack" data-testid="v2-deposit-form">
                {poolRow && assetA && assetB ? (
                  <p className="muted" title={v2PoolPrice(poolRow.pool, assetA, assetB) || undefined}>{t('实时储备比例', 'Live reserve ratio')} {formatAmount(userBal(poolRow.pool, assetA.id), assetA.precision)} {assetA.symbol} : {formatAmount(userBal(poolRow.pool, assetB.id), assetB.precision)} {assetB.symbol} · {t('当前池价', 'Pool price')} {formatQuotedPrice(v2PoolPrice(poolRow.pool, assetA, assetB), assetA.symbol, assetB.symbol).text} · {priceUnitLabel(assetA.symbol, assetB.symbol)}</p>
                ) : <div className="banner">{t('该交易对还没有原生流动池。', 'This pair has no native pool yet.')}</div>}
                <DepositCard
                  label={assetA?.symbol ?? 'A'} symbol={assetA?.symbol} value={amountA} onChange={onAmountA}
                  balance={assetA ? formatAmount(String(balA), assetA.precision) : '—'}
                  onPct={(n) => applyPct('A', n)} testid="pool-amount-a" short={shortA}
                />
                <DepositCard
                  label={assetB?.symbol ?? 'B'} symbol={assetB?.symbol} value={amountB} onChange={onAmountB}
                  balance={assetB ? formatAmount(String(balB), assetB.precision) : '—'}
                  onPct={(n) => applyPct('B', n)} testid="pool-amount-b" short={shortB}
                />
                {amountHint ? <div className="banner" data-testid="amount-hint">{amountHint}</div> : null}
                {feeReserved ? <p className="small muted" data-testid="fee-reserved">{t('已预留预估手续费', 'Estimated fee reserved')}</p> : null}
                {v2Short ? <div className="banner bad" data-testid="balance-short">{t('余额不足', 'Insufficient balance')}</div> : null}
                <div className="grid-stats" data-testid="v2-deposit-summary">
                  <div className="grid-stat"><span className="muted">{t('预计获得 LP 份额', 'Estimated LP shares')}</span><b>{quote && poolRow ? `${formatAmount(quote.shares, poolRow.share.precision)} ${poolRow.share.symbol}` : '—'}</b></div>
                  <div className="grid-stat"><span className="muted">{t('占池子比例', 'Pool share')}</span><b>{quote ? `${quote.poolSharePct}%` : '—'}</b></div>
                  <div className="grid-stat"><span className="muted">{t('实时池价', 'Live pool price')}</span><b title={poolRow && assetA && assetB ? v2PoolPrice(poolRow.pool, assetA, assetB) || undefined : undefined}>{poolRow && assetA && assetB ? `${formatDisplayPrice(v2PoolPrice(poolRow.pool, assetA, assetB)) || '—'} ${priceUnitLabel(assetA.symbol, assetB.symbol)}` : '—'}</b></div>
                </div>
                {err ? <div className="banner bad">{err}</div> : null}
                <ProposeToggle />
                <div className="actions">
                  <button type="button" className="primary" data-testid="wizard-v2-submit" disabled={!s.canSign || busy || !poolRow || v2Short || !amountA || !amountB} onClick={() => void submitV2()}>{submitText}</button>
                </div>
                <SubmitHint hint={!s.canSign ? s.signHint : v2Short ? t('余额不足', 'Insufficient balance') : null} />
              </div>
            ) : (
              <div className="stack" data-testid="v3-range-form">
                <div className="pct-row">
                  <button type="button" className={`ghost ${rangeMode === 'full' ? 'on' : ''}`} data-testid="range-mode-full" onClick={() => {
                    if (!native) { setErr(t('该交易对没有 V2 全区间池，请继续使用自定义区间或先创建原生池。', 'This pair has no V2 full-range pool. Keep the custom range, or create a native pool first.')); return; }
                    setProtocol('v2'); setRangeMode('full'); setErr(null);
                  }}>{t('全区间', 'Full range')}</button>
                  <button type="button" className={`ghost ${rangeMode === 'custom' ? 'on' : ''}`} data-testid="range-mode-custom" onClick={() => { setProtocol('v3'); setRangeMode('custom'); }}>{t('自定义区间', 'Custom range')}</button>
                </div>
                <div className="pct-row" data-testid="range-presets">
                  {PRESETS.map((n) => <button key={n} type="button" className="ghost" data-testid={`preset-${n}`} onClick={() => applyPreset(n)}>±{n}%</button>)}
                  <button type="button" className={`ghost ${inputMode === 'price' ? 'on' : ''}`} data-testid="input-mode-price" onClick={() => setInputMode('price')}>{t('按价格输入', 'Enter prices')}</button>
                  <button type="button" className={`ghost ${inputMode === 'percent' ? 'on' : ''}`} data-testid="input-mode-percent" onClick={() => setInputMode('percent')}>{t('按百分比偏移', 'Enter offsets')}</button>
                </div>
                <RangeChart current={currentPrice} min={minPrice} max={maxPrice} gridN={Number(gridN) || 12} winRef={sliderWinRef} onMin={(p) => setCanonicalRange(p, maxPrice)} onMax={(p) => setCanonicalRange(minPrice, p)} />
                {inputMode === 'percent' ? (
                  <div className="two-col">
                    <AmountField label={t('最低价偏移（%）', 'Min offset (%)')} value={minOff} onChange={(v) => {
                      setMinOff(v);
                      try { const next = pricesFromOffsets(currentPrice, Number(v), Number(maxOff)); setCanonicalRange(next.min, next.max); } catch { /* keep */ }
                    }} testid="grid-min-off" />
                    <AmountField label={t('最高价偏移（%）', 'Max offset (%)')} value={maxOff} onChange={(v) => {
                      setMaxOff(v);
                      try { const next = pricesFromOffsets(currentPrice, Number(minOff), Number(v)); setCanonicalRange(next.min, next.max); } catch { /* keep */ }
                    }} testid="grid-max-off" />
                  </div>
                ) : (
                  <div className="two-col">
                    <PriceCard title={t('最低价', 'Min price')} value={displayMin} unit={unit} offset={offsetPercent(inverted ? maxPrice : minPrice, currentPrice)} onChange={onDisplayMin} onNudge={(d) => nudgeDisplay('min', d)} testid="grid-min" />
                    <PriceCard title={t('最高价', 'Max price')} value={displayMax} unit={unit} offset={offsetPercent(inverted ? minPrice : maxPrice, currentPrice)} onChange={onDisplayMax} onNudge={(d) => nudgeDisplay('max', d)} testid="grid-max" />
                  </div>
                )}
                <div className="pct-row" data-testid="grid-density">
                  {([['6', t('6 格（宽间距）', '6 cells (wide)')], ['12', t('12 格（均衡）', '12 cells (balanced)')], ['20', t('20 格（密集）', '20 cells (dense)')]] as Array<[string, string]>).map(([n, label]) => (
                    <button key={n} type="button" className={`ghost ${gridN === n && !customGrid ? 'on' : ''}`} data-testid={`grid-n-${n}`} onClick={() => { setGridN(n); setCustomGrid(false); }}>{label}</button>
                  ))}
                  <button type="button" className={`ghost ${customGrid ? 'on' : ''}`} data-testid="grid-n-custom" onClick={() => setCustomGrid(true)}>{t('自定义格数', 'Custom cells')}</button>
                </div>
                {customGrid ? <AmountField label={t(`格数（${GRID_MIN_CELLS}–${GRID_MAX_CELLS}）`, `Grid cells (${GRID_MIN_CELLS}–${GRID_MAX_CELLS})`)} value={gridN} onChange={setGridN} testid="grid-n" /> : null}
                {spread ? <p className="small muted" data-testid="grid-spread">{t('每格价差', 'Spread per cell')} {spread.percent}% · {spread.bps} bps</p> : null}

                {counts?.side === 'below' ? <div className="banner" data-testid="range-below">{t('当前价格低于区间下限，仅需存入资产 A', 'Current price is below the range. Only asset A is required.')}</div> : null}
                {counts?.side === 'above' ? <div className="banner" data-testid="range-above">{t('当前价格高于区间上限，仅需存入资产 B', 'Current price is above the range. Only asset B is required.')}</div> : null}
                {counts?.side === 'inside' ? (
                  <label className="check-line">
                    <input type="checkbox" checked={linked} data-testid="v3-linked" onChange={(e) => setLinked(e.target.checked)} />
                    {t('按区间自动配比', 'Auto-match amounts to the range')}
                  </label>
                ) : null}

                {!lockA ? (
                  <DepositCard
                    label={assetA?.symbol ?? 'A'} symbol={assetA?.symbol} value={amountA} onChange={onAmountA}
                    balance={assetA ? formatAmount(String(balA), assetA.precision) : '—'}
                    onPct={(n) => applyPct('A', n)} testid="grid-amount-a" short={shortA}
                  />
                ) : null}
                {!lockB ? (
                  <DepositCard
                    label={assetB?.symbol ?? 'B'} symbol={assetB?.symbol} value={amountB} onChange={onAmountB}
                    balance={assetB ? formatAmount(String(balB), assetB.precision) : '—'}
                    onPct={(n) => applyPct('B', n)} testid="grid-amount-b" short={shortB}
                  />
                ) : null}
                {amountHint ? <div className="banner" data-testid="amount-hint">{amountHint}</div> : null}
                {feeReserved ? <p className="small muted" data-testid="fee-reserved">{t('已预留预估手续费', 'Estimated fee reserved')}</p> : null}
                {shortA || shortB ? <div className="banner bad" data-testid="balance-short">{t('余额不足', 'Insufficient balance')}</div> : null}

                {planErr ? <div className="banner bad">{planErr}</div> : null}
                {plan ? (
                  <>
                    <button type="button" className="ghost" data-testid="grid-preview-toggle" onClick={() => setShowOrders((v) => !v)}>
                      {showOrders ? t('收起网格挂单明细', 'Hide grid orders') : t(`查看 ${plan.cells.filter((c) => c.side !== 'empty').length} 笔网格挂单明细`, `View ${plan.cells.filter((c) => c.side !== 'empty').length} grid orders`)}
                    </button>
                    {showOrders ? (
                      <div className="pool-table-wrap">
                        <GridOrderBook
                          plan={plan}
                          currentPrice={currentPrice}
                          inverted={inverted}
                          unit={inverted ? (assetA?.symbol ?? '') : (assetB?.symbol ?? '')}
                          t={t}
                        />
                      </div>
                    ) : null}
                    <p className="small muted">{t('预估手续费', 'Estimated fee')} {feeRaw ? `${formatAmount(feeRaw, 5)} BTS` : t('计算中', 'Calculating')}</p>
                  </>
                ) : null}
                {err ? <div className="banner bad">{err}</div> : null}
                <ProposeToggle />
                <div className="actions">
                  <button type="button" className="primary" data-testid="grid-submit" disabled={!s.canSign || busy || !plan || shortA || shortB} onClick={() => void submitV3()}>{submitText}</button>
                </div>
                <SubmitHint hint={!s.canSign ? s.signHint : !plan ? t('请先填好区间、格数和投入资金。', 'Set the range, cell count and deposit first.') : null} />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function userBal(pool: PoolObject, assetId: string): string {
  return assetId === pool.asset_a ? String(pool.balance_a) : String(pool.balance_b);
}

function DepositCard({ label, symbol, value, onChange, balance, onPct, testid, short }: {
  label: string; symbol?: string; value: string; onChange: (v: string) => void; balance: string;
  onPct: (n: number) => void; testid: string; short: boolean;
}) {
  const t = useT();
  return (
    <div className={`deposit-card ${short ? 'short' : ''}`}>
      <div className="deposit-head">
        <span>{label}</span>
        <span className="muted" data-testid={`${testid}-balance`}>{t('余额', 'Balance')} {balance} {symbol ?? ''}</span>
      </div>
      <AmountField label="" value={value} onChange={onChange} unit={symbol} icon={symbol} testid={testid} />
      <div className="pct-row">
        {[25, 50, 75, 100].map((n) => (
          <button key={n} type="button" className="ghost" data-testid={`${testid}-pct-${n}`} onClick={() => onPct(n)}>{n === 100 ? t('全部', 'Max') : `${n}%`}</button>
        ))}
      </div>
    </div>
  );
}

function PriceCard({ title, value, unit, offset, onChange, onNudge, testid }: {
  title: string; value: string; unit: string; offset: string; onChange: (v: string) => void; onNudge: (d: 1 | -1) => void; testid: string;
}) {
  const [draft, setDraft] = useState(value ? formatDisplayPrice(value) : value);
  const [focused, setFocused] = useState(false);
  const incomplete = draft === '' || draft === '.' || /^-?\d*\.$/.test(draft) || !(Number(draft) > 0);
  useEffect(() => {
    if (focused) return;
    if (!incomplete) setDraft(value ? formatDisplayPrice(value) : value);
    else if (!draft) setDraft(value ? formatDisplayPrice(value) : value);
  }, [value, focused]);
  return (
    <div className="price-card">
      <div className="deposit-head"><span>{title}</span><span className="muted">{offset || '—'}</span></div>
      <div className="price-nudge">
        <button type="button" className="ghost" data-testid={`${testid}-minus`} onClick={() => onNudge(-1)}>−</button>
        <input data-testid={testid} title={value || undefined} value={draft} onFocus={(e) => {
          setFocused(true);
          setDraft(value);
          e.currentTarget.select();
        }} onBlur={() => {
          setFocused(false);
          if (Number(draft) > 0) setDraft(formatDisplayPrice(draft));
        }} onChange={(e) => {
          const next = e.target.value.trim();
          setDraft(next);
          if (Number(next) > 0) onChange(next);
        }} inputMode="decimal" />
        <button type="button" className="ghost" data-testid={`${testid}-plus`} onClick={() => onNudge(1)}>+</button>
      </div>
      <div className="small muted">{unit}</div>
    </div>
  );
}

function RangeChart({ current, min, max, gridN, winRef, onMin, onMax }: {
  current: string; min: string; max: string; gridN: number; winRef: React.MutableRefObject<{ min: number; max: number } | null>; onMin: (p: string) => void; onMax: (p: string) => void;
}) {
  const win = sliderWindow(current || '1', min, max, winRef.current);
  winRef.current = win;
  const left = priceToSlider(min || current, current || '1', min, max, win);
  const right = priceToSlider(max || current, current || '1', min, max, win);
  const now = priceToSlider(current || '1', current || '1', min, max, win);
  const ticks = Array.from({ length: Math.max(2, Math.min(gridN, 20)) }, (_, i) => left + ((right - left) * i) / Math.max(1, gridN - 1));
  return (
    <div className="range-chart" data-testid="range-chart">
      <svg viewBox="0 0 100 36" preserveAspectRatio="none" className="range-svg">
        <rect className="range-track" x="0" y="14" width="100" height="8" rx="4" />
        <rect className="range-fill-band" x={Math.min(left, right)} y="14" width={Math.max(1, Math.abs(right - left))} height="8" rx="4" />
        {ticks.map((x, i) => <line className="range-tick" key={i} x1={x} x2={x} y1="12" y2="24" strokeWidth="0.4" />)}
        <line className="range-now" x1={now} x2={now} y1="4" y2="32" strokeWidth="0.8" />
      </svg>
      <input className="range-handle" type="range" min={0} max={100} step={0.2} value={left} data-testid="range-slider-min" onChange={(e) => onMin(sliderToPrice(Number(e.target.value), current || '1', min, max, win))} />
      <input className="range-handle max" type="range" min={0} max={100} step={0.2} value={right} data-testid="range-slider-max" onChange={(e) => onMax(sliderToPrice(Number(e.target.value), current || '1', min, max, win))} />
    </div>
  );
}
