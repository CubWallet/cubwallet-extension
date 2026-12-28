import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, plainAmount } from '../../../../src/lib/amount';
import { GridOrderBook } from '../components/grid-order-book';
import { AmountField, AssetPickerField, CapsuleTabs, EmptyState, HelpTip, SubmitHint, confirmAction, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { ProposeToggle } from '../components/propose';
import { lookupAsset, type AssetRef } from '../lib/data';
import { estimateGridFees, loadAccountAssetBalances, loadGridAccountState, loadLiveGridOrders, loadPairPrice } from '../lib/grid-chain';
import { gridNftDataUri } from '../lib/grid-nft';
import { GRID_PREVIEW_ACCOUNT, isGridNftPreview, previewGridPositions } from '../lib/grid-preview';
import {
  GRID_MAX_CELLS, GRID_MIN_CELLS, allocateMarkBase, averageSpreadBps, buildGridConfig, buildGridOperations,
  computeGridEarnings, decreaseGridOperations, deleteGridOperations, formatGridNftLabel, gridPairFiatValue, gridRangeDepositSides, groupOrdersByGrid,
  inPriceRange, increaseGridOperations, lockedAfterPlan, lockedFromOrders, newGridId, nextGridSeq,
  normalizeGridConfig, planGridFromDeposits, planRemainingGrid, previewDecrease, rangeRatio,
  scaledPriceText, type GridConfig, type GridPlan, type GridPosition, type LiveGridOrder,
} from '../lib/grid-v3';
import { useT } from '../lib/i18n';
import { corePercentBalance, formatDisplayPrice, reserveCoreFee } from '../lib/pool-add';
import { useSession } from '../lib/session';
import { formatMoney, loadFiatPrices } from '../lib/valuation';

type DetailTab = 'earn' | 'increase' | 'decrease';

export function PoolGridPanel({ hideCreate, hideEmpty, onCount }: { hideCreate?: boolean; hideEmpty?: boolean; onCount?: (count: number) => void } = {}) {
  const t = useT();
  const s = useSession();
  const preview = isGridNftPreview();
  const creating = s.route.mode === 'custom-create';
  const detailId = /^[0-9a-f]{32}$/.test(s.route.pool) ? s.route.pool : '';
  const [configs, setConfigs] = useState<GridConfig[]>([]);
  const [lastSeq, setLastSeq] = useState(0);
  const [orders, setOrders] = useState<LiveGridOrder[]>([]);
  const [symbols, setSymbols] = useState<Record<string, AssetRef>>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [balances, setBalances] = useState<Record<string, string>>({});
  const [fiat, setFiat] = useState<Record<string, number | null>>({});
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (preview) {
      const mock = previewGridPositions();
      setConfigs(mock.positions.map((p) => p.config));
      setLastSeq(mock.lastSeq);
      setOrders(mock.orders);
      setBalances(mock.balances);
      setPrices({ '1.3.0/1.3.113': mock.price });
      setSymbols({
        '1.3.0': { id: '1.3.0', symbol: 'BTS', precision: 5 },
        '1.3.113': { id: '1.3.113', symbol: 'CNY', precision: 4 },
      });
      return;
    }
    if (!s.viewed) { setConfigs([]); setLastSeq(0); setOrders([]); setBalances({}); return; }
    void Promise.all([loadGridAccountState(s.viewed.id), loadLiveGridOrders(s.viewed.id), loadAccountAssetBalances(s.viewed.id)]).then(([state, o, b]) => {
      setConfigs(state.configs);
      setLastSeq(state.lastSeq);
      setOrders(o);
      setBalances(b);
    }).catch(() => { setConfigs([]); setLastSeq(0); setOrders([]); setBalances({}); });
  }, [s.viewed?.id, s.network, s.refreshKey, preview]);

  useEffect(() => {
    if (preview) return;
    const ids = [...new Set([
      ...configs.flatMap((c) => [c.base, c.quote]),
      ...orders.flatMap((o) => [o.sellAsset, o.receiveAsset]),
    ])];
    if (!ids.length) return;
    void Promise.all(ids.map((id) => lookupAsset(id))).then((rows) => {
      const next: Record<string, AssetRef> = {};
      for (const row of rows) if (row) next[row.id] = { id: row.id, symbol: row.symbol, precision: row.precision };
      setSymbols(next);
    }).catch(() => {});
  }, [configs, orders, preview]);

  const groups = useMemo(() => groupOrdersByGrid(orders, configs), [orders, configs]);
  const positions = useMemo(() => {
    const sorted = [...configs].sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)) || (a.created - b.created) || a.id.localeCompare(b.id));
    return sorted.map((config, i) => {
      const group = groups.find((g) => g.config?.id === config.id);
      const locked = lockedFromOrders(group?.orders ?? [], config.base, config.quote);
      return normalizeGridConfig(config, { amountA: locked.amountA, amountB: locked.amountB, seq: config.seq ?? i + 1 });
    });
  }, [configs, groups]);

  useEffect(() => {
    if (preview) return;
    const pairs = [...new Set(positions.map((p) => `${p.pair.assetA}/${p.pair.assetB}`))];
    void Promise.all(pairs.map(async (key) => {
      const [a, b] = key.split('/');
      const base = symbols[a!] ?? await lookupAsset(a!);
      const quote = symbols[b!] ?? await lookupAsset(b!);
      if (!base || !quote) return [key, ''] as const;
      const price = await loadPairPrice(base, quote);
      return [key, price ?? ''] as const;
    })).then((rows) => {
      setPrices((cur) => ({ ...cur, ...Object.fromEntries(rows.filter((r) => r[1])) }));
    }).catch(() => {});
  }, [positions, symbols, preview, s.network, s.refreshKey]);

  useEffect(() => {
    const rows = Object.values(symbols).map((a) => ({ ...a, amount: String(10 ** a.precision) }));
    if (!rows.length) return;
    void loadFiatPrices(rows, s.currency).then((priced) => {
      const next: Record<string, number | null> = {};
      for (const row of priced.rows) next[row.id] = row.units > 0 && row.fiat != null ? row.fiat / row.units : row.fiat;
      setFiat(next);
    }).catch(() => setFiat({}));
  }, [symbols, s.currency, s.network]);

  React.useEffect(() => { onCount?.(positions.length); }, [positions.length, onCount]);

  const openList = () => s.go('pools', { mode: 'custom', pool: '' });
  const openCreate = () => s.go('pools', { mode: 'custom-create', pool: '' });
  const openDetail = (id: string) => s.go('pools', { mode: 'custom', pool: id });
  const accountName = preview ? GRID_PREVIEW_ACCOUNT : (s.viewed?.name ?? '');

  if (creating) {
    return <CreatePositionForm usedMarks={[...orders.map((o) => o.mark), ...configs.flatMap((c) => Array.from({ length: c.grid_n }, (_, i) => c.mark_base + i))]} nextSeq={nextGridSeq(configs, lastSeq)} accountName={accountName} balances={balances} onBack={openList} preview={preview} />;
  }

  const selected = positions.find((p) => p.id === detailId) ?? null;
  if (detailId && selected) {
    const group = groups.find((g) => g.config?.id === selected.id);
    return (
      <PositionDetail
        position={selected}
        orders={group?.orders ?? []}
        symbols={symbols}
        price={prices[`${selected.pair.assetA}/${selected.pair.assetB}`] ?? ''}
        balances={balances}
        fiat={fiat}
        accountName={accountName}
        onBack={openList}
        preview={preview}
        err={err}
        setErr={setErr}
      />
    );
  }

  return (
    <div className="stack" data-testid="pool-grid">
      <section className="card stack">
        <div className="page-head">
          <div>
            <h3 className="page-title-row">{t('自定义区间 · 仓位 NFT', 'Custom range · Position NFTs')}<HelpTip text={gloss(t, 'poolV3')} /></h3>
            <p className="muted">{t('1 个仓位 NFT 对应 1 个网格策略。底层用限价单网格模拟 Uniswap V3 自定义区间，仓位元数据写在链上 custom 记录里。', 'One position NFT is one grid strategy. Limit orders simulate a Uniswap V3 custom range, and position metadata is stored in an on-chain custom record.')}</p>
          </div>
          {hideCreate ? null : <button type="button" className="primary" data-testid="grid-nft-create" onClick={openCreate}>{t('新建仓位 NFT', 'New position NFT')}</button>}
        </div>
        <p className="pool-note">{t('现价下方挂买单，上方挂卖单。一格成交后，链上自动止盈会挂出反向单。价格跑出区间时，仓位会变成单边资产。', 'Bids sit below the current price and asks sit above it. After a cell fills, the chain places the reverse order. If price leaves the range, the position becomes one-sided.')}</p>
      </section>
      {positions.length === 0 ? (hideEmpty ? null : <section className="card"><EmptyState text={t('当前账户还没有自定义区间仓位。', 'This account has no custom-range positions yet.')} action={hideCreate ? undefined : t('新建仓位 NFT', 'New position NFT')} onAction={hideCreate ? undefined : openCreate} testid="grid-empty" /></section>) : (
        <div className="nft-grid" data-testid="grid-nft-list">
          {positions.map((position) => {
            const group = groups.find((g) => g.config?.id === position.id);
            const live = group?.orders ?? [];
            const locked = lockedFromOrders(live, position.pair.assetA, position.pair.assetB);
            const base = symbols[position.pair.assetA];
            const quote = symbols[position.pair.assetB];
            const price = prices[`${position.pair.assetA}/${position.pair.assetB}`] ?? '';
            const inRange = price ? inPriceRange(price, position.config.min_price, position.config.max_price) : false;
            const value = fiatValue(locked.amountA, base, locked.amountB, quote, fiat, price);
            let excess = '';
            try {
              if (price && base && quote) {
                const earn = computeGridEarnings({
                  lockedA: locked.amountA, lockedB: locked.amountB,
                  depositedA: position.depositedA, depositedB: position.depositedB,
                  withdrawnA: position.withdrawnA, withdrawnB: position.withdrawnB,
                  currentPrice: price, precisionA: base.precision, precisionB: quote.precision,
                });
                excess = `${earn.excessQuote >= 0 ? '+' : ''}${earn.excessQuote.toFixed(2)} ${quote.symbol}`;
              }
            } catch { /* price missing */ }
            return (
              <button key={position.id} type="button" className="nft-card" data-testid="grid-nft-card" onClick={() => openDetail(position.id)}>
                <img className="nft-art" alt="" src={gridNftDataUri({
                  seq: position.seq, shortId: position.shortId, accountName, instanceId: position.id,
                  pair: `${base?.symbol ?? position.pair.assetA}/${quote?.symbol ?? position.pair.assetB}`,
                  minPrice: position.minPrice, maxPrice: position.maxPrice, currentPrice: price,
                  assetAId: position.pair.assetA, assetBId: position.pair.assetB,
                  gridCount: position.gridCount, spreadBps: position.spreadBps, inRange,
                })} />
                <div className="nft-meta">
                  <div className="row-title" data-testid="grid-nft-seq">{base?.symbol ?? position.pair.assetA}/{quote?.symbol ?? position.pair.assetB} · {formatGridNftLabel(accountName, position.seq)}</div>
                  <div className="row-sub">{t('总估值', 'Value')} {formatMoney(value, s.currency)}</div>
                  <div className="row-sub">{t('锁定', 'Locked')} {formatAmount(locked.amountA, base?.precision ?? 5)} {base?.symbol ?? ''} · {formatAmount(locked.amountB, quote?.precision ?? 4)} {quote?.symbol ?? ''}</div>
                  <div className="row-sub">{t('相对持仓超额收益', 'Excess vs HODL')} {excess || '—'}</div>
                  <div className="row-sub">{t(`活跃挂单 ${live.length}`, `${live.length} open orders`)}</div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CreatePositionForm({ usedMarks, nextSeq, accountName, balances, onBack, preview }: {
  usedMarks: number[]; nextSeq: number; accountName: string; balances: Record<string, string>; onBack: () => void; preview: boolean;
}) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [base, setBase] = useState<AssetRef | null>(null);
  const [quote, setQuote] = useState<AssetRef | null>(null);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [currentPrice, setCurrentPrice] = useState('');
  const [gridN, setGridN] = useState('8');
  const [amountA, setAmountA] = useState('');
  const [amountB, setAmountB] = useState('');
  const [plan, setPlan] = useState<GridPlan | null>(null);
  const [planErr, setPlanErr] = useState<string | null>(null);
  const [feeRaw, setFeeRaw] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (preview) {
      setBase({ id: '1.3.0', symbol: 'BTS', precision: 5 });
      setQuote({ id: '1.3.113', symbol: 'CNY', precision: 4 });
      return;
    }
    void Promise.all([lookupAsset('BTS'), lookupAsset('CNY')]).then(([a, b]) => {
      if (a) setBase({ id: a.id, symbol: a.symbol, precision: a.precision });
      if (b) setQuote({ id: b.id, symbol: b.symbol, precision: b.precision });
    }).catch(() => {});
  }, [s.network, preview]);

  useEffect(() => {
    if (!base || !quote) return;
    setCurrentPrice('');
    if (preview) {
      const price = previewGridPositions().price;
      setCurrentPrice(price);
      const n = Number(price);
      if (n > 0) {
        setMinPrice(trim(n * 0.8));
        setMaxPrice(trim(n * 1.2));
      }
      return;
    }
    void loadPairPrice(base, quote).then((price) => {
      if (!price) return;
      setCurrentPrice(price);
      const n = Number(price);
      if (n > 0) {
        setMinPrice(trim(n * 0.8));
        setMaxPrice(trim(n * 1.2));
      }
    }).catch(() => {});
  }, [base?.id, quote?.id, s.network, preview]);

  useEffect(() => {
    setPlan(null);
    setFeeRaw(null);
    if (!base || !quote || !minPrice || !maxPrice || !currentPrice || (!amountA && !amountB)) { setPlanErr(null); return; }
    try {
      const markBase = allocateMarkBase(usedMarks, Math.floor(Number(gridN) || 0));
      const next = planGridFromDeposits({ base, quote, minPrice, maxPrice, currentPrice, gridN: Number(gridN), depositA: amountA, depositB: amountB, markBase });
      setPlan(next);
      setPlanErr(null);
      if (s.viewed) {
        const config = buildGridConfig(next, '0'.repeat(32), 0, { seq: nextSeq });
        void estimateGridFees(buildGridOperations(next, s.viewed.id, config)).then(setFeeRaw);
      }
    } catch (e) {
      setPlanErr((e as Error).message);
    }
  }, [base, quote, minPrice, maxPrice, currentPrice, gridN, amountA, amountB, usedMarks, s.viewed?.id, nextSeq]);

  const submit = async () => {
    if (!s.viewed || !plan) return;
    setBusy(true); setErr(null);
    try {
      const id = newGridId();
      const config = buildGridConfig(plan, id, Math.floor(Date.now() / 1000), { seq: nextSeq });
      await s.sign(buildGridOperations(plan, s.viewed.id, config));
      onBack();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="stack" data-testid="grid-nft-create-form">
      <section className="card stack">
        <div className="page-head">
          <h3 className="page-title-row">{t('新建仓位 NFT', 'New position NFT')}<HelpTip text={gloss(t, 'poolV3')} /></h3>
          <button type="button" className="ghost" onClick={onBack}>{t('返回列表', 'Back to list')}</button>
        </div>
        <div className="two-col">
          <AssetPickerField label={t('资产 A', 'Asset A')} value={base} onChange={setBase} testid="grid-base" exclude={quote?.id} />
          <AssetPickerField label={t('资产 B', 'Asset B')} value={quote} onChange={setQuote} testid="grid-quote" exclude={base?.id} />
        </div>
        <p className="muted" data-testid="grid-current-price" title={currentPrice || undefined}>{base && quote ? t(`当前价格：1 ${base.symbol} = ${currentPrice ? formatDisplayPrice(currentPrice) : '—'} ${quote.symbol}`, `Current price: 1 ${base.symbol} = ${currentPrice ? formatDisplayPrice(currentPrice) : '—'} ${quote.symbol}`) : t('请选择交易对', 'Choose a pair')}</p>
        <p className="nft-seq" data-testid="grid-nft-preview-seq">{t('仓位编号', 'Position id')} {formatGridNftLabel(accountName, nextSeq)}</p>
        <div className="two-col">
          <AmountField label={t('最低价', 'Min price')} value={minPrice} onChange={setMinPrice} testid="grid-min" />
          <AmountField label={t('最高价', 'Max price')} value={maxPrice} onChange={setMaxPrice} testid="grid-max" />
        </div>
        <AmountField label={t(`格数（${GRID_MIN_CELLS}–${GRID_MAX_CELLS}）`, `Grid cells (${GRID_MIN_CELLS}–${GRID_MAX_CELLS})`)} value={gridN} onChange={setGridN} testid="grid-n" />
        <div className="two-col">
          <AmountField label={t('投入资产 A', 'Deposit asset A')} value={amountA} onChange={setAmountA} unit={base?.symbol} icon={base?.symbol} testid="grid-amount-a" />
          <AmountField label={t('投入资产 B', 'Deposit asset B')} value={amountB} onChange={setAmountB} unit={quote?.symbol} icon={quote?.symbol} testid="grid-amount-b" />
        </div>
        <p className="small muted">{t(`可用 ${base ? formatAmount(balances[base.id] ?? 0, base.precision) : '—'} ${base?.symbol ?? ''} · ${quote ? formatAmount(balances[quote.id] ?? 0, quote.precision) : '—'} ${quote?.symbol ?? ''}`, `Available ${base ? formatAmount(balances[base.id] ?? 0, base.precision) : '—'} ${base?.symbol ?? ''} · ${quote ? formatAmount(balances[quote.id] ?? 0, quote.precision) : '—'} ${quote?.symbol ?? ''}`)}</p>
        {planErr ? <div className="banner bad">{planErr}</div> : null}
        {plan ? (
          <>
            <div className="nft-detail-hero" data-testid="grid-nft-create-preview">
              <img className="nft-art" alt="" src={gridNftDataUri({
                seq: nextSeq, shortId: 'preview', accountName, instanceId: `preview-${nextSeq}`,
                pair: `${plan.base.symbol}/${plan.quote.symbol}`,
                minPrice: plan.minPrice, maxPrice: plan.maxPrice, currentPrice,
                assetAId: plan.base.id, assetBId: plan.quote.id,
                gridCount: plan.gridN, spreadBps: averageSpreadBps(plan),
                inRange: (() => {
                  const current = Number(currentPrice);
                  const lo = Number(plan.minPrice);
                  const hi = Number(plan.maxPrice);
                  return Number.isFinite(current) && Number.isFinite(lo) && Number.isFinite(hi) ? current >= lo && current <= hi : true;
                })(),
              })} />
              <div className="stack">
                <div className="row-title">{formatGridNftLabel(accountName, nextSeq)}</div>
                <p className="muted" title={`${plan.minPrice} – ${plan.maxPrice}`}>{plan.base.symbol}/{plan.quote.symbol} · {formatDisplayPrice(plan.minPrice)} – {formatDisplayPrice(plan.maxPrice)}</p>
              </div>
            </div>
            <div className="grid-stats" data-testid="grid-preview-stats">
              <div className="grid-stat"><span className="muted">{t('需要', 'Need')} {plan.base.symbol}</span><b>{formatAmount(plan.needBase, plan.base.precision)}</b></div>
              <div className="grid-stat"><span className="muted">{t('需要', 'Need')} {plan.quote.symbol}</span><b>{formatAmount(plan.needQuote, plan.quote.precision)}</b></div>
              <div className="grid-stat"><span className="muted">{t('预估手续费', 'Estimated fee')}</span><b>{feeRaw ? `${formatAmount(feeRaw, 5)} BTS` : t('计算中', 'Calculating')}</b></div>
            </div>
            <div className="pool-table-wrap">
              <GridOrderBook
                plan={plan}
                currentPrice={currentPrice}
                inverted={false}
                unit={quote?.symbol ?? ''}
                t={t}
              />
            </div>
          </>
        ) : null}
        {err ? <div className="banner bad">{err}</div> : null}
        <ProposeToggle />
        <div className="actions">
          <button type="button" className="primary" data-testid="grid-submit" disabled={!s.canSign || busy || !plan || preview} onClick={() => void submit()}>{submitText}</button>
        </div>
        <SubmitHint hint={preview ? t('预览模式不会广播交易。', 'Preview mode does not broadcast transactions.') : !s.canSign ? s.signHint : !plan ? t('请先填好区间、格数和投入资金。', 'Set the range, cell count and deposit first.') : null} />
      </section>
    </div>
  );
}

function PositionDetail({ position, orders, symbols, price, balances, fiat, accountName, onBack, preview, err, setErr }: {
  position: GridPosition; orders: LiveGridOrder[]; symbols: Record<string, AssetRef>; price: string;
  balances: Record<string, string>; fiat: Record<string, number | null>; accountName: string; onBack: () => void; preview: boolean;
  err: string | null; setErr: (v: string | null) => void;
}) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [tab, setTab] = useState<DetailTab>('earn');
  const jump = (next: DetailTab) => {
    setTab(next);
    document.getElementById(`grid-section-${next}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [addA, setAddA] = useState('');
  const [addB, setAddB] = useState('');
  const [pct, setPct] = useState('50');
  const [showOrders, setShowOrders] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feeRaw, setFeeRaw] = useState<string | null>(null);
  const [feeReserved, setFeeReserved] = useState(false);
  const base = symbols[position.pair.assetA];
  const quote = symbols[position.pair.assetB];
  const locked = lockedFromOrders(orders, position.pair.assetA, position.pair.assetB);
  const inRange = price ? inPriceRange(price, position.config.min_price, position.config.max_price) : false;
  const ratio = price ? rangeRatio(price, position.config.min_price, position.config.max_price) : 0;
  const value = fiatValue(locked.amountA, base, locked.amountB, quote, fiat, price);
  const depositSides = price ? gridRangeDepositSides(price, position.config.min_price, position.config.max_price) : { needA: true, needB: true };
  let earn: ReturnType<typeof computeGridEarnings> | null = null;
  try {
    if (price && base && quote) {
      earn = computeGridEarnings({
        lockedA: locked.amountA, lockedB: locked.amountB,
        depositedA: position.depositedA, depositedB: position.depositedB,
        withdrawnA: position.withdrawnA, withdrawnB: position.withdrawnB,
        currentPrice: price, precisionA: base.precision, precisionB: quote.precision,
      });
    }
  } catch { earn = null; }
  const excessFiat = earn && quote && fiat[quote.id] != null ? earn.excessQuote * (fiat[quote.id] as number) : null;
  const percent = Math.floor(Number(pct) || 0);
  const fullExit = percent === 100;
  let decreasePreview: ReturnType<typeof previewDecrease> | null = null;
  try { decreasePreview = previewDecrease(locked.amountA, locked.amountB, percent); } catch { decreasePreview = null; }
  let remainPlan: GridPlan | null = null;
  if (!fullExit && decreasePreview && base && quote && price) {
    remainPlan = planRemainingGrid({
      base, quote, minPrice: position.minPrice, maxPrice: position.maxPrice, currentPrice: price,
      gridN: position.gridCount, remainA: decreasePreview.remainA, remainB: decreasePreview.remainB, markBase: position.markerBase,
    });
  }
  const remainLocked = fullExit ? { amountA: '0', amountB: '0' } : lockedAfterPlan(remainPlan);
  const actualWithdraw = decreasePreview ? {
    withdrawA: (BigInt(locked.amountA) > BigInt(remainLocked.amountA) ? BigInt(locked.amountA) - BigInt(remainLocked.amountA) : 0n).toString(),
    withdrawB: (BigInt(locked.amountB) > BigInt(remainLocked.amountB) ? BigInt(locked.amountB) - BigInt(remainLocked.amountB) : 0n).toString(),
    remainA: remainLocked.amountA,
    remainB: remainLocked.amountB,
  } : null;

  useEffect(() => {
    if (!s.viewed || !base || !quote || !price || preview) { setFeeRaw(null); return; }
    try {
      const plan = planGridFromDeposits({
        base, quote, minPrice: position.minPrice, maxPrice: position.maxPrice, currentPrice: price,
        gridN: position.gridCount, depositA: locked.amountA, depositB: locked.amountB, markBase: position.markerBase, raw: true,
      });
      void estimateGridFees(increaseGridOperations({
        accountId: s.viewed.id, position, orders, plan, addA: '0', addB: '0',
      })).then(setFeeRaw);
    } catch {
      setFeeRaw(null);
    }
  }, [s.viewed?.id, base?.id, quote?.id, price, preview, position.id, locked.amountA, locked.amountB]);

  const fillPct = (assetId: string, raw: string, precision: number, share: number, set: (v: string) => void) => {
    const spendable = corePercentBalance(assetId, raw, share, feeRaw);
    setFeeReserved(assetId === '1.3.0' && share === 100 && reserveCoreFee(raw, feeRaw).reserved);
    const v = (BigInt(spendable || '0') * BigInt(share)) / 100n;
    set(plainAmount(v.toString(), precision));
  };

  const run = async (ops: Array<[string, Record<string, unknown>]>) => {
    if (preview) { setErr(t('预览模式不会广播交易。', 'Preview mode does not broadcast transactions.')); return; }
    setBusy(true); setErr(null);
    try { await s.sign(ops); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const increase = async () => {
    if (!s.viewed || !base || !quote || !price) return;
    const addRawA = depositSides.needA ? parseMaybe(addA, base.precision) : 0n;
    const addRawB = depositSides.needB ? parseMaybe(addB, quote.precision) : 0n;
    const plan = planGridFromDeposits({
      base, quote, minPrice: position.minPrice, maxPrice: position.maxPrice, currentPrice: price,
      gridN: position.gridCount, depositA: (BigInt(locked.amountA) + addRawA).toString(),
      depositB: (BigInt(locked.amountB) + addRawB).toString(), markBase: position.markerBase, raw: true,
    });
    await run(increaseGridOperations({
      accountId: s.viewed.id, position, orders, plan, addA: addRawA.toString(), addB: addRawB.toString(),
    }));
  };

  const decrease = async () => {
    if (!s.viewed || !decreasePreview) return;
    if (fullExit) {
      await remove();
      return;
    }
    if (!base || !quote || !price) return;
    const plan = planRemainingGrid({
      base, quote, minPrice: position.minPrice, maxPrice: position.maxPrice, currentPrice: price,
      gridN: position.gridCount, remainA: decreasePreview.remainA, remainB: decreasePreview.remainB, markBase: position.markerBase,
    });
    await run(decreaseGridOperations({
      accountId: s.viewed.id, position, orders, plan,
      withdrawA: decreasePreview.withdrawA, withdrawB: decreasePreview.withdrawB,
    }));
  };

  const remove = async () => {
    if (!s.viewed) return;
    if (!(await confirmAction(t('确认删除这个仓位 NFT？将撤销本仓位全部活跃限价单，资金全额退回账户余额，并删除链上仓位配置。', 'Delete this position NFT? Every open order will be cancelled, funds return to the account, and the on-chain position record is removed.'), { danger: true }))) return;
    await run(deleteGridOperations(s.viewed.id, orders.map((o) => o.id), position.config));
    onBack();
  };

  return (
    <div className="stack" data-testid="grid-nft-detail">
      <section className="card">
        <div className="page-head">
          <h3 data-testid="grid-nft-detail-title">{t('仓位 NFT', 'Position NFT')} {formatGridNftLabel(accountName, position.seq)}</h3>
          <button type="button" className="ghost" data-testid="grid-nft-back" onClick={onBack}>{t('返回列表', 'Back to list')}</button>
        </div>
        <div className="nft-detail-hero">
          <img className="nft-art large" alt="" data-testid="grid-nft-art" src={gridNftDataUri({
            seq: position.seq, shortId: position.shortId, accountName, instanceId: position.id,
            pair: `${base?.symbol ?? position.pair.assetA}/${quote?.symbol ?? position.pair.assetB}`,
            minPrice: position.minPrice, maxPrice: position.maxPrice, currentPrice: price,
            assetAId: position.pair.assetA, assetBId: position.pair.assetB,
            gridCount: position.gridCount, spreadBps: position.spreadBps, inRange,
          })} />
          <div className="stack">
            <div className={`nft-status ${inRange ? 'in' : 'out'}`} data-testid="grid-nft-status">{inRange ? t('区间内', 'In range') : t('超出区间', 'Out of range')}</div>
            <p className="muted">{t(`当前价格 1 ${base?.symbol ?? 'A'} = ${price || '—'} ${quote?.symbol ?? 'B'}`, `Current price 1 ${base?.symbol ?? 'A'} = ${price || '—'} ${quote?.symbol ?? 'B'}`)}</p>
            <div className="range-bar" data-testid="grid-range-bar">
              <div className="range-fill" style={{ width: `${Math.round(ratio * 100)}%` }} />
              <span className="range-marker" style={{ left: `${Math.round(ratio * 100)}%` }} />
            </div>
            <div className="row-sub nft-seq" data-testid="grid-nft-detail-seq">{formatGridNftLabel(accountName, position.seq)} · {scaledPriceText(position.config.min_price)} – {scaledPriceText(position.config.max_price)} · {position.gridCount} {t('格', 'cells')} · {position.spreadBps} bps</div>
            <div className="grid-stats">
              <div className="grid-stat"><span className="muted">{t('当前估值', 'Current value')}</span><b>{formatMoney(value, s.currency)}</b></div>
              <div className="grid-stat"><span className="muted">{t('锁定', 'Locked')} {base?.symbol}</span><b>{formatAmount(locked.amountA, base?.precision ?? 5)}</b></div>
              <div className="grid-stat"><span className="muted">{t('锁定', 'Locked')} {quote?.symbol}</span><b>{formatAmount(locked.amountB, quote?.precision ?? 4)}</b></div>
            </div>
          </div>
        </div>
      </section>
      <section className="card stack">
        <CapsuleTabs value={tab} onChange={jump} items={[
          ['earn', t('查看收益', 'Earnings')],
          ['increase', t('增加资金', 'Increase liquidity')],
          ['decrease', t('提取资金', 'Decrease liquidity')],
        ]} testid="grid-nft-tabs" />
        <div className="stack" id="grid-section-earn">
          <h3>{t('查看收益', 'Earnings')}</h3>
          <div className="stack" data-testid="grid-earnings">
            <div className="grid-stats">
              <div className="grid-stat"><span className="muted">{t('当前仓位资产', 'Position assets')}</span><b>{formatAmount(locked.amountA, base?.precision ?? 5)} {base?.symbol} + {formatAmount(locked.amountB, quote?.precision ?? 4)} {quote?.symbol}</b></div>
              <div className="grid-stat"><span className="muted">{t('按市价估值', 'Marked value')}</span><b>{formatMoney(value, s.currency)}</b></div>
              <div className="grid-stat"><span className="muted">{t('活跃挂单', 'Open orders')}</span><b>{orders.length}</b></div>
            </div>
            <div className="kv">
              <dt>{t('累计投入', 'Deposited')}</dt><dd>{formatAmount(position.depositedA, base?.precision ?? 5)} {base?.symbol} · {formatAmount(position.depositedB, quote?.precision ?? 4)} {quote?.symbol}</dd>
              <dt>{t('累计提取', 'Withdrawn')}</dt><dd>{formatAmount(position.withdrawnA, base?.precision ?? 5)} {base?.symbol} · {formatAmount(position.withdrawnB, quote?.precision ?? 4)} {quote?.symbol}</dd>
              <dt>{t('净资产变化', 'Net asset change')}</dt><dd>{earn ? `${signedAmount(earn.netA, base?.precision ?? 5)} ${base?.symbol} · ${signedAmount(earn.netB, quote?.precision ?? 4)} ${quote?.symbol}` : '—'}</dd>
              <dt>{t('相对持仓超额收益', 'Excess vs HODL')}</dt><dd>{earn ? `${earn.excessQuote >= 0 ? '+' : ''}${earn.excessQuote.toFixed(4)} ${quote?.symbol} · ${formatMoney(excessFiat, s.currency)} · ${earn.excessPct == null ? '—' : `${(earn.excessPct * 100).toFixed(2)}%`}` : '—'}</dd>
            </div>
            <p className="small muted">{t('口径：当前总价值 = 当前挂单锁定资产 + 累计提取；单纯持仓 = 按当前市价计算累计投入资产的市值。BSIP-85 on_fill 且 size_percent=10000 会把网格价差自动复投回反向挂单，因此挂单资产增量体现网格做市收益。页面只使用链上能读到的挂单和 custom 流水，不估算未记录的成交明细。', 'Current total value is locked orders plus withdrawn amounts. HODL is the deposited assets marked at the current price. BSIP-85 on_fill with size_percent=10000 compounds the grid spread into the reverse order, so the change in working balances is the market-making result. Only on-chain orders and custom cash-flow records are used.')}</p>
            <button type="button" className="ghost" data-testid="grid-orders-toggle" onClick={() => setShowOrders((v) => !v)}>{showOrders ? t('收起活跃挂单明细', 'Hide open orders') : t('展开活跃挂单明细', 'Show open orders')}</button>
            {showOrders ? (
              <div className="pool-table-wrap" data-testid="grid-order-list">
                <table className="grid-preview">
                  <thead><tr><th>ID</th><th>{t('方向', 'Side')}</th><th>{t('价格', 'Price')}</th><th>{t('数量', 'Amount')}</th></tr></thead>
                  <tbody>
                    <LiveOrderRows
                      orders={orders}
                      assetA={position.pair.assetA}
                      base={base}
                      quote={quote}
                      price={price}
                      t={t}
                    />
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </div>
        <div className="stack" id="grid-section-increase" data-testid="grid-increase">
            <h3>{t('增加资金', 'Increase liquidity')}</h3>
            {!depositSides.needA || !depositSides.needB ? (
              <p className="small muted" data-testid="grid-add-range-hint">
                {!depositSides.needA
                  ? t(`现价高于区间上限，只会挂出 ${quote?.symbol ?? 'B'} 买单。${base?.symbol ?? 'A'} 当前无法锁定，请勿追加该侧；撤单后原锁定的 ${base?.symbol ?? 'A'} 会退回钱包。`, `Price is above the range, so only ${quote?.symbol ?? 'B'} bids are placed. ${base?.symbol ?? 'A'} cannot be locked now; do not add that side. Cancelled ${base?.symbol ?? 'A'} returns to the wallet.`)
                  : t(`现价低于区间下限，只会挂出 ${base?.symbol ?? 'A'} 卖单。${quote?.symbol ?? 'B'} 当前无法锁定，请勿追加该侧；撤单后原锁定的 ${quote?.symbol ?? 'B'} 会退回钱包。`, `Price is below the range, so only ${base?.symbol ?? 'A'} asks are placed. ${quote?.symbol ?? 'B'} cannot be locked now; do not add that side. Cancelled ${quote?.symbol ?? 'B'} returns to the wallet.`)}
              </p>
            ) : null}
            <AmountField label={t('追加资产 A', 'Add asset A')} value={depositSides.needA ? addA : ''} onChange={setAddA} unit={base?.symbol} icon={base?.symbol} testid="grid-add-a" disabled={!depositSides.needA} hint={!depositSides.needA ? t('当前区间外，这一侧不会挂单', 'Out of range: this side will not be placed') : undefined} />
            <div className="pct-row">
              {[25, 50, 75, 100].map((n) => <button key={n} type="button" className="ghost" data-testid={`grid-add-a-${n}`} disabled={!depositSides.needA} onClick={() => base && fillPct(base.id, balances[base.id] ?? '0', base.precision, n, setAddA)}>{n === 100 ? t('全部', 'Max') : `${n}%`}</button>)}
            </div>
            <AmountField label={t('追加资产 B', 'Add asset B')} value={depositSides.needB ? addB : ''} onChange={setAddB} unit={quote?.symbol} icon={quote?.symbol} testid="grid-add-b" disabled={!depositSides.needB} hint={!depositSides.needB ? t('当前区间外，这一侧不会挂单', 'Out of range: this side will not be placed') : undefined} />
            <div className="pct-row">
              {[25, 50, 75, 100].map((n) => <button key={n} type="button" className="ghost" data-testid={`grid-add-b-${n}`} disabled={!depositSides.needB} onClick={() => quote && fillPct(quote.id, balances[quote.id] ?? '0', quote.precision, n, setAddB)}>{n === 100 ? t('全部', 'Max') : `${n}%`}</button>)}
            </div>
            {feeReserved ? <p className="small muted" data-testid="fee-reserved">{t('已预留预估手续费', 'Estimated fee reserved')}</p> : null}
            <p className="small muted">{t('将撤销当前活跃挂单，把剩余资产与本次追加合并后，按原区间和格数重新挂出。', 'Open orders are cancelled, remaining assets are combined with the new deposit, and the same range and cell count are placed again.')}</p>
            <ProposeToggle />
            <div className="actions">
              <button type="button" className="primary" data-testid="grid-increase-submit" disabled={!s.canSign || busy || preview} onClick={() => void increase().catch((e) => setErr((e as Error).message))}>{submitText}</button>
            </div>
        </div>
        <div className="stack" id="grid-section-decrease" data-testid="grid-decrease">
            <h3>{t('提取资金', 'Decrease liquidity')}</h3>
            <div className="pct-row">
              {[25, 50, 75, 100].map((n) => <button key={n} type="button" className={`ghost ${pct === String(n) ? 'on' : ''}`} data-testid={`grid-dec-${n}`} onClick={() => setPct(String(n))}>{n === 100 ? t('全部', 'Max') : `${n}%`}</button>)}
            </div>
            <AmountField label={t('自定义比例（1–100）', 'Custom percent (1–100)')} value={pct} onChange={setPct} testid="grid-dec-pct" />
            <p className="small muted" data-testid="grid-dec-full-hint">{t('提取 100%（全部）将撤销本仓位全部活跃限价单、资金全额退回账户，并同时删除该仓位 NFT。', 'Withdrawing 100% cancels every open order, returns all funds, and deletes this position NFT.')}</p>
            {actualWithdraw ? (
              <div className="kv" data-testid="grid-dec-preview">
                <dt>{t('本次退回', 'Returned now')}</dt><dd>{formatAmount(actualWithdraw.withdrawA, base?.precision ?? 5)} {base?.symbol} · {formatAmount(actualWithdraw.withdrawB, quote?.precision ?? 4)} {quote?.symbol}</dd>
                <dt>{t('留在网格', 'Left in grid')}</dt><dd>{formatAmount(actualWithdraw.remainA, base?.precision ?? 5)} {base?.symbol} · {formatAmount(actualWithdraw.remainB, quote?.precision ?? 4)} {quote?.symbol}</dd>
              </div>
            ) : <div className="banner bad">{t('提取比例须在 1% 到 100% 之间。', 'Withdraw percent must be between 1% and 100%.')}</div>}
            {!fullExit && decreasePreview && !remainPlan ? <p className="small muted" data-testid="grid-dec-full-cancel-hint">{t('剩余资金太小，无法按原格数重挂，本次将撤销全部挂单并把资金退回钱包。', 'The remainder is too small to replace the grid, so every open order will be cancelled and funds returned.')}</p> : null}
            {!fullExit && remainPlan && (remainPlan.needBase === '0' || remainPlan.needQuote === '0') && (BigInt(locked.amountA) > 0n && BigInt(locked.amountB) > 0n) ? <p className="small muted" data-testid="grid-dec-onesided-hint">{t('现价已超出区间，无法重挂的一侧剩余资金会退回钱包。', 'Price is outside the range, so leftover funds on the unused side return to the wallet.')}</p> : null}
            {fullExit ? <p className="warn" data-testid="grid-dec-delete-warn">{t('当前选择全部提取：提交后将删除该仓位 NFT。', 'Full exit selected: submitting will delete this position NFT.')}</p> : null}
            <ProposeToggle />
            <div className="actions">
              <button type="button" className={fullExit ? 'danger' : 'primary'} data-testid="grid-decrease-submit" disabled={!s.canSign || busy || preview || !decreasePreview} onClick={() => void decrease().catch((e) => setErr((e as Error).message))}>{fullExit ? t('全部提取并删除 NFT', 'Withdraw all and delete NFT') : submitText}</button>
            </div>
        </div>
        {err ? <div className="banner bad">{err}</div> : null}
        <SubmitHint hint={preview ? t('预览模式不会广播交易。', 'Preview mode does not broadcast transactions.') : !s.canSign ? s.signHint : null} />
      </section>
    </div>
  );
}

function fiatValue(amountA: string, base: AssetRef | undefined, amountB: string, quote: AssetRef | undefined, fiat: Record<string, number | null>, price?: string): number | null {
  if (!base || !quote) return null;
  return gridPairFiatValue({
    amountA, amountB, precisionA: base.precision, precisionB: quote.precision,
    fiatA: fiat[base.id], fiatB: fiat[quote.id], price,
  });
}

function LiveOrderRows({ orders, assetA, base, quote, price, t }: {
  orders: LiveGridOrder[];
  assetA: string;
  base?: AssetRef;
  quote?: AssetRef;
  price: string;
  t: (zh: string, en: string) => string;
}) {
  const rows = orders.map((o) => {
    const sellBase = o.sellAsset === assetA;
    const sellPrec = sellBase ? (base?.precision ?? 5) : (quote?.precision ?? 4);
    const recvPrec = sellBase ? (quote?.precision ?? 4) : (base?.precision ?? 5);
    const px = Number(o.sellAmount) > 0 ? (sellBase
      ? (Number(o.receiveAmount) / 10 ** recvPrec) / (Number(o.sellAmount) / 10 ** sellPrec)
      : (Number(o.sellAmount) / 10 ** sellPrec) / (Number(o.receiveAmount) / 10 ** recvPrec)) : 0;
    return { o, sellBase, sellPrec, px };
  }).sort((a, b) => b.px - a.px);
  const market = Number(price);
  const out: React.ReactNode[] = [];
  let placed = false;
  for (const row of rows) {
    if (!placed && Number.isFinite(market) && row.px > 0 && row.px < market) {
      out.push(
        <tr key="market" className="grid-market" data-testid="grid-market-row">
          <td colSpan={4} title={price}>{t('当前市价', 'Market')} {formatDisplayPrice(price)} {quote?.symbol ?? ''}</td>
        </tr>,
      );
      placed = true;
    }
    out.push(
      <tr key={row.o.id} className={row.sellBase ? 'grid-row-sell' : 'grid-row-buy'}>
        <td>{row.o.id}</td>
        <td className={row.sellBase ? 'grid-side-sell' : 'grid-side-buy'}>{row.sellBase ? t('卖出 A', 'Sell A') : t('买入 A', 'Buy A')}</td>
        <td title={row.px ? String(row.px) : undefined}>{row.px ? formatDisplayPrice(String(row.px)) : '—'}</td>
        <td>{formatAmount(row.o.sellAmount, row.sellPrec)} {row.sellBase ? base?.symbol : quote?.symbol}</td>
      </tr>,
    );
  }
  if (!placed && price) {
    out.push(
      <tr key="market" className="grid-market" data-testid="grid-market-row">
        <td colSpan={4} title={price}>{t('当前市价', 'Market')} {formatDisplayPrice(price)} {quote?.symbol ?? ''}</td>
      </tr>,
    );
  }
  return <>{out}</>;
}

function parseMaybe(text: string, precision: number): bigint {
  const t = text.trim();
  if (!t) return 0n;
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('金额格式不正确');
  const [i, f = ''] = t.split('.') as [string, string?];
  if (f.length > precision) throw new Error(`该资产最多 ${precision} 位小数`);
  return BigInt(i + f.padEnd(precision, '0'));
}

function signedAmount(raw: string, precision: number): string {
  const n = BigInt(raw);
  const text = formatAmount((n < 0n ? -n : n).toString(), precision);
  return n > 0n ? `+${text}` : n < 0n ? `-${text}` : text;
}

function trim(n: number): string {
  return n.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
}
