import React, { useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { ColumnLayer, PageHeader } from './kit';
import { formatAmount } from '../lib/amount';
import type { WalletOpsPreview } from '../lib/messages';
import type { ConfirmVisual } from '../lib/confirm-visual';
import { AuthNote, ConfirmFooter, ConfirmSummaryCard, DetailsFold, FeeLine, txErrorAside } from './confirm-card';
import { assessRiskAck, confirmedOwnerSubmit } from '../lib/risk-ack';
import { OwnerPasswordFields, useOwnerPassword } from './risk-password';
import { formatProposalExpiration, walletProposalView } from '../lib/proposal-wrap';

export function ConfirmOps({
  title, preview, busy, error, txError, accountName, requiresOwner, onBack, onSubmit, details, headline, visual, operations,
}: {
  /** optional plain-language summary of what is being signed (shown above the risk wall / fee) */
  details?: React.ReactNode;
  /** short headline shown in the summary card, e.g. 升级终身会员 */
  headline?: string;
  visual?: ConfirmVisual;
  /** Raw operations being confirmed. A proposal_create wrapper replaces the form headline. */
  operations?: unknown[] | null;
  title: string;
  preview: WalletOpsPreview;
  busy: boolean;
  error: string | null;
  txError?: string;
  accountName: string;
  requiresOwner: boolean;
  onBack: () => void;
  onSubmit: (ownerPassword?: string, confirmName?: string) => void;
}) {
  const t = useT();
  const { lang } = usePrefs();
  const pw = useOwnerPassword();
  const sim = preview.simulation;
  const high = !!(sim?.highRisk || requiresOwner);
  const expectedName = preview.confirmName || accountName;
  const [typed, setTyped] = useState('');
  const gate = assessRiskAck({
    high,
    requiresOwner,
    typedName: typed,
    expectedName,
    password: pw.password,
    verifiedPassword: pw.verifiedPassword,
    rejectedPassword: pw.rejectedPassword,
    failure: pw.failure,
    txError,
    busy: busy || pw.checking,
  });
  const submitAck = () => {
    const payload = confirmedOwnerSubmit(gate, requiresOwner);
    if (!payload) return;
    onSubmit(payload.ownerPassword, payload.confirmName);
  };
  const feeDisplay = `${formatAmount(preview.fee, preview.feePrecision)} ${preview.feeSymbol}`;
  const aside = txErrorAside(txError, preview.authNote);
  const proposal = walletProposalView(operations ?? null, lang, {
    accounts: preview.accounts ?? {},
    assets: preview.assets ?? {},
    myAccounts: Object.keys(preview.accounts ?? {}),
  });
  const when = proposal ? formatProposalExpiration(proposal.expiration) : null;
  const proposalNode = proposal && when ? (
    <div className="proposal-confirm" data-testid="proposal-confirm">
      <div className="small">{t('支付手续费的账户', 'Fee-paying account')} <b>{proposal.feePayerName}</b></div>
      <div className="small" data-testid="proposal-expiration">{t('过期', 'Expires')} <b>{when.local}</b> <span className="muted">({t('链上', 'on chain')} {when.utc})</span></div>
      <div className="small">{t('审核期', 'Review period')} <b>{proposal.reviewSeconds == null ? t('无', 'none') : `${proposal.reviewSeconds}s`}</b></div>
      <ol className="proposal-ops" data-testid="proposal-nested">
        {proposal.nested.map((op) => <li key={op.path}><b>{op.label}</b> {op.summary}</li>)}
      </ol>
    </div>
  ) : null;
  const cardVisual: ConfirmVisual | null = proposal
    ? { headlineZh: '创建提案', headlineEn: 'Create proposal' }
    : (visual ?? (headline ? { headlineZh: headline, headlineEn: headline } : null));
  const pageTitle = proposal ? t('创建提案', 'Create proposal') : title;

  if (gate.showWall) {
    return (
      <ColumnLayer>
      <div className="screen confirm-cover" data-testid="defi-confirm">
        <PageHeader title={pageTitle} onBack={onBack} />
        <div className="screen-body">
          <div className="risk-wall" data-testid="risk-wall">
            <h1>{t('高风险操作', 'High-risk operation')}</h1>
            {cardVisual ? <div className="summary" data-testid="headline">{lang === 'en' ? cardVisual.headlineEn : cardVisual.headlineZh}</div> : null}
            {proposalNode}
            {details ? <div className="confirm-details" data-testid="confirm-details">{details}</div> : null}
            {requiresOwner ? <p className="risk-type-hint" data-testid="owner-needed">{t('此交易需要 owner 私钥。请输入账户名并重新输入钱包密码。', 'This transaction needs the owner key. Type the account name and re-enter the wallet password.')}</p> : null}
            <ul className="risk-reasons">{(sim?.highRiskReasons ?? []).map((r) => <li key={r.zh}>{lang === 'en' ? r.en : r.zh}</li>)}</ul>
            <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={expectedName} />
            {requiresOwner ? (
              <OwnerPasswordFields
                password={pw.password}
                onChange={pw.setPassword}
                onVerify={() => void pw.verify()}
                error={gate.passwordError}
                busy={pw.checking}
                canVerify={gate.nameOk && pw.password.length > 0 && !gate.passwordVerified}
                verified={gate.passwordVerified}
              />
            ) : null}
            <AuthNote note={preview.authNote} txError={txError} />
            {aside ? <div className="error" data-testid="tx-error">{aside}</div> : null}
            <div className="row">
              <button type="button" onClick={onBack}>{t('取消', 'Cancel')}</button>
              <button type="button" className="primary" data-testid="defi-confirm-go" disabled={!gate.approveEnabled} onClick={submitAck}>{busy ? t('提交中…', 'Submitting…') : t('签名并广播', 'Sign and broadcast')}</button>
            </div>
          </div>
        </div>
      </div>
      </ColumnLayer>
    );
  }

  return (
    <ColumnLayer>
    <div className="screen confirm-cover" data-testid="defi-confirm">
        <PageHeader title={pageTitle} onBack={onBack} />
      <div className="screen-body approval-body" style={{ padding: '14px 16px 8px' }}>
        {cardVisual ? <ConfirmSummaryCard visual={cardVisual} lang={lang} /> : null}
        {proposalNode}
        {details ? <div className="confirm-details" data-testid="confirm-details">{details}</div> : null}
        <FeeLine display={feeDisplay} />
        <AuthNote note={preview.authNote} txError={txError} />
        {aside ? <div className="error" data-testid="tx-error">{aside}</div> : null}
        <ErrorBox error={error} />
        <DetailsFold>
          {sim ? <div className="sim-preview" data-testid="sim-preview"><div className="sim-title">{t('余额变化预览', 'Balance-change preview')}</div><div className="sim-body">{lang === 'en' ? sim.summaryEn : sim.summaryZh}</div></div> : null}
        </DetailsFold>
      </div>
      <ConfirmFooter
        onReject={onBack}
        onApprove={submitAck}
        rejectLabel={t('返回', 'Back')}
        approveLabel={busy ? t('提交中…', 'Submitting…') : t('确认', 'Confirm')}
        disabled={!gate.approveEnabled}
        busy={busy}
        rejectTestId="defi-confirm-back"
        approveTestId="defi-confirm-go"
      />
    </div>
    </ColumnLayer>
  );
}

export function useOpsFlow(accountId: string) {
  const [step, setStep] = useState<'form' | 'confirm' | 'success'>('form');
  const [preview, setPreview] = useState<WalletOpsPreview | null>(null);
  const [ops, setOps] = useState<unknown[] | null>(null);
  const [signer, setSigner] = useState(accountId);
  const [txid, setTxid] = useState<string | null>(null);
  const previewRun = useAsync();
  const submit = useAsync();
  const runPreview = (operations: unknown[], signerId = accountId) => previewRun.run(async () => {
    const p = await send<WalletOpsPreview>({ type: 'previewWalletOps', accountId: signerId, operations });
    setOps(operations);
    setSigner(signerId);
    setPreview(p);
    setStep('confirm');
  });
  const runExecute = (ownerPassword?: string, confirmName?: string) => submit.run(async () => {
    if (!ops) return;
    const r = await send<{ txid: string }>({ type: 'executeWalletOps', accountId: signer, operations: ops, ownerPassword, confirmName });
    setTxid(r.txid);
    setStep('success');
  });
  const backToForm = () => { setStep('form'); setPreview(null); };
  return { step, preview, txid, ops, previewRun, submit, runPreview, runExecute, backToForm, setStep };
}
