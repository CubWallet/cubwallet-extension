import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { Avatar, CopyChip, Icon, MenuRow, PageHeader, Reveal, CopyClearButton } from './kit';
import { PasswordField, cooldownErrorText, usePasswordCooldown } from './unlock-fields';
import { headerPrimaryName } from './product-copy';
import { nextDefaultAccountLabel } from '../lib/account-label';
import { keyRoleLabel } from '../lib/key-role';
import { formatDisplayTotal } from '../lib/prices';
import { shownError } from '../lib/amount';
import {
  ACCOUNT_EXPORT_HIDE_MS, accountKeyRows, accountManageGroupCounts, accountManageTypeLabel,
  filterManagedAccounts, filterManagedAccountsByGroup, importedKeyRoles, isAccountId,
  parseAccountExportArg, sortManagedAccounts, sumKnownUsd,
  type AccountKeyRole, type AccountManageFilter, type AccountManageSortDir, type AccountManageSortKey,
} from '../lib/account-manage';
import type { AccountMeta, RevealedKey, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import type { Route } from './route';
import { POPUP_ROUTE_KEY } from './route';

type FiatMap = Record<string, { amount: number | null; currency: string }>;

function useUsdTotals(accountIds: string[], network: string): FiatMap {
  const [fiat, setFiat] = useState<FiatMap>({});
  const key = accountIds.join(',');
  useEffect(() => {
    if (!accountIds.length) { setFiat({}); return; }
    let cancel = false;
    void send<{ totals: FiatMap }>({ type: 'getAccountFiatTotals', accountIds, currency: 'USD' })
      .then((r) => { if (!cancel) setFiat(r.totals); }, () => { if (!cancel) setFiat({}); });
    return () => { cancel = true; };
  }, [key, network]);
  return fiat;
}

function usdText(fiat: FiatMap, id: string): string {
  return formatDisplayTotal(fiat[id]?.amount ?? null, 'USD');
}

function closeManageDrawer(nav: Nav) {
  if (location.hash !== '#/account-manage') location.hash = '#/account-manage';
  else nav.go('account-manage');
}

/** Popup never renders the management UI; it opens the full-page tab and closes. */
export function OpenAccountManage() {
  const t = useT();
  const [err, setErr] = useState<string | null>(null);
  const open = () => {
    void send({ type: 'openAccountManage' }).then(() => {
      try { void chrome.storage.session.remove(POPUP_ROUTE_KEY); } catch { /* */ }
      window.close();
    }, (e) => setErr(shownError(e, t)));
  };
  useEffect(() => { open(); }, []);
  return (
    <div className="page center-text" data-testid="popup-open-manage">
      <h1>{t('账户管理', 'Account management')}</h1>
      <p className="muted">{t('正在浏览器标签页中打开账户管理…', 'Opening account management in a browser tab…')}</p>
      <ErrorBox error={err} />
      <button className="primary" type="button" data-testid="popup-open-manage-retry" onClick={open}>{t('打开账户管理', 'Open account management')}</button>
    </div>
  );
}

function RoleTags({ account }: { account: AccountMeta }) {
  const { lang } = usePrefs();
  const roles = importedKeyRoles(account);
  if (!roles.length) return <span className="muted small">—</span>;
  return (
    <span className="manage-roles" data-testid="manage-roles">
      {roles.map((role) => <span key={role} className="tag" data-testid={`manage-role-${role}`}>{keyRoleLabel(role, lang)}</span>)}
    </span>
  );
}

function SortButton({ label, active, dir, testid, onClick }: { label: string; active: boolean; dir: AccountManageSortDir; testid: string; onClick: () => void }) {
  return (
    <button type="button" className={active ? 'manage-sort active' : 'manage-sort'} data-testid={testid} onClick={onClick}>
      {label}{active ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}
    </button>
  );
}

/** Wide account-management page: table, filters, and a right-hand detail drawer. */
export function AccountManageScreen({ state, nav, route }: { state: WalletState; nav: Nav; route: Route }) {
  const t = useT();
  const { lang } = usePrefs();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<AccountManageFilter>('all');
  const [sortKey, setSortKey] = useState<AccountManageSortKey>('default');
  const [sortDir, setSortDir] = useState<AccountManageSortDir>('desc');
  const { error, run } = useAsync();
  const fiat = useUsdTotals(state.accounts.map((a) => a.id), state.network);
  const amounts = useMemo(() => Object.fromEntries(state.accounts.map((a) => [a.id, fiat[a.id]?.amount ?? null])), [state.accounts, fiat]);
  const counts = useMemo(() => accountManageGroupCounts(state.accounts), [state.accounts]);
  const visible = useMemo(() => {
    const searched = filterManagedAccounts(state.accounts, q);
    const grouped = filterManagedAccountsByGroup(searched, filter);
    return sortManagedAccounts(grouped, amounts, sortKey, sortDir);
  }, [state.accounts, q, filter, amounts, sortKey, sortDir]);
  const total = sumKnownUsd(state.accounts.map((a) => fiat[a.id]?.amount ?? null));
  const drawerOpen = route.name !== 'account-manage';

  const toggleSort = (key: AccountManageSortKey) => {
    if (key === 'default') {
      setSortKey('default');
      return;
    }
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'assets' ? 'desc' : 'asc');
    }
  };

  const filters: [AccountManageFilter, string][] = [
    ['all', t('全部', 'All')],
    ['hd', t('种子', 'Seed')],
    ['phrase', t('备份短语', 'Backup phrase')],
    ['keys', t('私钥', 'Private key')],
    ['watch', t('观察账户', 'Watch-only')],
  ];

  return (
    <div className="screen manage-screen" data-testid="account-manage">
      <PageHeader title={t('账户管理', 'Account management')} onBack={nav.back} />
      <div className={`manage-shell${drawerOpen ? ' has-drawer' : ''}`}>
        <div className="manage-main">
          <div className="manage-toolbar">
            <div className="manage-total" data-testid="manage-total">
              <span className="small muted">{t('全部账户总资产', 'Total assets of all accounts')}</span>
              <b>{formatDisplayTotal(total, 'USD')}</b>
            </div>
            <div className="manage-count" data-testid="manage-count">
              <span className="small muted">{t('账户数量', 'Accounts')}</span>
              <b>{state.accounts.length}</b>
            </div>
            <label className="search manage-search"><Icon name="search" size={16} /><input data-testid="manage-search" placeholder={t('搜索账户名或备注名', 'Search name or label')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
            <SeedBackupButtons nav={nav} />
            <button type="button" className="primary manage-add-btn" data-testid="manage-add" onClick={() => nav.go('account-add')}><Icon name="plus" /> {t('添加账户', 'Add account')}</button>
          </div>

          <div className="manage-filters" data-testid="manage-filters">
            {filters.map(([id, label]) => (
              <button key={id} type="button" className={filter === id ? 'manage-filter active' : 'manage-filter'} data-testid={`manage-filter-${id}`} onClick={() => setFilter(id)}>
                {label} <span className="manage-filter-count">{counts[id]}</span>
              </button>
            ))}
          </div>

          <div className="manage-sortbar">
            <span className="small muted">{t('排序', 'Sort')}</span>
            <button type="button" className={sortKey === 'default' ? 'manage-sort active' : 'manage-sort'} data-testid="manage-sort-default" onClick={() => toggleSort('default')}>{t('默认', 'Default')}</button>
            <SortButton label={t('名称', 'Name')} active={sortKey === 'name'} dir={sortDir} testid="manage-sort-name" onClick={() => toggleSort('name')} />
            <SortButton label={t('资产', 'Assets')} active={sortKey === 'assets'} dir={sortDir} testid="manage-sort-assets" onClick={() => toggleSort('assets')} />
            <SortButton label={t('类型', 'Type')} active={sortKey === 'type'} dir={sortDir} testid="manage-sort-type" onClick={() => toggleSort('type')} />
          </div>

          <div className="manage-table-wrap" data-testid="manage-table">
            <table className="manage-table">
              <thead>
                <tr>
                  <th>{t('账户', 'Account')}</th>
                  <th>{t('账户名', 'Account name')}</th>
                  <th>
                    <SortButton label={t('类型', 'Type')} active={sortKey === 'type'} dir={sortDir} testid="manage-col-type" onClick={() => toggleSort('type')} />
                  </th>
                  <th>{t('已导入私钥', 'Imported keys')}</th>
                  <th>
                    <SortButton label={t('资产', 'Assets')} active={sortKey === 'assets'} dir={sortDir} testid="manage-col-assets" onClick={() => toggleSort('assets')} />
                  </th>
                  <th>{t('操作', 'Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((a) => (
                  <tr key={a.id} className={a.id === state.selectedAccountId ? 'sel' : ''} data-testid="manage-row" data-name={a.name} data-current={a.id === state.selectedAccountId ? 'true' : 'false'}>
                    <td>
                      <span className="manage-acct">
                        <Avatar name={a.name} />
                        <b>{headerPrimaryName(a)}</b>
                      </span>
                    </td>
                    <td>{a.name}</td>
                    <td><span className="tag" data-testid="manage-type">{accountManageTypeLabel(a, lang)}</span></td>
                    <td><RoleTags account={a} /></td>
                    <td className="manage-fiat" data-testid="manage-fiat">{usdText(fiat, a.id)}</td>
                    <td>
                      <span className="manage-actions">
                        {a.id === state.selectedAccountId
                          ? <span className="small muted" data-testid="manage-current">{t('当前账户', 'Current')}</span>
                          : <button type="button" className="small-btn" data-testid="manage-select" onClick={() => void run(async () => { nav.setState(await send({ type: 'selectAccount', id: a.id })); })}>{t('设为当前', 'Set current')}</button>}
                        <button type="button" className="small-btn" data-testid="manage-detail" onClick={() => nav.go('account-detail', a.id)}>{t('详情', 'Details')}</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="manage-cards" data-testid="manage-cards">
            {visible.map((a) => (
              <li key={a.id} className={a.id === state.selectedAccountId ? 'sel' : ''} data-testid="manage-card" data-name={a.name} data-current={a.id === state.selectedAccountId ? 'true' : 'false'}>
                <div className="manage-card-head">
                  <Avatar name={a.name} />
                  <span className="grow left">
                    <b>{headerPrimaryName(a)}</b>
                    <span className="menu-sub">{a.name}</span>
                  </span>
                  <span className="acct-fiat" data-testid="manage-fiat">{usdText(fiat, a.id)}</span>
                </div>
                <div className="manage-card-meta">
                  <span className="tag" data-testid="manage-type">{accountManageTypeLabel(a, lang)}</span>
                  <RoleTags account={a} />
                </div>
                <div className="manage-actions">
                  {a.id === state.selectedAccountId
                    ? <span className="small muted">{t('当前账户', 'Current')}</span>
                    : <button type="button" className="small-btn" data-testid="manage-select" onClick={() => void run(async () => { nav.setState(await send({ type: 'selectAccount', id: a.id })); })}>{t('设为当前', 'Set current')}</button>}
                  <button type="button" className="small-btn" data-testid="manage-detail" onClick={() => nav.go('account-detail', a.id)}>{t('详情', 'Details')}</button>
                </div>
              </li>
            ))}
          </ul>

          {state.accounts.length === 0 ? <div className="empty" data-testid="manage-empty">{t('当前网络还没有账户', 'No accounts on this network')}</div> : null}
          <HiddenHdPanel nav={nav} />
          {state.accounts.length > 0 && visible.length === 0 ? <div className="empty" data-testid="manage-no-match">{t('没有匹配的账户', 'No matching accounts')}</div> : null}
          <ErrorBox error={error} />
        </div>

        {drawerOpen ? (
          <aside className="manage-drawer" data-testid="manage-drawer">
            <div className="manage-drawer-bar">
              <button type="button" className="small-btn" data-testid="manage-drawer-close" onClick={() => closeManageDrawer(nav)}>{t('关闭', 'Close')}</button>
            </div>
            {route.name === 'account-add' ? <AccountAddPanel nav={nav} /> : null}
            {route.name === 'account-detail' ? <AccountDetailPanel state={state} nav={nav} accountId={route.arg ?? ''} /> : null}
            {route.name === 'account-export' ? <AccountExportPanel state={state} nav={nav} arg={route.arg ?? ''} /> : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function AccountAddPanel({ nav }: { nav: Nav }) {
  const t = useT();
  return (
    <div className="manage-drawer-body" data-testid="account-add">
      <h2>{t('添加账户', 'Add account')}</h2>
      <p className="small muted manage-add-hint">{t('选择一种现有方式，进入原来的创建或导入流程。', 'Choose an existing method to open the current create or import flow.')}</p>
      <MenuRow icon="plus" label={t('用种子创建下一个账户', 'Create the next account from the seed')} testid="manage-add-hd" onClick={() => nav.go('add-account', 'hd')} />
      <MenuRow icon="lock" label={t('导入种子助记词', 'Import a seed phrase')} testid="manage-add-seed" onClick={() => nav.go('add-account', 'seed')} />
      <MenuRow icon="plus" label={t('创建新账户（每账户一份备份短语）', 'Create a new account (one backup phrase per account)')} testid="manage-add-create" onClick={() => nav.go('add-account', 'create')} />
      <MenuRow icon="key" label={t('导入私钥', 'Import a private key')} testid="manage-add-wif" onClick={() => nav.go('add-account', 'wif')} />
      <MenuRow icon="lock" label={t('导入助记词 / 脑密钥', 'Import a mnemonic / brain key')} testid="manage-add-brain" onClick={() => nav.go('add-account', 'brain')} />
      <MenuRow icon="contacts" label={t('账户名 + 密码', 'Account name + password')} testid="manage-add-password" onClick={() => nav.go('add-account', 'password')} />
      <MenuRow icon="eye" label={t('添加观察账户', 'Add a watch-only account')} testid="manage-add-watch" onClick={() => nav.go('add-account', 'watch')} />
    </div>
  );
}

function AccountDetailPanel({ state, nav, accountId }: { state: WalletState; nav: Nav; accountId: string }) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const a = state.accounts.find((x) => x.id === accountId) as AccountMeta | undefined;
  const [renaming, setRenaming] = useState(false);
  const [labelValue, setLabelValue] = useState('');
  const [removing, setRemoving] = useState(false);
  const [hidePw, setHidePw] = useState('');
  const renameRun = useAsync();
  const rm = useAsync();
  if (!a || !isAccountId(accountId)) {
    return (
      <div className="manage-drawer-body" data-testid="account-detail">
        <div className="empty">{t('账户不存在', 'Account not found')}</div>
      </div>
    );
  }
  const keys = accountKeyRows(a);
  const explorerUrl = explorer('account', a.name);
  return (
    <div className="manage-drawer-body" data-testid="account-detail">
      <div className="manage-detail-head">
        <Avatar name={a.name} size={48} />
        <div className="grow">
          <div data-testid="detail-label"><b>{headerPrimaryName(a)}</b></div>
          <div className="row wrap">
            <span data-testid="detail-name">{a.name}</span>
            <CopyChip text={a.name} display={t('复制账户名', 'Copy name')} testid="detail-copy-name" />
          </div>
          <span className="tag">{accountManageTypeLabel(a, lang)}</span>
        </div>
      </div>

      <h2>{t('备注名', 'Local label')}</h2>
      <p className="small muted">{t('备注名只保存在本机，不会写到链上。', 'The label stays on this device and is never written on chain.')}</p>
      {renaming ? (
        <form className="row" data-testid="detail-rename-form" onSubmit={(e) => { e.preventDefault(); void renameRun.run(async () => { nav.setState(await send({ type: 'renameAccount', id: a.id, label: labelValue })); setRenaming(false); }); }}>
          <input data-testid="detail-rename-input" autoFocus value={labelValue} maxLength={40} onChange={(e) => setLabelValue(e.target.value)} placeholder={nextDefaultAccountLabel(state.accounts.filter((x) => x.id !== a.id).map((x) => x.label))} />
          <button type="submit" className="primary small-btn" data-testid="detail-rename-save" disabled={renameRun.busy}>{t('保存', 'Save')}</button>
          <button type="button" className="small-btn" onClick={() => setRenaming(false)}>{t('取消', 'Cancel')}</button>
        </form>
      ) : (
        <button type="button" className="small-btn" data-testid="detail-rename" onClick={() => { setLabelValue(a.label ?? ''); setRenaming(true); }}>{t('修改备注名', 'Edit local label')}</button>
      )}
      <ErrorBox error={renameRun.error} />

      <h2>{t('公钥', 'Public keys')}</h2>
      <p className="small muted">{t('这里只显示公钥，以及该角色是否已导入私钥。', 'Only public keys are shown here, plus whether that role has a private key in this wallet.')}</p>
      <ul className="list" data-testid="detail-keys">
        {keys.map((row) => (
          <li key={row.role} data-testid={`detail-key-${row.role}`}>
            <span className="tag">{keyRoleLabel(row.role, lang)}</span>
            {row.pub ? <CopyChip text={row.pub} display={`${row.pub.slice(0, 12)}…${row.pub.slice(-6)}`} /> : <span className="muted small">{t('未保存公钥', 'No public key saved')}</span>}
            <span className="small muted">{row.hasPrivateKey ? t('已导入私钥', 'Private key imported') : t('未导入私钥', 'Private key not imported')}</span>
          </li>
        ))}
      </ul>

      {!a.watchOnly ? (
        <>
          <h2>{t('导出私钥', 'Export private key')}</h2>
          <p className="small muted">{t('每次导出都要重新输入钱包密码。', 'The wallet password is required every time.')}</p>
          {keys.filter((row) => row.hasPrivateKey).map((row) => (
            <button key={row.role} type="button" className="wide" data-testid={`detail-export-${row.role}`} onClick={() => nav.go('account-export', `${a.id}|${row.role}`)}>
              {t(`导出 ${keyRoleLabel(row.role, 'zh')} 私钥`, `Export ${keyRoleLabel(row.role, 'en')} private key`)}
            </button>
          ))}
          {a.origin?.kind === 'hd' ? (
            <button type="button" className="wide" data-testid="detail-backup-seed" onClick={() => nav.go('account-export', `seed|${a.origin && a.origin.kind === 'hd' ? a.origin.seedId : ''}`)}>{t('备份所属种子', 'Back up the seed')}</button>
          ) : a.hasBackupPhrase ? (
            <button type="button" className="wide" data-testid="detail-backup-phrase" onClick={() => nav.go('account-export', `${a.id}|phrase`)}>{t('备份助记词', 'Back up mnemonic')}</button>
          ) : null}
          {a.origin?.kind === 'hd' && a.origin.status && a.origin.status !== 'ok' ? (
            <div className="warn" data-testid="hd-status">{hdStatusText(a.origin.status, lang)}</div>
          ) : null}
        </>
      ) : (
        <div className="note small" data-testid="detail-watch-note">{t('观察账户没有私钥，不能导出。', 'Watch-only accounts have no private key to export.')}</div>
      )}

      {explorerUrl ? (
        <button type="button" className="wide" data-testid="detail-explorer" onClick={() => window.open(explorerUrl, '_blank', 'noopener')}>{t('在区块浏览器打开', 'Open in block explorer')}</button>
      ) : null}

      <h2>{a.origin?.kind === 'hd' ? t('隐藏账户', 'Hide account') : t('删除账户', 'Remove account')}</h2>
      {!removing ? (
        <button type="button" className="wide danger" data-testid="detail-remove" onClick={() => setRemoving(true)}>{a.origin?.kind === 'hd' ? t('从列表隐藏', 'Hide from the list') : t('从钱包删除', 'Remove from wallet')}</button>
      ) : (
        <div className="confirm-box" data-testid="detail-remove-confirm">
          <span>{a.origin?.kind === 'hd'
            ? t(`确定隐藏 ${a.name}？链上账户不受影响，种子会保留。隐藏后可在账户管理页恢复，账户序号仍会保留。`, `Hide ${a.name}? The on-chain account is unchanged and the seed is kept. You can restore it later; the account index stays reserved.`)
            : t(`确定从本机钱包删除 ${a.name}？链上账户不受影响。请先备份私钥或助记词，删除后本机将无法再导出。`, `Remove ${a.name} from this wallet? The on-chain account is unchanged. Back up the private key or mnemonic first; after removal this device can no longer export it.`)}</span>
          {a.origin?.kind === 'hd' ? <PasswordField testid="detail-hide-pw" value={hidePw} onChange={setHidePw} autoComplete="current-password" /> : null}
          <div className="row">
            <button type="button" data-testid="detail-remove-cancel" onClick={() => { setRemoving(false); setHidePw(''); }}>{t('取消', 'Cancel')}</button>
            <button type="button" className="danger" data-testid="detail-remove-yes" disabled={rm.busy || (a.origin?.kind === 'hd' && !hidePw)} onClick={() => void rm.run(async () => {
              if (a.origin?.kind === 'hd') await send({ type: 'hideHdAccount', id: a.id, password: hidePw });
              else nav.setState(await send({ type: 'removeAccount', id: a.id }));
              if (a.origin?.kind === 'hd') nav.setState(await send({ type: 'getState' }));
              setHidePw('');
              closeManageDrawer(nav);
            })}>{a.origin?.kind === 'hd' ? t('确认隐藏', 'Confirm hide') : t('确认删除', 'Confirm removal')}</button>
          </div>
        </div>
      )}
      <ErrorBox error={rm.error} />
    </div>
  );
}

function SeedBackupButtons({ nav }: { nav: Nav }) {
  const t = useT();
  const [seeds, setSeeds] = useState<{ seedId: string; fingerprint: string }[]>([]);
  useEffect(() => { void send<{ seedId: string; fingerprint: string }[]>({ type: 'listSeeds' }).then(setSeeds, () => setSeeds([])); }, []);
  if (!seeds.length) return null;
  return (
    <>
      {seeds.map((s) => (
        <button key={s.seedId} type="button" className="small-btn" data-testid="manage-backup-seed" onClick={() => nav.go('account-export', `seed|${s.seedId}`)}>
          {t(`备份种子 ${s.fingerprint.slice(0, 4).toUpperCase()}`, `Back up seed ${s.fingerprint.slice(0, 4).toUpperCase()}`)}
        </button>
      ))}
    </>
  );
}

function HiddenHdPanel({ nav }: { nav: Nav }) {
  const t = useT();
  const [rows, setRows] = useState<{ seedId: string; fingerprint: string; accountIndex: number; name: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAsync();
  useEffect(() => {
    void send<{ seedId: string; fingerprint: string; accountIndex: number; name: string }[]>({ type: 'listHiddenHdAccounts' }).then(setRows, () => setRows([]));
  }, []);
  if (!rows.length) return null;
  return (
    <div className="note" data-testid="hidden-hd">
      <button type="button" className="link" data-testid="hidden-hd-toggle" onClick={() => setOpen(!open)}>{t(`已隐藏 ${rows.length} 个`, `${rows.length} hidden`)}</button>
      {open ? (
        <div>
          <PasswordField testid="hidden-hd-pw" value={pw} onChange={setPw} autoComplete="current-password" />
          {rows.map((row) => (
            <div key={`${row.seedId}-${row.accountIndex}`} className="row">
              <span>{row.name} · #{row.accountIndex}</span>
              <button type="button" className="small-btn" data-testid="hidden-hd-restore" disabled={busy || !pw} onClick={() => void run(async () => {
                await send({ type: 'restoreHdAccount', seedId: row.seedId, accountIndex: row.accountIndex, password: pw });
                setPw('');
                nav.setState(await send({ type: 'getState' }));
                setRows(await send({ type: 'listHiddenHdAccounts' }));
              })}>{t('恢复', 'Restore')}</button>
            </div>
          ))}
          <ErrorBox error={error} />
        </div>
      ) : null}
    </div>
  );
}

function hdStatusText(status: 'rotated' | 'active-changed' | 'uncontrolled', lang: 'zh' | 'en'): string {
  if (status === 'rotated') return lang === 'en' ? 'Keys rotated' : '已轮换';
  if (status === 'active-changed') return lang === 'en' ? `${keyRoleLabel('active', 'en')} changed` : `${keyRoleLabel('active', 'zh')}已变更`;
  return lang === 'en' ? 'This seed can no longer control the account' : '种子已不能控制此账户';
}

function AccountExportPanel({ state, nav, arg }: { state: WalletState; nav: Nav; arg: string }) {
  const t = useT();
  const { lang } = usePrefs();
  const seedId = arg.startsWith('seed|') ? arg.slice(5) : '';
  const parsed = seedId ? null : parseAccountExportArg(arg);
  const a = parsed ? state.accounts.find((x) => x.id === parsed.accountId) : undefined;
  const [pw, setPw] = useState('');
  const [ack, setAck] = useState(false);
  const [phase, setPhase] = useState<'password' | 'risk' | 'shown'>('password');
  const [revealed, setRevealed] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const { busy, error, run, setError } = useAsync();
  const cooldown = usePasswordCooldown(error);
  const shownErr = cooldownErrorText(error, cooldown, lang);

  const clearSecret = () => {
    setSecret(null);
    setRevealed(false);
    setAck(false);
    setPw('');
    setPhase('password');
  };

  useEffect(() => () => { setSecret(null); setPw(''); }, []);
  useEffect(() => {
    const hide = () => { setSecret(null); setRevealed(false); setPw(''); setPhase('password'); setAck(false); };
    const onHide = () => { if (document.visibilityState === 'hidden') hide(); };
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);
  useEffect(() => {
    if (phase !== 'shown' || !secret) return;
    const id = window.setTimeout(() => { setSecret(null); setRevealed(false); setPhase('password'); }, ACCOUNT_EXPORT_HIDE_MS);
    return () => window.clearTimeout(id);
  }, [phase, secret]);

  if (!seedId && (!parsed || !a)) {
    return (
      <div className="manage-drawer-body" data-testid="account-export">
        <div className="empty">{t('账户不存在', 'Account not found')}</div>
      </div>
    );
  }

  const title = seedId
    ? t('备份种子助记词', 'Back up the seed phrase')
    : parsed!.kind === 'phrase'
    ? t('备份助记词', 'Back up mnemonic')
    : t(`导出 ${keyRoleLabel(parsed!.kind, 'zh')} 私钥`, `Export ${keyRoleLabel(parsed!.kind, 'en')} private key`);

  const submitPassword = () => run(async () => {
    if (cooldown > 0) return;
    await send({ type: 'verifyPassword', password: pw });
    setPhase('risk');
    setError(null);
  });

  const loadSecret = () => run(async () => {
    try {
      if (seedId) {
        const r = await send<{ mnemonic: string }>({ type: 'revealSeedMnemonic', seedId, password: pw });
        setPw('');
        setSecret(r.mnemonic);
      } else if (parsed!.kind === 'phrase') {
        const r = await send<{ phrase: string | null }>({ type: 'revealBackupPhrase', accountId: a!.id, password: pw });
        setPw('');
        if (!r.phrase) throw new Error(t('本钱包没有保存该账户的备份短语。', 'No backup phrase is saved for this account in this wallet.'));
        setSecret(r.phrase);
      } else {
        const r = await send<RevealedKey>({ type: 'revealAccountKey', accountId: a!.id, role: parsed!.kind as AccountKeyRole, password: pw });
        setPw('');
        setSecret(r.wif);
      }
      setRevealed(false);
      setPhase('shown');
    } catch (e) {
      setPw('');
      setPhase('password');
      throw e;
    }
  });

  return (
    <div className="manage-drawer-body" data-testid="account-export">
      <div className="manage-export-head">
        <button type="button" className="small-btn" data-testid="export-back" onClick={() => { clearSecret(); nav.back(); }}>{t('返回', 'Back')}</button>
        <h2>{title}</h2>
      </div>
      <p className="small muted">{seedId ? t('种子助记词', 'Seed phrase') : `${headerPrimaryName(a!)} · ${a!.name}`}</p>
      {phase === 'password' ? (
        <form className="col-form" data-testid="export-password-form" onSubmit={(e) => { e.preventDefault(); void submitPassword(); }}>
          <label className="field"><span className="field-label">{t('输入钱包密码', 'Enter wallet password')}</span>
            <PasswordField testid="export-pw" value={pw} onChange={setPw} autoFocus disabled={cooldown > 0} />
          </label>
          <ErrorBox error={shownErr} />
          <button className="primary" type="submit" data-testid="export-pw-submit" disabled={!pw || busy || cooldown > 0}>{t('继续', 'Continue')}</button>
        </form>
      ) : null}
      {phase === 'risk' ? (
        <form className="col-form" data-testid="export-risk-form" onSubmit={(e) => { e.preventDefault(); void loadSecret(); }}>
          <div className="warn">{seedId
            ? t('警告：拿到种子的人可以控制该种子下的全部账户，包括以后新派生的账户。这比导出单个账户的备份短语更严重。不要分享，不要粘贴到网页。', 'Warning: anyone with the seed can control every account derived from it, including accounts created later. This is more serious than exporting one account backup phrase. Never share it or paste it into a website.')
            : parsed!.kind === 'phrase'
            ? t('警告：拿到助记词和账户名的人可以完全控制该账户。不要分享，不要粘贴到网页。', 'Warning: anyone with the mnemonic and the account name fully controls the account. Never share it or paste it into a website.')
            : t('警告：任何拿到私钥的人都可以完全控制该账户的资产。不要分享，不要粘贴到网页。', 'Warning: anyone with this key fully controls the account. Never share it or paste it into a website.')}</div>
          <label className="check"><input type="checkbox" data-testid="export-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /><span>{t('我已了解风险，确认显示', 'I understand the risk and want to continue')}</span></label>
          <ErrorBox error={shownErr} />
          <button className="primary" type="submit" data-testid="export-ack-submit" disabled={!ack || busy}>{seedId || parsed!.kind === 'phrase' ? t('显示助记词', 'Show mnemonic') : t('显示私钥', 'Show private key')}</button>
        </form>
      ) : null}
      {phase === 'shown' && secret ? (
        <div data-testid="export-shown">
          <p className="small muted">{t('默认模糊显示。点击后才显示明文，约 30 秒后、离开页面或关闭详情时会自动隐藏。', 'Blurred by default. Tap to show the plaintext. It hides again after about 30 seconds, when you leave this page, or when you close the details.')}</p>
          <Reveal revealed={revealed} onReveal={() => setRevealed(true)} testid="export-secret">
            <code className="mono-secret" data-testid="export-secret-value">{secret}</code>
          </Reveal>
          <CopyClearButton text={secret} testid="export-copy" />
          <button type="button" className="wide" data-testid="export-hide" onClick={clearSecret}>{t('立即隐藏', 'Hide now')}</button>
        </div>
      ) : null}
    </div>
  );
}
