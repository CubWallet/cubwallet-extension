import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { HelpTip, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { GRAPHENE_100_PERCENT } from '../lib/asset-ops';
import { buildAssetSettle, estimateSettlePayout } from '../lib/holder-ops';
import type { AssetSettleState, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { ConfirmOps, useOpsFlow } from './ops-flow';

function pct(raw: number): string {
  return `${(raw / GRAPHENE_100_PERCENT) * 100}%`.replace(/\.0+%$/, '%');
}

function delayText(sec: number, t: (zh: string, en: string) => string): string {
  if (!Number.isFinite(sec) || sec <= 0) return t('无延迟', 'No delay');
  if (sec % 86400 === 0) return t(`${sec / 86400} 天 (${sec} 秒)`, `${sec / 86400} day(s) (${sec} s)`);
  if (sec % 3600 === 0) return t(`${sec / 3600} 小时 (${sec} 秒)`, `${sec / 3600} hour(s) (${sec} s)`);
  return t(`${sec} 秒`, `${sec} s`);
}

export function SettleForm({
  state, accountId, watchOnly, assetId, embedded, onBack,
}: {
  state: WalletState;
  accountId: string;
  watchOnly: boolean;
  assetId: string;
  embedded?: boolean;
  onBack: () => void;
}) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const load = useAsync();
  const [info, setInfo] = useState<AssetSettleState | null>(null);
  const [amt, setAmt] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const reload = () => load.run(async () => setInfo(await send<AssetSettleState>({ type: 'getAssetSettleState', assetId, accountId })));
  useEffect(() => { void reload(); }, [assetId, accountId, state.network]);

  const parsed = useMemo(() => {
    if (!info || !amt.trim()) return null;
    try {
      return parseAmount(amt, info.asset.precision);
    } catch (e) {
      return { error: shownError(e, t) };
    }
  }, [info, amt, t]);

  const estimate = useMemo(() => {
    if (!info || parsed == null || typeof parsed !== 'bigint') return null;
    return estimateSettlePayout({
      amount: parsed,
      debtAssetId: info.asset.id,
      globallySettled: info.globallySettled,
      offsetPercent: info.forceSettlementOffsetPercent,
      feed: info.feed,
      settlementPrice: info.settlementPrice,
    });
  }, [info, parsed]);

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('清算已提交', 'Settlement submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="settle-success" cardTestId="settle-success-card" txidTestId="settle-txid" doneTestId="settle-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认清算', 'Confirm settlement')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} headline={t('强制清算', 'Force settlement')} />;
  }

  const haveBal = !!info && info.balance !== '0';
  const blocked = !!info?.blockReason;
  const over = typeof parsed === 'bigint' && info ? parsed > BigInt(info.balance) : false;
  const canSubmit = !!info && typeof parsed === 'bigint' && !over && haveBal && !watchOnly && !blocked && !flow.previewRun.busy;

  const submit = async () => {
    if (!info || typeof parsed !== 'bigint') return;
    const built = buildAssetSettle(accountId, info.asset.id, parsed);
    await flow.runPreview([['asset_settle', built[1]]]);
  };

  const body = (
    <>
      <ErrorBox error={load.error} />
      {load.busy && !info ? <p className="small muted">{t('正在读取清算数据…', 'Loading settlement data…')}</p> : null}
      {info ? (
        <>
          <dl className="kv-list" data-testid="settle-meta">
            <dt>{t('可用余额', 'Available balance')}</dt>
            <dd data-testid="settle-balance">{formatAmount(info.balance, info.asset.precision)} {info.asset.symbol}</dd>
            <dt className="page-title-row">{t('清算延迟', 'Settlement delay')}<HelpTip text={gloss(t, 'forceSettleDelay')} /></dt>
            <dd data-testid="settle-delay">{info.globallySettled ? t('全局清算后立即从结算基金兑付', 'Paid immediately from the settlement fund after global settlement') : delayText(info.forceSettlementDelaySec, t)}</dd>
            <dt className="page-title-row">{t('清算偏移', 'Settlement offset')}<HelpTip text={gloss(t, 'forceSettleOffset')} /></dt>
            <dd data-testid="settle-offset">{pct(info.forceSettlementOffsetPercent)} <span className="muted">({info.forceSettlementOffsetPercent} / {GRAPHENE_100_PERCENT})</span></dd>
            <dt className="page-title-row">{t('每期最大清算量', 'Max settlement volume')}<HelpTip text={gloss(t, 'forceSettleVolume')} /></dt>
            <dd>{pct(info.maximumForceSettlementVolume)}</dd>
            <dt className="page-title-row">{t('喂价', 'Feed')}<HelpTip text={gloss(t, 'feed')} /></dt>
            <dd>{info.feedText}</dd>
            <dt className="page-title-row">{t('抵押资产', 'Collateral')}<HelpTip text={gloss(t, 'backing')} /></dt>
            <dd>{info.backing.symbol}</dd>
          </dl>
          {info.globallySettled ? (
            <div className="warn" data-testid="settle-global">{t('该资产已全局清算。按链上规则,持有人仍可提交 asset_settle,由结算基金立即兑付抵押物,不再进入延迟队列。', 'This asset is globally settled. Holders can still submit asset_settle; the settlement fund pays collateral immediately, with no delay queue.')}</div>
          ) : null}
          {info.individuallySettled && !info.globallySettled ? (
            <div className="warn" data-testid="settle-individual">{t('该资产有个人清算基金。部分数量可能立即从该基金兑付,其余仍按强制清算延迟处理。', 'This asset has an individual settlement fund. Part of the amount may be paid immediately; the rest still waits for the force-settlement delay.')}</div>
          ) : null}
          {info.blockReason ? <div className="error" data-testid="settle-blocked">{lang === 'en' ? info.blockReason.en : info.blockReason.zh}</div> : null}
          {info.pending.length ? (
            <div className="defi-section" data-testid="settle-pending">
              <h3 className="defi-sub">{t('待处理的强制清算', 'Pending force settlements')}</h3>
              <ul className="list compact">
                {info.pending.map((p) => (
                  <li key={p.id || p.settlementDate}>{formatAmount(p.amount, info.asset.precision)} {info.asset.symbol} · {t('到期', 'due')} {p.settlementDate || '—'}</li>
                ))}
              </ul>
            </div>
          ) : <p className="small muted" data-testid="settle-pending-empty">{t('当前账户没有该资产的待处理强制清算。', 'This account has no pending force settlement for this asset.')}</p>}
          <p className="small muted page-title-row">{t('清算说明', 'Settlement notes')}<HelpTip text={gloss(t, 'forceSettle')} /></p>
          {info.forceSettleFeePercent ? <p className="small muted">{t(`该资产还设置了强制清算手续费 ${pct(info.forceSettleFeePercent)}。`, `This asset also charges a force-settlement fee of ${pct(info.forceSettleFeePercent)}.`)}</p> : null}
          <label className="field"><span className="field-label">{t('清算数量', 'Amount to settle')}</span>
            <input data-testid="settle-amount" value={amt} onChange={(e) => setAmt(e.target.value.trim())} inputMode="decimal" placeholder="0" />
            <span className="hint">{t('可用', 'Available')} {formatAmount(info.balance, info.asset.precision)} {info.asset.symbol}</span>
          </label>
          {parsed && typeof parsed === 'object' && 'error' in parsed ? <div className="error">{parsed.error}</div> : null}
          {over ? <div className="error">{t('清算数量超过可用余额。', 'The settlement amount exceeds the available balance.')}</div> : null}
          <p className="small" data-testid="settle-estimate">
            {t('预计能拿回的抵押物', 'Estimated collateral returned')}: {estimate != null ? `${formatAmount(estimate.toString(), info.backing.precision)} ${info.backing.symbol}` : '—'}
          </p>
          {watchOnly ? <p className="small muted">{t('观察账户不能提交清算。', 'Watch-only accounts cannot submit a settlement.')}</p> : null}
          {!haveBal ? <p className="small muted">{t('余额为 0,不能提交清算。', 'The balance is 0, so settlement cannot be submitted.')}</p> : null}
          <ErrorBox error={err || flow.previewRun.error} />
          <button className="primary big" data-testid="settle-continue" disabled={!canSubmit} onClick={() => { setErr(null); void submit().catch((e) => setErr(shownError(e, t))); }}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
        </>
      ) : null}
    </>
  );

  if (embedded) return <div data-testid="smartcoin-settle">{body}</div>;
  return (
    <div className="screen" data-testid="asset-settle">
      <PageHeader title={info ? t(`清算 ${info.asset.symbol}`, `Settle ${info.asset.symbol}`) : t('清算', 'Settle')} hint={gloss(t, 'forceSettle')} onBack={onBack} />
      <div className="screen-body">{body}</div>
    </div>
  );
}

export function AssetSettleScreen({ state, nav, assetId }: { state: WalletState; nav: Nav; assetId: string }) {
  const t = useT();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  if (!account) {
    return (
      <div className="screen" data-testid="asset-settle">
        <PageHeader title={t('清算', 'Settle')} onBack={nav.back} />
        <div className="screen-body"><p className="muted">{t('请先添加账户。', 'Add an account first.')}</p></div>
      </div>
    );
  }
  return <SettleForm state={state} accountId={account.id} watchOnly={account.watchOnly} assetId={assetId} onBack={nav.back} />;
}
