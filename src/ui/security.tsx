import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { ColumnLayer, PageHeader, Tabs, TxSuccess, shortId } from './kit';
import { AuthNote, ConfirmFooter, txErrorAside } from './confirm-card';
import { localizeError } from '../lib/error-en';
import { ChangePreview } from './change-preview';
import { assessRiskAck, confirmedOwnerSubmit } from '../lib/risk-ack';
import { OwnerPasswordFields, useOwnerPassword } from './risk-password';
import { formatAmount } from '../lib/amount';
import { cloneAuthority, sameAuthority, type Authority, type AuthorityDiffLine } from '../lib/authority';
import type { AccountSecurityView, SecurityPreview, WalletState } from '../lib/messages';
import { AuthorityEditor } from './authority-editor';

type Tab = 'active' | 'owner' | 'memo';

export function SecurityScreen({ state, accountId, onBack }: { state: WalletState; accountId: string; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const account = state.accounts.find((a) => a.id === accountId);
  const load = useAsync();
  const gen = useAsync();
  const previewRun = useAsync();
  const submit = useAsync();
  const [view, setView] = useState<AccountSecurityView | null>(null);
  const [owner, setOwner] = useState<Authority | null>(null);
  const [active, setActive] = useState<Authority | null>(null);
  const [memoKey, setMemoKey] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [extraPubs, setExtraPubs] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>('active');
  const [ownerPwFor, setOwnerPwFor] = useState<null | 'add' | 'rotate'>(null);
  const [genPw, setGenPw] = useState('');
  const [preview, setPreview] = useState<SecurityPreview | null>(null);
  const [txid, setTxid] = useState<string | null>(null);

  const reload = () => load.run(async () => {
    const v = await send<AccountSecurityView>({ type: 'getAccountSecurity', accountId });
    setView(v);
    setOwner(cloneAuthority(v.owner));
    setActive(cloneAuthority(v.active));
    setMemoKey(v.memoKey);
    setNames(v.names);
  });
  useEffect(() => { void reload(); }, [accountId]);

  const walletPubs = useMemo(() => new Set([...(view?.walletPubs ?? []).map((p) => p.pub), ...extraPubs]), [view, extraPubs]);
  const watchOnly = !!account?.watchOnly;

  if (txid) {
    return <TxSuccess title={t('权限修改已提交', 'Permission change submitted')} message={t('交易已提交。上链后新权限立即生效。', 'Submitted. The new authority takes effect once included in a block.')} txid={txid} txUrl={explorer('tx', txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { setTxid(null); setPreview(null); void reload(); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (preview && view) {
    return <SecurityConfirm preview={preview} accountName={view.name} busy={submit.busy} error={submit.error} onBack={() => { setPreview(null); submit.setError(null); }}
      onSubmit={(confirmName, ownerPassword, losePhrase) => void submit.run(async () => {
        const r = await send<{ txid: string }>({ type: 'executeSecurityUpdate', accountId, owner: owner ?? undefined, active: active ?? undefined, memoKey, confirmName, ownerPassword, losePhrase });
        setTxid(r.txid);
      })} />;
  }

  const generate = (role: 'owner' | 'active' | 'memo', mode: 'add' | 'rotate', password?: string) => void gen.run(async () => {
    const { pub } = await send<{ pub: string }>({ type: 'generateAccountKey', accountId, role, walletPassword: password });
    setExtraPubs((x) => [...x, pub]);
    setOwnerPwFor(null);
    setGenPw('');
    if (role === 'memo') { setMemoKey(pub); return; }
    const cur = role === 'owner' ? owner! : active!;
    const set = role === 'owner' ? setOwner : setActive;
    if (mode === 'rotate') {
      const removed = cur.key_auths.filter(([k]) => walletPubs.has(k));
      const w = Math.max(1, removed.reduce((s, [, x]) => s + Number(x), 0), removed.length ? 0 : cur.weight_threshold);
      set({ ...cur, key_auths: [...cur.key_auths.filter(([k]) => !walletPubs.has(k)), [pub, Math.min(65535, w)]] });
    } else {
      set({ ...cur, key_auths: [...cur.key_auths, [pub, Math.min(65535, Math.max(1, cur.weight_threshold))]] });
    }
  });

  const sat = (a: Authority | null) => !!a && a.weight_threshold >= 1 && (a.key_auths.length + a.account_auths.length) > 0 && [...a.key_auths, ...a.account_auths].reduce((x, [, w]) => x + Number(w), 0) >= a.weight_threshold;
  const changed = !!view && !!owner && !!active && (!sameAuthority(owner, view.owner) || !sameAuthority(active, view.active) || memoKey.trim() !== view.memoKey);
  const cont = () => void previewRun.run(async () => {
    const p = await send<SecurityPreview>({ type: 'previewSecurityUpdate', accountId, owner: owner ?? undefined, active: active ?? undefined, memoKey });
    setPreview(p);
  });
  const reset = () => { if (view) { setOwner(cloneAuthority(view.owner)); setActive(cloneAuthority(view.active)); setMemoKey(view.memoKey); } };

  const roleIntro = tab === 'owner'
    ? t('owner 是最高权限,可以修改 owner 和 active。修改它需要 owner 私钥(钱包密码单独保护)。', 'Owner is the top authority and can change owner and active. Changing it needs the owner key (protected by the wallet password).')
    : tab === 'active'
      ? t('active 用于转账、交易和日常操作。阈值大于 1 时为多签账户。', 'Active signs transfers, trades and daily operations. A threshold above 1 makes it multi-sig.')
      : t('备注公钥用于加密和解密转账备注,不影响资金控制。', 'The memo key encrypts and decrypts transfer memos; it does not control funds.');

  return (
    <div className="screen" data-testid="security-screen">
      <PageHeader title={t('账户权限', 'Account permissions')} onBack={onBack} />
      <div className="screen-body">
        <ErrorBox error={load.error} />
        {view && owner && active ? (
          <>
            <div className="acct-chip"><b>{view.name}</b> <span className="muted small">{view.accountId}</span></div>
            <Tabs value={tab} onChange={setTab} testid="security-tabs" items={[['active', 'Active'], ['owner', 'Owner'], ['memo', t('备注密钥', 'Memo key')]]} />
            <p className="small muted note-text">{roleIntro}</p>
            {tab === 'active' ? (
              <>
                <AuthorityEditor role="active" value={active} onChange={setActive} names={names} onName={(id, n) => setNames((x) => ({ ...x, [id]: n }))} walletPubs={walletPubs} maxMembership={view.maxMembership}
                  onGenerate={watchOnly ? undefined : () => generate('active', 'add')} generating={gen.busy} />
                {!watchOnly ? <button type="button" className="small-btn" data-testid="rotate-active" disabled={gen.busy} onClick={() => generate('active', 'rotate')}>{t('轮换密钥:用新密钥替换本钱包的 active 密钥', 'Rotate: replace this wallet\'s active keys with a new key')}</button> : null}
              </>
            ) : tab === 'owner' ? (
              <>
                {!view.hasOwnerKey ? <div className="warn small" data-testid="owner-missing">{t('本钱包没有该账户的 owner 私钥,无法签名 owner 修改。可以用提案让 owner 持有人批准。', 'This wallet does not hold the owner key, so it cannot sign an owner change. Use a proposal for the owner holders to approve.')}</div> : null}
                <AuthorityEditor role="owner" value={owner} onChange={setOwner} names={names} onName={(id, n) => setNames((x) => ({ ...x, [id]: n }))} walletPubs={walletPubs} maxMembership={view.maxMembership}
                  onGenerate={watchOnly ? undefined : () => setOwnerPwFor('add')} generating={gen.busy} />
                {!watchOnly ? <button type="button" className="small-btn" data-testid="rotate-owner" disabled={gen.busy} onClick={() => setOwnerPwFor('rotate')}>{t('轮换密钥:用新密钥替换本钱包的 owner 密钥', 'Rotate: replace this wallet\'s owner keys with a new key')}</button> : null}
                {ownerPwFor ? (
                  <div className="inline-pw">
                    <span className="small">{t('新的 owner 私钥会存入单独加密的 owner 保险库,请输入钱包密码。', 'The new owner key goes into the separately encrypted owner vault. Enter the wallet password.')}</span>
                    <div className="row">
                      <input type="password" data-testid="gen-owner-pw" placeholder={t('钱包密码', 'Wallet password')} value={genPw} onChange={(e) => setGenPw(e.target.value)} autoComplete="current-password" />
                      <button type="button" className="primary small-btn" data-testid="gen-owner-go" disabled={!genPw || gen.busy} onClick={() => generate('owner', ownerPwFor, genPw)}>{t('生成', 'Generate')}</button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="auth-editor" data-testid="memo-editor">
                <label className="field"><span className="field-label">{t('备注公钥', 'Memo public key')}</span>
                  <input className="mono" data-testid="memo-key" value={memoKey} onChange={(e) => setMemoKey(e.target.value.trim())} spellCheck={false} />
                  <span className="hint">{walletPubs.has(memoKey) ? t('本钱包持有该私钥', 'Held by this wallet') : t('本钱包没有该私钥', 'Not held by this wallet')}{memoKey !== view.memoKey ? ` · ${t('当前', 'current')} ${shortId(view.memoKey, 10, 6)}` : ''}</span>
                </label>
                {!watchOnly ? <button type="button" className="small-btn" data-testid="gen-memo" disabled={gen.busy} onClick={() => generate('memo', 'add')}>{t('在钱包中生成新的备注密钥', 'Generate a new memo key in the wallet')}</button> : null}
              </div>
            )}
            <ErrorBox error={gen.error} />
            <p className="small muted">{t('新密钥只保存在本钱包中(可在“导出私钥”备份)。修改前会显示差异并要求输入账户名确认。', 'New keys are stored only in this wallet (back them up via Export keys). You will see a diff and type the account name before signing.')}</p>
          </>
        ) : load.busy ? <p className="small muted">{t('正在读取权限…', 'Loading permissions…')}</p> : null}
        {watchOnly ? <p className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</p> : null}
        <ErrorBox error={previewRun.error} />
        <div className="row">
          <button type="button" data-testid="security-reset" disabled={!changed} onClick={reset}>{t('还原', 'Reset')}</button>
          <button type="button" className="primary" data-testid="security-continue" disabled={watchOnly || !changed || previewRun.busy || !sat(owner) || !sat(active)} onClick={cont}>{previewRun.busy ? t('准备中…', 'Preparing…') : t('检查修改', 'Review changes')}</button>
        </div>
      </div>
    </div>
  );
}

export function DiffList({ title, lines, names, walletPubs, testid }: { title: string; lines: AuthorityDiffLine[]; names: Record<string, string>; walletPubs: Set<string>; testid?: string }) {
  const t = useT();
  if (!lines.length) return null;
  const label = (w: string) => /^1\.2\.\d+$/.test(w) ? `${names[w] ?? w} (${w})` : shortId(w, 10, 6);
  return (
    <div className="diff-box" data-testid={testid}>
      <div className="diff-title">{title}</div>
      {lines.map((l, i) => (
        <div key={i} className={`diff-line diff-${l.kind}`}>
          {l.kind === 'threshold' ? <>{t('阈值', 'Threshold')} {l.from} → <b>{l.to}</b></>
            : l.kind === 'add' ? <>+ {label(l.what)} · {t('权重', 'weight')} {l.to}{walletPubs.has(l.what) ? <span className="tag ok-tag">{t('本钱包', 'wallet')}</span> : null}</>
              : l.kind === 'remove' ? <>− {label(l.what)} · {t('权重', 'weight')} {l.from}{walletPubs.has(l.what) ? <span className="tag bad-tag">{t('本钱包', 'wallet')}</span> : null}</>
                : <>{label(l.what)} · {t('权重', 'weight')} {l.from} → <b>{l.to}</b></>}
        </div>
      ))}
    </div>
  );
}

function SecurityConfirm({ preview, accountName, busy, error, onBack, onSubmit }: {
  preview: SecurityPreview; accountName: string; busy: boolean; error: string | null; onBack: () => void;
  onSubmit: (confirmName: string, ownerPassword?: string, losePhrase?: string) => void;
}) {
  const t = useT();
  const { lang } = usePrefs();
  const [typed, setTyped] = useState('');
  const [phrase, setPhrase] = useState('');
  const pw = useOwnerPassword();
  const lose = preview.loseOwner || preview.loseActive;
  const wp = new Set(preview.walletPubs);
  const gate = assessRiskAck({
    high: true,
    requiresOwner: !!preview.requiresOwner,
    typedName: typed,
    expectedName: accountName,
    password: pw.password,
    verifiedPassword: pw.verifiedPassword,
    rejectedPassword: pw.rejectedPassword,
    failure: pw.failure,
    txError: preview.txError,
    busy: busy || pw.checking,
  });
  const phraseOk = !lose || phrase.trim() === preview.losePhrase;
  const canApprove = gate.approveEnabled && phraseOk;
  const submitAck = () => {
    const payload = confirmedOwnerSubmit(gate, !!preview.requiresOwner);
    if (!payload || !phraseOk) return;
    onSubmit(payload.confirmName, payload.ownerPassword, lose ? phrase : undefined);
  };
  return (
    <ColumnLayer>
    <div className="screen confirm-cover" data-testid="security-confirm">
      <PageHeader title={t('确认修改账户权限', 'Confirm permission change')} onBack={onBack} />
      <div className="screen-body">
        <ChangePreview preview={preview.simulation.preview ?? null} lang={lang} />
        <div className="confirm-headline" data-testid="headline">{t('修改账户权限', 'Update account permissions')}</div>
        <DiffList title={t('Active 权限变化', 'Active changes')} lines={preview.activeDiff} names={preview.names} walletPubs={wp} testid="diff-active" />
        <DiffList title={t('Owner 权限变化', 'Owner changes')} lines={preview.ownerDiff} names={preview.names} walletPubs={wp} testid="diff-owner" />
        {preview.memo ? (
          <div className="diff-box" data-testid="diff-memo"><div className="diff-title">{t('备注公钥', 'Memo key')}</div>
            <div className="diff-line diff-remove">− {shortId(preview.memo.from, 10, 6)}</div>
            <div className="diff-line diff-add">+ {shortId(preview.memo.to, 10, 6)}</div></div>
        ) : null}
        {preview.warnings.length ? <ul className="risk-reasons warn-list" data-testid="security-warnings">{preview.warnings.map((w) => <li key={w.zh}>{lang === 'en' ? w.en : w.zh}</li>)}</ul> : null}
        {lose ? <div className="error" data-testid="lose-control">{t('修改后本钱包将失去对该账户的控制,可能无法恢复。', 'After this change the wallet loses control of the account, possibly for good.')}</div> : null}
        <dl className="kv-list">
          <dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="defi-fee">{formatAmount(preview.fee, preview.feePrecision)} {preview.feeSymbol}</dd>
          <dt>{t('签名密钥', 'Signing key')}</dt><dd>{preview.requiresOwner ? 'owner' : 'active'}</dd>
        </dl>
        <label className="field"><span className="field-label">{t(`输入账户名 ${accountName} 确认`, `Type the account name ${accountName} to confirm`)}</span>
          <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={accountName} />
        </label>
        {lose ? (
          <label className="field"><span className="field-label">{t(`再输入 ${preview.losePhrase} 确认放弃控制`, `Type ${preview.losePhrase} to confirm giving up control`)}</span>
            <input className="risk-name" data-testid="lose-phrase" autoComplete="off" spellCheck={false} value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder={preview.losePhrase} />
          </label>
        ) : null}
        {preview.requiresOwner ? (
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
        ) : null}
        <AuthNote note={preview.authNote} txError={preview.txError} />
        {txErrorAside(preview.txError, preview.authNote) ? <div className="error" data-testid="tx-error">{localizeError(txErrorAside(preview.txError, preview.authNote)!, lang)}</div> : null}
        <ErrorBox error={error} />
      </div>
      <ConfirmFooter
        onReject={onBack}
        onApprove={submitAck}
        rejectLabel={t('返回', 'Back')}
        approveLabel={busy ? t('提交中…', 'Submitting…') : t('签名并广播', 'Sign and broadcast')}
        disabled={!canApprove}
        busy={busy}
        rejectTestId="security-back"
        approveTestId="security-go"
        danger
      />
    </div>
    </ColumnLayer>
  );
}
