import React, { useEffect, useRef, useState } from 'react';
import { renderSVG } from 'uqr';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { Avatar, CopyChip, Icon, IconButton, PageHeader } from './kit';
import { ConnDot } from './site-status';
import { networkTitle, type NetworkId } from '../lib/networks';
import { connectCandidates, type Permissions } from '../lib/dapp-accounts';
import type { AssetDetails, Contact, NameCheck, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { headerPrimaryName, parseReceiveRouteArg, receiveAssetNote } from './product-copy';

export { SendScreen } from './send';

export function ReceiveScreen({ state, nav, assetId }: { state: WalletState; nav: Nav; assetId?: string }) {
  const t = useT();
  const { lang } = usePrefs();
  const a = state.accounts.find((x) => x.id === state.selectedAccountId)!;
  const svg = renderSVG(a.name, { border: 2 });
  const url = useExplorer(state.network)('account', a.name);
  const parsed = parseReceiveRouteArg(assetId);
  const [fetchedSymbol, setFetchedSymbol] = useState<string | null>(null);
  useEffect(() => {
    if (parsed.symbol || !parsed.assetId) { setFetchedSymbol(null); return; }
    let cancel = false;
    void send<AssetDetails>({ type: 'getAssetDetails', assetId: parsed.assetId, accountId: a.id })
      .then((info) => { if (!cancel) setFetchedSymbol(info.symbol); }, () => { if (!cancel) setFetchedSymbol(null); });
    return () => { cancel = true; };
  }, [assetId, a.id]);
  const symbol = parsed.symbol || fetchedSymbol || '';
  return (
    <div className="screen" data-testid="receive-screen">
      <PageHeader title={t('接收', 'Receive')} hint={t('BitShares 用账户名收款，对方向下面的账户名转账即可。', 'BitShares receives by account name. Ask the sender to transfer to this name.')} onBack={nav.back} />
      <div className="screen-body center-text">
        <div><b>{headerPrimaryName(a)}</b> · {networkTitle(state.network, lang)}</div>
        <div className="qr" data-testid="qr" dangerouslySetInnerHTML={{ __html: svg }} />
        {symbol ? <p className="small" data-testid="receive-asset">{receiveAssetNote(symbol, lang)}</p> : null}
        <div className="big-name" data-testid="receive-name">{a.name}</div>
        <div className="row wrap">
          <CopyChip text={a.name} display={t('复制账户名', 'Copy account name')} testid="receive-copy" />
          <CopyChip text={a.id} display={t('复制账户编号', 'Copy account id')} testid="receive-copy-id" />
        </div>
        {url ? <a className="btn" href={url} target="_blank" rel="noreferrer noopener"><Icon name="external" size={14} /> {t('区块浏览器', 'Explorer')}</a> : null}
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

export function PermissionsScreen({ nav, state, focusOrigin }: { nav: Nav; state?: WalletState; focusOrigin?: string }) {
  const t = useT();
  const { lang } = usePrefs();
  const [perms, setPerms] = useState<Permissions | null>(null);
  const { busy, error, run } = useAsync();
  const focusRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => { void run(async () => setPerms(await send({ type: 'listPermissions' }))); }, []);
  useEffect(() => {
    if (!focusOrigin || !perms) return;
    focusRef.current?.scrollIntoView({ block: 'nearest' });
  }, [focusOrigin, perms]);
  const networkAccounts = state
    ? connectCandidates(state.accounts.filter((a) => a.network === state.network), state.selectedAccountId)
    : [];
  const setAccount = (origin: string, accountId: string, connected: boolean) => run(async () => {
    setPerms(await send({ type: 'setSiteAccount', origin, accountId, connected }));
  });
  return (
    <div className="screen" data-testid="permissions">
      <PageHeader title={t('已连接站点', 'Connected sites')} hint={t('这些网站可以读取你授权的账户名并请求签名（每笔交易仍需你确认）。', 'These sites can see the accounts you approved and request signatures (every transaction still needs your approval).')} onBack={nav.back} />
      <div className="screen-body">
        {perms && Object.keys(perms).length === 0 ? <div className="empty"><Icon name="shield" size={28} /><p>{t('没有已连接的站点', 'No connected sites')}</p></div> : null}
        <ul className="list">
          {Object.entries(perms ?? {}).map(([origin, nets]) => {
            const granted = state ? (nets[state.network] ?? []) : [];
            const currentId = state?.selectedAccountId ?? '';
            const currentConnected = !!currentId && granted.includes(currentId);
            const otherNets = Object.entries(nets).filter(([n]) => n !== state?.network);
            const focused = !!focusOrigin && origin === focusOrigin;
            return (
              <li key={origin} className={`perm-site${focused ? ' sel' : ''}`} data-testid="perm-row" data-origin={origin} ref={focused ? focusRef : undefined}>
                <div className="perm-site-head">
                  <b className="break">{origin}</b>
                  {state ? (
                    <span className="small perm-active" data-testid="perm-active">
                      {currentConnected
                        ? <><ConnDot on /> {t('当前账户已连接', 'Current account connected')}</>
                        : granted.length
                          ? <><ConnDot on={false} /> {t('当前账户未连接', 'Current account not connected')}</>
                          : <span className="muted">{t('当前网络尚未授权账户', 'No accounts approved on this network')}</span>}
                    </span>
                  ) : null}
                </div>
                {state && granted.length > 0 && !currentConnected && currentId ? (
                  <button type="button" className="primary small-btn perm-connect-current" data-testid="perm-connect-current" disabled={busy} onClick={() => void setAccount(origin, currentId, true)}>{t('连接当前账户', 'Connect current account')}</button>
                ) : null}
                {state && granted.length > 0 ? (
                  <>
                    <div className="small muted">{t('当前网络账户', 'Accounts on this network')}</div>
                    <ul className="perm-accounts" data-testid="perm-accounts">
                      {networkAccounts.map((a) => {
                        const on = granted.includes(a.id);
                        const primary = headerPrimaryName(a);
                        return (
                          <li key={a.id}>
                            <label>
                              <input type="checkbox" data-testid="perm-account" data-account={a.id} checked={on} disabled={busy} onChange={(e) => void setAccount(origin, a.id, e.target.checked)} />
                              <span className="grow">{primary}{primary !== a.name ? <span className="menu-sub"> {a.name}</span> : null}{a.watchOnly ? <span className="muted small">{t(' 观察', ' watch-only')}</span> : null}</span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="small muted perm-account-hint">{t('取消全部勾选后，该网站在当前网络的授权会被撤销。', 'Unchecking every account revokes this site on the current network.')}</p>
                  </>
                ) : null}
                {otherNets.length ? <span className="menu-sub">{otherNets.map(([n, ids]) => `${networkTitle(n as NetworkId, lang)}: ${ids.map((id) => state?.accounts.find((a) => a.id === id)?.name ?? t('已授权账户', 'Approved account')).join(', ')}`).join(' · ')}</span> : null}
                <button className="small-btn danger perm-revoke" data-testid="perm-revoke" disabled={busy} onClick={() => void run(async () => setPerms(await send({ type: 'revokePermission', origin })))}>{t('断开', 'Disconnect')}</button>
              </li>
            );
          })}
        </ul>
        <ErrorBox error={error} />
      </div>
    </div>
  );
}
