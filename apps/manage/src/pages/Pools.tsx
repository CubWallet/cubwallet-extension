import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { compilePoolCreate, DEFAULT_TAKER_FEE_TEXT, DEFAULT_WITHDRAWAL_FEE_TEXT, defaultShareSupplyWhole, DEFAULT_SHARE_PRECISION } from '../../../../src/lib/pool-create';
import { proportionalDeposit, quoteDeposit, quoteWithdraw } from '../../../../src/lib/swap';
import { isLifetimeMember } from '../../../../src/lib/defi-ops';
import { listPools, loadAccountObject, loadOverview, loadPool, lookupAsset, nextIds, type AssetRef, type PoolChoice, type PoolShareRow } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { hundredthsToPercent, percentToHundredths } from '../lib/fees';
import { clampPage, pageCount, pageSlice } from '../lib/list';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, Pager, TextField } from '../components/ui';

export function PoolsPage() {
  const t = useT();
  const s = useSession();
  const initialTab = s.route.mode === 'create' || s.route.mode === 'update' || s.route.mode === 'delete' ? s.route.mode : 'deposit';
  const [tab, setTab] = useState<'deposit' | 'withdraw' | 'create' | 'update' | 'delete'>(initialTab);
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
  const [depA, setDepA] = useState('');
  const [depB, setDepB] = useState('');
  const [held, setHeld] = useState<PoolShareRow[]>([]);
  const [choices, setChoices] = useState<PoolChoice[]>([]);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);

  useEffect(() => { if (s.route.pool) setPoolId(s.route.pool); }, [s.route.pool]);
  useEffect(() => {
    if (s.route.mode === 'create' || s.route.mode === 'update' || s.route.mode === 'delete') setTab(s.route.mode);
  }, [s.route.mode]);
  useEffect(() => {
    setLoadingPools(true);
    void listPools().then(setChoices, () => setChoices([])).finally(() => setLoadingPools(false));
  }, [s.network]);
  useEffect(() => {
    void Promise.all([lookupAsset('BTS'), lookupAsset('CNY')]).then(([a, b]) => {
      if (a) setAssetA({ id: a.id, symbol: a.symbol, precision: a.precision });
      if (b) setAssetB({ id: b.id, symbol: b.symbol, precision: b.precision });
    }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    if (!s.viewed) { setHeld([]); return; }
    void loadOverview(s.viewed).then((d) => {
      setHeld(d.pools);
      if (!poolId && d.pools[0]) setPoolId(d.pools[0].poolId);
    }).catch(() => setHeld([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    if (!poolId || !/^1\.19\.\d+$/.test(poolId) || !s.viewed) { setData(null); return; }
    void loadPool(poolId, s.viewed.id).then((row) => {
      setData(row);
      setTakerFee(hundredthsToPercent(row.pool.taker_fee_percent));
      setWithdrawFee(hundredthsToPercent(row.pool.withdrawal_fee_percent));
    }, (e) => setErr((e as Error).message));
  }, [poolId, s.viewed?.id, s.refreshKey]);

  const shown = useMemo(() => {
    const q = query.trim().toUpperCase();
    const heldIds = new Set(held.map((p) => p.poolId));
    const merged: PoolChoice[] = [
      ...held.map((p) => ({ id: p.poolId, assetA: p.assetA, assetB: p.assetB, share: p.share })),
      ...choices.filter((p) => !heldIds.has(p.id)),
    ];
    if (!q) return merged;
    return merged.filter((p) => `${p.assetA.symbol}/${p.assetB.symbol} ${p.id}`.toUpperCase().includes(q));
  }, [choices, held, query]);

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
      if (tab === 'deposit') {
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
      const plan = compilePoolCreate({
        accountId: s.viewed.id,
        assetA: { id: a.id, symbol: a.symbol, precision: a.precision },
        assetB: { id: b.id, symbol: b.symbol, precision: b.precision },
        takerFeeText: DEFAULT_TAKER_FEE_TEXT,
        withdrawalFeeText: DEFAULT_WITHDRAWAL_FEE_TEXT,
        shareMode: 'new',
        newSymbol: shareSym || `${a.symbol}.${b.symbol}`.slice(0, 16),
        newPrecision: DEFAULT_SHARE_PRECISION,
        newMaxSupplyWhole: defaultShareSupplyWhole(DEFAULT_SHARE_PRECISION),
        newDescription: '',
        nextAssetId: ids.nextAssetId,
        existing: null,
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

  return (
    <div className="stack" data-testid="page-pools">
      <section className="card">
        <div className="page-head"><h2>{t('流动池', 'Pools')}</h2></div>
        <CapsuleTabs value={tab} onChange={setTab} items={[['deposit', t('注资', 'Deposit')], ['withdraw', t('撤资', 'Withdraw')], ['create', t('创建流动池', 'Create pool')], ['update', t('修改费率', 'Update fees')], ['delete', t('删除流动池', 'Delete pool')]]} />
      </section>
      {tab !== 'create' ? (
        <>
          <section className="card">
            <h3>{t('选择流动池', 'Choose a pool')}</h3>
            <TextField label={t('搜索交易对', 'Search pair')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} placeholder="BTS/CNY" />
            <p className="small muted">{loadingPools ? t('正在加载全部流动池…', 'Loading every pool…') : t(`共 ${choices.length} 个流动池`, `${choices.length} pools`)}</p>
            <div className="picker" data-testid="pool-held">
              {pageSlice(shown, clampPage(page, shown.length)).map((p) => (
                <button key={p.id} type="button" className={`pick-row ${poolId === p.id ? 'on' : ''}`} onClick={() => setPoolId(p.id)}>
                  <AssetIcon symbol={p.assetA.symbol} />
                  <div><div className="row-title">{p.assetA.symbol}/{p.assetB.symbol}</div><div className="row-sub">{p.id}</div></div>
                  <AssetIcon symbol={p.assetB.symbol} size={28} />
                </button>
              ))}
            </div>
            <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
          </section>
          <section className="card">
            {data ? <div className="hero-id" style={{ marginBottom: 14 }}><AssetIcon symbol={data.assetA.symbol} /><div><h3>{data.assetA.symbol}/{data.assetB.symbol}</h3><p className="muted">{t('份额', 'Shares')} {formatAmount(data.userShares, data.share.precision)} {data.share.symbol}</p></div></div> : <p className="muted">{t('请先选择一个流动池。', 'Choose a pool first.')}</p>}
            {tab === 'deposit' ? (
              <div className="stack">
                <AmountField label={data?.assetA.symbol ?? 'A'} value={aStr} onChange={onA} unit={data?.assetA.symbol} icon={data?.assetA.symbol} testid="pool-amount-a" />
                <AmountField label={data?.assetB.symbol ?? 'B'} value={bStr} onChange={setB} unit={data?.assetB.symbol} icon={data?.assetB.symbol} testid="pool-amount-b" />
              </div>
            ) : tab === 'withdraw' ? (
              <AmountField label={t('撤出份额', 'Shares to withdraw')} value={shareStr} onChange={setShare} unit={data?.share.symbol} icon={data?.share.symbol} testid="pool-shares" />
            ) : tab === 'update' ? (
              <div className="stack">
                <p className="muted">{t('只有流动池创建者可以修改费率。费率按百分比填写。', 'Only the pool creator can update fees. Enter fees as a percent.')}</p>
                <AmountField label={t('兑换手续费（%）', 'Swap fee (%)')} value={takerFee} onChange={setTakerFee} testid="pool-taker-fee" />
                <AmountField label={t('撤资手续费（%）', 'Withdrawal fee (%)')} value={withdrawFee} onChange={setWithdrawFee} testid="pool-withdraw-fee" />
              </div>
            ) : (
              <p className="warn">{t('删除流动池前需要先撤出全部份额。只有创建者可以删除。', 'Withdraw every share before deleting a pool. Only the creator can delete it.')}</p>
            )}
            {err ? <div className="banner bad">{err}</div> : null}
            <div className="actions">
              {tab === 'deposit' || tab === 'withdraw' ? <button type="button" className="primary" data-testid="pool-submit" disabled={!s.canSign || busy || !data} onClick={() => void submitLp()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button> : null}
              {tab === 'update' ? <button type="button" className="primary" data-testid="pool-update-submit" disabled={!s.canSign || busy || !data} onClick={() => void (async () => {
                if (!s.viewed || !data) return;
                setBusy(true); setErr(null);
                try {
                  await s.sign([['liquidity_pool_update', {
                    fee: FEE, account: s.viewed.id, pool: data.pool.id,
                    taker_fee_percent: percentToHundredths(takerFee),
                    withdrawal_fee_percent: percentToHundredths(withdrawFee),
                    extensions: [],
                  }]]);
                } catch (e) { setErr((e as Error).message); }
                finally { setBusy(false); }
              })()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button> : null}
              {tab === 'delete' ? <button type="button" className="danger" data-testid="pool-delete-submit" disabled={!s.canSign || busy || !data} onClick={() => void (async () => {
                if (!s.viewed || !data) return;
                setBusy(true); setErr(null);
                try {
                  await s.sign([['liquidity_pool_delete', { fee: FEE, account: s.viewed.id, pool: data.pool.id, extensions: [] }]]);
                } catch (e) { setErr((e as Error).message); }
                finally { setBusy(false); }
              })()}>{t('删除流动池', 'Delete pool')}</button> : null}
            </div>
          </section>
        </>
      ) : (
        <section className="card">
          <div className="stack">
            <AssetPickerField label={t('资产 A', 'Asset A')} value={assetA} onChange={setAssetA} testid="pool-create-a" exclude={assetB?.id} />
            <AssetPickerField label={t('资产 B', 'Asset B')} value={assetB} onChange={setAssetB} testid="pool-create-b" exclude={assetA?.id} />
            <TextField label={t('份额资产符号', 'Share asset symbol')} value={shareSym} onChange={(v) => setShareSym(v.toUpperCase())} testid="pool-create-share" />
            <AmountField label={t('首次注资 A（可选）', 'Initial deposit A (optional)')} value={depA} onChange={setDepA} />
            <AmountField label={t('首次注资 B（可选）', 'Initial deposit B (optional)')} value={depB} onChange={setDepB} />
            {err ? <div className="banner bad">{err}</div> : null}
            <div className="actions"><button type="button" className="primary" data-testid="pool-create-submit" disabled={!s.canSign || busy} onClick={() => void submitCreate()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
          </div>
        </section>
      )}
    </div>
  );
}
