import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { buildAssetReserve } from '../lib/asset-ops';
import { NULL_ACCOUNT_ID, NULL_ACCOUNT_NAME } from '../lib/account-control';
import { buildBlackholeTransfer, canReserveAsset } from '../lib/holder-ops';
import type { AssetDetails, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { ConfirmOps, useOpsFlow } from './ops-flow';

type Kind = 'burn' | 'blackhole';

export function AssetHolderScreen({ state, nav, assetId, kind }: { state: WalletState; nav: Nav; assetId: string; kind: Kind }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  const flow = useOpsFlow(account?.id ?? '');
  const load = useAsync();
  const [info, setInfo] = useState<AssetDetails | null>(null);
  const [amt, setAmt] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!account) return;
    void load.run(async () => setInfo(await send<AssetDetails>({ type: 'getAssetDetails', assetId, accountId: account.id })));
  }, [assetId, account?.id, state.network]);

  const title = kind === 'burn' ? t('销毁', 'Burn') : t('转入黑洞', 'Send to black hole');
  if (!account) {
    return (
      <div className="screen" data-testid={kind === 'burn' ? 'asset-burn' : 'asset-blackhole'}>
        <PageHeader title={title} hint={kind === 'burn' ? gloss(t, 'burn') : gloss(t, 'blackhole')} onBack={nav.back} />
        <div className="screen-body"><p className="muted">{t('请先添加账户。', 'Add an account first.')}</p></div>
      </div>
    );
  }
  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={kind === 'burn' ? t('销毁已提交', 'Burn submitted') : t('转入黑洞已提交', 'Black-hole transfer submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={nav.back} onDone={nav.back} pageTestId="holder-success" cardTestId="holder-success-card" txidTestId="holder-txid" doneTestId="holder-done" />;
  }
  if (flow.step === 'confirm' && flow.preview && info) {
    const details = kind === 'burn'
      ? <div data-testid="burn-confirm-note">{t('销毁会减少当前供应量,资产无法恢复。请输入资产符号确认。', 'Burning reduces current supply and cannot be undone. Type the asset symbol to confirm.')}</div>
      : (
        <div data-testid="blackhole-confirm-note">
          {t(`这些币会转到 ${NULL_ACCOUNT_NAME} (${NULL_ACCOUNT_ID}),供应量不变,再也拿不回来。`, `These tokens go to ${NULL_ACCOUNT_NAME} (${NULL_ACCOUNT_ID}). Supply stays the same, and they cannot be recovered.`)}
          {info.isBitasset ? <p>{t('智能币转入黑洞后,对应的债务仍留在链上债仓里,不会因为这次转账而消失。', 'After a smartcoin is sent to the black hole, the matching debt stays in the on-chain debt position.')}</p> : null}
          <p>{t('请输入资产符号确认。', 'Type the asset symbol to confirm.')}</p>
        </div>
      );
    return <ConfirmOps title={kind === 'burn' ? t('确认销毁', 'Confirm burn') : t('确认转入黑洞', 'Confirm black-hole transfer')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={account.name} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} headline={kind === 'burn' ? t(`销毁 ${info.symbol}`, `Burn ${info.symbol}`) : t(`转入黑洞 ${info.symbol}`, `Send ${info.symbol} to the black hole`)} details={details} confirmExpected={info.symbol} confirmHint={t('请输入资产符号以确认。此操作不可恢复。', 'Type the asset symbol to confirm. This cannot be undone.')} />;
  }

  const haveBal = !!info && info.balance != null && info.balance !== '0';
  const watchOnly = account.watchOnly;
  const reserveBlocked = kind === 'burn' && info ? !canReserveAsset(!!info.isBitasset) : false;
  let parsed: bigint | null = null;
  let parseErr: string | null = null;
  if (info && amt.trim()) {
    try { parsed = parseAmount(amt, info.precision); } catch (e) { parseErr = shownError(e, t); }
  }
  const over = parsed != null && info?.balance != null ? parsed > BigInt(info.balance) : false;
  const canSubmit = !!info && parsed != null && !over && haveBal && !watchOnly && !reserveBlocked && !flow.previewRun.busy;

  const submit = async () => {
    if (!info || parsed == null) return;
    if (kind === 'burn') {
      const built = buildAssetReserve(account.id, info.id, parsed);
      await flow.runPreview([['asset_reserve', built[1]]]);
      return;
    }
    const built = buildBlackholeTransfer(account.id, info.id, parsed);
    await flow.runPreview([['transfer', built[1]]]);
  };

  return (
    <div className="screen" data-testid={kind === 'burn' ? 'asset-burn' : 'asset-blackhole'}>
      <PageHeader title={info ? `${title} ${info.symbol}` : title} hint={kind === 'burn' ? gloss(t, 'burn') : gloss(t, 'blackhole')} onBack={nav.back} />
      <div className="screen-body">
        <ErrorBox error={load.error} />
        {load.busy && !info ? <p className="small muted">{t('正在加载…', 'Loading…')}</p> : null}
        {info ? (
          <>
            <p className="small" data-testid="holder-balance">{t('可用余额', 'Available balance')} {formatAmount(info.balance ?? '0', info.precision)} {info.symbol}</p>
            {kind === 'burn' ? (
              <p className="small warn-text" data-testid="burn-warn">{t('销毁使用链上操作 asset_reserve,会减少当前供应量。销毁后无法恢复。', 'Burn uses the on-chain asset_reserve operation and reduces current supply. It cannot be undone.')}</p>
            ) : (
              <>
                <p className="small warn-text" data-testid="blackhole-warn">{t(`转入黑洞是一笔转到 ${NULL_ACCOUNT_NAME} (${NULL_ACCOUNT_ID}) 的普通转账。供应量不变,这些币再也拿不回来。`, `Sending to the black hole is a normal transfer to ${NULL_ACCOUNT_NAME} (${NULL_ACCOUNT_ID}). Supply stays the same, and the tokens cannot be recovered.`)}</p>
                {info.isBitasset ? <p className="small warn-text" data-testid="blackhole-debt">{t('智能币转入黑洞后,对应的债务仍在链上,不会因为这次转账而减少。', 'After a smartcoin is sent to the black hole, the matching debt remains on chain.')}</p> : null}
              </>
            )}
            {reserveBlocked ? <div className="error" data-testid="burn-mia">{t('智能币是市场发行资产,链上禁止 asset_reserve。请使用清算取回抵押物,或转入黑洞。', 'A smartcoin is market-issued, so the chain rejects asset_reserve. Use settlement to recover collateral, or send the tokens to the black hole.')}</div> : null}
            <label className="field"><span className="field-label">{t('数量', 'Amount')}</span>
              <input data-testid={kind === 'burn' ? 'burn-amount' : 'blackhole-amount'} value={amt} onChange={(e) => setAmt(e.target.value.trim())} inputMode="decimal" placeholder="0" />
            </label>
            {parseErr ? <div className="error">{parseErr}</div> : null}
            {over ? <div className="error">{t('数量超过可用余额。', 'The amount exceeds the available balance.')}</div> : null}
            {watchOnly ? <p className="small muted">{t('观察账户不能提交。', 'Watch-only accounts cannot submit.')}</p> : null}
            {!haveBal ? <p className="small muted">{t('余额为 0,不能提交。', 'The balance is 0, so this cannot be submitted.')}</p> : null}
            <ErrorBox error={err || flow.previewRun.error} />
            <button className="primary big" data-testid={kind === 'burn' ? 'burn-continue' : 'blackhole-continue'} disabled={!canSubmit} onClick={() => { setErr(null); void submit().catch((e) => setErr(shownError(e, t))); }}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
          </>
        ) : null}
      </div>
    </div>
  );
}
