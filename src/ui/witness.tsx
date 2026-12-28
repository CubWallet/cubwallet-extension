import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { ChainIdNote, HelpTip, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { shownError } from '../lib/amount';
import { NETWORKS } from '../lib/networks';
import { buildWitnessCreate, buildWitnessUpdate } from '../lib/witness-ops';
import type { WalletState, WitnessAccountView } from '../lib/messages';
import type { ConfirmVisual } from '../lib/confirm-visual';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';

export function WitnessScreen({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const prefix = NETWORKS[state.network].prefix;
  const accountName = state.accounts.find((a) => a.id === accountId)?.name ?? '';
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [view, setView] = useState<WitnessAccountView | null>(null);
  const [url, setUrl] = useState('');
  const [signingKey, setSigningKey] = useState('');
  const [summary, setSummary] = useState<React.ReactNode>(null);
  const [visual, setVisual] = useState<ConfirmVisual | undefined>();

  const reload = () => load.run(async () => {
    const v = await send<WitnessAccountView>({ type: 'getWitnessAccount', accountId });
    setView(v);
    setUrl(v.witness?.url ?? '');
    setSigningKey(v.witness?.signingKey ?? '');
    return v;
  });
  useEffect(() => { void reload(); }, [accountId]);

  const witness = view?.witness ?? null;
  const changedUrl = !!witness && url.trim() !== witness.url.trim();
  const changedKey = !!witness && signingKey.trim() !== witness.signingKey.trim();
  const canSubmit = !!view && !watchOnly && (witness ? (changedUrl || changedKey) : view.isLifetime && !!url.trim() && !!signingKey.trim());

  if (flow.step === 'success' && flow.txid) {
    return (
      <TxSuccess
        title={witness ? t('见证人已更新', 'Witness updated') : t('见证人已提交', 'Witness submitted')}
        message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')}
        txid={flow.txid}
        txUrl={explorer('tx', flow.txid)}
        pendingLabel={t('处理中', 'Pending')}
        doneLabel={t('完成', 'Done')}
        onBack={onBack}
        onDone={onBack}
        pageTestId="defi-success"
        cardTestId="defi-success-card"
        txidTestId="defi-txid"
        doneTestId="defi-done"
      />
    );
  }
  if (flow.step === 'confirm' && flow.preview) {
    const title = witness ? t('确认修改见证人', 'Confirm witness update') : t('确认创建见证人', 'Confirm witness');
    return (
      <ConfirmOps
        title={title}
        preview={flow.preview}
        operations={flow.ops}
        busy={flow.submit.busy}
        error={flow.submit.error}
        txError={flow.preview.txError}
        accountName={accountName}
        requiresOwner={flow.preview.requiresOwner}
        onBack={flow.backToForm}
        onSubmit={flow.runExecute}
        details={summary}
        headline={title}
        visual={visual}
      />
    );
  }

  const submit = async () => {
    if (!view) return;
    try {
      flow.previewRun.setError(null);
      const op = witness
        ? buildWitnessUpdate({
          accountId, witnessId: witness.id, currentUrl: witness.url, currentSigningKey: witness.signingKey,
          url, signingKey, prefix,
        })
        : buildWitnessCreate({ accountId, url, signingKey, prefix });
      const data = op[1] as { url?: string; block_signing_key?: string; witness?: string; new_url?: string; new_signing_key?: string };
      const from = { id: accountId, name: accountName || accountId };
      setVisual(witness
        ? { headlineZh: '修改见证人信息', headlineEn: 'Update witness', from }
        : { headlineZh: '申请成为见证人', headlineEn: 'Register as witness', from });
      setSummary(
        <dl className="kv-list" data-testid="witness-summary">
          {data.witness ? <><dt>{t('见证人', 'Witness')}</dt><dd>{data.witness}</dd></> : null}
          <dt>{t('网址', 'URL')}</dt>
          <dd>{witness ? (data.new_url !== undefined ? (data.new_url || t('（空）', '(empty)')) : t('保持不变', 'Unchanged')) : data.url}</dd>
          <dt>{t('出块签名公钥', 'Block-signing key')}</dt>
          <dd className="mono break">{witness ? (data.new_signing_key ?? t('保持不变', 'Unchanged')) : data.block_signing_key}</dd>
        </dl>,
      );
      const packed = await propose.wrap([op]);
      void flow.runPreview(packed.operations, packed.signer);
    } catch (e) {
      flow.previewRun.setError(shownError(e, t));
    }
  };

  return (
    <div className="screen" data-testid="defi-witness-form">
      <PageHeader title={t('见证人', 'Witness')} hint={gloss(t, 'witness')} onBack={onBack} />
      <div className="screen-body">
        <ErrorBox error={load.error} />
        {load.busy && !view ? <p className="small muted">{t('正在读取见证人…', 'Loading witness…')}</p> : null}
        {view && !witness && !view.isLifetime ? (
          <div data-testid="witness-need-ltm">
            <p className="page-title-row">{t('创建见证人需要终身会员。请先在「升级终身会员」完成升级,然后回到这里。', 'Creating a witness requires a lifetime membership. Upgrade under "Upgrade to lifetime member", then come back here.')}<HelpTip text={gloss(t, 'ltm')} /></p>
            <button type="button" data-testid="witness-refresh" onClick={() => void reload()}>{t('重新检查', 'Check again')}</button>
          </div>
        ) : null}
        {view && (witness || view.isLifetime) ? (
          <>
            {witness ? (
              <dl className="kv-list" data-testid="witness-current">
                <dt>{t('见证人', 'Witness')}</dt><dd><ChainIdNote id={witness.id} /></dd>
                <dt>{t('当前网址', 'Current URL')}</dt><dd>{witness.url || t('（空）', '(empty)')}</dd>
                <dt>{t('当前出块签名公钥', 'Current block-signing key')}</dt><dd className="mono break">{witness.signingKey}</dd>
              </dl>
            ) : (
              <p className="small muted page-title-row">{t('尚未创建见证人', 'Not a witness yet')}<HelpTip text={t('填写网址和见证人节点的出块签名公钥即可创建。', "Enter a URL and the witness node's block-signing public key to create one.")} /></p>
            )}
            <label className="field">
              <span className="field-label">{t('网址', 'URL')}</span>
              <input data-testid="witness-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" spellCheck={false} autoComplete="off" />
              <span className="hint page-title-row">{t('网址规则', 'URL rules')}<HelpTip text={witness ? t('与当前网址相同时,本次保持网址不变。最多 126 字节。', 'A URL equal to the current one stays as it is. 126 bytes maximum.') : t('链上最多 126 字节。', '126 bytes maximum on chain.')} /></span>
            </label>
            <label className="field">
              <span className="field-label">{t('出块签名公钥', 'Block-signing public key')}</span>
              <input data-testid="witness-key" value={signingKey} onChange={(e) => setSigningKey(e.target.value)} placeholder={`${prefix}…`} spellCheck={false} autoComplete="off" />
              <span className="hint page-title-row">{t('公钥规则', 'Key rules')}<HelpTip text={witness
                ? t(`从见证人节点复制,前缀为 ${prefix}。与当前公钥相同时,本次保持公钥不变。`, `Copy it from the witness node. The prefix is ${prefix}. A key equal to the current one stays as it is.`)
                : t(`从见证人节点复制,前缀为 ${prefix}。`, `Copy it from the witness node. The prefix is ${prefix}.`)} /></span>
            </label>
            <p className="small muted page-title-row">{t('手续费', 'Fee')}<HelpTip text={t('手续费由该账户的 active 权限支付,确认页会显示链上费用。', "The fee is paid with this account's active authority. The confirmation page shows the chain fee.")} /></p>
            {watchOnly ? <p className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</p> : null}
            <ErrorBox error={flow.previewRun.error} />
            {propose.bar}
            <button className="primary big" data-testid="witness-continue" disabled={!canSubmit || flow.previewRun.busy || load.busy} onClick={() => void submit()}>
              {flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
