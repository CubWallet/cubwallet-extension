import React, { useEffect, useMemo, useState } from 'react';
import { parseAmount, plainAmount } from '../../../../src/lib/amount';
import { proportionalDeposit, quoteDeposit, quoteWithdraw } from '../../../../src/lib/swap';
import { poolRiskText } from '../../../../src/lib/pool-verify';
import { useLang, useT } from '../lib/i18n';
import { useMarket } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { cachedPoolViews, hydratePools, invalidateHydratedPools, peekHydratedPools } from '../lib/pool-chain';
import { poolDetailPhase } from '../lib/pool-load';
import {
  amountText, displayPair, parseFeeQuery, poolHref, poolMatchesRoute, poolRefMatches, poolTitle, poolWithdrawalFeeTag,
  readCreatedPoolRef, redeemableAmounts, sharePercent, sortPoolsForRoute,
  type PoolView,
} from '../lib/pool-display';
import { formatPoolFeePercent } from '../../../../src/lib/pool-create';
import { formatPoolApr, poolMarketMetrics, priceBtsLookup } from '../lib/pool-metrics';
import { fmtUsd } from '../lib/market';
import { formatTradeError } from '../lib/errors';
import { ConnectButton } from '../components/Header';
import { Icon, Panel, Skeleton, Tabs, TokenIcon, useToast } from '../components/ui';

export function PoolDetail({ left, right, fee, wd, index, created }: { left: string; right: string; fee: string; wd?: string; index: number; created?: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const m = useMarket();
  const w = useWallet();
  const toast = useToast();
  const feeN = parseFeeQuery(fee);
  const wdN = wd != null && wd !== '' ? parseFeeQuery(wd) : null;
  const [views, setViews] = useState<PoolView[]>(() => initialPoolViews(m.pools));
  const [hydrateDone, setHydrateDone] = useState(() => poolHydrateReady(m.ready, m.pools));
  const [hydrateError, setHydrateError] = useState(false);
  const [hydrateTick, setHydrateTick] = useState(0);
  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [aStr, setA] = useState('');
  const [bStr, setB] = useState('');
  const [shareStr, setShare] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [syncing, setSyncing] = useState(!!created);

  useEffect(() => {
    let alive = true;
    const known = new Map([...m.assets.values()].map((a) => [a.id, { id: a.id, symbol: a.symbol, precision: a.precision }]));
    if (!m.pools.length) {
      const partial = cachedPoolViews();
      if (partial.length) setViews((cur) => (cur.length ? cur : partial));
      if (m.ready) {
        setViews([]);
        setHydrateDone(true);
        setHydrateError(false);
      }
      return () => { alive = false; };
    }
    const cached = peekHydratedPools(m.pools);
    if (cached) {
      setViews(cached);
      if (m.ready) {
        setHydrateDone(true);
        setHydrateError(false);
      }
    } else {
      const partial = cachedPoolViews();
      if (partial.length) setViews((cur) => (cur.length ? cur : partial));
      if (m.ready) setHydrateDone(false);
    }
    if (!m.ready) return () => { alive = false; };
    void hydratePools(m.pools, known).then((list) => {
      if (!alive) return;
      setViews(list);
      setHydrateDone(true);
      setHydrateError(false);
    }, () => {
      if (!alive) return;
      setHydrateError(true);
      setHydrateDone(true);
    });
    return () => { alive = false; };
  }, [m.pools, m.assets, m.ready, hydrateTick]);

  useEffect(() => {
    if (!created) { setSyncing(false); return; }
    setSyncing(true);
    m.refresh();
    void w.refresh();
    const started = Date.now();
    const timer = setInterval(() => {
      m.refresh();
      void w.refresh();
      if (Date.now() - started > 45_000) clearInterval(timer);
    }, 3000);
    return () => clearInterval(timer);
  }, [created, left, right, fee, wd]);

  useEffect(() => { setAck(false); }, [left, right, fee, wd, index]);

  const matches = useMemo(() => {
    if (feeN == null) return [];
    if (wd != null && wd !== '' && wdN == null) return [];
    return sortPoolsForRoute(views.filter((v) => poolMatchesRoute(v, left, right, feeN, wdN)));
  }, [views, left, right, feeN, wd, wdN]);
  const createdRef = created ? readCreatedPoolRef() : null;
  const createdView = createdRef ? views.find((v) => poolRefMatches(v, createdRef)) ?? null : null;
  const view = (created && index <= 1 && createdView) ? createdView : (matches[Math.max(0, index - 1)] ?? matches[0] ?? null);
  const shares = view ? (w.balances.find((b) => b.asset_id === view.pool.share_asset)?.amount ?? 0n) : 0n;

  useEffect(() => {
    if (view) setSyncing(false);
  }, [view]);

  const fillOther = (side: 'A' | 'B', value: string) => {
    if (!view) return;
    if (side === 'A') {
      setA(value);
      try {
        const raw = parseAmount(value, view.assetA.precision);
        const other = proportionalDeposit(view.pool, true, raw);
        if (other > 0n) setB(plainAmount(other, view.assetB.precision));
      } catch { /* keep typing */ }
    } else {
      setB(value);
      try {
        const raw = parseAmount(value, view.assetB.precision);
        const other = proportionalDeposit(view.pool, false, raw);
        if (other > 0n) setA(plainAmount(other, view.assetA.precision));
      } catch { /* keep typing */ }
    }
  };

  const deposit = async () => {
    if (!view || !w.account) return;
    if (!view.verify.verified && !ack) {
      setErr(t('请先确认已知晓该未核实池子的风险。', 'Confirm that you understand the risks of this unverified pool.'));
      return;
    }
    setErr('');
    setBusy(true);
    try {
      const amountA = parseAmount(aStr, view.assetA.precision);
      const amountB = parseAmount(bStr, view.assetB.precision);
      quoteDeposit(view.pool, amountA, amountB, view.shareSupply, view.maxSupply || (2n ** 63n - 1n));
      await w.sign([['liquidity_pool_deposit', {
        account: w.account.id,
        pool: view.pool.id,
        amount_a: { amount: amountA.toString(), asset_id: view.assetA.id },
        amount_b: { amount: amountB.toString(), asset_id: view.assetB.id },
        extensions: [],
      }]]);
      toast({ kind: 'ok', text: t('已提交注资。', 'Deposit submitted.') });
      setA(''); setB('');
      m.refresh();
      void w.refresh();
    } catch (e) {
      setErr(formatTradeError(e, t));
    } finally { setBusy(false); }
  };

  const withdraw = async () => {
    if (!view || !w.account) return;
    setErr('');
    setBusy(true);
    try {
      const shareAmount = parseAmount(shareStr, view.sharePrecision);
      if (shareAmount > shares) throw new Error(t('份额不足', 'Not enough shares'));
      quoteWithdraw(view.pool, shareAmount, view.shareSupply);
      await w.sign([['liquidity_pool_withdraw', {
        account: w.account.id,
        pool: view.pool.id,
        share_amount: { amount: shareAmount.toString(), asset_id: view.pool.share_asset },
        extensions: [],
      }]]);
      toast({ kind: 'ok', text: t('已提交撤资。', 'Withdrawal submitted.') });
      setShare('');
      m.refresh();
      void w.refresh();
    } catch (e) {
      setErr(formatTradeError(e, t));
    } finally { setBusy(false); }
  };

  const phase = poolDetailPhase({
    hasView: !!view,
    created: !!created,
    syncing,
    marketReady: m.ready,
    marketError: !!m.error,
    hydrateDone,
    hydrateError,
  });
  const retryLoad = () => {
    invalidateHydratedPools();
    setHydrateError(false);
    setHydrateDone(false);
    setHydrateTick((n) => n + 1);
    m.refresh();
  };

  if (phase === 'loading') {
    return <PoolDetailSkeleton />;
  }
  if (phase === 'syncing') {
    return (
      <div className="page" data-testid="pool-created-syncing">
        <div className="empty-state"><Icon name="info" size={28} /><p>{t('刚创建，数据同步中', 'Just created. Data is syncing.')}</p><a href="#/pools/positions">{t('查看我的仓位', 'View my positions')}</a></div>
      </div>
    );
  }
  if (phase === 'error') {
    return (
      <div className="page" data-testid="pool-detail-error">
        <div className="empty-state">
          <Icon name="info" size={28} />
          <p>{t('暂时无法读取这个流动池。', 'Could not load this pool right now.')}</p>
          <button type="button" className="btn" data-testid="pool-detail-retry" onClick={retryLoad}>{t('重试', 'Retry')}</button>
          <a href="#/pools">{t('返回全部池子', 'Back to pools')}</a>
        </div>
      </div>
    );
  }
  if (phase === 'missing' || !view) {
    return (
      <div className="page" data-testid="pool-missing">
        <div className="empty-state"><Icon name="info" size={28} /><p>{t('找不到这个流动池。', 'This pool was not found.')}</p><a href="#/pools">{t('返回全部池子', 'Back to pools')}</a></div>
      </div>
    );
  }

  const [showL, showR] = displayPair(view.assetA, view.assetB);
  const title = poolTitle(view.assetA, view.assetB, view.pool.taker_fee_percent);
  const redeem = redeemableAmounts(view.pool, shares, view.shareSupply);
  const pct = sharePercent(shares, view.shareSupply);
  const metrics = poolMarketMetrics(view.pool, view.assetA, view.assetB, m.btsUsd, priceBtsLookup(m.tokens));
  const locale = lang === 'en' ? 'en' : 'zh';
  const needsAck = mode === 'deposit' && !view.verify.verified;
  const wdTag = poolWithdrawalFeeTag(view.pool.withdrawal_fee_percent, locale);
  const wdFeeText = formatPoolFeePercent(view.pool.withdrawal_fee_percent);
  let preview = '';
  let withdrawFeePreview = '';
  try {
    if (mode === 'deposit' && aStr && bStr) {
      const q = quoteDeposit(view.pool, parseAmount(aStr, view.assetA.precision), parseAmount(bStr, view.assetB.precision), view.shareSupply, view.maxSupply || (2n ** 63n - 1n));
      preview = `${t('预计获得份额', 'Estimated shares')} ${amountText(q.shares, view.sharePrecision)}`;
    }
    if (mode === 'withdraw' && shareStr) {
      const q = quoteWithdraw(view.pool, parseAmount(shareStr, view.sharePrecision), view.shareSupply);
      preview = `${t('实际到手', 'You receive')} ${amountText(q.receiveA, view.assetA.precision)} ${view.assetA.symbol} + ${amountText(q.receiveB, view.assetB.precision)} ${view.assetB.symbol}`;
      if (q.feeA > 0n || q.feeB > 0n) {
        withdrawFeePreview = `${t('扣除', 'Deducted')} ${amountText(q.feeA, view.assetA.precision)} ${view.assetA.symbol} + ${amountText(q.feeB, view.assetB.precision)} ${view.assetB.symbol}`;
      }
    }
  } catch { preview = ''; withdrawFeePreview = ''; }

  return (
    <div className="page pools-page" data-testid="pool-detail">
      <a className="muted small" href="#/pools">{t('← 全部池子', '← All pools')}</a>
      <div className="pool-detail-head">
        <span className="pool-icons"><TokenIcon id={showL.id} symbol={showL.symbol} size={36} /><TokenIcon id={showR.id} symbol={showR.symbol} size={36} /></span>
        <div className="grow">
          <h1 data-testid="pool-title">{title}</h1>
          <div className="pool-tags">
            {wdTag ? <span className="pool-wd-tag" data-testid="pool-withdrawal-tag">{wdTag}</span> : null}
            {view.verify.verified ? <span className="pool-ok-tag">{t('已核实', 'Verified')}</span> : <span className="pool-risk-tag" data-testid="pool-unverified-tag">{t('未核实', 'Unverified')}</span>}
          </div>
          <p className="muted">{t('储备', 'Reserves')} {amountText(BigInt(view.pool.balance_a), view.assetA.precision)} {view.assetA.symbol} · {amountText(BigInt(view.pool.balance_b), view.assetB.precision)} {view.assetB.symbol}</p>
        </div>
      </div>
      <div className="pool-stats" data-testid="pool-detail-stats">
        <div className="pool-stat"><span className="muted small">APR</span><b className="pool-apr">{formatPoolApr(metrics.apr)}</b></div>
        <div className="pool-stat"><span className="muted small">TVL</span><b>{fmtUsd(metrics.tvlUsd)}</b></div>
        <div className="pool-stat"><span className="muted small">{t('成交量(24H)', 'Volume (24H)')}</span><b>{fmtUsd(metrics.volumeUsd)}</b></div>
        <div className="pool-stat"><span className="muted small">{t('手续费(24H)', 'Fees (24H)')}</span><b>{fmtUsd(metrics.feesUsd)}</b></div>
      </div>
      {!view.verify.verified ? (
        <div className="warn-box pool-risk-panel" data-testid="pool-risk-panel">
          <b>{t('该流动池未核实，注资前请阅读风险', 'This pool is unverified. Read the risks before depositing.')}</b>
          <ul>
            {view.verify.risks.map((item) => <li key={item.code}>{poolRiskText(item, locale)}</li>)}
          </ul>
        </div>
      ) : null}
      {view.verify.assetRisks.length ? (
        <div className="warn-box pool-risk-panel" data-testid="pool-asset-risk-panel">
          <b>{t('底层资产风险', 'Underlying asset risks')}</b>
          <ul>
            {view.verify.assetRisks.map((item) => <li key={item.code}>{poolRiskText(item, locale)}</li>)}
          </ul>
        </div>
      ) : null}
      {matches.length > 1 ? (
        <div className="pool-siblings" data-testid="pool-siblings">
          {matches.map((row, i) => (
            <a key={row.pool.id} className={row.pool.id === view.pool.id ? 'on' : ''} href={poolHref(row.assetA, row.assetB, row.pool.taker_fee_percent, i + 1, wdN)}>
              {t('池子', 'Pool')} {i + 1}{row.verify.verified ? '' : ` · ${t('未核实', 'Unverified')}`}
            </a>
          ))}
        </div>
      ) : null}
      <div className="pool-detail-grid">
        <Panel title={t('我的仓位', 'My position')} testid="pool-my-share">
          {w.account ? (
            <div className="kv small">
              <dt>{t('份额数量', 'Share amount')}</dt><dd data-testid="pool-share-amount">{amountText(shares, view.sharePrecision)}</dd>
              <dt>{t('占比', 'Share of pool')}</dt><dd data-testid="pool-share-pct">{pct}</dd>
              <dt>{t('可兑回', 'Redeemable')}</dt><dd data-testid="pool-redeemable">{amountText(redeem.a, view.assetA.precision)} {view.assetA.symbol} + {amountText(redeem.b, view.assetB.precision)} {view.assetB.symbol}</dd>
            </div>
          ) : <ConnectButton big />}
        </Panel>
        <Panel testid="pool-actions">
          <Tabs value={mode} onChange={setMode} testid="pool-action-tabs" items={[{ id: 'deposit', label: t('注资', 'Deposit') }, { id: 'withdraw', label: t('撤资', 'Withdraw') }]} />
          {mode === 'deposit' ? (
            <div className="pool-amount-stack">
              <label className="pool-amount-box">{view.assetA.symbol}
                <input inputMode="decimal" value={aStr} onChange={(e) => fillOther('A', e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-deposit-a" />
                <span className="muted small">{t('余额', 'Balance')} {amountText(w.balanceOf(view.assetA.id), view.assetA.precision)}</span>
              </label>
              <label className="pool-amount-box">{view.assetB.symbol}
                <input inputMode="decimal" value={bStr} onChange={(e) => fillOther('B', e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-deposit-b" />
                <span className="muted small">{t('余额', 'Balance')} {amountText(w.balanceOf(view.assetB.id), view.assetB.precision)}</span>
              </label>
            </div>
          ) : (
            <div className="pool-form">
              <p className="muted small" data-testid="pool-withdraw-fee">{t(`本池撤资费 ${wdFeeText}`, `This pool withdrawal fee is ${wdFeeText}`)}</p>
              <label>{t('撤出份额', 'Shares to withdraw')}<input inputMode="decimal" value={shareStr} onChange={(e) => setShare(e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-withdraw-shares" /></label>
              {shares > 0n ? <button type="button" className="link" onClick={() => setShare(plainAmount(shares, view.sharePrecision))}>{t('全部', 'Max')}</button> : null}
            </div>
          )}
          {preview ? <p className="muted small" data-testid="pool-preview">{preview}</p> : null}
          {withdrawFeePreview ? <p className="muted small" data-testid="pool-withdraw-deducted">{withdrawFeePreview}</p> : null}
          {needsAck ? (
            <label className="pool-ack" data-testid="pool-risk-ack">
              <input type="checkbox" checked={ack} onChange={() => setAck((v) => !v)} />
              {t('我已知晓该未核实池子的风险，仍要注资', 'I understand the risks of this unverified pool and still want to deposit')}
            </label>
          ) : null}
          {err ? <div className="err-box small" data-testid="pool-action-error">{err}</div> : null}
          {!w.account ? <ConnectButton big /> : (
            <button
              type="button"
              className="connect big"
              disabled={busy || w.signBlocked || (needsAck && !ack)}
              onClick={() => void (mode === 'deposit' ? deposit() : withdraw())}
              data-testid="pool-action-submit"
            >
              {busy ? t('请在钱包中确认…', 'Confirm in wallet…') : mode === 'deposit' ? t('注资', 'Deposit') : t('撤资', 'Withdraw')}
            </button>
          )}
        </Panel>
      </div>
    </div>
  );
}

function initialPoolViews(pools: Parameters<typeof peekHydratedPools>[0]): PoolView[] {
  if (pools.length) {
    const full = peekHydratedPools(pools);
    if (full) return full;
  }
  return cachedPoolViews();
}

function poolHydrateReady(marketReady: boolean, pools: Parameters<typeof peekHydratedPools>[0]): boolean {
  if (!marketReady) return false;
  if (!pools.length) return true;
  return peekHydratedPools(pools) != null;
}

function PoolDetailSkeleton() {
  const t = useT();
  return (
    <div className="page pools-page" data-testid="pool-detail-skeleton" aria-busy="true">
      <a className="muted small" href="#/pools">{t('← 全部池子', '← All pools')}</a>
      <div className="pool-detail-head">
        <span className="pool-icons"><Skeleton w={36} h={36} /><Skeleton w={36} h={36} /></span>
        <div className="grow">
          <Skeleton w="46%" h={22} />
          <div className="pool-tags pool-skel-gap">
            <Skeleton w={52} h={18} />
            <Skeleton w={44} h={18} />
          </div>
          <div className="pool-skel-gap"><Skeleton w="62%" h={12} /></div>
        </div>
      </div>
      <div className="pool-stats">
        {[0, 1, 2, 3].map((i) => <div key={i} className="pool-stat"><Skeleton w="40%" h={10} /><Skeleton w="55%" h={18} /></div>)}
      </div>
      <div className="pool-detail-grid">
        <Panel title={t('我的仓位', 'My position')}>
          <Skeleton w="70%" h={14} />
          <div className="pool-skel-gap"><Skeleton w="55%" h={14} /></div>
          <div className="pool-skel-gap"><Skeleton w="80%" h={14} /></div>
        </Panel>
        <Panel>
          <div className="pool-skel-gap"><Skeleton w="100%" h={36} /></div>
          <div className="pool-skel-gap"><Skeleton w="100%" h={72} /></div>
          <div className="pool-skel-gap"><Skeleton w="100%" h={72} /></div>
          <div className="pool-skel-gap"><Skeleton w="100%" h={40} /></div>
        </Panel>
      </div>
    </div>
  );
}
