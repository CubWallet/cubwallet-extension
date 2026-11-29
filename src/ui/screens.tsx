import React, { useEffect, useState } from 'react';
import { renderSVG } from 'uqr';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { Avatar, CopyChip, Icon, IconButton, PageHeader, TxSuccess } from './kit';
import { formatAmount } from '../lib/amount';
import { NETWORKS } from '../lib/networks';
import type { BalanceView, Contact, NameCheck, TransferPreview, WalletState } from '../lib/messages';
import type { Nav } from './nav';

export function SendScreen({ state, nav, assetId: initialAsset }: { state: WalletState; nav: Nav; assetId?: string }) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId)!;
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [to, setTo] = useState('');
  const [assetId, setAssetId] = useState(initialAsset || '1.3.0');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [resolved, setResolved] = useState<{ name: string; id: string } | 'missing' | null>(null);
  const [feeInfo, setFeeInfo] = useState<{ maxDisplay: string; feeSameAsset: boolean } | null>(null);
  const [step, setStep] = useState<'form' | 'confirm' | 'success'>('form');
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [txid, setTxid] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [ownerPw, setOwnerPw] = useState('');
  const load = useAsync();
  const submit = useAsync();
  const spendable = balances.filter((b) => {
    try { return BigInt(b.amount) > 0n; } catch { return b.amount !== '0'; }
  });
  useEffect(() => {
    void load.run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id })));
    void send<Contact[]>({ type: 'listContacts' }).then(setContacts, () => {});
  }, [account.id]);
  useEffect(() => {
    if (initialAsset && spendable.some((b) => b.asset_id === initialAsset)) setAssetId(initialAsset);
    else if (spendable.length && !spendable.some((b) => b.asset_id === assetId)) setAssetId(spendable[0]!.asset_id);
  }, [balances, assetId, initialAsset]);
  useEffect(() => {
    const q = to.trim().toLowerCase();
    if (!q) { setResolved(null); return; }
    const h = setTimeout(() => {
      void send<{ name: string; id: string } | null>({ type: 'resolveAccount', name: q }).then((row) => {
        setResolved(row && row.name === q ? row : 'missing');
      }, () => setResolved('missing'));
    }, 250);
    return () => clearTimeout(h);
  }, [to]);
  useEffect(() => {
    const h = setTimeout(() => {
      void send<{ maxDisplay: string; feeSameAsset: boolean }>({ type: 'estimateTransferFee', from: account.id, to: to.trim() || undefined, assetId, memo: memo || undefined }).then(setFeeInfo, () => setFeeInfo(null));
    }, 250);
    return () => clearTimeout(h);
  }, [account.id, to, assetId, memo]);
  const hasMemoKey = account.pubs.some((p) => p.role === 'memo');
  const bal = spendable.find((b) => b.asset_id === assetId);
  const others = state.accounts.filter((a) => a.id !== account.id);
  const fillMax = () => {
    if (feeInfo) { setAmount(feeInfo.maxDisplay); return; }
    void send<{ maxDisplay: string; feeSameAsset: boolean }>({ type: 'estimateTransferFee', from: account.id, to: to.trim() || undefined, assetId, memo: memo || undefined })
      .then((r) => { setFeeInfo(r); setAmount(r.maxDisplay); }, () => { if (bal) setAmount(formatAmount(bal.amount, bal.precision).replace(/,/g, '')); });
  };
  const goConfirm = () => submit.run(async () => {
    const p = await send<TransferPreview>({ type: 'previewTransfer', from: account.id, to, assetId, amount, memo: memo || undefined });
    setPreview(p);
    setTyped('');
    setOwnerPw('');
    setStep('confirm');
  });
  const doSend = () => submit.run(async () => {
    const r = await send<{ txid: string }>({ type: 'executeTransfer', from: account.id, to, assetId, amount, memo: memo || undefined, ownerPassword: ownerPw || undefined, confirmName: typed || undefined });
    setTxid(r.txid);
    setStep('success');
  });
  const txUrl = txid ? explorer('tx', txid) : null;

  if (step === 'success' && txid) {
    return (
      <TxSuccess
        title={t('发送成功', 'Transfer submitted')}
        message={t('转账已提交。可以点击下面的链接,在区块浏览器查看交易。', 'Transfer submitted. Open the explorer to view this transaction.')}
        txid={txid}
        txUrl={txUrl}
        pendingLabel={t('处理中', 'Pending')}
        doneLabel={t('完成', 'Done')}
        onBack={nav.back}
        onDone={nav.back}
        pageTestId="send-success-page"
        cardTestId="send-success"
        txidTestId="send-txid"
        doneTestId="send-done"
      />
    );
  }

  if (step === 'confirm' && preview) {
    const sim = preview.simulation;
    const high = !!(sim.highRisk || preview.requiresOwner);
    const confirmName = preview.confirmName || account.name;
    const nameOk = typed.trim().toLowerCase() === confirmName.trim().toLowerCase();
    const acked = !high || (nameOk && (!preview.requiresOwner || !!ownerPw));
    return (
      <div className="screen" data-testid="send-confirm-page">
        <PageHeader title={t('确认发送', 'Confirm send')} onBack={() => { setStep('form'); setPreview(null); submit.setError(null); }} />
        <div className="screen-body">
          {high && !acked ? (
            <div className="risk-wall" data-testid="risk-wall">
              <h1>{t('高风险操作', 'High-risk operation')}</h1>
              {preview.requiresOwner ? <p className="risk-type-hint" data-testid="owner-needed">{t('此交易需要 owner 私钥。owner 密钥单独加密存储,不会在普通解锁时解密。请输入账户名并重新输入钱包密码;签名后密钥会立即从内存清除。', 'This transaction needs the owner private key. Owner keys are stored in a separate encrypted blob and are not decrypted on a normal unlock. Type the account name and re-enter the wallet password; the key is wiped after signing.')}</p> : null}
              <ul className="risk-reasons">{(sim.highRiskReasons ?? []).map((r) => <li key={r.zh}>{lang === 'en' ? r.en : r.zh}</li>)}</ul>
              <p className="risk-type-hint">{t(`请输入账户名「${confirmName}」以确认你了解后果。`, `Type the account name “${confirmName}” to confirm you understand the consequences.`)}</p>
              <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={confirmName} />
              {preview.requiresOwner ? <input className="risk-name" type="password" data-testid="owner-pw" autoComplete="current-password" value={ownerPw} onChange={(e) => setOwnerPw(e.target.value)} placeholder={t('钱包密码', 'Wallet password')} /> : null}
              {preview.txError ? <div className="error" data-testid="tx-error">{preview.txError}</div> : null}
              <div className="row">
                <button type="button" onClick={() => { setStep('form'); setPreview(null); submit.setError(null); }}>{t('返回', 'Back')}</button>
                <button type="button" className="primary" data-testid="send-confirm-go" disabled={submit.busy || !acked || !!preview.txError} onClick={() => void doSend()}>{submit.busy ? t('提交中…', 'Submitting…') : t('签名并广播', 'Sign and broadcast')}</button>
              </div>
            </div>
          ) : (
            <div className="swap-confirm" data-testid="send-confirm">
              {sim ? <div className="sim-preview" data-testid="sim-preview"><div className="sim-title">{t('余额变化预览', 'Balance-change preview')}</div><div className="sim-body">{lang === 'en' ? sim.summaryEn : sim.summaryZh}</div></div> : null}
              <dl className="kv-list">
                <dt>{t('收款账户', 'To')}</dt><dd data-testid="send-confirm-to"><b>{preview.to.name}</b> · {preview.to.id}</dd>
                <dt>{t('金额', 'Amount')}</dt><dd data-testid="send-confirm-amount"><b>{formatAmount(preview.amount, preview.precision)} {preview.symbol}</b></dd>
                <dt>{t('手续费', 'Fee')}</dt><dd data-testid="send-confirm-fee">{formatAmount(preview.fee, preview.feePrecision)} {preview.feeSymbol}</dd>
                {preview.memo ? <dt>{t('备注', 'Memo')}</dt> : null}
                {preview.memo ? <dd data-testid="send-confirm-memo">{preview.memo}</dd> : null}
              </dl>
              {sim.entireBalance ? <div className="note" data-testid="send-entire-note">{t('这将发送该资产的全部可用余额(已扣除同资产手续费,如适用)。', 'This sends the entire available balance of this asset (minus the fee when it is paid in the same asset).')}</div> : null}
              {preview.txError ? <div className="error" data-testid="tx-error">{preview.txError}</div> : null}
              <ErrorBox error={submit.error} />
              <div className="row">
                <button type="button" data-testid="send-confirm-back" onClick={() => { setStep('form'); setPreview(null); submit.setError(null); }}>{t('返回', 'Back')}</button>
                <button type="button" className="primary" data-testid="send-confirm-go" disabled={submit.busy || !!preview.txError} onClick={() => void doSend()}>{submit.busy ? t('提交中…', 'Submitting…') : t('确认', 'Confirm')}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="screen" data-testid="send-screen">
      <PageHeader title={t('发送', 'Send')} onBack={nav.back} />
      <form className="screen-body" onSubmit={(e) => { e.preventDefault(); void goConfirm(); }}>
        <div className="from-card"><Avatar name={account.name} /><span><b>{account.label || account.name}</b><span className="menu-sub">{t('从', 'From')} {account.name}</span></span></div>
        <label className="field">
          <span className="field-label">{t('收款账户', 'To')}</span>
          <div className="send-to-wrap">
            <input data-testid="send-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder={t('输入账户名', 'Account name')} autoComplete="off" spellCheck={false} />
          </div>
          {resolved && resolved !== 'missing' ? (
            <div className="send-to-resolved ok" data-testid="send-to-resolved"><Avatar name={resolved.name} size={22} /> {resolved.name} · {resolved.id} — {t('账户存在', 'Account exists')}</div>
          ) : null}
          {resolved === 'missing' && to.trim() ? <div className="error" data-testid="send-to-missing">{t('账户不存在', 'Account does not exist')}</div> : null}
          {contacts.length || others.length ? (
            <div className="chips">{contacts.slice(0, 6).map((c) => <button type="button" key={c.name} className="word-chip" onClick={() => setTo(c.name)}>{c.label || c.name}</button>)}
              {others.slice(0, 3).map((a) => <button type="button" key={a.id} className="word-chip" onClick={() => setTo(a.name)}>{a.label || a.name}</button>)}</div>
          ) : null}
        </label>
        <label className="field">
          <span className="field-label">{t('资产', 'Asset')}</span>
          <select data-testid="send-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            {spendable.map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol} ({t('余额', 'balance')} {formatAmount(b.amount, b.precision)})</option>)}
          </select>
          {balances.length > 0 && spendable.length === 0 ? <span className="hint" data-testid="send-no-asset">{t('没有可发送的余额', 'No spendable balance')}</span> : null}
          <span className="hint">{t('只显示余额大于零的资产', 'Only assets with a non-zero balance are listed')}</span>
        </label>
        <label className="field">
          <span className="field-label">{t('金额', 'Amount')}</span>
          <div className="row">
            <input data-testid="send-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
            <button type="button" className="small-btn" data-testid="send-max" disabled={!bal} onClick={fillMax}>{t('最大', 'Max')}</button>
          </div>
          <span className="hint">{feeInfo?.feeSameAsset ? t('“最大”已扣除同资产手续费。', 'Max subtracts the fee when it is paid in this asset.') : t('手续费将在确认页显示。', 'The fee is shown on the confirmation page.')}</span>
        </label>
        <label className="field">
          <span className="field-label">{t('备注(可选,用 memo 密钥加密)', 'Memo (optional, encrypted)')}</span>
          <input data-testid="send-memo" value={memo} onChange={(e) => setMemo(e.target.value)} disabled={!hasMemoKey} />
          {!hasMemoKey ? <span className="hint">{t('钱包里没有该账户的 memo 私钥,不能附加备注', 'No memo key for this account in the wallet')}</span> : null}
        </label>
        <ErrorBox error={submit.error || load.error} />
        <div className="row">
          <button type="button" onClick={nav.back}>{t('取消', 'Cancel')}</button>
          <button className="primary" type="submit" data-testid="send-next" disabled={submit.busy || !to || !amount || resolved === 'missing' || !bal}>{submit.busy ? t('构建交易…', 'Building…') : t('发送', 'Send')}</button>
        </div>
      </form>
    </div>
  );
}

export function ReceiveScreen({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
  const a = state.accounts.find((x) => x.id === state.selectedAccountId)!;
  const svg = renderSVG(a.name, { border: 2 });
  const url = useExplorer(state.network)('account', a.name);
  return (
    <div className="screen" data-testid="receive-screen">
      <PageHeader title={t('接收', 'Receive')} onBack={nav.back} />
      <div className="screen-body center-text">
        <div><b>{a.label || a.name}</b> · {NETWORKS[state.network].label}</div>
        <div className="qr" data-testid="qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="small muted">{t('BitShares 用账户名收款:对方向下面的账户名转账即可。', 'BitShares receives by account name: ask the sender to transfer to this name.')}</p>
        <div className="big-name" data-testid="receive-name">{a.name}</div>
        <div className="small muted">{a.id}</div>
        <div className="row">
          <CopyChip text={a.name} display={t('复制账户名', 'Copy account name')} testid="receive-copy" />
          {url ? <a className="btn" href={url} target="_blank" rel="noreferrer noopener"><Icon name="external" size={14} /> {t('区块浏览器', 'Explorer')}</a> : null}
        </div>
      </div>
    </div>
  );
}

export function ContactsScreen({ nav }: { nav: Nav }) {
  const t = useT();
  const [list, setList] = useState<Contact[] | null>(null);
  const [form, setForm] = useState<{ original?: string; c: Contact } | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const { busy, error, run } = useAsync();
  useEffect(() => { void run(async () => setList(await send({ type: 'listContacts' }))); }, []);
  const save = () => run(async () => {
    const chk = await send<NameCheck>({ type: 'checkAccountName', name: form!.c.name });
    if (chk.error || chk.available) { setWarn(t('链上不存在这个账户名', 'This account does not exist on chain')); return; }
    setList(await send({ type: 'saveContact', contact: form!.c, original: form!.original }));
    setForm(null); setWarn(null);
  });
  return (
    <div className="screen" data-testid="contacts">
      <PageHeader title={t('联系人', 'Contacts')} onBack={nav.back} right={<IconButton icon="plus" label={t('添加联系人', 'Add contact')} testid="contact-add" onClick={() => { setForm({ c: { name: '' } }); setWarn(null); }} />} />
      <div className="screen-body">
        {form && (
          <form className="card" data-testid="contact-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label className="field"><span className="field-label">{t('账户名', 'Account name')}</span><input data-testid="contact-name" value={form.c.name} onChange={(e) => setForm({ ...form, c: { ...form.c, name: e.target.value.toLowerCase() } })} spellCheck={false} /></label>
            <label className="field"><span className="field-label">{t('备注名', 'Label')}</span><input data-testid="contact-label" value={form.c.label ?? ''} onChange={(e) => setForm({ ...form, c: { ...form.c, label: e.target.value } })} /></label>
            <label className="field"><span className="field-label">{t('说明(可选)', 'Note (optional)')}</span><input value={form.c.note ?? ''} onChange={(e) => setForm({ ...form, c: { ...form.c, note: e.target.value } })} /></label>
            {warn ? <div className="error">{warn}</div> : null}
            <div className="row"><button type="button" onClick={() => setForm(null)}>{t('取消', 'Cancel')}</button><button className="primary" type="submit" data-testid="contact-save" disabled={busy || !form.c.name}>{t('保存', 'Save')}</button></div>
          </form>
        )}
        {list && list.length === 0 && !form ? <div className="empty"><Icon name="contacts" size={28} /><p>{t('还没有联系人', 'No contacts yet')}</p><button className="primary" onClick={() => setForm({ c: { name: '' } })}>{t('添加联系人', 'Add contact')}</button></div> : null}
        <ul className="acct-list">
          {(list ?? []).map((c) => (
            <li key={c.name} data-testid="contact-row" data-name={c.name}>
              <span className="row-btn grow"><Avatar name={c.name} /><span className="grow left"><b>{c.label || c.name}</b><span className="menu-sub">{c.name}{c.note ? ` · ${c.note}` : ''}</span></span></span>
              <button className="small-btn" onClick={() => { setForm({ original: c.name, c: { ...c } }); setWarn(null); }}>{t('编辑', 'Edit')}</button>
              <button className="small-btn danger" data-testid="contact-delete" onClick={() => void run(async () => setList(await send({ type: 'deleteContact', name: c.name })))}>{t('删除', 'Delete')}</button>
            </li>
          ))}
        </ul>
        <ErrorBox error={error} />
      </div>
    </div>
  );
}

export function PermissionsScreen({ nav }: { nav: Nav }) {
  const t = useT();
  const [perms, setPerms] = useState<Record<string, Record<string, string[]>> | null>(null);
  const { error, run } = useAsync();
  useEffect(() => { void run(async () => setPerms(await send({ type: 'listPermissions' }))); }, []);
  return (
    <div className="screen" data-testid="permissions">
      <PageHeader title={t('已连接站点', 'Connected sites')} onBack={nav.back} />
      <div className="screen-body">
        <p className="small muted">{t('这些网站可以读取你授权的账户名并请求签名(每笔交易仍需你确认)。', 'These sites can see the accounts you approved and request signatures (every transaction still needs your approval).')}</p>
        {perms && Object.keys(perms).length === 0 ? <div className="empty"><Icon name="shield" size={28} /><p>{t('没有已连接的站点', 'No connected sites')}</p></div> : null}
        <ul className="list">
          {Object.entries(perms ?? {}).map(([origin, nets]) => (
            <li key={origin} data-testid="perm-row">
              <span className="grow"><b className="break">{origin}</b><span className="menu-sub">{Object.entries(nets).map(([n, ids]) => `${n}: ${ids.join(', ')}`).join(' · ')}</span></span>
              <button className="small-btn danger" data-testid="perm-revoke" onClick={() => void run(async () => setPerms(await send({ type: 'revokePermission', origin })))}>{t('断开', 'Disconnect')}</button>
            </li>
          ))}
        </ul>
        <ErrorBox error={error} />
      </div>
    </div>
  );
}
