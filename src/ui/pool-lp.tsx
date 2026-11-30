import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { PageHeader, TxSuccess } from './kit';
import { formatAmount, parseAmount } from '../lib/amount';
import { proportionalDeposit, quoteDeposit, quoteWithdraw } from '../lib/swap';
import type { PoolLiquidityView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';

export function PoolLpScreen({ state, accountId, watchOnly, onBack, embedded }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void; embedded?: boolean }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const load = useAsync();
  const [poolId, setPoolId] = useState('1.19.60');
  const [data, setData] = useState<PoolLiquidityView | null>(null);
  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit');
  const [aStr, setAStr] = useState('');
  const [bStr, setBStr] = useState('');
  const [shareStr, setShareStr] = useState('');
  const [lockProp, setLockProp] = useState(true);
  const reload = (id = poolId) => load.run(async () => {
    const s = await send<PoolLiquidityView>({ type: 'getPoolLiquidity', poolId: id.trim(), accountId });
    setData(s);
    return s;
  });
  useEffect(() => { void reload(); }, [accountId]);

  const quote = useMemo(() => {
    if (!data) return null;
    try {
      const supply = BigInt(data.shareSupply), max = BigInt(data.maxSupply);
      if (mode === 'deposit') {
        if (!aStr && !bStr) return null;
        const a = aStr ? parseAmount(aStr, data.assetA.precision) : 0n;
        const b = bStr ? parseAmount(bStr, data.assetB.precision) : 0n;
        if (a <= 0n || b <= 0n) return { error: t('请填写两种资产的数量', 'Enter both asset amounts') };
        return { kind: 'd' as const, q: quoteDeposit(data.pool, a, b, supply, max) };
      }
      const s = shareStr ? parseAmount(shareStr, data.share.precision) : 0n;
      if (s <= 0n) return null;
      return { kind: 'w' as const, q: quoteWithdraw(data.pool, s, supply) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [data, mode, aStr, bStr, shareStr]);

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('流动池交易已提交', 'Pool transaction submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认流动池操作', 'Confirm pool operation')} preview={flow.preview} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} />;
  }

  const onA = (v: string) => {
    setAStr(v);
    if (lockProp && data && v) {
      try { setBStr(formatAmount(proportionalDeposit(data.pool, true, parseAmount(v, data.assetA.precision)).toString(), data.assetB.precision).replace(/,/g, '')); } catch { /* keep */ }
    }
  };
  const onB = (v: string) => {
    setBStr(v);
    if (lockProp && data && v) {
      try { setAStr(formatAmount(proportionalDeposit(data.pool, false, parseAmount(v, data.assetB.precision)).toString(), data.assetA.precision).replace(/,/g, '')); } catch { /* keep */ }
    }
  };
  const submit = () => {
    if (!data || !quote || 'error' in quote) return;
    if (quote.kind === 'd') {
      void flow.runPreview([['liquidity_pool_deposit', {
        fee: { amount: 0, asset_id: '1.3.0' }, account: accountId, pool: data.pool.id,
        amount_a: { amount: quote.q.paidA.toString(), asset_id: data.pool.asset_a },
        amount_b: { amount: quote.q.paidB.toString(), asset_id: data.pool.asset_b },
        extensions: [],
      }]]);
    } else {
      void flow.runPreview([['liquidity_pool_withdraw', {
        fee: { amount: 0, asset_id: '1.3.0' }, account: accountId, pool: data.pool.id,
        share_amount: { amount: quote.q.shares.toString(), asset_id: data.pool.share_asset },
        extensions: [],
      }]]);
    }
  };

  return (
    <div className="screen" data-testid="defi-pool-form">
      {embedded ? null : <PageHeader title={t('流动池注资 / 撤资', 'Pool deposit / withdraw')} onBack={onBack} />}
      <div className={embedded ? undefined : 'screen-body'}>
        <label className="field"><span className="field-label">{t('流动池 ID', 'Pool id')}</span>
          <input data-testid="pool-id" value={poolId} onChange={(e) => setPoolId(e.target.value)} placeholder="1.19.…" spellCheck={false} />
        </label>
        <button type="button" className="small-btn" data-testid="pool-load" onClick={() => void reload()}>{load.busy ? t('读取中…', 'Loading…') : t('读取池子', 'Load pool')}</button>
        <ErrorBox error={load.error} />
        {data ? (
          <>
            <dl className="kv-list" data-testid="pool-reserves">
              <dt>{data.assetA.symbol}</dt><dd>{formatAmount(data.pool.balance_a, data.assetA.precision)}</dd>
              <dt>{data.assetB.symbol}</dt><dd>{formatAmount(data.pool.balance_b, data.assetB.precision)}</dd>
              <dt>{t('份额资产', 'Share asset')}</dt><dd>{data.share.symbol}</dd>
              <dt>{t('份额供给', 'Share supply')}</dt><dd>{formatAmount(data.shareSupply, data.share.precision)}</dd>
              <dt>{t('我的份额', 'Your shares')}</dt><dd data-testid="pool-user-share">{formatAmount(data.userShares, data.share.precision)}</dd>
            </dl>
            <div className="seg-tabs" data-testid="pool-mode">
              <button type="button" className={`seg ${mode === 'deposit' ? 'active' : ''}`} data-testid="pool-tab-deposit" onClick={() => setMode('deposit')}>{t('注资', 'Deposit')}</button>
              <button type="button" className={`seg ${mode === 'withdraw' ? 'active' : ''}`} data-testid="pool-tab-withdraw" onClick={() => setMode('withdraw')}>{t('撤资', 'Withdraw')}</button>
            </div>
            {mode === 'deposit' ? (
              <>
                <label className="field"><span className="field-label">{data.assetA.symbol}</span>
                  <input data-testid="pool-amount-a" value={aStr} onChange={(e) => onA(e.target.value)} inputMode="decimal" />
                  <span className="hint">{t('可用', 'Available')} {formatAmount(data.balanceA, data.assetA.precision)}</span>
                </label>
                <label className="field"><span className="field-label">{data.assetB.symbol}</span>
                  <input data-testid="pool-amount-b" value={bStr} onChange={(e) => onB(e.target.value)} inputMode="decimal" />
                  <span className="hint">{t('可用', 'Available')} {formatAmount(data.balanceB, data.assetB.precision)}</span>
                </label>
                <label className="ack"><input type="checkbox" checked={lockProp} onChange={(e) => setLockProp(e.target.checked)} /> {t('按池内比例自动填另一侧', 'Auto-fill the other side at the pool ratio')}</label>
                {quote && 'q' in quote && quote.kind === 'd' ? <p className="small" data-testid="pool-est-shares">{t('预计获得份额', 'Estimated shares')} {formatAmount(quote.q.shares.toString(), data.share.precision)} {data.share.symbol}</p> : null}
              </>
            ) : (
              <>
                <label className="field"><span className="field-label">{t('赎回份额', 'Shares to redeem')}</span>
                  <input data-testid="pool-share-amount" value={shareStr} onChange={(e) => setShareStr(e.target.value)} inputMode="decimal" />
                  <span className="hint">{t('可用', 'Available')} {formatAmount(data.userShares, data.share.precision)} <button type="button" className="link" onClick={() => setShareStr(formatAmount(data.userShares, data.share.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button></span>
                </label>
                {quote && 'q' in quote && quote.kind === 'w' ? (
                  <p className="small" data-testid="pool-est-out">{t('预计取回', 'Estimated return')} {formatAmount(quote.q.receiveA.toString(), data.assetA.precision)} {data.assetA.symbol} + {formatAmount(quote.q.receiveB.toString(), data.assetB.precision)} {data.assetB.symbol}
                    {quote.q.feeA > 0n || quote.q.feeB > 0n ? ` (${t('含撤出费', 'incl. withdrawal fee')})` : ''}</p>
                ) : null}
              </>
            )}
            {quote && 'error' in quote ? <div className="error">{quote.error}</div> : null}
          </>
        ) : null}
        {watchOnly ? <p className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</p> : null}
        <ErrorBox error={flow.previewRun.error} />
        <button className="primary big" data-testid="pool-continue" disabled={watchOnly || flow.previewRun.busy || !quote || 'error' in quote} onClick={submit}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}
