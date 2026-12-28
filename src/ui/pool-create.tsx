import React, { useEffect, useMemo, useState } from 'react';
import { send, useTxSettled, useTxStatus, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { HelpTip, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, shownError } from '../lib/amount';
import {
  DEFAULT_SHARE_PRECISION, DEFAULT_TAKER_FEE_TEXT, DEFAULT_WITHDRAWAL_FEE_TEXT,
  PoolInputError, compilePoolCreate, defaultShareSupplyWhole, formatPoolFeePercent,
  orderPoolAssets, poolCreateFeeLabel, shareAssetIssues, suggestShareSymbol,
  type PoolAssetRef, type PoolCreateBuilt, type ShareAssetSnapshot,
} from '../lib/pool-create';
import type { BalanceView, CreatedPoolLookup, PoolCreateContext, PoolCreateFeeEstimate, PoolShareInspect, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';

export function PoolCreateScreen({
  state, accountId, watchOnly, onBack, onOpenPool, onUpgrade,
}: {
  state: WalletState;
  accountId: string;
  watchOnly: boolean;
  onBack: () => void;
  onOpenPool: (poolId: string) => void;
  onUpgrade: () => void;
}) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const [ctx, setCtx] = useState<PoolCreateContext | null>(null);
  const [ctxError, setCtxError] = useState<unknown>(null);
  const [balances, setBalances] = useState<BalanceView[] | null>(null);
  const [assetA, setAssetA] = useState<PoolAssetRef | null>(null);
  const [assetB, setAssetB] = useState<PoolAssetRef | null>(null);
  const [taker, setTaker] = useState(DEFAULT_TAKER_FEE_TEXT);
  const [withdrawal, setWithdrawal] = useState(DEFAULT_WITHDRAWAL_FEE_TEXT);
  const [shareMode, setShareMode] = useState<'new' | 'existing'>('new');
  const [symbol, setSymbol] = useState('');
  const [symbolTouched, setSymbolTouched] = useState(false);
  const [precision, setPrecision] = useState(String(DEFAULT_SHARE_PRECISION));
  const [supply, setSupply] = useState('');
  const [supplyTouched, setSupplyTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [existingId, setExistingId] = useState('');
  const [inspected, setInspected] = useState<ShareAssetSnapshot | null>(null);
  const [inspectProblems, setInspectProblems] = useState<{ zh: string; en: string }[]>([]);
  const [shareQ, setShareQ] = useState('');
  const [depositOn, setDepositOn] = useState(false);
  const [depositA, setDepositA] = useState('');
  const [depositB, setDepositB] = useState('');
  const [fee, setFee] = useState<PoolCreateFeeEstimate | null>(null);
  const [feeError, setFeeError] = useState<string | null>(null);
  const [feeBusy, setFeeBusy] = useState(false);
  const [pending, setPending] = useState<PoolCreateBuilt | null>(null);

  useEffect(() => {
    let gone = false;
    setCtx(null);
    setCtxError(null);
    void send<PoolCreateContext>({ type: 'getPoolCreateContext', accountId }).then((r) => { if (!gone) setCtx(r); }, (e) => { if (!gone) setCtxError(e); });
    void send<BalanceView[]>({ type: 'getBalances', accountId }).then((r) => { if (!gone) setBalances(r); }, () => { if (!gone) setBalances([]); });
    return () => { gone = true; };
  }, [accountId]);

  const ordered = useMemo(() => {
    if (!assetA || !assetB || assetA.id === assetB.id) return null;
    try { return orderPoolAssets(assetA, assetB); } catch { return null; }
  }, [assetA, assetB]);

  useEffect(() => {
    if (symbolTouched || shareMode !== 'new' || !assetA || !assetB) return;
    setSymbol(suggestShareSymbol(assetA.symbol, assetB.symbol));
  }, [assetA, assetB, shareMode, symbolTouched]);

  const precN = Number(precision);
  const supplyDefault = Number.isInteger(precN) ? defaultShareSupplyWhole(precN) : '';
  const supplyValue = supplyTouched ? supply : (supply || supplyDefault);
  const existing = (shareMode === 'existing'
    ? (inspected?.id === existingId ? inspected : null) ?? ctx?.eligible.find((a) => a.id === existingId) ?? null
    : null);
  const bal = (id: string) => {
    if (!balances) return null;
    return balances.find((b) => b.asset_id === id)?.amount ?? '0';
  };

  const draft = {
    accountId,
    assetA: ordered ? ordered[0] : assetA,
    assetB: ordered ? ordered[1] : assetB,
    takerFeeText: taker,
    withdrawalFeeText: withdrawal,
    shareMode,
    newSymbol: symbol,
    newPrecision: precN,
    newMaxSupplyWhole: supplyValue,
    newDescription: description,
    nextAssetId: ctx?.nextAssetId ?? null,
    existing,
    isLifetime: ctx?.isLifetime ?? false,
    nextPoolId: ctx?.nextPoolId ?? null,
    deposit: depositOn,
    depositAText: depositA,
    depositBText: depositB,
    balanceA: ordered && balances ? bal(ordered[0].id) : null,
    balanceB: ordered && balances ? bal(ordered[1].id) : null,
  };
  let built: PoolCreateBuilt | null = null;
  let formError: string | null = null;
  if (assetA && assetB && assetA.id === assetB.id) formError = t('流动池的两种资产不能相同', 'The two pool assets must be different');
  else {
    try { built = compilePoolCreate(draft, false); } catch (e) { formError = shownError(e, t); }
  }
  const samePair = !!(assetA && assetB && assetA.id === assetB.id);

  useEffect(() => { setFee(null); setFeeError(null); }, [
    assetA?.id, assetB?.id, taker, withdrawal, shareMode, symbol, precision, supplyValue, description,
    existingId, depositOn, depositA, depositB, ctx?.nextAssetId, ctx?.nextPoolId,
  ]);

  if (flow.step === 'success' && flow.txid && pending) {
    return (
      <CreatedPool
        txid={flow.txid}
        txUrl={explorer('tx', flow.txid)}
        symbol={pending.shareSymbol}
        shareAssetId={pending.shareAssetId}
        deposited={!!pending.deposit}
        predictedPoolId={pending.poolId}
        onBack={onBack}
        onOpenPool={onOpenPool}
      />
    );
  }
  if (flow.step === 'confirm' && flow.preview && pending) {
    const text = (line: { zh: string; en: string }) => (lang === 'en' ? line.en : line.zh);
    return (
      <ConfirmOps
        title={t('确认创建流动池', 'Confirm pool creation')}
        preview={flow.preview}
        operations={flow.ops}
        busy={flow.submit.busy}
        error={flow.submit.error}
        txError={flow.preview.txError}
        accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''}
        requiresOwner={flow.preview.requiresOwner}
        onBack={flow.backToForm}
        onSubmit={flow.runExecute}
        headline={t(`创建流动池 ${pending.assetA.symbol} / ${pending.assetB.symbol}`, `Create pool ${pending.assetA.symbol} / ${pending.assetB.symbol}`)}
        details={(
          <ul className="proposal-ops" data-testid="pool-create-steps">
            {pending.steps.map((s) => <li key={s.zh}>{text(s)}</li>)}
          </ul>
        )}
      />
    );
  }

  const estimate = () => {
    if (!built) {
      setFeeError(formError || t('请先填完必填项', 'Fill in the required fields first'));
      return;
    }
    setFeeBusy(true);
    setFeeError(null);
    void send<PoolCreateFeeEstimate>({ type: 'estimatePoolCreateFee', accountId, operations: built.tagged })
      .then(setFee, (e) => setFeeError(shownError(e, t)))
      .finally(() => setFeeBusy(false));
  };
  const submit = async () => {
    const fresh = await send<PoolCreateContext>({ type: 'getPoolCreateContext', accountId });
    setCtx(fresh);
    let chosen = existing;
    if (shareMode === 'existing') {
      if (!existingId) throw new PoolInputError('请选择一个已有的份额资产', 'Choose an existing share asset');
      const looked = await send<PoolShareInspect>({
        type: 'inspectPoolShare', accountId, query: existingId,
        assetA: ordered?.[0].id, assetB: ordered?.[1].id,
      });
      if (!looked.asset || looked.problems.length) {
        const zh = looked.problems.map((p) => p.zh).join('；') || '该资产不能作为份额资产';
        const en = looked.problems.map((p) => p.en).join('; ') || 'This asset cannot be a share asset';
        throw new PoolInputError(zh, en);
      }
      chosen = looked.asset;
    } else {
      const sym = symbol.trim().toUpperCase();
      if (sym) {
        const rows = await send<{ id: string; symbol: string }[]>({ type: 'searchAssets', query: sym });
        if (rows.some((r) => r.symbol.toUpperCase() === sym)) throw new PoolInputError('这个符号已经被使用', 'This symbol is already in use');
      }
    }
    const plan = compilePoolCreate({
      ...draft,
      nextAssetId: fresh.nextAssetId,
      nextPoolId: fresh.nextPoolId,
      isLifetime: fresh.isLifetime,
      existing: chosen,
    }, true);
    if (!plan) throw new PoolInputError('请把表单填写完整', 'Finish the form');
    setPending(plan);
    void flow.runPreview(plan.tagged, accountId);
  };
  const inspectShare = () => {
    const q = shareQ.trim();
    if (!q) return;
    void send<PoolShareInspect>({
      type: 'inspectPoolShare', accountId, query: q, assetA: ordered?.[0].id, assetB: ordered?.[1].id,
    }).then((r) => {
      setInspected(r.asset);
      setInspectProblems(r.problems);
      if (r.asset && r.problems.length === 0) setExistingId(r.asset.id);
    }, (e) => setInspectProblems([{ zh: shownError(e, t), en: shownError(e, t) }]));
  };
  const problemsOf = existing ? shareAssetIssues(existing, accountId, ordered?.[0].id ?? '', ordered?.[1].id ?? '') : [];
  const showProblems = shareMode === 'existing' ? (inspectProblems.length ? inspectProblems : problemsOf) : [];

  return (
    <div className="screen" data-testid="pool-create-form">
      <PageHeader title={t('创建流动池', 'Create liquidity pool')} hint={t('选择两种资产并设置手续费。若还没有份额资产,钱包会在同一笔交易里先创建供应量为 0 的用户发行资产,再创建流动池。可选的首笔注资决定池子的起始价格。', 'Choose two assets and the fees. If you do not already have a share asset, the wallet creates a zero-supply user-issued asset and the pool in one transaction. An optional first deposit sets the opening price.')} onBack={onBack} />
      <div className="screen-body">
        <ErrorBox error={ctxError ? shownError(ctxError, t) : null} />
        <AssetField testId="pool-asset-a" label={t('资产 A', 'Asset A')} value={assetA} onPick={setAssetA} />
        <AssetField testId="pool-asset-b" label={t('资产 B', 'Asset B')} value={assetB} onPick={setAssetB} />
        {ordered ? (
          <p className="small" data-testid="pool-order">{t(
            `链上顺序:${ordered[0].symbol} / ${ordered[1].symbol}(编号较小的在前)`,
            `On-chain order: ${ordered[0].symbol} / ${ordered[1].symbol} (smaller id first)`,
          )}</p>
        ) : null}
        {samePair ? <div className="error">{formError}</div> : null}
        <div className="field-row">
          <label className="field grow"><span className="field-label">{t('兑换手续费 %', 'Swap fee %')}</span>
            <input data-testid="pool-taker" value={taker} onChange={(e) => setTaker(e.target.value.trim())} inputMode="decimal" /></label>
          <label className="field grow"><span className="field-label">{t('提取手续费 %', 'Withdrawal fee %')}</span>
            <input data-testid="pool-withdraw-fee" value={withdrawal} onChange={(e) => setWithdrawal(e.target.value.trim())} inputMode="decimal" /></label>
        </div>
        <p className="small muted page-title-row">{t('手续费单位', 'Fee units')}<HelpTip text={t('0.2 表示 0.2%。链上最小一档是 0.01%,最高 100%。', '0.2 means 0.2%. The chain step is 0.01%, and the maximum is 100%.')} /></p>
        <div className="seg-pills" data-testid="pool-share-mode">
          <button type="button" className={shareMode === 'new' ? 'pill on' : 'pill'} data-testid="pool-share-new" onClick={() => setShareMode('new')}>{t('新建份额资产', 'New share asset')}</button>
          <button type="button" className={shareMode === 'existing' ? 'pill on' : 'pill'} data-testid="pool-share-existing" onClick={() => setShareMode('existing')}>{t('使用已有资产', 'Use an existing asset')}</button>
        </div>
        {shareMode === 'new' ? (
          <>
            {ctx && !ctx.isLifetime ? (
              <div className="warn" data-testid="pool-need-ltm">
                <div className="page-title-row">{t('创建份额资产需要终身会员。可以改用已有的合格资产,或先升级。', 'Creating a share asset requires a lifetime member. Use an eligible asset you already issued, or upgrade first.')}<HelpTip text={gloss(t, 'ltm')} /></div>
                <button type="button" className="small-btn" data-testid="pool-upgrade" onClick={onUpgrade}>{t('去升级终身会员', 'Upgrade to lifetime member')}</button>
              </div>
            ) : null}
            {ctx && !ctx.nextAssetId ? <div className="warn" data-testid="pool-no-next-asset">{t('当前节点没有返回下一个资产编号,暂时不能在这笔交易里新建份额资产。可以先创建供应量为 0 的用户资产,再回来选择它。', 'This node did not return the next asset id, so a new share asset cannot be created in this transaction. Create a zero-supply user asset first, then select it here.')}</div> : null}
            <p className="small muted page-title-row">{t('符号长度', 'Symbol length')}<HelpTip text={t('3 个字符的符号手续费很高,4 个字符次之。建议使用 5 个字符以上,例如 BTS.CNY。', 'A 3-character symbol has a very high fee, and 4 characters are still expensive. Prefer 5 or more characters, such as BTS.CNY.')} /></p>
            <label className="field"><span className="field-label">{t('符号', 'Symbol')}</span>
              <input data-testid="pool-share-symbol" value={symbol} onChange={(e) => { setSymbolTouched(true); setSymbol(e.target.value.toUpperCase()); }} placeholder="BTS.CNY" spellCheck={false} /></label>
            <div className="field-row">
              <label className="field grow"><span className="field-label">{t('精度 0–12', 'Precision 0–12')}</span>
                <input data-testid="pool-share-precision" value={precision} onChange={(e) => { setSupplyTouched(false); setPrecision(e.target.value.trim()); }} inputMode="numeric" /></label>
              <label className="field grow"><span className="field-label">{t('最大供应量', 'Max supply')}</span>
                <input data-testid="pool-share-supply" value={supplyValue} onChange={(e) => { setSupplyTouched(true); setSupply(e.target.value.trim()); }} inputMode="decimal" /></label>
            </div>
            <p className="small muted page-title-row">{t('份额资产默认值', 'Share asset defaults')}<HelpTip text={t('默认最大供应量取链上整数上限,避免之后注资被卡住。标志保持关闭,这样池子可以增发份额。手续费兑换率按 1 份额 = 1 BTS 填写,这不决定池子价格。', 'The default max supply is the chain integer limit, so later deposits are not blocked. Flags stay off so the pool can mint shares. The fee exchange rate is 1 share = 1 BTS and does not set the pool price.')} /></p>
            <label className="field"><span className="field-label">{t('描述(可选)', 'Description (optional)')}</span>
              <input data-testid="pool-share-desc" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          </>
        ) : (
          <>
            {ctx?.issuerListFailed ? <div className="warn">{t('无法列出本账户发行的资产,可以按符号搜索。', 'Could not list assets issued by this account. Search by symbol.')}</div> : null}
            <label className="field"><span className="field-label">{t('合格的份额资产', 'Eligible share assets')}</span>
              <select data-testid="pool-share-pick" value={existingId} onChange={(e) => { setExistingId(e.target.value); setInspectProblems([]); }}>
                <option value="">{t('选择', 'Choose')}</option>
                {(ctx?.eligible ?? []).map((a) => <option key={a.id} value={a.id}>{a.symbol}</option>)}
              </select>
            </label>
            <div className="field-row">
              <label className="field grow"><span className="field-label">{t('搜索符号或 ID', 'Search symbol or id')}</span>
                <input data-testid="pool-share-q" value={shareQ} onChange={(e) => setShareQ(e.target.value)} placeholder="MY.SHARE" spellCheck={false} /></label>
              <button type="button" className="small-btn inline-btn" data-testid="pool-share-search" onClick={inspectShare}>{t('检查', 'Check')}</button>
            </div>
            {showProblems.map((p) => <div className="error" key={p.zh} data-testid="pool-share-problem">{lang === 'en' ? p.en : p.zh}</div>)}
            {existing && showProblems.length === 0 ? <p className="small" data-testid="pool-share-ok">{existing.symbol}</p> : null}
          </>
        )}
        <label className="check-line">
          <input type="checkbox" data-testid="pool-deposit-toggle" checked={depositOn} onChange={(e) => setDepositOn(e.target.checked)} />
          {t('同一笔交易里注入第一笔资金', 'Deposit the first liquidity in the same transaction')}
        </label>
        {depositOn ? (
          <>
            {ctx && !ctx.nextPoolId ? <div className="warn" data-testid="pool-no-next-pool">{t('当前节点没有返回下一个流动池编号,请先创建池子,再到池页面注资。', 'This node did not return the next pool id. Create the pool first, then deposit from the pool page.')}</div> : null}
            {ordered ? (
              <>
                <DepositField testId="pool-deposit-a" symbol={ordered[0].symbol} precision={ordered[0].precision} available={balances ? bal(ordered[0].id) : null} value={depositA} onChange={setDepositA} />
                <DepositField testId="pool-deposit-b" symbol={ordered[1].symbol} precision={ordered[1].precision} available={balances ? bal(ordered[1].id) : null} value={depositB} onChange={setDepositB} />
              </>
            ) : <p className="small muted">{t('先选择两种资产,再填写注资数量。', 'Choose both assets, then enter the deposit amounts.')}</p>}
            {built?.deposit ? (
              <p className="small" data-testid="pool-est-shares">{t(
                `预计获得份额 ${formatAmount(built.deposit.shares.toString(), built.sharePrecision)} ${built.shareSymbol}。首笔注资的份额等于两边链上数量的较大值。`,
                `Estimated shares ${formatAmount(built.deposit.shares.toString(), built.sharePrecision)} ${built.shareSymbol}. The first deposit mints shares equal to the larger raw amount.`,
              )}</p>
            ) : null}
            <p className="small muted page-title-row">{t('注资说明', 'Deposit notes')}<HelpTip text={t('网络手续费另付,不包含在上面的数量里。', 'The network fee is paid separately and is not included in these amounts.')} /></p>
          </>
        ) : null}
        <p className="small muted page-title-row">{t('提交说明', 'Submit notes')}<HelpTip text={t('编号在提交时读取。若同时有别人创建了资产或流动池,这笔交易会被拒绝且不会扣费,再试一次即可。', 'Ids are read when you submit. If someone else creates an asset or a pool at the same time, the transaction is rejected and no fee is charged. Submit it again.')} /></p>
        {formError && !samePair ? <div className="error" data-testid="pool-create-error">{formError}</div> : null}
        {fee ? (
          <div className="swap-quote" data-testid="pool-fee-total">
            <dl className="kv-list">
              {fee.lines.map((line) => {
                const label = poolCreateFeeLabel(line.name);
                return <React.Fragment key={line.name}><dt>{lang === 'en' ? label.en : label.zh}</dt><dd>{formatAmount(line.amount, fee.precision)} {fee.symbol}</dd></React.Fragment>;
              })}
              <dt>{t('手续费合计', 'Fee total')}</dt><dd><b>{formatAmount(fee.total, fee.precision)} {fee.symbol}</b></dd>
            </dl>
            {fee.mixed ? <p className="small muted">{t('各操作的手续费资产不完全相同,合计只统计核心资产。', 'The operations are not all charged in the same asset. The total counts the core asset only.')}</p> : null}
          </div>
        ) : null}
        {feeError ? <div className="error">{feeError}</div> : null}
        <ErrorBox error={flow.previewRun.error} />
        {watchOnly ? <div className="warn">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
        <div className="row">
          <button type="button" data-testid="pool-fee-estimate" disabled={feeBusy} onClick={estimate}>{feeBusy ? t('估算中…', 'Estimating…') : t('估算手续费', 'Estimate fee')}</button>
          <button type="button" className="primary" data-testid="pool-create-go" disabled={watchOnly || flow.previewRun.busy || !built} onClick={() => void submit().catch((e) => flow.previewRun.setError(shownError(e, t)))}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
        </div>
      </div>
    </div>
  );
}

function AssetField({ testId, label, value, onPick }: { testId: string; label: string; value: PoolAssetRef | null; onPick: (a: PoolAssetRef) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const search = () => {
    const query = q.trim();
    if (!query) return;
    setErr(null);
    void send<{ id: string; symbol: string; precision: number }[]>({ type: 'searchAssets', query }).then((rows) => {
      const hit = rows.find((a) => a.symbol.toUpperCase() === query.toUpperCase()) ?? rows[0];
      if (!hit) { setErr(t('找不到该资产', 'Asset not found')); return; }
      onPick({ id: hit.id, symbol: hit.symbol, precision: hit.precision });
      setQ(hit.symbol);
    }, (e) => setErr(shownError(e, t)));
  };
  return (
    <div>
      <label className="field"><span className="field-label">{label}</span>
        <div className="field-row">
          <input data-testid={`${testId}-q`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} placeholder="BTS" spellCheck={false} />
          <button type="button" className="small-btn inline-btn" data-testid={`${testId}-search`} onClick={search}>{t('搜索', 'Search')}</button>
        </div>
      </label>
      {value ? <p className="small" data-testid={testId}>{value.symbol}</p> : null}
      {err ? <div className="error">{err}</div> : null}
    </div>
  );
}

function DepositField({ testId, symbol, precision, available, value, onChange }: { testId: string; symbol: string; precision: number; available: string | null; value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <label className="field"><span className="field-label">{t(`注入 ${symbol}`, `Deposit ${symbol}`)}{available != null ? <span className="muted"> · {t('可用', 'Available')} {formatAmount(available, precision)}</span> : null}</span>
      <input data-testid={testId} value={value} onChange={(e) => onChange(e.target.value.trim())} inputMode="decimal" placeholder="0" />
    </label>
  );
}

function CreatedPool({
  txid, txUrl, symbol, shareAssetId, deposited, predictedPoolId, onBack, onOpenPool,
}: {
  txid: string;
  txUrl: string | null;
  symbol: string;
  shareAssetId: string;
  deposited: boolean;
  predictedPoolId: string | null;
  onBack: () => void;
  onOpenPool: (poolId: string) => void;
}) {
  const t = useT();
  const status = useTxStatus(txid);
  const [poolId, setPoolId] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const lookup = () => {
    setLooking(true);
    void send<CreatedPoolLookup>({ type: 'findCreatedPool', shareAssetId, symbol }).then((r) => {
      if (r.poolId) setPoolId(r.poolId);
      else if (status === 'completed' && deposited && predictedPoolId) setPoolId(predictedPoolId);
    }, () => {
      if (status === 'completed' && deposited && predictedPoolId) setPoolId(predictedPoolId);
    }).finally(() => setLooking(false));
  };
  useEffect(() => { lookup(); }, [shareAssetId, symbol, status]);
  useTxSettled((id) => { if (id === txid) lookup(); });
  return (
    <TxSuccess
      title={t('创建流动池已提交', 'Pool creation submitted')}
      message={t('交易已提交。确认入块后可以打开该池并注资。', 'Submitted. After it is included you can open the pool and deposit.')}
      txid={txid}
      txUrl={txUrl}
      pendingLabel={t('处理中', 'Pending')}
      doneLabel={t('返回', 'Back')}
      onBack={onBack}
      onDone={onBack}
      status={status}
      confirmedLabel={t('已确认', 'Confirmed')}
      failedLabel={t('未入块', 'Not included')}
      pageTestId="defi-success"
      cardTestId="defi-success-card"
      txidTestId="defi-txid"
      doneTestId="defi-done"
    >
      {poolId ? (
        <button type="button" className="primary" data-testid="pool-create-open" onClick={() => onOpenPool(poolId)}>{deposited ? t('查看该流动池', 'View this pool') : t('打开该池并注资', 'Open this pool to deposit')}</button>
      ) : (
        <button type="button" data-testid="pool-create-find" onClick={lookup}>{looking ? t('查找中…', 'Looking…') : t('查找新池', 'Find the new pool')}</button>
      )}
    </TxSuccess>
  );
}
