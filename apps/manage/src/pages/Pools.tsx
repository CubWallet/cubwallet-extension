import React, { useEffect, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { compilePoolCreate, DEFAULT_TAKER_FEE_TEXT, DEFAULT_WITHDRAWAL_FEE_TEXT, defaultShareSupplyWhole, DEFAULT_SHARE_PRECISION } from '../../../../src/lib/pool-create';
import { proportionalDeposit, quoteDeposit, quoteWithdraw } from '../../../../src/lib/swap';
import { isLifetimeMember } from '../../../../src/lib/defi-ops';
import { loadAccountObject, loadOverview, loadPool, lookupAsset, nextIds, type PoolShareRow } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';

export function PoolsPage() {
  const t = useT();
  const s = useSession();
  const [tab, setTab] = useState<'deposit' | 'withdraw' | 'create'>(s.route.mode === 'create' ? 'create' : 'deposit');
  const [poolId, setPoolId] = useState(s.route.pool || '');
  const [data, setData] = useState<Awaited<ReturnType<typeof loadPool>> | null>(null);
  const [aStr, setA] = useState('');
  const [bStr, setB] = useState('');
  const [shareStr, setShare] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [assetA, setAssetA] = useState('BTS');
  const [assetB, setAssetB] = useState('CNY');
  const [shareSym, setShareSym] = useState('');
  const [depA, setDepA] = useState('');
  const [depB, setDepB] = useState('');
  const [held, setHeld] = useState<PoolShareRow[]>([]);

  useEffect(() => { if (s.route.pool) setPoolId(s.route.pool); }, [s.route.pool]);
  useEffect(() => { if (s.route.mode === 'create') setTab('create'); }, [s.route.mode]);
  useEffect(() => {
    if (!s.viewed) { setHeld([]); return; }
    void loadOverview(s.viewed).then((d) => {
      setHeld(d.pools);
      if (!poolId && d.pools[0]) setPoolId(d.pools[0].poolId);
    }).catch(() => setHeld([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    if (!poolId || !/^1\.19\.\d+$/.test(poolId) || !s.viewed) { setData(null); return; }
    void loadPool(poolId, s.viewed.id).then(setData, (e) => setErr((e as Error).message));
  }, [poolId, s.viewed?.id, s.refreshKey]);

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
      const a = await lookupAsset(assetA);
      const b = await lookupAsset(assetB);
      if (!a || !b) throw new Error(t('找不到资产', 'Asset not found'));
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
    <div className="panel" data-testid="page-pools">
      <h2>{t('流动池', 'Pools')}</h2>
      <div className="tabs">
        <button type="button" className={tab === 'deposit' ? 'on' : ''} data-testid="pool-deposit" onClick={() => setTab('deposit')}>{t('注资', 'Deposit')}</button>
        <button type="button" className={tab === 'withdraw' ? 'on' : ''} data-testid="pool-withdraw" onClick={() => setTab('withdraw')}>{t('撤资', 'Withdraw')}</button>
        <button type="button" className={tab === 'create' ? 'on' : ''} data-testid="pool-create" onClick={() => setTab('create')}>{t('创建流动池', 'Create pool')}</button>
      </div>
      {tab !== 'create' ? (
        <>
          {held.length ? <div className="row" data-testid="pool-held">{held.map((p) => <button key={p.poolId} type="button" className={poolId === p.poolId ? 'on' : ''} onClick={() => setPoolId(p.poolId)}>{p.assetA.symbol}/{p.assetB.symbol}</button>)}</div> : null}
          <label className="field"><span>{t('流动池 ID', 'Pool id')}</span><input data-testid="pool-id" value={poolId} onChange={(e) => setPoolId(e.target.value.trim())} placeholder="1.19.x" /></label>
          {data ? <p className="muted">{data.assetA.symbol}/{data.assetB.symbol} · {t('份额', 'Shares')} {formatAmount(data.userShares, data.share.precision)} {data.share.symbol}</p> : null}
          {tab === 'deposit' ? (
            <>
              <label className="field"><span>{data?.assetA.symbol ?? 'A'}</span><input data-testid="pool-amount-a" value={aStr} onChange={(e) => onA(e.target.value.trim())} /></label>
              <label className="field"><span>{data?.assetB.symbol ?? 'B'}</span><input data-testid="pool-amount-b" value={bStr} onChange={(e) => setB(e.target.value.trim())} /></label>
            </>
          ) : (
            <label className="field"><span>{t('撤出份额', 'Shares to withdraw')}</span><input data-testid="pool-shares" value={shareStr} onChange={(e) => setShare(e.target.value.trim())} /></label>
          )}
          <button type="button" className="primary" data-testid="pool-submit" disabled={!s.canSign || busy || !data} onClick={() => void submitLp()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
        </>
      ) : (
        <>
          <label className="field"><span>{t('资产 A 符号或 ID', 'Asset A symbol or id')}</span><input data-testid="pool-create-a" value={assetA} onChange={(e) => setAssetA(e.target.value)} /></label>
          <label className="field"><span>{t('资产 B 符号或 ID', 'Asset B symbol or id')}</span><input data-testid="pool-create-b" value={assetB} onChange={(e) => setAssetB(e.target.value)} /></label>
          <label className="field"><span>{t('份额资产符号', 'Share asset symbol')}</span><input data-testid="pool-create-share" value={shareSym} onChange={(e) => setShareSym(e.target.value.toUpperCase())} /></label>
          <label className="field"><span>{t('首次注资 A（可选）', 'Initial deposit A (optional)')}</span><input value={depA} onChange={(e) => setDepA(e.target.value.trim())} /></label>
          <label className="field"><span>{t('首次注资 B（可选）', 'Initial deposit B (optional)')}</span><input value={depB} onChange={(e) => setDepB(e.target.value.trim())} /></label>
          <button type="button" className="primary" data-testid="pool-create-submit" disabled={!s.canSign || busy} onClick={() => void submitCreate()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
        </>
      )}
      {err ? <div className="banner bad">{err}</div> : null}
    </div>
  );
}
