import React, { useEffect, useMemo, useState } from 'react';
import { parseAmount, plainAmount } from '../../../../src/lib/amount';
import { proportionalDeposit, quoteDeposit, quoteWithdraw } from '../../../../src/lib/swap';
import { useT } from '../lib/i18n';
import { useMarket } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { hydratePools } from '../lib/pool-chain';
import {
  amountText, displayPair, parseFeeQuery, poolMatchesRoute, poolTitle, redeemableAmounts, sharePercent, sortPoolsForRoute,
  type PoolView,
} from '../lib/pool-display';
import { formatTradeError } from '../lib/errors';
import { ConnectButton } from '../components/Header';
import { Icon, Panel, Tabs, TokenIcon, useToast } from '../components/ui';

export function PoolDetail({ left, right, fee, index }: { left: string; right: string; fee: string; index: number }) {
  const t = useT();
  const m = useMarket();
  const w = useWallet();
  const toast = useToast();
  const feeN = parseFeeQuery(fee);
  const [views, setViews] = useState<PoolView[]>([]);
  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [aStr, setA] = useState('');
  const [bStr, setB] = useState('');
  const [shareStr, setShare] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    const known = new Map([...m.assets.values()].map((a) => [a.id, { id: a.id, symbol: a.symbol, precision: a.precision }]));
    void hydratePools(m.pools, known).then((list) => { if (alive) setViews(list); });
    return () => { alive = false; };
  }, [m.pools, m.assets]);

  const matches = useMemo(() => {
    if (feeN == null) return [];
    return sortPoolsForRoute(views.filter((v) => poolMatchesRoute(v, left, right, feeN)));
  }, [views, left, right, feeN]);
  const view = matches[Math.max(0, index - 1)] ?? matches[0] ?? null;
  const shares = view ? (w.balances.find((b) => b.asset_id === view.pool.share_asset)?.amount ?? 0n) : 0n;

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

  if (!m.ready && !view) return <div className="page"><p className="muted">{t('正在加载流动池…', 'Loading pool…')}</p></div>;
  if (!view) {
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
  let preview = '';
  try {
    if (mode === 'deposit' && aStr && bStr) {
      const q = quoteDeposit(view.pool, parseAmount(aStr, view.assetA.precision), parseAmount(bStr, view.assetB.precision), view.shareSupply, view.maxSupply || (2n ** 63n - 1n));
      preview = `${t('预计获得份额', 'Estimated shares')} ${amountText(q.shares, view.sharePrecision)}`;
    }
    if (mode === 'withdraw' && shareStr) {
      const q = quoteWithdraw(view.pool, parseAmount(shareStr, view.sharePrecision), view.shareSupply);
      preview = `${t('预计兑回', 'Estimated return')} ${amountText(q.receiveA, view.assetA.precision)} ${view.assetA.symbol} + ${amountText(q.receiveB, view.assetB.precision)} ${view.assetB.symbol}`;
    }
  } catch { preview = ''; }

  return (
    <div className="page pools-page" data-testid="pool-detail">
      <a className="muted small" href="#/pools">{t('← 全部池子', '← All pools')}</a>
      <div className="pool-detail-head">
        <span className="pool-icons"><TokenIcon id={showL.id} symbol={showL.symbol} size={32} /><TokenIcon id={showR.id} symbol={showR.symbol} size={32} /></span>
        <div>
          <h1 data-testid="pool-title">{title}</h1>
          <p className="muted">{t('储备', 'Reserves')} {amountText(BigInt(view.pool.balance_a), view.assetA.precision)} {view.assetA.symbol} · {amountText(BigInt(view.pool.balance_b), view.assetB.precision)} {view.assetB.symbol}</p>
        </div>
      </div>
      {matches.length > 1 ? (
        <div className="pool-siblings" data-testid="pool-siblings">
          {matches.map((row, i) => (
            <a key={row.pool.id} className={i + 1 === index || (index <= 1 && i === 0) ? 'on' : ''} href={`#/pool/${encodeURIComponent(left)}/${encodeURIComponent(right)}?fee=${encodeURIComponent(fee)}&n=${i + 1}`}>
              {t('池子', 'Pool')} {i + 1}
            </a>
          ))}
        </div>
      ) : null}
      <div className="pool-detail-grid">
        <Panel title={t('我的仓位', 'My position')} testid="pool-my-share">
          {w.account ? (
            <>
              <div className="kv small">
                <dt>{t('份额数量', 'Share amount')}</dt><dd data-testid="pool-share-amount">{amountText(shares, view.sharePrecision)}</dd>
                <dt>{t('占比', 'Share of pool')}</dt><dd data-testid="pool-share-pct">{pct}</dd>
                <dt>{t('可兑回', 'Redeemable')}</dt><dd data-testid="pool-redeemable">{amountText(redeem.a, view.assetA.precision)} {view.assetA.symbol} + {amountText(redeem.b, view.assetB.precision)} {view.assetB.symbol}</dd>
              </div>
            </>
          ) : <ConnectButton big />}
        </Panel>
        <Panel testid="pool-actions">
          <Tabs value={mode} onChange={setMode} testid="pool-action-tabs" items={[{ id: 'deposit', label: t('注资', 'Deposit') }, { id: 'withdraw', label: t('撤资', 'Withdraw') }]} />
          {mode === 'deposit' ? (
            <div className="pool-form">
              <label>{view.assetA.symbol}<input inputMode="decimal" value={aStr} onChange={(e) => fillOther('A', e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-deposit-a" /></label>
              <label>{view.assetB.symbol}<input inputMode="decimal" value={bStr} onChange={(e) => fillOther('B', e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-deposit-b" /></label>
            </div>
          ) : (
            <div className="pool-form">
              <label>{t('撤出份额', 'Shares to withdraw')}<input inputMode="decimal" value={shareStr} onChange={(e) => setShare(e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-withdraw-shares" /></label>
              {shares > 0n ? <button type="button" className="link" onClick={() => setShare(plainAmount(shares, view.sharePrecision))}>{t('全部', 'Max')}</button> : null}
            </div>
          )}
          {preview ? <p className="muted small" data-testid="pool-preview">{preview}</p> : null}
          {err ? <div className="err-box small" data-testid="pool-action-error">{err}</div> : null}
          {!w.account ? <ConnectButton big /> : (
            <button type="button" className="connect big" disabled={busy || w.signBlocked} onClick={() => void (mode === 'deposit' ? deposit() : withdraw())} data-testid="pool-action-submit">
              {busy ? t('请在钱包中确认…', 'Confirm in wallet…') : mode === 'deposit' ? t('注资', 'Deposit') : t('撤资', 'Withdraw')}
            </button>
          )}
        </Panel>
      </div>
    </div>
  );
}
