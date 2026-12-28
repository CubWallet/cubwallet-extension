import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, useTxSettled, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { AssetIcon, ChainIdNote, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { proportionalDeposit, quoteDeposit, quoteWithdraw } from '../lib/swap';
import type { PoolLiquidityView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';
import { ObjectPicker } from './id-picker';
import { filterPoolChoices, type PoolChoice } from '../lib/pickers';

export function PoolLpScreen({ state, accountId, watchOnly, onBack, initialPoolId, onCreate }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void; initialPoolId?: string; onCreate?: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [poolId, setPoolId] = useState(initialPoolId && /^1\.19\.\d+$/.test(initialPoolId) ? initialPoolId : '1.19.60');
  const [choices, setChoices] = useState<PoolChoice[]>([]);
  const [poolQ, setPoolQ] = useState('');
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
  useEffect(() => {
    void send<{ choices: PoolChoice[] }>({ type: 'getPoolChoices', accountId, assetId: '1.3.0' }).then((r) => setChoices(r.choices), () => setChoices([]));
  }, [accountId]);
  const searchPools = () => {
    const q = poolQ.trim();
    if (!q) return;
    void send<{ id: string; symbol: string }[]>({ type: 'searchAssets', query: q }).then((rows) => {
      const hit = rows.find((a) => a.symbol.toLowerCase() === q.toLowerCase()) ?? rows[0];
      if (!hit) return;
      void send<{ choices: PoolChoice[] }>({ type: 'getPoolChoices', accountId, assetId: hit.id }).then((r) => {
        setChoices((cur) => {
          const ids = new Set(r.choices.map((c) => c.id));
          return [...r.choices, ...cur.filter((c) => !ids.has(c.id))];
        });
      }, () => {});
    }, () => {});
  };
  useTxSettled(() => { if (data) void send<PoolLiquidityView>({ type: 'getPoolLiquidity', poolId: data.pool.id, accountId }).then(setData, () => {}); });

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
      return { error: shownError(e, t) };
    }
  }, [data, mode, aStr, bStr, shareStr, t]);

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('流动池交易已提交', 'Pool transaction submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认流动池操作', 'Confirm pool operation')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} />;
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
  const submit = async () => {
    if (!data || !quote || 'error' in quote) return;
    const raw = quote.kind === 'd'
      ? [['liquidity_pool_deposit', {
        fee: { amount: 0, asset_id: '1.3.0' }, account: accountId, pool: data.pool.id,
        amount_a: { amount: quote.q.paidA.toString(), asset_id: data.pool.asset_a },
        amount_b: { amount: quote.q.paidB.toString(), asset_id: data.pool.asset_b },
        extensions: [],
      }]]
      : [['liquidity_pool_withdraw', {
        fee: { amount: 0, asset_id: '1.3.0' }, account: accountId, pool: data.pool.id,
        share_amount: { amount: quote.q.shares.toString(), asset_id: data.pool.share_asset },
        extensions: [],
      }]];
    const packed = await propose.wrap(raw);
    void flow.runPreview(packed.operations, packed.signer);
  };

  const maxStr = (raw: string, prec: number) => formatAmount(raw, prec).replace(/,/g, '');
  const side = (label: string, sym: string, assetId: string, val: string, onVal: (v: string) => void, avail: string, prec: number, testid: string) => (
    <div className="swap-side">
      <div className="swap-side-head">
        <span className="small muted">{label}</span>
        <span className="small muted">{t('可用', 'Available')} {formatAmount(avail, prec)} <button type="button" className="link" onClick={() => onVal(maxStr(avail, prec))}>{t('最大', 'Max')}</button></span>
      </div>
      <div className="swap-row">
        <input className="swap-amount" data-testid={testid} value={val} onChange={(e) => onVal(e.target.value.trim())} inputMode="decimal" placeholder="0" />
        <span className="unit-pill"><AssetIcon symbol={sym} id={assetId} size={20} />{sym}</span>
      </div>
    </div>
  );
  return (
    <div className="screen" data-testid="defi-pool-form">
      <PageHeader title={t('流动池注资 / 撤资', 'Pool deposit / withdraw')} hint={gloss(t, 'poolV2')} onBack={onBack} />
      <div className="screen-body">
        {onCreate ? <button type="button" className="small-btn" data-testid="pool-create-entry" onClick={onCreate}>{t('创建流动池', 'Create liquidity pool')}</button> : null}
        <ObjectPicker
          testId="pool-picker"
          manualTestId="pool-id"
          value={poolId}
          onPick={(id) => { setPoolId(id); if (/^1\.19\.\d+$/.test(id)) void reload(id); }}
          placeholder={t('按资产、份额或池 ID 搜索', 'Search by asset, share or pool id')}
          manualPlaceholder={t('流动池 ID,如 1.19.60', 'Pool id, e.g. 1.19.60')}
          choices={filterPoolChoices(choices, poolQ).map((c) => ({ id: c.id, title: `${c.label}${c.held ? ` · ${t('持有', 'held')}` : ''}`, sub: c.shareSymbol }))}
        />
        <div className="pool-load-row">
          <label className="search grow"><input data-testid="pool-asset-q" value={poolQ} onChange={(e) => setPoolQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') searchPools(); }} placeholder={t('资产符号,用来加载该资产的池', 'Asset symbol, to load pools for it')} spellCheck={false} /></label>
          <button type="button" data-testid="pool-load" onClick={() => { searchPools(); void reload(); }}>{load.busy ? t('读取中…', 'Loading…') : t('读取', 'Load')}</button>
        </div>
        <ErrorBox error={load.error} />
        {data ? (
          <>
            <div className="swap-quote" data-testid="pool-reserves">
              <div className="pool-head"><b>{data.assetA.symbol} / {data.assetB.symbol}</b></div>
              <ChainIdNote id={data.pool.id} />
              <dl className="kv-list">
                <dt>{t('池内储备', 'Reserves')}</dt><dd>{formatAmount(data.pool.balance_a, data.assetA.precision)} {data.assetA.symbol}<br />{formatAmount(data.pool.balance_b, data.assetB.precision)} {data.assetB.symbol}</dd>
                <dt>{t('份额资产', 'Share asset')}</dt><dd>{data.share.symbol}</dd>
                <dt>{t('份额供给', 'Share supply')}</dt><dd>{formatAmount(data.shareSupply, data.share.precision)}</dd>
                <dt>{t('我的份额', 'Your shares')}</dt><dd data-testid="pool-user-share">{formatAmount(data.userShares, data.share.precision)}</dd>
              </dl>
            </div>
            <div className="seg-pills" data-testid="pool-mode">
              <button type="button" className={mode === 'deposit' ? 'pill on' : 'pill'} data-testid="pool-tab-deposit" onClick={() => setMode('deposit')}>{t('注资', 'Deposit')}</button>
              <button type="button" className={mode === 'withdraw' ? 'pill on' : 'pill'} data-testid="pool-tab-withdraw" onClick={() => setMode('withdraw')}>{t('撤资', 'Withdraw')}</button>
            </div>
            {mode === 'deposit' ? (
              <>
                <div className="swap-box stack">
                  {side(t('注入', 'Deposit'), data.assetA.symbol, data.assetA.id, aStr, onA, data.balanceA, data.assetA.precision, 'pool-amount-a')}
                  {side(t('注入', 'Deposit'), data.assetB.symbol, data.assetB.id, bStr, onB, data.balanceB, data.assetB.precision, 'pool-amount-b')}
                </div>
                <label className="check-line"><input type="checkbox" checked={lockProp} onChange={(e) => setLockProp(e.target.checked)} /> {t('按池内比例自动填另一侧', 'Auto-fill the other side at the pool ratio')}</label>
                {quote && 'q' in quote && quote.kind === 'd' ? <div className="swap-quote"><dl className="kv-list"><dt>{t('预计获得份额', 'Estimated shares')}</dt><dd data-testid="pool-est-shares"><b>{formatAmount(quote.q.shares.toString(), data.share.precision)}</b> {data.share.symbol}</dd></dl></div> : null}
              </>
            ) : (
              <>
                {side(t('赎回份额', 'Shares to redeem'), data.share.symbol, data.share.id, shareStr, setShareStr, data.userShares, data.share.precision, 'pool-share-amount')}
                {quote && 'q' in quote && quote.kind === 'w' ? (
                  <div className="swap-quote"><dl className="kv-list" data-testid="pool-est-out">
                    <dt>{t('预计取回', 'Estimated return')}</dt><dd><b>{formatAmount(quote.q.receiveA.toString(), data.assetA.precision)}</b> {data.assetA.symbol}<br /><b>{formatAmount(quote.q.receiveB.toString(), data.assetB.precision)}</b> {data.assetB.symbol}</dd>
                    {quote.q.feeA > 0n || quote.q.feeB > 0n ? <><dt>{t('撤出费', 'Withdrawal fee')}</dt><dd>{formatAmount(quote.q.feeA.toString(), data.assetA.precision)} {data.assetA.symbol} · {formatAmount(quote.q.feeB.toString(), data.assetB.precision)} {data.assetB.symbol}</dd></> : null}
                  </dl></div>
                ) : null}
              </>
            )}
            {quote && 'error' in quote ? <div className="error">{quote.error}</div> : null}
          </>
        ) : null}
        {watchOnly ? <div className="warn">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
        <ErrorBox error={flow.previewRun.error} />
        <div className="row">
          <button type="button" onClick={() => { setAStr(''); setBStr(''); setShareStr(''); }}>{t('重置', 'Reset')}</button>
          {propose.bar}
          <button type="button" className="primary" data-testid="pool-continue" disabled={watchOnly || flow.previewRun.busy || !quote || 'error' in quote} onClick={() => void submit().catch((e) => flow.previewRun.setError(shownError(e, t)))}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : mode === 'deposit' ? t('注资', 'Deposit') : t('撤资', 'Withdraw')}</button>
        </div>
      </div>
    </div>
  );
}
