import React, { useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { ColumnLayer, PageHeader, Tabs, TxSuccess, shortId } from './kit';
import { gloss } from '../lib/glossary';
import { ChangePreview } from './change-preview';
import { AuthNote, ConfirmFooter, txErrorAside } from './confirm-card';
import { localizeError } from '../lib/error-en';
import { assessRiskAck, confirmedOwnerSubmit } from '../lib/risk-ack';
import { OwnerPasswordFields, useOwnerPassword } from './risk-password';
import { formatAmount } from '../lib/amount';
import { DiffList } from './diff-list';
import type { SecurityPreview, WalletState } from '../lib/messages';
import type { RekeyMode } from '../lib/account-control';

type ControlKind = 'destroy' | 'abandon' | 'transfer';
type Panel = ControlKind | 'rekey';

const TITLES: Record<Panel, [string, string]> = {
  destroy: ['销毁账户', 'Destroy account'],
  abandon: ['放弃账户', 'Abandon account'],
  transfer: ['转移账户权限', 'Transfer account authority'],
  rekey: ['更新助记词或私钥', 'Update phrase or private key'],
};

export function AccountControlPanel({
  state, accountId, accountName, watchOnly, canControlOwner, onDone, initialPanel,
}: {
  state: WalletState;
  accountId: string;
  accountName: string;
  watchOnly: boolean;
  canControlOwner: boolean;
  onDone: () => void;
  initialPanel?: Panel | null;
}) {
  const t = useT();
  const [panel, setPanel] = useState<Panel | null>(initialPanel ?? null);
  const [ownerSecret, setOwnerSecret] = useState('');
  const [saveOwnerSecret, setSaveOwnerSecret] = useState(false);
  if (watchOnly) return null;
  const secret = canControlOwner ? '' : ownerSecret.trim();
  return (
    <div className="account-control" data-testid="account-control">
      <h2>{t('高风险账户操作', 'High-risk account actions')}</h2>
      <p className="small muted">{t('这些操作会改权限,需要 owner 私钥。确认页会要求输入账户名和 I UNDERSTAND。', 'These actions change authorities and need the owner key. Confirmation asks for the account name and I UNDERSTAND.')}</p>
      {!canControlOwner ? (
        <div className="warn small" data-testid="control-owner-missing">
          {t('本钱包目前没有能满足该账户链上 owner 权限的密钥。若 owner 由其他账户成员控制,需要本钱包持有那些账户的密钥。也可以在下面临时输入 owner 私钥或助记词,仅用于本次操作。', 'This wallet does not currently hold keys that satisfy the on-chain owner authority. If owner is another account, this wallet needs that account\'s keys. You can also enter an owner private key or phrase below for this operation only.')}
          <label className="field">
            <span className="field-label">{t('临时 owner 私钥或助记词', 'Temporary owner private key or phrase')}</span>
            <textarea data-testid="control-owner-secret" value={ownerSecret} onChange={(e) => setOwnerSecret(e.target.value)} rows={3} autoComplete="off" spellCheck={false} />
            <span className="hint">{t('可填 WIF 私钥、助记词 / 脑密钥,或账户名 + 密码 / 12 词。默认不会写入钱包。', 'WIF, mnemonic / brain key, or account name + password / 12 words. It is not stored unless you choose to save it.')}</span>
          </label>
          <label className="check">
            <input type="checkbox" data-testid="control-owner-save" checked={saveOwnerSecret} onChange={(e) => setSaveOwnerSecret(e.target.checked)} />
            <span>{t('将匹配的 owner 私钥保存到钱包(需钱包密码;默认不保存)', 'Save the matching owner key in this wallet (needs the wallet password; off by default)')}</span>
          </label>
        </div>
      ) : null}
      <div className="col-form">
        <button type="button" className="danger" data-testid="control-destroy" onClick={() => setPanel('destroy')}>{t('销毁账户', 'Destroy account')}</button>
        <button type="button" className="danger" data-testid="control-abandon" onClick={() => setPanel('abandon')}>{t('放弃账户', 'Abandon account')}</button>
        <button type="button" className="danger" data-testid="control-transfer" onClick={() => setPanel('transfer')}>{t('转移账户权限', 'Transfer account authority')}</button>
        <button type="button" className="danger" data-testid="control-rekey" onClick={() => setPanel('rekey')}>{t('更新助记词或私钥', 'Update phrase or private key')}</button>
      </div>
      {panel && panel !== 'rekey' ? (
        <ControlFlow state={state} accountId={accountId} accountName={accountName} kind={panel} ownerSecret={secret} saveOwnerSecret={!canControlOwner && saveOwnerSecret} onBack={() => setPanel(null)} onDone={() => { setPanel(null); setOwnerSecret(''); onDone(); }} />
      ) : null}
      {panel === 'rekey' ? (
        <RekeyFlow state={state} accountId={accountId} accountName={accountName} ownerSecret={secret} saveOwnerSecret={!canControlOwner && saveOwnerSecret} onBack={() => setPanel(null)} onDone={() => { setPanel(null); setOwnerSecret(''); onDone(); }} />
      ) : null}
    </div>
  );
}

function consequences(kind: Panel, t: (zh: string, en: string) => string, holder?: { name: string; id: string }): string[] {
  if (kind === 'destroy') {
    return [
      t('owner 和 active 将交给 null-account (1.2.3)。没有人能再满足该权限,账户会被永久锁死。', 'Owner and active will go to null-account (1.2.3). Nobody can meet that authority, so the account is locked permanently.'),
      t('备注公钥也会改成 null-account 的备注公钥。请先转出需要保留的资产。', 'The memo key will also become null-account\'s memo key. Transfer out any funds you want to keep first.'),
    ];
  }
  if (kind === 'abandon') {
    return [
      t('owner 和 active 将交给 temp-account (1.2.4)。该账户权限阈值是 0,别人可以再利用这个账户。', 'Owner and active will go to temp-account (1.2.4). That authority has threshold 0, so someone else can reuse this account.'),
      t('备注公钥也会改成 temp-account 的备注公钥。接手的人可以转走剩余资产。', 'The memo key will also become temp-account\'s memo key. Whoever takes over can move remaining funds.'),
    ];
  }
  if (kind === 'transfer') {
    const who = holder ? `${holder.name} (${holder.id})` : t('目标账户', 'the target account');
    return [
      t(`owner 和 active 将交给 ${who}。对方将能完全控制这个账户。`, `Owner and active will go to ${who}. That account will fully control this account.`),
      t('备注公钥也会改成目标账户当前的备注公钥。', 'The memo key will also become the target account\'s current memo key.'),
    ];
  }
  return [
    t('owner、active 和备注公钥都会换成新密钥。旧密钥和旧备份短语将失效。', 'Owner, active and the memo key will all change to the new keys. Old keys and the old backup phrase will stop working.'),
    t('请确认已保存新助记词或私钥。丢失后无法恢复。', 'Confirm you have saved the new phrase or private key. It cannot be recovered if lost.'),
  ];
}

function ControlFlow({ state, accountId, accountName, kind, ownerSecret, saveOwnerSecret, onBack, onDone }: {
  state: WalletState; accountId: string; accountName: string; kind: ControlKind; ownerSecret: string; saveOwnerSecret: boolean; onBack: () => void; onDone: () => void;
}) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const [target, setTarget] = useState('');
  const [preview, setPreview] = useState<SecurityPreview | null>(null);
  const [txid, setTxid] = useState<string | null>(null);
  const previewRun = useAsync();
  const submit = useAsync();
  const title = TITLES[kind];

  if (txid) {
    return <TxSuccess title={t(`${title[0]}已提交`, `${title[1]} submitted`)} message={t('交易已提交。上链后新权限立即生效。', 'Submitted. The new authority takes effect once included in a block.')} txid={txid} txUrl={explorer('tx', txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onDone} onDone={onDone} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (preview) {
    return <ControlConfirm preview={preview} accountName={accountName} kind={kind} busy={submit.busy} error={submit.error} onBack={() => { setPreview(null); submit.setError(null); }}
      onSubmit={(confirmName, ownerPassword, losePhrase) => void submit.run(async () => {
        const r = await send<{ txid: string }>({ type: 'executeAccountControl', accountId, kind, target: kind === 'transfer' ? target.trim() : undefined, confirmName, ownerPassword, losePhrase, ownerSecret: ownerSecret || undefined, saveOwnerSecret: saveOwnerSecret || undefined });
        setTxid(r.txid);
      })} />;
  }
  return (
    <div className="confirm-box" data-testid={`control-form-${kind}`}>
      <PageHeader title={t(title[0], title[1])} hint={kind === 'destroy' ? gloss(t, 'destroyAccount') : kind === 'abandon' ? gloss(t, 'abandonAccount') : undefined} onBack={onBack} />
      {consequences(kind, t).map((line) => <p key={line} className="warn small">{line}</p>)}
      {kind === 'transfer' ? (
        <label className="field"><span className="field-label">{t('接收权限的账户名或 1.2.x', 'Account name or 1.2.x that will receive authority')}</span>
          <input data-testid="control-transfer-target" value={target} onChange={(e) => setTarget(e.target.value)} autoComplete="off" spellCheck={false} placeholder={t('例如 alice 或 1.2.100', 'e.g. alice or 1.2.100')} />
        </label>
      ) : null}
      <ErrorBox error={previewRun.error} />
      <div className="row">
        <button type="button" onClick={onBack}>{t('取消', 'Cancel')}</button>
        <button type="button" className="danger" data-testid={`control-review-${kind}`} disabled={previewRun.busy || (kind === 'transfer' && !target.trim())} onClick={() => void previewRun.run(async () => {
          const p = await send<SecurityPreview>({ type: 'previewAccountControl', accountId, kind, target: kind === 'transfer' ? target.trim() : undefined, ownerSecret: ownerSecret || undefined });
          setPreview(p);
        })}>{previewRun.busy ? t('准备中…', 'Preparing…') : t('检查并确认', 'Review and confirm')}</button>
      </div>
    </div>
  );
}

function RekeyFlow({ state, accountId, accountName, ownerSecret, saveOwnerSecret, onBack, onDone }: {
  state: WalletState; accountId: string; accountName: string; ownerSecret: string; saveOwnerSecret: boolean; onBack: () => void; onDone: () => void;
}) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const [mode, setMode] = useState<RekeyMode>('brain');
  const [secret, setSecret] = useState('');
  const [preview, setPreview] = useState<SecurityPreview | null>(null);
  const [txid, setTxid] = useState<string | null>(null);
  const previewRun = useAsync();
  const submit = useAsync();
  const items: [RekeyMode, string][] = [
    ['brain', t('助记词 / 脑密钥', 'Mnemonic / brain key')],
    ['password', t('账户密码 / 12 词', 'Password / 12 words')],
    ['wif', t('私钥 WIF', 'Private key')],
  ];

  if (txid) {
    return <TxSuccess title={t('密钥更新已提交', 'Key update submitted')} message={t('交易已提交。链上确认新权限生效后才会删除旧密钥；如果交易失败或过期，旧密钥会保留。', 'Submitted. Old keys are removed only after the chain confirms the new authorities. If the transaction fails or expires, the old keys stay.')} txid={txid} txUrl={explorer('tx', txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onDone} onDone={onDone} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (preview) {
    return <ControlConfirm preview={preview} accountName={accountName} kind="rekey" busy={submit.busy} error={submit.error} onBack={() => { setPreview(null); submit.setError(null); }}
      onSubmit={(confirmName, ownerPassword, losePhrase) => void submit.run(async () => {
        const r = await send<{ txid: string }>({ type: 'executeAccountRekey', accountId, mode, secret, confirmName, ownerPassword, losePhrase, ownerSecret: ownerSecret || undefined, saveOwnerSecret: saveOwnerSecret || undefined });
        setSecret('');
        setTxid(r.txid);
      })} />;
  }
  return (
    <div className="confirm-box" data-testid="control-form-rekey">
      <PageHeader title={t('更新助记词或私钥', 'Update phrase or private key')} onBack={onBack} />
      {consequences('rekey', t).map((line) => <p key={line} className="warn small">{line}</p>)}
      <Tabs value={mode} onChange={(m) => { setMode(m); setSecret(''); }} items={items} testid="rekey-tabs" />
      {mode === 'brain' ? (
        <label className="field"><span className="field-label">{t('新的助记词 / 脑密钥', 'New mnemonic / brain key')}</span>
          <textarea data-testid="rekey-secret" value={secret} onChange={(e) => setSecret(e.target.value)} rows={3} autoComplete="off" spellCheck={false} />
          <span className="hint">{t('BIP39 助记词按 owner / active / memo 三条路径派生。其它脑密钥使用序列 0、1、2。私钥只在后台处理。', 'A BIP39 mnemonic derives owner / active / memo on the three HD paths. Other brain keys use sequences 0, 1 and 2. The secret stays in the background.')}</span>
        </label>
      ) : mode === 'password' ? (
        <label className="field"><span className="field-label">{t('新的账户密码或 12 词备份短语', 'New account password or 12-word backup phrase')}</span>
          <input type="password" data-testid="rekey-secret" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
          <span className="hint">{t(`按「账户名 + 密码」规则为 ${accountName} 派生 owner / active / memo。`, `Derives owner / active / memo for ${accountName} with the account-name + password rule.`)}</span>
        </label>
      ) : (
        <label className="field"><span className="field-label">{t('新的 WIF 私钥', 'New WIF private key')}</span>
          <input type="password" data-testid="rekey-secret" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" placeholder="5K…" />
          <span className="hint">{t('同一把私钥将同时用于 owner、active 和备注。', 'The same private key will be used for owner, active and memo.')}</span>
        </label>
      )}
      <ErrorBox error={previewRun.error} />
      <div className="row">
        <button type="button" onClick={() => { setSecret(''); onBack(); }}>{t('取消', 'Cancel')}</button>
        <button type="button" className="danger" data-testid="control-review-rekey" disabled={previewRun.busy || !secret.trim()} onClick={() => void previewRun.run(async () => {
          const p = await send<SecurityPreview>({ type: 'previewAccountRekey', accountId, mode, secret, ownerSecret: ownerSecret || undefined });
          setPreview(p);
        })}>{previewRun.busy ? t('准备中…', 'Preparing…') : t('检查并确认', 'Review and confirm')}</button>
      </div>
    </div>
  );
}

function ControlConfirm({ preview, accountName, kind, busy, error, onBack, onSubmit }: {
  preview: SecurityPreview; accountName: string; kind: Panel; busy: boolean; error: string | null; onBack: () => void;
  onSubmit: (confirmName: string, ownerPassword?: string, losePhrase?: string) => void;
}) {
  const t = useT();
  const { lang } = usePrefs();
  const [typed, setTyped] = useState('');
  const [phrase, setPhrase] = useState('');
  const pw = useOwnerPassword();
  const wp = new Set(preview.walletPubs);
  const gate = assessRiskAck({
    high: true,
    requiresOwner: true,
    typedName: typed,
    expectedName: accountName,
    password: pw.password,
    verifiedPassword: pw.verifiedPassword,
    rejectedPassword: pw.rejectedPassword,
    failure: pw.failure,
    txError: preview.txError,
    busy: busy || pw.checking,
  });
  const phraseOk = phrase.trim() === preview.losePhrase;
  const canApprove = gate.approveEnabled && phraseOk;
  const title = TITLES[kind];
  const submitAck = () => {
    const payload = confirmedOwnerSubmit(gate, true);
    if (!payload || !phraseOk) return;
    onSubmit(payload.confirmName, payload.ownerPassword, phrase);
  };
  return (
    <ColumnLayer>
    <div className="screen confirm-cover" data-testid="control-confirm">
      <PageHeader title={t(`确认${title[0]}`, `Confirm ${title[1].toLowerCase()}`)} onBack={onBack} />
      <div className="screen-body">
        <div className="risk-wall" data-testid="risk-wall">
          <h1>{t('高风险操作', 'High-risk operation')}</h1>
          <ChangePreview preview={preview.simulation.preview ?? null} lang={lang} />
          <div className="confirm-headline" data-testid="headline">{t(title[0], title[1])}</div>
          {consequences(kind, t, preview.holder).map((line) => <p key={line} className="error small">{line}</p>)}
          <DiffList title={t('Active 权限变化', 'Active changes')} lines={preview.activeDiff} names={preview.names} walletPubs={wp} testid="diff-active" />
          <DiffList title={t('Owner 权限变化', 'Owner changes')} lines={preview.ownerDiff} names={preview.names} walletPubs={wp} testid="diff-owner" />
          {preview.memo ? (
            <div className="diff-box" data-testid="diff-memo"><div className="diff-title">{t('备注公钥', 'Memo key')}</div>
              <div className="diff-line diff-remove">− {shortId(preview.memo.from, 10, 6)}</div>
              <div className="diff-line diff-add">+ {shortId(preview.memo.to, 10, 6)}</div></div>
          ) : null}
          {preview.newPubs ? (
            <dl className="kv-list" data-testid="rekey-pubs">
              <dt>owner</dt><dd className="mono break">{preview.newPubs.owner}</dd>
              <dt>active</dt><dd className="mono break">{preview.newPubs.active}</dd>
              <dt>{t('备注', 'memo')}</dt><dd className="mono break">{preview.newPubs.memo}</dd>
            </dl>
          ) : null}
          {preview.warnings.length ? <ul className="risk-reasons warn-list" data-testid="security-warnings">{preview.warnings.map((w) => <li key={w.zh}>{lang === 'en' ? w.en : w.zh}</li>)}</ul> : null}
          <dl className="kv-list">
            <dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="defi-fee">{formatAmount(preview.fee, preview.feePrecision)} {preview.feeSymbol}</dd>
            <dt>{t('签名密钥', 'Signing key')}</dt><dd>owner</dd>
          </dl>
          <label className="field"><span className="field-label">{t(`输入账户名 ${accountName} 确认`, `Type the account name ${accountName} to confirm`)}</span>
            <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={accountName} />
          </label>
          <label className="field"><span className="field-label">{t(`再输入 ${preview.losePhrase} 确认放弃控制`, `Type ${preview.losePhrase} to confirm giving up control`)}</span>
            <input className="risk-name" data-testid="lose-phrase" autoComplete="off" spellCheck={false} value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder={preview.losePhrase} />
          </label>
          <div className="field">
            <span className="field-label">{t('钱包密码(解锁 owner 私钥)', 'Wallet password (unlocks the owner key)')}</span>
            <OwnerPasswordFields
              password={pw.password}
              onChange={pw.setPassword}
              onVerify={() => void pw.verify()}
              error={gate.passwordError}
              busy={pw.checking}
              canVerify={gate.nameOk && pw.password.length > 0 && !gate.passwordVerified}
              verified={gate.passwordVerified}
            />
          </div>
          <AuthNote note={preview.authNote} txError={preview.txError} />
          {txErrorAside(preview.txError, preview.authNote) ? <div className="error" data-testid="tx-error">{localizeError(txErrorAside(preview.txError, preview.authNote)!, lang)}</div> : null}
          <ErrorBox error={error} />
        </div>
      </div>
      <ConfirmFooter
        onReject={onBack}
        onApprove={submitAck}
        rejectLabel={t('返回', 'Back')}
        approveLabel={busy ? t('提交中…', 'Submitting…') : t('签名并广播', 'Sign and broadcast')}
        disabled={!canApprove}
        busy={busy}
        rejectTestId="control-back"
        approveTestId="control-go"
        danger
      />
    </div>
    </ColumnLayer>
  );
}
