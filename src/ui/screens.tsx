import React, { useEffect, useState } from 'react';
import { renderSVG } from 'uqr';
import { send, useAsync, ErrorBox } from './common';
import { useT } from './prefs';
import { Avatar, CopyChip, Icon, IconButton, PageHeader } from './kit';
import { formatAmount } from '../lib/amount';
import { explorerUrl, NETWORKS } from '../lib/networks';
import type { BalanceView, Contact, NameCheck, WalletState } from '../lib/messages';
import type { Nav } from './nav';

export function SendScreen({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId)!;
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [to, setTo] = useState('');
  const [assetId, setAssetId] = useState('1.3.0');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAsync();
  useEffect(() => {
    void run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id })));
    void send<Contact[]>({ type: 'listContacts' }).then(setContacts, () => {});
  }, [account.id]);
  const hasMemoKey = account.pubs.some((p) => p.role === 'memo');
  const bal = balances.find((b) => b.asset_id === assetId);
  const others = state.accounts.filter((a) => a.id !== account.id);
  return (
    <div className="screen" data-testid="send-screen">
      <PageHeader title={t('发送', 'Send')} onBack={nav.back} />
      <form className="screen-body" onSubmit={(e) => { e.preventDefault(); void run(async () => { await send({ type: 'prepareTransfer', from: account.id, to, assetId, amount, memo: memo || undefined }); setSent(true); }); }}>
        <div className="from-card"><Avatar name={account.name} /><span><b>{account.label || account.name}</b><span className="menu-sub">{t('从', 'From')} {account.name}</span></span></div>
        <label className="field">
          <span className="field-label">{t('收款账户', 'To')}</span>
          <input data-testid="send-to" list="send-to-list" value={to} onChange={(e) => setTo(e.target.value)} placeholder={t('输入账户名', 'Account name')} autoComplete="off" spellCheck={false} />
          <datalist id="send-to-list">
            {contacts.map((c) => <option key={c.name} value={c.name}>{c.label ?? ''}</option>)}
            {others.map((a) => <option key={a.id} value={a.name}>{t('我的账户', 'My account')}</option>)}
          </datalist>
          {contacts.length ? (
            <div className="chips">{contacts.slice(0, 6).map((c) => <button type="button" key={c.name} className="word-chip" onClick={() => setTo(c.name)}>{c.label || c.name}</button>)}</div>
          ) : null}
        </label>
        <label className="field">
          <span className="field-label">{t('资产', 'Asset')}</span>
          <select data-testid="send-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            {balances.map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol} ({t('余额', 'balance')} {formatAmount(b.amount, b.precision)})</option>)}
            {balances.length === 0 ? <option value="1.3.0">{NETWORKS[state.network].coreSymbol}</option> : null}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{t('金额', 'Amount')}</span>
          <div className="row">
            <input data-testid="send-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
            <button type="button" className="small-btn" disabled={!bal} onClick={() => bal && setAmount(formatAmount(bal.amount, bal.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button>
          </div>
          <span className="hint">{t('手续费会在确认窗口显示;使用“最大”时需留出手续费。', 'The fee is shown in the confirmation window; leave room for it when using Max.')}</span>
        </label>
        <label className="field">
          <span className="field-label">{t('备注(可选,用 memo 密钥加密)', 'Memo (optional, encrypted)')}</span>
          <input data-testid="send-memo" value={memo} onChange={(e) => setMemo(e.target.value)} disabled={!hasMemoKey} />
          {!hasMemoKey ? <span className="hint">{t('钱包里没有该账户的 memo 私钥,不能附加备注', 'No memo key for this account in the wallet')}</span> : null}
        </label>
        <ErrorBox error={error} />
        {sent ? <div className="ok" data-testid="send-opened">{t('已打开确认窗口,请在其中核对并确认。', 'A confirmation window was opened; review and confirm there.')}</div> : null}
        <div className="row">
          <button type="button" onClick={nav.back}>{t('取消', 'Cancel')}</button>
          <button className="primary" type="submit" data-testid="send-next" disabled={busy || !to || !amount}>{busy ? t('构建交易…', 'Building…') : t('继续', 'Continue')}</button>
        </div>
      </form>
    </div>
  );
}

export function ReceiveScreen({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
  const a = state.accounts.find((x) => x.id === state.selectedAccountId)!;
  const svg = renderSVG(a.name, { border: 2 });
  const url = explorerUrl(state.network, 'accounts', a.name);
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
