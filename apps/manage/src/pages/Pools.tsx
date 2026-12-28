import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseAmount } from '../../../../src/lib/amount';
import { formatDisplayAmount } from '../lib/display';
import { compilePoolCreate, DEFAULT_TAKER_FEE_TEXT, DEFAULT_WITHDRAWAL_FEE_TEXT, defaultShareSupplyWhole, DEFAULT_SHARE_PRECISION, type ShareAssetSnapshot } from '../../../../src/lib/pool-create';
import { quoteDeposit, quoteWithdraw } from '../../../../src/lib/swap';
import { isLifetimeMember } from '../../../../src/lib/defi-ops';
import { chain } from '../lib/chain';
import { listIssuedAssets, listPools, loadAccountObject, loadOverview, loadPool, lookupAsset, nextIds, type AssetRef, type PoolChoice, type PoolShareRow } from '../lib/data';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { hundredthsToPercent } from '../lib/fees';
import { buildPoolFeeUpdate } from '../lib/pool-update';
import { clampPage, pageCount, pageSlice } from '../lib/list';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, ChainIdNote, CheckRow, ConnectSubmit, EmptyState, HelpTip, Pager, PercentRow, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import { ProposeToggle } from '../components/propose';
import { ActionDrawer } from '../components/ActionDrawer';
import { LiveRefreshBar } from '../components/LiveRefreshBar';
import { MetricValue, PageSkeleton } from '../components/PageSkeleton';
import { filterPoolsByAssets } from '../lib/pool-filter';
import { corePercentBalance, percentAmountText, reserveCoreFee, v2DepositQuote, v2OtherAmount, v2Insufficient } from '../lib/pool-add';
import { estimateRequiredBtsFee } from '../lib/grid-chain';
import { PoolGridPanel } from './PoolGrid';
import { PoolAddWizard } from './PoolAddWizard';
import { formatMoney } from '../lib/valuation';
import { formatPoolShareAmounts, loadPoolShareValuations, poolShareUnderlying, type PoolShareValuation } from '../lib/pool-value';
import {
  attachPoolMarketMetrics, filterEmptyPools, formatPoolApr, loadPoolMarketRows, retainPoolMarketMetrics,
  samePoolChoices, sortPoolMarketRows,
  POOL_APR_TOOLTIP_EN, POOL_APR_TOOLTIP_ZH, POOL_TVL_TOOLTIP_EN, POOL_TVL_TOOLTIP_ZH,
  POOL_VOLUME_TOOLTIP_EN, POOL_VOLUME_TOOLTIP_ZH,
  type PoolMarketRow, type PoolSortDir, type PoolSortKey,
} from '../lib/pool-metrics';
import './pools.css';

type View = 'positions' | 'all' | 'mine' | 'create';
type HeldMode = 'deposit' | 'withdraw';
type PosFilter = 'all' | 'v2' | 'v3';

export function PoolsPage() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const zh = lang !== 'en';
  const submitText = useSubmitText();
  const nftDetail = /^[0-9a-f]{32}$/.test(s.route.pool);
  const wizardOpen = s.route.mode === 'add' || s.route.mode === 'add-v2' || s.route.mode === 'add-v3' || s.route.mode === 'custom-create';
  const initialView: View = s.route.mode === 'create' ? 'create' : s.route.mode === 'mine' || s.route.mode === 'update' || s.route.mode === 'delete' ? 'mine' : s.route.mode === 'list' ? 'all' : 'positions';
  const [view, setView] = useState<View>(initialView);
  const [posFilter, setPosFilter] = useState<PosFilter>('all');
  const [filterA, setFilterA] = useState<AssetRef | null>(null);
  const [filterB, setFilterB] = useState<AssetRef | null>(null);
  const [heldMode, setHeldMode] = useState<HeldMode>(s.route.mode === 'withdraw' ? 'withdraw' : 'deposit');
  const [takerFee, setTakerFee] = useState('');
  const [withdrawFee, setWithdrawFee] = useState('');
  const [poolId, setPoolId] = useState(s.route.pool || '');
  const [data, setData] = useState<Awaited<ReturnType<typeof loadPool>> | null>(null);
  const [aStr, setA] = useState('');
  const [bStr, setB] = useState('');
  const [exactField, setExactField] = useState<'A' | 'B'>('A');
  const [shareStr, setShare] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [assetA, setAssetA] = useState<AssetRef | null>(null);
  const [assetB, setAssetB] = useState<AssetRef | null>(null);
  const [loadingPools, setLoadingPools] = useState(true);
  const [shareSym, setShareSym] = useState('');
  const [takerCreate, setTakerCreate] = useState(DEFAULT_TAKER_FEE_TEXT);
  const [withdrawCreate, setWithdrawCreate] = useState(DEFAULT_WITHDRAWAL_FEE_TEXT);
  const [shareMode, setShareMode] = useState<'new' | 'existing'>('new');
  const [existingShare, setExistingShare] = useState('');
  const [issued, setIssued] = useState<Array<AssetRef & { issuer: string; bitasset: boolean }>>([]);
  const [depA, setDepA] = useState('');
  const [depB, setDepB] = useState('');
  const [held, setHeld] = useState<PoolShareRow[]>([]);
  const [choices, setChoices] = useState<PoolChoice[]>([]);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [ownerName, setOwnerName] = useState('');
  const [editId, setEditId] = useState('');
  const [poolBals, setPoolBals] = useState<Record<string, { a: string; b: string; empty: boolean }>>({});
  const [wizardSeed, setWizardSeed] = useState<{ a: AssetRef | null; b: AssetRef | null; protocol: 'v2' | 'v3'; step: 1 | 2 }>({ a: null, b: null, protocol: 'v2', step: 1 });
  const [poolValues, setPoolValues] = useState<Record<string, PoolShareValuation>>({});
  const [hideEmpty, setHideEmpty] = useState(true);
  const [sortKey, setSortKey] = useState<PoolSortKey>('tvl');
  const [sortDir, setSortDir] = useState<PoolSortDir>('desc');
  const [marketRows, setMarketRows] = useState<PoolMarketRow[]>([]);
  const [metricsBusy, setMetricsBusy] = useState(false);
  const choicesRef = useRef(choices);
  choicesRef.current = choices;
  const currencyRef = useRef(s.currency);
  const [lpDrawer, setLpDrawer] = useState(false);
  const [feeRaw, setFeeRaw] = useState<string | null>(null);
  const [feeReserved, setFeeReserved] = useState(false);
  const [gridCount, setGridCount] = useState<number | null>(null);
  const onGridCount = React.useCallback((count: number) => setGridCount(count), []);

  useEffect(() => {
    if (/^1\.19\.\d+$/.test(s.route.pool)) {
      setPoolId(s.route.pool);
      setLpDrawer(true);
    }
  }, [s.route.pool]);
  useEffect(() => {
    if (s.route.mode === 'create') setView('create');
    else if (s.route.mode === 'mine' || s.route.mode === 'update' || s.route.mode === 'delete') setView('mine');
    else if (s.route.mode === 'list') setView('all');
    else if (s.route.mode === 'withdraw') { setView('positions'); setHeldMode('withdraw'); }
    else if (s.route.mode === 'deposit' || s.route.mode === 'held' || /^1\.19\.\d+$/.test(s.route.pool)) setView('positions');
    else if (!s.route.mode && !s.route.pool) setView((cur) => (wizardOpen || nftDetail ? cur : 'positions'));
  }, [s.route.mode, s.route.pool, wizardOpen, nftDetail]);
  const reloadPoolList = useCallback(() => {
    if (!choicesRef.current.length) setLoadingPools(true);
    void listPools().then((rows) => {
      setChoices((prev) => (samePoolChoices(prev, rows) ? prev : rows));
    }, () => {
      if (!choicesRef.current.length) setChoices([]);
    }).finally(() => setLoadingPools(false));
  }, []);
  useEffect(() => {
    reloadPoolList();
    const id = window.setInterval(reloadPoolList, 60000);
    return () => window.clearInterval(id);
  }, [s.network]);
  useEffect(() => {
    void Promise.all([lookupAsset('BTS'), lookupAsset('CNY')]).then(([a, b]) => {
      if (a) setAssetA({ id: a.id, symbol: a.symbol, precision: a.precision });
      if (b) setAssetB({ id: b.id, symbol: b.symbol, precision: b.precision });
    }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    if (!s.viewed) { setHeld([]); setIssued([]); return; }
    void loadOverview(s.viewed).then((d) => {
      setHeld(d.pools);
      if (s.route.pool && /^1\.19\.\d+$/.test(s.route.pool)) setPoolId(s.route.pool);
    }).catch(() => setHeld([]));
    void listIssuedAssets(s.viewed.id).then(setIssued).catch(() => setIssued([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    if (!held.length) { setPoolValues({}); return; }
    void loadPoolShareValuations(held, s.currency).then((rows) => {
      setPoolValues(Object.fromEntries(rows.map((row) => [row.poolId, row])));
    }).catch(() => setPoolValues({}));
  }, [held, s.currency, s.refreshKey]);
  useEffect(() => { setTakerFee(''); setWithdrawFee(''); }, [poolId]);
  useEffect(() => {
    if (!poolId || !/^1\.19\.\d+$/.test(poolId) || !s.viewed) { setData(null); return; }
    void loadPool(poolId, s.viewed.id).then(async (row) => {
      setData(row);
      setTakerFee((cur) => cur || hundredthsToPercent(row.pool.taker_fee_percent));
      setWithdrawFee((cur) => cur || hundredthsToPercent(row.pool.withdrawal_fee_percent));
      if (row.owner) {
        const acc = await loadAccountObject(row.owner).catch(() => null);
        setOwnerName(acc ? String(acc.name ?? row.owner) : row.owner);
      } else setOwnerName('');
    }, (e) => setErr((e as Error).message));
  }, [poolId, s.viewed?.id, s.refreshKey]);
  useEffect(() => {
    if (!s.viewed || !data) { setFeeRaw(null); return; }
    void estimateRequiredBtsFee([['liquidity_pool_deposit', {
      fee: FEE, account: s.viewed.id, pool: data.pool.id,
      amount_a: { amount: '1', asset_id: data.pool.asset_a },
      amount_b: { amount: '1', asset_id: data.pool.asset_b },
      extensions: [],
    }]]).then(setFeeRaw);
  }, [s.viewed?.id, data?.pool.id]);

  const mine = useMemo(() => (s.viewed ? choices.filter((p) => p.owner === s.viewed!.id) : []), [choices, s.viewed]);
  useEffect(() => {
    if (view !== 'mine' || !mine.length) return;
    void Promise.all(mine.map(async (p) => {
      try {
        const [raw] = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools', [p.id], false, false);
        const a = String(raw?.balance_a ?? 0);
        const b = String(raw?.balance_b ?? 0);
        return [p.id, { a, b, empty: BigInt(a) === 0n && BigInt(b) === 0n }] as const;
      } catch {
        return [p.id, { a: '0', b: '0', empty: false }] as const;
      }
    })).then((rows) => setPoolBals(Object.fromEntries(rows)));
  }, [view, mine, s.refreshKey]);

  useEffect(() => {
    if (view !== 'mine') return;
    if (poolId && !mine.some((p) => p.id === poolId)) { setPoolId(''); setEditId(''); setData(null); }
    if (mine.length === 1) setPoolId(mine[0]!.id);
  }, [view, poolId, mine]);

  useEffect(() => {
    if (!data || heldMode !== 'deposit') return;
    if (exactField === 'A' && aStr) {
      try { setB(v2OtherAmount({ pool: data.pool, userA: data.assetA, userB: data.assetB, exactField: 'A', exactAmount: aStr })); } catch { /* keep */ }
    } else if (exactField === 'B' && bStr) {
      try { setA(v2OtherAmount({ pool: data.pool, userA: data.assetA, userB: data.assetB, exactField: 'B', exactAmount: bStr })); } catch { /* keep */ }
    }
  }, [data, s.refreshKey, heldMode]);

  useEffect(() => {
    if (view !== 'all') return;
    if (!choices.length) { setMarketRows([]); return; }
    const currencyChanged = currencyRef.current !== s.currency;
    currencyRef.current = s.currency;
    setMarketRows((prev) => (
      currencyChanged || !prev.length
        ? attachPoolMarketMetrics(choices, new Map())
        : retainPoolMarketMetrics(choices, prev)
    ));
    setMetricsBusy(true);
    let stop = false;
    void loadPoolMarketRows(choices, s.currency).then((rows) => {
      if (!stop) setMarketRows(rows);
    }).catch(() => {
      /* Keep the last metrics so a failed refresh does not reshuffle the list. */
    }).finally(() => { if (!stop) setMetricsBusy(false); });
    return () => { stop = true; };
  }, [view, choices, s.currency, s.refreshKey]);

  const shown = useMemo(() => {
    const q = query.trim().toUpperCase();
    const source = view === 'all' ? (marketRows.length ? marketRows : attachPoolMarketMetrics(choices, new Map())) : view === 'mine' ? mine : choices;
    const filtered = view === 'all'
      ? filterEmptyPools(filterPoolsByAssets(source, filterA?.id, filterB?.id), hideEmpty)
      : source;
    const searched = !q ? filtered : filtered.filter((p) => `${p.assetA.symbol}/${p.assetB.symbol} ${p.share.symbol} ${p.id} ${p.ownerName ?? ''} ${p.owner}`.toUpperCase().includes(q));
    if (view !== 'all') return searched;
    return sortPoolMarketRows(searched as PoolMarketRow[], sortKey, sortDir);
  }, [choices, marketRows, query, view, mine, filterA?.id, filterB?.id, hideEmpty, sortKey, sortDir]);

  const toggleSort = (key: PoolSortKey) => {
    if (sortKey === key) setSortDir((cur) => (cur === 'desc' ? 'asc' : 'desc'));
    else { setSortKey(key); setSortDir('desc'); }
    setPage(0);
  };

  const isOwner = !!(s.viewed && data && data.owner === s.viewed.id);
  const poolEmpty = !!(data && BigInt(data.pool.balance_a) === 0n && BigInt(data.pool.balance_b) === 0n);
  const short = !!(data && v2Insufficient({
    amountA: aStr, amountB: bStr, balanceA: data.balanceA, balanceB: data.balanceB, userA: data.assetA, userB: data.assetB,
  }));
  const depositQuote = data && aStr && bStr ? v2DepositQuote({
    pool: data.pool, userA: data.assetA, userB: data.assetB, amountA: aStr, amountB: bStr,
    shareSupply: data.shareSupply, maxSupply: data.maxSupply,
  }) : null;
  const withdrawQuote = (() => {
    if (!data || heldMode !== 'withdraw' || !shareStr.trim()) return null;
    try {
      return quoteWithdraw(data.pool, parseAmount(shareStr, data.share.precision), BigInt(data.shareSupply || '0'));
    } catch {
      return null;
    }
  })();

  const switchView = (next: View) => {
    setView(next);
    setQuery('');
    setPage(0);
    setErr(null);
    if (next === 'mine') {
      if (!mine.some((p) => p.id === poolId)) { setPoolId(''); setEditId(''); setData(null); }
    }
    if (next === 'create') { setPoolId(''); setData(null); }
    const mode = next === 'create' ? 'create' : next === 'mine' ? 'mine' : next === 'all' ? 'list' : 'held';
    setLpDrawer(false);
    s.go('pools', { mode, pool: '' });
  };

  const openWizard = (seed?: { a?: AssetRef | null; b?: AssetRef | null; protocol?: 'v2' | 'v3'; step?: 1 | 2 }) => {
    setWizardSeed({ a: seed?.a ?? null, b: seed?.b ?? null, protocol: seed?.protocol ?? 'v2', step: seed?.step ?? 1 });
    s.go('pools', { mode: seed?.protocol === 'v3' ? 'add-v3' : seed?.step === 2 ? 'add-v2' : 'add', pool: '' });
  };

  const onA = (v: string) => {
    setExactField('A');
    setA(v);
    if (data && v) {
      try { setB(v2OtherAmount({ pool: data.pool, userA: data.assetA, userB: data.assetB, exactField: 'A', exactAmount: v })); } catch { /* keep */ }
    }
  };
  const onB = (v: string) => {
    setExactField('B');
    setB(v);
    if (data && v) {
      try { setA(v2OtherAmount({ pool: data.pool, userA: data.assetA, userB: data.assetB, exactField: 'B', exactAmount: v })); } catch { /* keep */ }
    }
  };
  const fillPct = (field: 'A' | 'B', pct: number) => {
    if (!data) return;
    const asset = field === 'A' ? data.assetA : data.assetB;
    const raw = field === 'A' ? data.balanceA : data.balanceB;
    const spendable = corePercentBalance(asset.id, raw, pct, feeRaw);
    const reserved = asset.id === '1.3.0' && pct === 100 && reserveCoreFee(raw, feeRaw).reserved;
    setFeeReserved(!!reserved);
    const text = percentAmountText(spendable, asset.precision, pct);
    if (field === 'A') onA(text); else onB(text);
  };
  const fillSharePct = (pct: number) => {
    if (!data) return;
    setShare(percentAmountText(data.userShares, data.share.precision, pct));
  };

  const submitLp = async () => {
    if (!s.viewed || !data) return;
    setBusy(true); setErr(null);
    try {
      if (heldMode === 'deposit') {
        const a = parseAmount(aStr, data.assetA.precision);
        const b = parseAmount(bStr, data.assetB.precision);
        const q = quoteDeposit(data.pool, a, b, BigInt(data.shareSupply), BigInt(data.maxSupply));
        await s.sign([['liquidity_pool_deposit', {
          fee: FEE, account: s.viewed.id, pool: data.pool.id,
          amount_a: { amount: q.paidA.toString(), asset_id: data.pool.asset_a },
          amount_b: { amount: q.paidB.toString(), asset_id: data.pool.asset_b },
          extensions: [],
        }]]);
      } else {
        const shares = parseAmount(shareStr, data.share.precision);
        quoteWithdraw(data.pool, shares, BigInt(data.shareSupply));
        await s.sign([['liquidity_pool_withdraw', {
          fee: FEE, account: s.viewed.id, pool: data.pool.id,
          share_amount: { amount: shares.toString(), asset_id: data.pool.share_asset },
          extensions: [],
        }]]);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const submitCreate = async () => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      if (!assetA || !assetB) throw new Error(t('请选择资产', 'Choose both assets'));
      const a = assetA;
      const b = assetB;
      const acc = await loadAccountObject(s.viewed.id);
      const ids = await nextIds();
      let existing: ShareAssetSnapshot | null = null;
      if (shareMode === 'existing') {
        const hit = issued.find((x) => x.id === existingShare || x.symbol === existingShare.toUpperCase());
        if (!hit) throw new Error(t('请选择当前账户已发行的份额资产', 'Choose a share asset issued by this account'));
        const [full] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [hit.id]);
        const dynId = full?.dynamic_asset_data_id ? String(full.dynamic_asset_data_id) : '';
        const [dyn] = dynId ? await chain.db<Array<Record<string, unknown> | null>>('get_objects', [dynId]) : [null];
        existing = {
          id: hit.id, symbol: hit.symbol, precision: hit.precision, issuer: String(full?.issuer ?? hit.issuer),
          currentSupply: dyn?.current_supply != null ? String(dyn.current_supply) : '',
          maxSupply: String((full?.options as { max_supply?: string } | undefined)?.max_supply ?? 0),
          marketIssued: !!full?.bitasset_data_id, predictionMarket: false,
          boundPoolId: full?.for_liquidity_pool ? String(full.for_liquidity_pool) : null,
          flags: Number((full?.options as { flags?: number } | undefined)?.flags ?? 0),
        };
      }
      const plan = compilePoolCreate({
        accountId: s.viewed.id,
        assetA: { id: a.id, symbol: a.symbol, precision: a.precision },
        assetB: { id: b.id, symbol: b.symbol, precision: b.precision },
        takerFeeText: takerCreate,
        withdrawalFeeText: withdrawCreate,
        shareMode,
        newSymbol: shareSym || `${a.symbol}.${b.symbol}`.slice(0, 16),
        newPrecision: DEFAULT_SHARE_PRECISION,
        newMaxSupplyWhole: defaultShareSupplyWhole(DEFAULT_SHARE_PRECISION),
        newDescription: '',
        nextAssetId: ids.nextAssetId,
        existing,
        isLifetime: isLifetimeMember(acc as { id: string; lifetime_referrer?: string; membership_expiration_date?: string }),
        nextPoolId: ids.nextPoolId,
        deposit: !!(depA && depB),
        depositAText: depA,
        depositBText: depB,
      }, true);
      if (!plan) throw new Error(t('请把表单填写完整', 'Finish the form'));
      await s.sign(plan.tagged);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const updateHint = !s.canSign ? s.signHint
    : !data ? t('请先选择一个流动池。', 'Choose a pool first.')
    : !isOwner ? t('只有流动池创建者可以修改费率。', 'Only the pool creator can update fees.')
    : null;
  const deleteHint = !s.canSign ? s.signHint
    : !data ? t('请先选择一个流动池。', 'Choose a pool first.')
    : !isOwner ? t('只有流动池创建者可以删除。', 'Only the pool creator can delete it.')
    : !poolEmpty ? t('删除前需要先撤出全部份额，池子余额须为 0。', 'Withdraw every share first. The pool balances must be zero.')
    : null;

  if (nftDetail) {
    return (
      <div className="stack" data-testid="page-pools">
        <section className="card">
          <div className="page-head">
            <h2>{t('流动池', 'Pools')}</h2>
            <LiveRefreshBar />
          </div>
        </section>
        <PoolGridPanel />
      </div>
    );
  }

  if (wizardOpen) {
    const proto = s.route.mode === 'add-v3' || s.route.mode === 'custom-create' ? 'v3' : wizardSeed.protocol;
    const step = s.route.mode === 'add-v2' || wizardSeed.step === 2 ? 2 : wizardSeed.step;
    return (
      <div className="stack" data-testid="page-pools">
        <section className="card">
          <div className="page-head">
            <h2>{t('流动池', 'Pools')}</h2>
            <LiveRefreshBar />
          </div>
        </section>
        <PoolAddWizard
          pools={choices}
          initialA={wizardSeed.a}
          initialB={wizardSeed.b}
          initialProtocol={proto}
          startStep={step}
          onClose={() => { setView('positions'); s.go('pools', { mode: 'held', pool: '' }); }}
          onCreateNative={() => { setView('create'); s.go('pools', { mode: 'create', pool: '' }); }}
        />
      </div>
    );
  }

  return (
    <div className="stack" data-testid="page-pools">
      <section className="card">
        <div className="page-head">
          <div>
            <h2 className="page-title-row">{t('流动池', 'Pools')}<HelpTip text={t('V2 是全区间兑换池，注资时两种资产按当前储备比例同时存入。V3 用网格仓位覆盖自定义价格区间。', 'V2 is a full-range swap pool; a deposit adds both assets in the current reserve ratio. V3 uses a grid position to cover a custom price band.')} /></h2>
          </div>
          <div className="pool-head-actions">
            <LiveRefreshBar />
            <button type="button" className="ghost" data-testid="pool-list-refresh" onClick={() => reloadPoolList()}>{t('刷新池子列表', 'Refresh pool list')}</button>
            <button type="button" className="primary" data-testid="pool-new-position" onClick={() => openWizard()}>{t('+ 新建仓位', '+ New position')}</button>
          </div>
        </div>
        <CapsuleTabs value={view} onChange={switchView} items={[
          ['positions', t('我的仓位', 'My positions')],
          ['all', t('全部流动池', 'All pools')],
          ['mine', t('我创建的池子', 'Pools I created')],
          ['create', t('创建原生池', 'Create native pool')],
        ]} testid="pool-tabs" />
      </section>

      {view === 'positions' ? (
        <div className="stack" data-testid="pool-positions">
          <CapsuleTabs value={posFilter} onChange={setPosFilter} items={[['all', t('全部', 'All')], ['v2', 'V2'], ['v3', 'V3']]} testid="position-filter" />
          {posFilter === 'all' && held.length === 0 && gridCount == null ? (
            <PageSkeleton label={t('正在读取仓位…', 'Loading positions…')} testid="pool-positions-skeleton" rows={3} />
          ) : null}
          {posFilter === 'all' && held.length === 0 && gridCount === 0 ? (
            <section className="card">
              <EmptyState
                text={t('当前账户还没有流动池仓位。可以添加 V2 流动性，或创建自定义区间仓位。', 'This account has no pool positions yet. Add V2 liquidity or create a custom-range position.')}
                action={t('去添加流动性', 'Add liquidity')}
                onAction={() => openWizard()}
                testid="pools-held-empty"
              />
            </section>
          ) : null}
          {!(posFilter === 'all' && held.length === 0 && (gridCount == null || gridCount === 0)) ? (
            <>
              {posFilter !== 'v3' && !(posFilter === 'all' && held.length === 0) ? (
                <section className="card">
                  <h3>{t('V2 原生流动池仓位', 'V2 native pool positions')}</h3>
                  {held.length === 0 ? <EmptyState text={t('当前账户还没有 V2 流动池份额。', 'This account has no V2 pool shares yet.')} action={t('去添加流动性', 'Add liquidity')} onAction={() => openWizard({ protocol: 'v2' })} testid="pools-held-empty" /> : (
                    <div className="pos-accordion" data-testid="pool-held">
                      {held.map((p) => {
                        const valued = poolValues[p.poolId];
                        const open = poolId === p.poolId;
                        return (
                        <div key={p.poolId} className="stack">
                        <button type="button" className={`pick-row ${open ? 'on' : ''}`} data-testid="pool-v2-position" onClick={() => {
                          setPoolId(p.poolId); setHeldMode('deposit'); setA(''); setB(''); setShare(''); setLpDrawer(true);
                        }}>
                          <AssetIcon symbol={p.assetA.symbol} />
                          <div>
                            <div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}<span className="share-pill">{p.share.symbol}</span></div>
                            <div className="row-sub">{formatDisplayAmount(p.shares, p.share.precision)} {p.share.symbol}</div>
                            {valued ? <div className="row-sub" data-testid="pool-v2-underlying">{formatPoolShareAmounts(valued)} · {formatMoney(valued.fiat, s.currency)}{valued.estimatedFromOneSide ? ` · ${t('按 50/50 估算', 'Estimated 50/50')}` : ''}</div> : null}
                          </div>
                          <span className="row-action">{t('注资 / 撤资', 'Deposit / withdraw')}</span>
                        </button>
                        </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : null}
            </>
          ) : null}
          <div className={posFilter === 'v2' || (posFilter === 'all' && held.length === 0 && (gridCount == null || gridCount === 0)) ? 'pool-grid-probe' : undefined}>
            <PoolGridPanel hideCreate hideEmpty={posFilter !== 'v3'} onCount={onGridCount} />
          </div>
        </div>
      ) : null}

      {view === 'all' ? (
        <section className="card">
          <h3>{t('全部流动池', 'All pools')}</h3>
          <div className="pool-filters" data-testid="pool-filters">
            <AssetPickerField label={t('资产 A', 'Asset A')} value={filterA} onChange={(a) => { setFilterA(a); setPage(0); }} testid="pool-filter-a" exclude={filterB?.id} />
            <AssetPickerField label={t('资产 B', 'Asset B')} value={filterB} onChange={(a) => { setFilterB(a); setPage(0); }} testid="pool-filter-b" exclude={filterA?.id} />
            <button type="button" className="ghost" data-testid="pool-filter-clear" onClick={() => { setFilterA(null); setFilterB(null); setPage(0); }}>{t('清除筛选', 'Clear filters')}</button>
          </div>
          <TextField label={t('搜索交易对', 'Search pair')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} placeholder="BTS/CNY" />
          <div className="pool-list-toolbar">
            <CheckRow checked={hideEmpty} onChange={() => { setHideEmpty((v) => !v); setPage(0); }} title={t('隐藏空池', 'Hide empty pools')} sub={t('双边储备均为 0 的池子默认隐藏', 'Pools with both reserves at 0 are hidden by default')} testid="pool-hide-empty" />
            <div className="pool-sort-row" data-testid="pool-sort">
              {([['tvl', t('TVL', 'TVL')], ['volume', t('24h 成交量', '24h volume')], ['apr', t('APR', 'APR')], ['fee', t('手续费', 'Fee')]] as Array<[PoolSortKey, string]>).map(([key, label]) => (
                <button key={key} type="button" className={`ghost ${sortKey === key ? 'on' : ''}`} data-testid={`pool-sort-${key}`} onClick={() => toggleSort(key)}>
                  {label}{sortKey === key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
                </button>
              ))}
            </div>
          </div>
          {loadingPools && shown.length === 0 ? <PageSkeleton label={t('正在加载全部流动池…', 'Loading every pool…')} testid="pool-list-skeleton" /> : (
            <p className="small muted pool-list-status">{t(`筛选到 ${shown.length} 个流动池`, `${shown.length} pools matched`)}<span className={metricsBusy ? undefined : 'pool-metrics-idle'}> · {t('正在估算 TVL / 成交量…', 'Estimating TVL / volume…')}</span></p>
          )}
          {shown.length > 0 ? (
            <>
              <div className="pool-table-wrap pool-table-desktop">
                <table className="pool-table" data-testid="pool-list">
                  <thead>
                    <tr>
                      <th>{t('流动池', 'Pool')}</th>
                      <th><span className="page-title-row"><button type="button" className={`pool-sort-th ${sortKey === 'tvl' ? 'on' : ''}`} onClick={() => toggleSort('tvl')}>{t('TVL', 'TVL')}</button><HelpTip text={zh ? POOL_TVL_TOOLTIP_ZH : POOL_TVL_TOOLTIP_EN} /></span></th>
                      <th><span className="page-title-row"><button type="button" className={`pool-sort-th ${sortKey === 'volume' ? 'on' : ''}`} onClick={() => toggleSort('volume')}>{t('24h 成交量', '24h volume')}</button><HelpTip text={zh ? POOL_VOLUME_TOOLTIP_ZH : POOL_VOLUME_TOOLTIP_EN} /></span></th>
                      <th><span className="page-title-row"><button type="button" className={`pool-sort-th ${sortKey === 'apr' ? 'on' : ''}`} onClick={() => toggleSort('apr')}>{t('估算 APR', 'Est. APR')}</button><HelpTip text={zh ? POOL_APR_TOOLTIP_ZH : POOL_APR_TOOLTIP_EN} /></span></th>
                      <th><button type="button" className={`pool-sort-th ${sortKey === 'fee' ? 'on' : ''}`} onClick={() => toggleSort('fee')}>{t('手续费', 'Fee')}</button></th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageSlice(shown, clampPage(page, shown.length)).map((p) => {
                      const row = p as PoolMarketRow;
                      const tvlText = `${formatMoney(row.tvl ?? null, s.currency)}${row.tvlEstimatedFromOneSide ? ` · ${t('估', 'est.')}` : ''}`;
                      return (
                      <tr key={p.id} className={poolId === p.id ? 'on' : ''} data-testid="pool-list-row" onClick={() => { setPoolId(p.id); setHeldMode('deposit'); setA(''); setB(''); setShare(''); setLpDrawer(true); }}>
                        <td><div className="pool-pair"><span className="icons"><AssetIcon symbol={p.assetA.symbol} size={28} /><AssetIcon symbol={p.assetB.symbol} size={28} /></span><div><div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}</div><div className="row-sub">V2</div></div></div></td>
                        <td data-testid="pool-tvl" title={row.tvlEstimatedFromOneSide ? t('仅一侧有价格，按 50/50 估算', 'Only one side is priced; estimated 50/50') : (zh ? POOL_TVL_TOOLTIP_ZH : POOL_TVL_TOOLTIP_EN)}><MetricValue value={tvlText} /></td>
                        <td data-testid="pool-volume" title={zh ? POOL_VOLUME_TOOLTIP_ZH : POOL_VOLUME_TOOLTIP_EN}><MetricValue value={formatMoney(row.volume24h ?? null, s.currency)} /></td>
                        <td data-testid="pool-apr" title={zh ? POOL_APR_TOOLTIP_ZH : POOL_APR_TOOLTIP_EN}><MetricValue value={formatPoolApr(row.apr ?? null)} /></td>
                        <td>{hundredthsToPercent(p.takerFeePercent ?? 0)}%</td>
                        <td onClick={(e) => e.stopPropagation()}><button type="button" className="pool-row-action" data-testid="pool-add-liquidity" onClick={() => { setPoolId(p.id); setHeldMode('deposit'); setA(''); setB(''); setShare(''); setLpDrawer(true); }}>{t('添加流动性', 'Add liquidity')}</button></td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="pool-card-list" data-testid="pool-list-mobile">
                {pageSlice(shown, clampPage(page, shown.length)).map((p) => {
                  const row = p as PoolMarketRow;
                  return (
                    <button key={p.id} type="button" className="pool-card" data-testid="pool-list-card" onClick={() => { setPoolId(p.id); setHeldMode('deposit'); setA(''); setB(''); setShare(''); setLpDrawer(true); }}>
                      <div className="pool-pair"><span className="icons"><AssetIcon symbol={p.assetA.symbol} size={28} /><AssetIcon symbol={p.assetB.symbol} size={28} /></span><div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}</div></div>
                      <div className="pool-card-metrics">
                        <span><span className="muted">TVL</span> <MetricValue value={formatMoney(row.tvl ?? null, s.currency)} /></span>
                        <span><span className="muted">{t('成交量', 'Volume')}</span> <MetricValue value={formatMoney(row.volume24h ?? null, s.currency)} /></span>
                        <span><span className="muted">APR</span> <MetricValue value={formatPoolApr(row.apr ?? null)} /></span>
                        <span><span className="muted">{t('手续费', 'Fee')}</span> {hundredthsToPercent(p.takerFeePercent ?? 0)}%</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
            </>
          ) : null}
          {shown.length === 0 && !loadingPools ? <EmptyState text={t('没有符合筛选条件的流动池。', 'No pools match these filters.')} testid="pool-list-empty" /> : null}
        </section>
      ) : null}

      {view === 'mine' ? (
        <>
          <section className="card">
            <h3>{t('我创建的池子', 'Pools I created')}</h3>
            {loadingPools && shown.length === 0 ? <PageSkeleton label={t('正在加载全部流动池…', 'Loading every pool…')} testid="pool-mine-skeleton" rows={3} /> : <p className="small muted">{t(`当前账户创建的流动池 ${shown.length} 个`, `${shown.length} pools created by this account`)}</p>}
            {shown.length === 0 && !loadingPools ? (
              <EmptyState text={t('当前账户还没有创建流动池。', 'This account has not created a pool yet.')} action={t('去创建', 'Create one')} onAction={() => switchView('create')} testid="pools-empty" />
            ) : (
              <div className="picker" data-testid="pool-held">
                {shown.map((p) => {
                  const bal = poolBals[p.id];
                  return (
                    <div key={p.id} className={`pick-row ${poolId === p.id ? 'on' : ''}`} data-testid="pool-mine-row">
                      <button type="button" className="pick-row" style={{ background: 'transparent', padding: 0 }} onClick={() => { setPoolId(p.id); setEditId(''); }}>
                        <AssetIcon symbol={p.assetA.symbol} />
                        <div>
                          <div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}</div>
                          <div className="row-sub">{p.share.symbol} · {t('创建者', 'Creator')} {p.ownerName || p.owner || '—'}{bal ? ` · ${bal.empty ? t('可删除', 'Can delete') : t('仍有储备', 'Has reserves')}` : ''}</div>
                        </div>
                        <AssetIcon symbol={p.assetB.symbol} size={28} />
                      </button>
                      <div className="row-actions">
                        <button type="button" className="ghost" data-testid="pool-edit-fee" onClick={() => { setPoolId(p.id); setEditId(p.id); }}>{t('修改费率', 'Update fees')}</button>
                        <button type="button" className="danger" data-testid="pool-delete-row" disabled={!s.canSign || busy || !bal?.empty} onClick={() => {
                          void (async () => {
                            if (!(await confirmAction(t('确认删除这个流动池？此操作不可撤销。', 'Delete this pool? This cannot be undone.'), { danger: true }))) return;
                            if (!s.viewed) return;
                            setBusy(true); setErr(null);
                            try { await s.sign([['liquidity_pool_delete', { fee: FEE, account: s.viewed.id, pool: p.id, extensions: [] }]]); }
                            catch (e) { setErr((e as Error).message); }
                            finally { setBusy(false); }
                          })();
                        }}>{t('删除', 'Delete')}</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          {editId && data && data.pool.id === editId ? (
            <section className="card stack" data-testid="pool-edit-form">
              <h3>{t('修改费率', 'Update fees')} · {data.assetA.symbol}/{data.assetB.symbol}</h3>
              <p className="muted">{t('只有流动池创建者可以修改费率。费率按百分比填写。撤资手续费只能保持原值或改为 0。若当前撤资手续费不是 0，修改兑换手续费时必须同时把撤资手续费改为 0。', 'Only the pool creator can update fees. Enter fees as a percent. The withdrawal fee can stay unchanged or become 0. If it is currently nonzero, changing the swap fee also requires setting the withdrawal fee to 0.')}</p>
              <AmountField label={t('兑换手续费（%）', 'Swap fee (%)')} value={takerFee} onChange={setTakerFee} testid="pool-taker-fee" />
              <AmountField label={t('撤资手续费（%）', 'Withdrawal fee (%)')} value={withdrawFee} onChange={setWithdrawFee} testid="pool-withdraw-fee" hint={t('只能保持原值或改为 0', 'Keep the current value, or set it to 0')} />
              {err ? <div className="banner bad">{err}</div> : null}
              <ProposeToggle />
              <div className="actions">
                <button type="button" className="primary" data-testid="pool-update-submit" disabled={!s.canSign || busy || !data || !isOwner} onClick={() => void (async () => {
                  if (!s.viewed || !data) return;
                  setBusy(true); setErr(null);
                  try {
                    const fees = buildPoolFeeUpdate({
                      currentTaker: data.pool.taker_fee_percent,
                      currentWithdrawal: data.pool.withdrawal_fee_percent,
                      takerText: takerFee,
                      withdrawalText: withdrawFee,
                    });
                    await s.sign([['liquidity_pool_update', {
                      fee: FEE, account: s.viewed.id, pool: data.pool.id,
                      ...fees,
                      extensions: [],
                    }]]);
                  } catch (e) { setErr((e as Error).message); }
                  finally { setBusy(false); }
                })()}>{submitText}</button>
              </div>
              <SubmitHint hint={updateHint} />
              <SubmitHint hint={deleteHint && !poolEmpty ? deleteHint : null} />
            </section>
          ) : null}
        </>
      ) : null}

      {view === 'create' ? (
        <section className="card">
          <div className="stack">
            <h3>{t('创建原生池', 'Create native pool')}</h3>
            <AssetPickerField label={t('资产 A', 'Asset A')} value={assetA} onChange={setAssetA} testid="pool-create-a" exclude={assetB?.id} />
            <AssetPickerField label={t('资产 B', 'Asset B')} value={assetB} onChange={setAssetB} testid="pool-create-b" exclude={assetA?.id} />
            <div className="two-col">
              <AmountField label={t('兑换手续费（%）', 'Swap fee (%)')} value={takerCreate} onChange={setTakerCreate} testid="pool-create-taker" />
              <AmountField label={t('撤资手续费（%）', 'Withdrawal fee (%)')} value={withdrawCreate} onChange={setWithdrawCreate} testid="pool-create-withdraw" />
            </div>
            <CapsuleTabs value={shareMode} onChange={setShareMode} items={[['new', t('新建份额资产', 'New share asset')], ['existing', t('使用已有份额资产', 'Use existing share asset')]]} />
            {shareMode === 'new' ? <TextField label={t('份额资产符号', 'Share asset symbol')} value={shareSym} onChange={(v) => setShareSym(v.toUpperCase())} testid="pool-create-share" /> : (
              <>
                <TextField label={t('已有份额资产符号或 ID', 'Existing share asset symbol or id')} value={existingShare} onChange={setExistingShare} testid="pool-create-existing" />
                <div className="picker">
                  {issued.filter((a) => !a.bitasset).map((a) => (
                    <button key={a.id} type="button" className={`pick-row ${existingShare === a.id || existingShare === a.symbol ? 'on' : ''}`} onClick={() => setExistingShare(a.id)}>
                      <AssetIcon symbol={a.symbol} />
                      <div><div className="row-title">{a.symbol}</div></div>
                    </button>
                  ))}
                </div>
              </>
            )}
            <AmountField label={t('首次注资 A（可选）', 'Initial deposit A (optional)')} value={depA} onChange={setDepA} />
            <AmountField label={t('首次注资 B（可选）', 'Initial deposit B (optional)')} value={depB} onChange={setDepB} />
            {err ? <div className="banner bad">{err}</div> : null}
            <ProposeToggle />
            <div className="actions"><button type="button" className="primary" data-testid="pool-create-submit" disabled={!s.canSign || busy} onClick={() => void submitCreate()}>{submitText}</button></div>
            <SubmitHint hint={!s.canSign ? s.signHint : null} />
          </div>
        </section>
      ) : null}

      <ActionDrawer
        open={lpDrawer && !!poolId}
        title={heldMode === 'withdraw' ? t('撤出流动性', 'Withdraw liquidity') : t('添加流动性', 'Add liquidity')}
        onClose={() => { setLpDrawer(false); }}
        testid="pool-lp-drawer"
        footer={(
          <ConnectSubmit testid="pool-submit" disabled={busy || !data || (heldMode === 'deposit' && short)} busy={busy} onClick={() => void submitLp()}>
            {submitText}
          </ConnectSubmit>
        )}
      >
        <div className="stack" data-testid="pool-v2-inline">
          {data ? (
            <>
              <div className="hero-id"><AssetIcon symbol={data.assetA.symbol} /><div><h3>{data.assetA.symbol}/{data.assetB.symbol}<span className="share-pill">{data.share.symbol}</span></h3><p className="muted">{t('份额', 'Shares')} {formatDisplayAmount(data.userShares, data.share.precision)} {data.share.symbol} · {t('创建者', 'Creator')} {ownerName || data.owner}</p>
              <p className="muted" data-testid="pool-detail-reserves">{t('储备', 'Reserves')} {formatDisplayAmount(data.pool.balance_a, data.assetA.precision)} {data.assetA.symbol} · {formatDisplayAmount(data.pool.balance_b, data.assetB.precision)} {data.assetB.symbol}</p>
              {(() => {
                const valuedDetail = poolValues[data.pool.id];
                const fallback = valuedDetail ?? (() => {
                  const amounts = poolShareUnderlying({
                    shares: BigInt(data.userShares || '0'),
                    supply: BigInt(data.shareSupply || '0'),
                    balanceA: BigInt(data.pool.balance_a || '0'),
                    balanceB: BigInt(data.pool.balance_b || '0'),
                  });
                  return { amountA: amounts.amountA.toString(), amountB: amounts.amountB.toString(), assetA: data.assetA, assetB: data.assetB, fiat: null as number | null, estimatedFromOneSide: false };
                })();
                return <p className="muted" data-testid="pool-v2-detail-value">{t('对应资产', 'Underlying')} {formatPoolShareAmounts(fallback)} · {t('估算价值', 'Estimated value')} {formatMoney(fallback.fiat, s.currency)}{fallback.estimatedFromOneSide ? ` · ${t('仅一侧有价格，按 50/50 估算', 'Only one side is priced; estimated 50/50')}` : ''}</p>;
              })()}
              </div></div>
              <CapsuleTabs value={heldMode} onChange={setHeldMode} items={[['deposit', t('注资', 'Deposit')], ['withdraw', t('撤资', 'Withdraw')]]} />
              {heldMode === 'deposit' ? (
                <div className="stack">
                  <p className="small muted">{t('可用余额', 'Available')} {formatDisplayAmount(data.balanceA, data.assetA.precision)} {data.assetA.symbol} · {formatDisplayAmount(data.balanceB, data.assetB.precision)} {data.assetB.symbol}</p>
                  <AmountField label={data.assetA.symbol} value={aStr} onChange={onA} unit={data.assetA.symbol} icon={data.assetA.symbol} testid="pool-amount-a" />
                  <PercentRow testidPrefix="pool-amount-a-pct" onPick={(n) => fillPct('A', n)} />
                  <AmountField label={data.assetB.symbol} value={bStr} onChange={onB} unit={data.assetB.symbol} icon={data.assetB.symbol} testid="pool-amount-b" />
                  <PercentRow testidPrefix="pool-amount-b-pct" onPick={(n) => fillPct('B', n)} />
                  {feeReserved ? <p className="small muted" data-testid="fee-reserved">{t('已预留预估手续费', 'Estimated fee reserved')}</p> : null}
                  {short ? <div className="banner bad">{t('余额不足', 'Insufficient balance')}</div> : null}
                  {depositQuote ? (
                    <div className="small" data-testid="pool-deposit-quote">
                      <p>{t('实扣', 'Paid')} {formatDisplayAmount(depositQuote.paidA, data.assetA.precision)} {data.assetA.symbol} · {formatDisplayAmount(depositQuote.paidB, data.assetB.precision)} {data.assetB.symbol}</p>
                      <p>{t('预计份额', 'Estimated shares')} {formatDisplayAmount(depositQuote.shares, data.share.precision)} {data.share.symbol}</p>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="stack">
                  <AmountField label={t('撤出份额', 'Shares to withdraw')} value={shareStr} onChange={setShare} unit={data.share.symbol} icon={data.share.symbol} testid="pool-shares" />
                  <PercentRow testidPrefix="pool-shares-pct" onPick={fillSharePct} />
                  {withdrawQuote ? (
                    <div className="small" data-testid="pool-withdraw-quote">
                      <p>{t('赎回费', 'Withdrawal fee')} {formatDisplayAmount(withdrawQuote.feeA.toString(), data.assetA.precision)} {data.assetA.symbol} · {formatDisplayAmount(withdrawQuote.feeB.toString(), data.assetB.precision)} {data.assetB.symbol}</p>
                      <p>{t('预计取回', 'Estimated receive')} {formatDisplayAmount(withdrawQuote.receiveA.toString(), data.assetA.precision)} {data.assetA.symbol} · {formatDisplayAmount(withdrawQuote.receiveB.toString(), data.assetB.precision)} {data.assetB.symbol}</p>
                    </div>
                  ) : null}
                </div>
              )}
              {err ? <div className="banner bad">{err}</div> : null}
              <ProposeToggle />
              <ChainIdNote id={data.pool.id} />
            </>
          ) : <PageSkeleton label={t('正在读取流动池…', 'Loading pool…')} testid="pool-drawer-skeleton" rows={3} />}
        </div>
      </ActionDrawer>
    </div>
  );
}
