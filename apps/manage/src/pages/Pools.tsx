import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { compilePoolCreate, DEFAULT_TAKER_FEE_TEXT, DEFAULT_WITHDRAWAL_FEE_TEXT, defaultShareSupplyWhole, DEFAULT_SHARE_PRECISION, type ShareAssetSnapshot } from '../../../../src/lib/pool-create';
import { proportionalDeposit, quoteDeposit, quoteWithdraw } from '../../../../src/lib/swap';
import { isLifetimeMember } from '../../../../src/lib/defi-ops';
import { chain } from '../lib/chain';
import { listIssuedAssets, listPools, loadAccountObject, loadOverview, loadPool, lookupAsset, nextIds, type AssetRef, type PoolChoice, type PoolShareRow } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { hundredthsToPercent } from '../lib/fees';
import { buildPoolFeeUpdate } from '../lib/pool-update';
import { clampPage, pageCount, pageSlice } from '../lib/list';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, EmptyState, Pager, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import { filterPoolsByAssets } from '../lib/pool-filter';
import { PoolGridPanel } from './PoolGrid';
import './pools.css';

type Tab = 'list' | 'held' | 'mine' | 'create';
type HeldMode = 'deposit' | 'withdraw';
type RangeMode = 'full' | 'custom';

export function PoolsPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const initialTab: Tab = s.route.mode === 'create' ? 'create' : s.route.mode === 'mine' || s.route.mode === 'update' || s.route.mode === 'delete' ? 'mine' : s.route.mode === 'held' || s.route.mode === 'deposit' || s.route.mode === 'withdraw' || /^1\.19\.\d+$/.test(s.route.pool) ? 'held' : 'list';
  const [tab, setTab] = useState<Tab>(initialTab);
  const customMode = s.route.mode === 'custom' || s.route.mode === 'custom-create' || /^[0-9a-f]{32}$/.test(s.route.pool);
  const [range, setRange] = useState<RangeMode>(customMode ? 'custom' : 'full');
  const [filterA, setFilterA] = useState<AssetRef | null>(null);
  const [filterB, setFilterB] = useState<AssetRef | null>(null);
  const [heldMode, setHeldMode] = useState<HeldMode>(s.route.mode === 'withdraw' ? 'withdraw' : 'deposit');
  const [takerFee, setTakerFee] = useState('');
  const [withdrawFee, setWithdrawFee] = useState('');
  const [poolId, setPoolId] = useState(s.route.pool || '');
  const [data, setData] = useState<Awaited<ReturnType<typeof loadPool>> | null>(null);
  const [aStr, setA] = useState('');
  const [bStr, setB] = useState('');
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
  const [pickerOpen, setPickerOpen] = useState(true);
  const [editId, setEditId] = useState('');
  const [poolBals, setPoolBals] = useState<Record<string, { a: string; b: string; empty: boolean }>>({});

  useEffect(() => { if (/^1\.19\.\d+$/.test(s.route.pool)) setPoolId(s.route.pool); }, [s.route.pool]);
  useEffect(() => {
    if (s.route.mode === 'custom' || s.route.mode === 'custom-create' || /^[0-9a-f]{32}$/.test(s.route.pool)) setRange('custom');
    if (s.route.mode === 'create') setTab('create');
    else if (s.route.mode === 'mine' || s.route.mode === 'update' || s.route.mode === 'delete') setTab('mine');
    else if (s.route.mode === 'withdraw') { setTab('held'); setHeldMode('withdraw'); }
    else if (s.route.mode === 'deposit' || /^1\.19\.\d+$/.test(s.route.pool)) setTab('held');
    else if (s.route.mode === 'held') setTab('held');
    else if (s.route.mode === 'list' || !s.route.mode) setTab((cur) => (s.route.pool ? cur : 'list'));
  }, [s.route.mode, s.route.pool]);
  useEffect(() => {
    setLoadingPools(true);
    void listPools().then(setChoices, () => setChoices([])).finally(() => setLoadingPools(false));
  }, [s.network, s.refreshKey]);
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
      if (!poolId && d.pools[0] && tab === 'held') setPoolId(d.pools[0].poolId);
    }).catch(() => setHeld([]));
    void listIssuedAssets(s.viewed.id).then(setIssued).catch(() => setIssued([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    if (!poolId || !/^1\.19\.\d+$/.test(poolId) || !s.viewed) { setData(null); return; }
    void loadPool(poolId, s.viewed.id).then(async (row) => {
      setData(row);
      setTakerFee(hundredthsToPercent(row.pool.taker_fee_percent));
      setWithdrawFee(hundredthsToPercent(row.pool.withdrawal_fee_percent));
      if (row.owner) {
        const acc = await loadAccountObject(row.owner).catch(() => null);
        setOwnerName(acc ? String(acc.name ?? row.owner) : row.owner);
      } else setOwnerName('');
    }, (e) => setErr((e as Error).message));
  }, [poolId, s.viewed?.id, s.refreshKey]);

  const mine = useMemo(() => (s.viewed ? choices.filter((p) => p.owner === s.viewed!.id) : []), [choices, s.viewed]);
  useEffect(() => {
    if (tab !== 'mine' || !mine.length) return;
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
  }, [tab, mine, s.refreshKey]);

  useEffect(() => {
    if (tab !== 'mine') return;
    if (poolId && !mine.some((p) => p.id === poolId)) { setPoolId(''); setEditId(''); setData(null); }
    if (mine.length === 1) setPoolId(mine[0]!.id);
    setPickerOpen(true);
  }, [tab, poolId, mine]);

  const shown = useMemo(() => {
    const q = query.trim().toUpperCase();
    const heldIds = new Set(held.map((p) => p.poolId));
    const heldChoices: PoolChoice[] = held.map((p) => {
      const full = choices.find((c) => c.id === p.poolId);
      return full ?? { id: p.poolId, assetA: p.assetA, assetB: p.assetB, share: p.share, owner: '' };
    });
    const merged: PoolChoice[] = tab === 'mine' ? mine : tab === 'list' ? choices : q ? [
      ...heldChoices,
      ...choices.filter((p) => !heldIds.has(p.id)),
    ] : heldChoices;
    const filtered = tab === 'list' ? filterPoolsByAssets(merged, filterA?.id, filterB?.id) : merged;
    if (!q) return filtered;
    return filtered.filter((p) => `${p.assetA.symbol}/${p.assetB.symbol} ${p.share.symbol} ${p.id} ${p.ownerName ?? ''} ${p.owner}`.toUpperCase().includes(q));
  }, [choices, held, query, tab, mine, filterA?.id, filterB?.id]);

  const isOwner = !!(s.viewed && data && data.owner === s.viewed.id);
  const poolEmpty = !!(data && BigInt(data.pool.balance_a) === 0n && BigInt(data.pool.balance_b) === 0n);

  const switchTab = (next: Tab) => {
    setTab(next);
    setQuery('');
    setPage(0);
    setErr(null);
    setPickerOpen(true);
    if (next === 'mine') {
      if (!mine.some((p) => p.id === poolId)) { setPoolId(''); setEditId(''); setData(null); }
      setPickerOpen(true);
    }
    if (next === 'create') { setPoolId(''); setData(null); }
  };

  const onA = (v: string) => {
    setA(v);
    if (data && v) {
      try { setB(formatAmount(proportionalDeposit(data.pool, true, parseAmount(v, data.assetA.precision)).toString(), data.assetB.precision).replace(/,/g, '')); } catch { /* keep */ }
    }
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

  return (
    <div className="stack" data-testid="page-pools">
      <section className="card">
        <div className="page-head"><h2>{t('流动池', 'Pools')}</h2></div>
        <div className="pool-range" data-testid="pool-range">
          <button type="button" className={range === 'full' ? 'on' : ''} data-testid="range-full" onClick={() => setRange('full')}>{t('全区间', 'Full range')}</button>
          <button type="button" className={range === 'custom' ? 'on' : ''} data-testid="range-custom" onClick={() => { setRange('custom'); s.go('pools', { mode: 'custom', pool: '' }); }}>{t('自定义区间', 'Custom range')}</button>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>{range === 'full' ? t('全区间就是链上常量乘积流动池，覆盖全部价格。', 'Full range is the native constant-product pool and covers every price.') : t('自定义区间把每个网格策略封装成仓位 NFT，用限价单网格覆盖你选定的价格范围。', 'Custom range wraps each grid strategy as a position NFT and covers the price band you choose with limit orders.')}</p>
        {range === 'full' ? <CapsuleTabs value={tab} onChange={switchTab} items={[['list', t('全部流动池', 'All pools')], ['held', t('我参与的池子', 'Pools I joined')], ['mine', t('我创建的池子', 'Pools I created')], ['create', t('创建', 'Create')]]} testid="pool-tabs" /> : null}
      </section>
      {range === 'custom' ? <PoolGridPanel /> : tab !== 'create' ? (
        <>
          <section className="card">
            <h3>{tab === 'mine' ? t('我创建的池子', 'Pools I created') : tab === 'list' ? t('选择流动池', 'Choose a pool') : t('选择流动池', 'Choose a pool')}</h3>
            {tab === 'held' ? <p className="muted">{t('默认只列出当前账户持有份额的池子。搜索交易对可以浏览全部流动池并注资。', 'By default only pools where this account holds shares are listed. Search a pair to browse every pool and deposit.')}</p> : null}
            {tab === 'list' ? (
              <div className="pool-filters" data-testid="pool-filters">
                <AssetPickerField label={t('资产 A', 'Asset A')} value={filterA} onChange={(a) => { setFilterA(a); setPage(0); }} testid="pool-filter-a" exclude={filterB?.id} />
                <AssetPickerField label={t('资产 B', 'Asset B')} value={filterB} onChange={(a) => { setFilterB(a); setPage(0); }} testid="pool-filter-b" exclude={filterA?.id} />
                <button type="button" className="ghost" data-testid="pool-filter-clear" onClick={() => { setFilterA(null); setFilterB(null); setPage(0); }}>{t('清除筛选', 'Clear filters')}</button>
              </div>
            ) : null}
            <TextField label={t('搜索交易对', 'Search pair')} value={query} onChange={(v) => { setQuery(v); setPage(0); setPickerOpen(true); }} placeholder="BTS/CNY" />
            <p className="small muted">{loadingPools ? t('正在加载全部流动池…', 'Loading every pool…') : tab === 'mine' ? t(`当前账户创建的流动池 ${shown.length} 个`, `${shown.length} pools created by this account`) : tab === 'list' ? t(`筛选到 ${shown.length} 个流动池`, `${shown.length} pools matched`) : query.trim() ? t(`搜索到 ${shown.length} 个流动池`, `${shown.length} pools matched`) : t(`当前账户参与的流动池 ${shown.length} 个`, `${shown.length} pools joined by this account`)}</p>
            {tab === 'mine' && shown.length === 0 && !loadingPools ? (
              <EmptyState text={t('当前账户还没有创建流动池。', 'This account has not created a pool yet.')} action={t('去创建', 'Create one')} onAction={() => switchTab('create')} testid="pools-empty" />
            ) : null}
            {tab === 'held' && shown.length === 0 && !loadingPools && !query.trim() ? (
              <EmptyState text={t('当前账户还没有参与的流动池。可以搜索交易对来注资。', 'This account has not joined a pool yet. Search a pair to deposit.')} testid="pools-held-empty" />
            ) : null}
            {tab === 'list' && shown.length > 0 ? (
              <>
                <div className="pool-table-wrap">
                  <table className="pool-table" data-testid="pool-list">
                    <thead><tr><th>{t('流动池', 'Pool')}</th><th>{t('类型', 'Type')}</th><th>{t('兑换手续费', 'Swap fee')}</th><th>{t('储备', 'Reserves')}</th><th>{t('创建者', 'Creator')}</th></tr></thead>
                    <tbody>
                      {pageSlice(shown, clampPage(page, shown.length)).map((p) => (
                        <tr key={p.id} className={poolId === p.id ? 'on' : ''} data-testid="pool-list-row" onClick={() => { setPoolId(p.id); setHeldMode('deposit'); }}>
                          <td><div className="pool-pair"><span className="icons"><AssetIcon symbol={p.assetA.symbol} size={28} /><AssetIcon symbol={p.assetB.symbol} size={28} /></span><div><div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}</div><div className="row-sub">{p.id}</div><div className="row-sub pool-reserve-mobile">{formatAmount(p.balanceA ?? 0, p.assetA.precision)} {p.assetA.symbol} · {formatAmount(p.balanceB ?? 0, p.assetB.precision)} {p.assetB.symbol}</div></div></div></td>
                          <td>V2</td>
                          <td>{hundredthsToPercent(p.takerFeePercent ?? 0)}%</td>
                          <td className="row-sub pool-reserve-desktop">{formatAmount(p.balanceA ?? 0, p.assetA.precision)} {p.assetA.symbol}<br />{formatAmount(p.balanceB ?? 0, p.assetB.precision)} {p.assetB.symbol}</td>
                          <td className="row-sub">{p.ownerName || p.owner || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
              </>
            ) : null}
            {tab === 'list' && shown.length === 0 && !loadingPools ? <EmptyState text={t('没有符合筛选条件的流动池。', 'No pools match these filters.')} testid="pool-list-empty" /> : null}
            {tab !== 'list' && (tab === 'mine' || pickerOpen || !poolId) && shown.length > 0 ? (
              <>
                <div className="picker" data-testid="pool-held">
                  {pageSlice(shown, clampPage(page, shown.length)).map((p) => {
                    const bal = poolBals[p.id];
                    return (
                      <div key={p.id} className={`pick-row ${poolId === p.id ? 'on' : ''}`} data-testid={tab === 'mine' ? 'pool-mine-row' : undefined}>
                        <button type="button" className="pick-row" style={{ background: 'transparent', padding: 0 }} onClick={() => { setPoolId(p.id); setPickerOpen(false); if (tab === 'mine') setEditId(''); }}>
                          <AssetIcon symbol={p.assetA.symbol} />
                          <div>
                            <div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}</div>
                            <div className="row-sub">{p.share.symbol} · {p.id} · {t('创建者', 'Creator')} {p.ownerName || p.owner || '—'}{tab === 'mine' && bal ? ` · ${t('余额', 'Balance')} ${bal.a} / ${bal.b} · ${bal.empty ? t('可删除', 'Can delete') : t('余额不为 0，不能删除', 'Balances are not zero, cannot delete')}` : ''}</div>
                          </div>
                          <AssetIcon symbol={p.assetB.symbol} size={28} />
                        </button>
                        {tab === 'mine' ? (
                          <div className="row-actions">
                            <button type="button" className="ghost" data-testid="pool-edit-fee" onClick={() => { setPoolId(p.id); setEditId(p.id); setPickerOpen(false); }}>{t('修改费率', 'Update fees')}</button>
                            <button type="button" className="danger" data-testid="pool-delete-row" disabled={!s.canSign || busy || !bal?.empty} onClick={() => {
                              if (!confirmAction(t('确认删除这个流动池？此操作不可撤销。', 'Delete this pool? This cannot be undone.'))) return;
                              void (async () => {
                                if (!s.viewed) return;
                                setBusy(true); setErr(null);
                                try { await s.sign([['liquidity_pool_delete', { fee: FEE, account: s.viewed.id, pool: p.id, extensions: [] }]]); }
                                catch (e) { setErr((e as Error).message); }
                                finally { setBusy(false); }
                              })();
                            }}>{t('删除', 'Delete')}</button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
              </>
            ) : tab === 'held' && poolId ? <div className="actions"><button type="button" className="ghost" onClick={() => setPickerOpen(true)}>{t('更换流动池', 'Change pool')}</button></div> : null}
          </section>
          {tab === 'held' || (tab === 'list' && poolId) ? (
            <section className="card">
              {data ? <div className="hero-id" style={{ marginBottom: 14 }}><AssetIcon symbol={data.assetA.symbol} /><div><h3>{data.assetA.symbol}/{data.assetB.symbol}</h3><p className="muted">{t('份额', 'Shares')} {formatAmount(data.userShares, data.share.precision)} {data.share.symbol} · {t('创建者', 'Creator')} {ownerName || data.owner}</p></div></div> : <p className="muted">{t('请先选择一个流动池。', 'Choose a pool first.')}</p>}
              <CapsuleTabs value={heldMode} onChange={setHeldMode} items={[['deposit', t('注资', 'Deposit')], ['withdraw', t('撤资', 'Withdraw')]]} />
              {heldMode === 'deposit' ? (
                <div className="stack">
                  <AmountField label={data?.assetA.symbol ?? 'A'} value={aStr} onChange={onA} unit={data?.assetA.symbol} icon={data?.assetA.symbol} testid="pool-amount-a" />
                  <AmountField label={data?.assetB.symbol ?? 'B'} value={bStr} onChange={setB} unit={data?.assetB.symbol} icon={data?.assetB.symbol} testid="pool-amount-b" />
                </div>
              ) : (
                <AmountField label={t('撤出份额', 'Shares to withdraw')} value={shareStr} onChange={setShare} unit={data?.share.symbol} icon={data?.share.symbol} testid="pool-shares" />
              )}
              {err ? <div className="banner bad">{err}</div> : null}
              <div className="actions">
                <button type="button" className="primary" data-testid="pool-submit" disabled={!s.canSign || busy || !data} onClick={() => void submitLp()}>{submitText}</button>
              </div>
              <SubmitHint hint={!s.canSign ? s.signHint : !data ? t('请先选择一个流动池。', 'Choose a pool first.') : null} />
            </section>
          ) : null}
          {tab === 'mine' && editId && data && data.pool.id === editId ? (
            <section className="card stack" data-testid="pool-edit-form">
              <h3>{t('修改费率', 'Update fees')} · {data.assetA.symbol}/{data.assetB.symbol}</h3>
              <p className="muted">{t('只有流动池创建者可以修改费率。费率按百分比填写。撤资手续费只能保持原值或改为 0。若当前撤资手续费不是 0，修改兑换手续费时必须同时把撤资手续费改为 0。', 'Only the pool creator can update fees. Enter fees as a percent. The withdrawal fee can stay unchanged or become 0. If it is currently nonzero, changing the swap fee also requires setting the withdrawal fee to 0.')}</p>
              <AmountField label={t('兑换手续费（%）', 'Swap fee (%)')} value={takerFee} onChange={setTakerFee} testid="pool-taker-fee" />
              <AmountField label={t('撤资手续费（%）', 'Withdrawal fee (%)')} value={withdrawFee} onChange={setWithdrawFee} testid="pool-withdraw-fee" hint={t('只能保持原值或改为 0', 'Keep the current value, or set it to 0')} />
              {err ? <div className="banner bad">{err}</div> : null}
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
      ) : (
        <section className="card">
          <div className="stack">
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
                      <div><div className="row-title">{a.symbol}</div><div className="row-sub">{a.id}</div></div>
                    </button>
                  ))}
                </div>
              </>
            )}
            <AmountField label={t('首次注资 A（可选）', 'Initial deposit A (optional)')} value={depA} onChange={setDepA} />
            <AmountField label={t('首次注资 B（可选）', 'Initial deposit B (optional)')} value={depB} onChange={setDepB} />
            {err ? <div className="banner bad">{err}</div> : null}
            <div className="actions"><button type="button" className="primary" data-testid="pool-create-submit" disabled={!s.canSign || busy} onClick={() => void submitCreate()}>{submitText}</button></div>
            <SubmitHint hint={!s.canSign ? s.signHint : null} />
          </div>
        </section>
      )}
    </div>
  );
}
