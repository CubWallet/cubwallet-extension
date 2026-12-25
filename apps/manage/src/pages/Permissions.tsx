import React, { useEffect, useMemo, useState } from 'react';
import { cloneAuthority, type Authority } from '../../../../src/lib/authority';
import { buildHolderAccountUpdate, holderForKind, NULL_ACCOUNT_ID, TEMP_ACCOUNT_ID } from '../../../../src/lib/account-control';
import type { AccountOptions } from '../../../../src/lib/voting';
import { accountsById, loadAccountObject, lookupAccount } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { AuthEditor } from '../components/auth';
import { CapsuleTabs, DateTimeField, Icon, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import { loadCustomAuthorities, type CustomAuthView } from '../lib/account-lists';
import { buildAccountWhitelist, buildCustomAuthorityCreate, buildCustomAuthorityDelete, buildCustomAuthorityUpdate, firstAuthAccount, WHITELIST_LISTING } from '../lib/ops-build';
import { chainTimeToLocalInput, localInputToChainTime, nowLocalInput, plusDaysLocalInput } from '../lib/local-time';
import { ALL_OPS } from '../../../../src/lib/ops';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { buildPermissionUpdateBody, loadRecentAccountUpdates, memoKeyStatus, permissionDraftDirty, type AccountUpdateHistoryRow } from '../lib/permissions';
import { shouldReloadDraft } from '../lib/draft-guard';
import { nextGeneration, pageScope, sameAsyncScope } from '../lib/async-guard';
import { permissionChainDrifted } from '../lib/permission-save';

const COMMON_OPS = [0, 1, 2, 3, 6, 10, 11, 14, 15, 16, 17, 22, 23, 24, 25, 32, 33, 49, 50, 51, 52, 67, 68, 72, 73];

function optionsOf(acc: Record<string, unknown>): AccountOptions {
  const o = (acc.options ?? {}) as Record<string, unknown>;
  return {
    memo_key: String(o.memo_key ?? ''),
    voting_account: String(o.voting_account ?? '1.2.5'),
    num_witness: Number(o.num_witness ?? 0),
    num_committee: Number(o.num_committee ?? 0),
    votes: Array.isArray(o.votes) ? o.votes.map(String) : [],
    extensions: o.extensions,
  };
}

function customAuthKeys(auth: Record<string, unknown> | null | undefined): string[] {
  const rows = Array.isArray(auth?.key_auths) ? auth!.key_auths as unknown[] : [];
  return rows.map((row) => Array.isArray(row) ? String(row[0] ?? '') : '').filter(Boolean);
}

export function PermissionsPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText(t('保存更改', 'Save changes'));
  const initialTab = s.route.mode === 'custom' ? 'custom' : s.route.mode === 'whitelist' ? 'whitelist' : 'active';
  const [tab, setTab] = useState<'active' | 'owner' | 'memo' | 'risk' | 'custom' | 'whitelist'>(initialTab);
  const [customs, setCustoms] = useState<CustomAuthView[]>([]);
  const [customNote, setCustomNote] = useState<string | null>(null);
  const [caOp, setCaOp] = useState('0');
  const [opQuery, setOpQuery] = useState('');
  const [caFrom, setCaFrom] = useState(nowLocalInput());
  const [caTo, setCaTo] = useState(plusDaysLocalInput(30));
  const [caWho, setCaWho] = useState('');
  const [caEnabled, setCaEnabled] = useState(true);
  const [editCa, setEditCa] = useState('');
  const [editEnabled, setEditEnabled] = useState(true);
  const [editFrom, setEditFrom] = useState('');
  const [editTo, setEditTo] = useState('');
  const [editWho, setEditWho] = useState('');
  const [loadedCa, setLoadedCa] = useState<{ enabled: boolean; from: string; to: string; who: string } | null>(null);
  const [acc, setAcc] = useState<Record<string, unknown> | null>(null);
  const [owner, setOwner] = useState<Authority | null>(null);
  const [active, setActive] = useState<Authority | null>(null);
  const [memo, setMemo] = useState('');
  const [transferTo, setTransferTo] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [listAcc, setListAcc] = useState('');
  const [listing, setListing] = useState('1');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadedOwner, setLoadedOwner] = useState<Authority | null>(null);
  const [loadedActive, setLoadedActive] = useState<Authority | null>(null);
  const [loadedMemo, setLoadedMemo] = useState('');
  const [history, setHistory] = useState<AccountUpdateHistoryRow[] | null>(null);
  const dirtyRef = React.useRef(false);
  const viewedRef = React.useRef<string>('');
  const forceReloadRef = React.useRef(true);
  const genRef = React.useRef(0);
  const liveRef = React.useRef({ viewedId: '', network: s.network, generation: 0 });
  liveRef.current = { viewedId: s.viewed?.id ?? '', network: s.network, generation: genRef.current };

  useEffect(() => {
    if (!s.viewed) return;
    const scope = pageScope(s.viewed.id, s.network);
    const accountChanged = viewedRef.current !== scope;
    viewedRef.current = scope;
    if (accountChanged) {
      forceReloadRef.current = true;
      dirtyRef.current = false;
      setAcc(null);
      setOwner(null);
      setActive(null);
      setMemo('');
      setLoadedOwner(null);
      setLoadedActive(null);
      setLoadedMemo('');
    }
    if (!shouldReloadDraft({ dirty: dirtyRef.current, accountChanged, force: forceReloadRef.current })) return;
    forceReloadRef.current = false;
    const generation = nextGeneration(genRef.current);
    genRef.current = generation;
    liveRef.current = { viewedId: s.viewed.id, network: s.network, generation };
    const viewedId = s.viewed.id;
    const network = s.network;
    void loadAccountObject(viewedId).then((a) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setAcc(a);
      const nextOwner = cloneAuthority(a.owner as Authority);
      const nextActive = cloneAuthority(a.active as Authority);
      const nextMemo = String((a.options as { memo_key?: string } | undefined)?.memo_key ?? '');
      setOwner(nextOwner);
      setActive(nextActive);
      setMemo(nextMemo);
      setLoadedOwner(cloneAuthority(nextOwner));
      setLoadedActive(cloneAuthority(nextActive));
      setLoadedMemo(nextMemo);
    }).catch((e) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setErr((e as Error).message);
    });
  }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    if (s.route.mode === 'ltm') { s.go('overview', { mode: 'ltm' }); return; }
    if (s.route.mode === 'custom') setTab('custom');
    if (s.route.mode === 'whitelist') setTab('whitelist');
  }, [s.route.mode]);
  useEffect(() => {
    if (!s.viewed) { setCustoms([]); return; }
    void loadCustomAuthorities(s.viewed.id).then((r) => { setCustoms(r.rows); setCustomNote(r.note ?? null); }).catch(() => setCustoms([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    if (!s.viewed) { setHistory(null); return; }
    let alive = true;
    void loadRecentAccountUpdates(s.viewed.id, s.viewed.name).then((rows) => { if (alive) setHistory(rows); }).catch(() => { if (alive) setHistory(null); });
    return () => { alive = false; };
  }, [s.viewed?.id, s.viewed?.name, s.network, s.refreshKey]);

  const opChoices = useMemo(() => {
    const q = opQuery.trim().toLowerCase();
    const rows = ALL_OPS.filter((d) => !d.virtual);
    const filtered = q ? rows.filter((d) => `${d.id} ${d.name} ${d.label}`.toLowerCase().includes(q)) : rows;
    return [...filtered].sort((a, b) => {
      const ai = COMMON_OPS.indexOf(a.id);
      const bi = COMMON_OPS.indexOf(b.id);
      if (ai === -1 && bi === -1) return a.id - b.id;
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
  }, [opQuery]);

  const dirty = permissionDraftDirty({ owner, loadedOwner, active, loadedActive, memo, loadedMemo });
  dirtyRef.current = dirty;
  const editingAuth = tab === 'active' || tab === 'owner' || tab === 'memo';
  const prefix = s.network === 'testnet' ? 'TEST' : 'BTS';
  const memoStatus = memoKeyStatus(memo, prefix);

  const resetDraft = () => {
    if (loadedOwner) setOwner(cloneAuthority(loadedOwner));
    if (loadedActive) setActive(cloneAuthority(loadedActive));
    setMemo(loadedMemo);
    setErr(null);
  };

  const submitAuth = async () => {
    if (!s.viewed || !acc || !owner || !active || !loadedOwner || !loadedActive) return;
    if (!s.canSign) { setErr(s.signHint); return; }
    setBusy(true); setErr(null);
    try {
      const latest = await loadAccountObject(s.viewed.id);
      const liveOwner = cloneAuthority(latest.owner as Authority);
      const liveActive = cloneAuthority(latest.active as Authority);
      const liveMemo = String((latest.options as { memo_key?: string } | undefined)?.memo_key ?? '');
      if (permissionChainDrifted({ loadedOwner, loadedActive, loadedMemo, liveOwner, liveActive, liveMemo })) {
        throw new Error(t('链上权限已变化，请刷新后再保存', 'On-chain permissions changed. Refresh before saving.'));
      }
      if (!(await confirmAction(t('确认保存资金权限或账户权限？', 'Save active or owner permissions?'), {
        danger: true, requireText: s.viewed.name, requireHint: t('输入账户名以确认', 'Type the account name to confirm'),
      }))) return;
      const body = buildPermissionUpdateBody({
        accountId: s.viewed.id,
        owner, loadedOwner, active, loadedActive,
        memo, loadedMemo,
        currentOptions: optionsOf(latest),
        prefix,
      });
      await s.sign([['account_update', body]]);
      forceReloadRef.current = true;
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const submitHolder = async (kind: 'destroy' | 'abandon' | 'transfer') => {
    if (!s.viewed || !acc) return;
    setBusy(true); setErr(null);
    try {
      if (confirmName.trim() !== s.viewed.name) throw new Error(t('请输入当前账户名以确认', 'Type the current account name to confirm'));
      let holderId = holderForKind(kind === 'transfer' ? 'destroy' : kind).id;
      let memoKey = '';
      if (kind === 'destroy' || kind === 'abandon') {
        const special = await loadAccountObject(kind === 'destroy' ? NULL_ACCOUNT_ID : TEMP_ACCOUNT_ID);
        memoKey = String((special.options as { memo_key?: string }).memo_key ?? '');
      } else {
        const target = await lookupAccount(transferTo);
        if (!target) throw new Error(t('找不到接收账户', 'Recipient not found'));
        holderId = target.id;
        const obj = await loadAccountObject(target.id);
        memoKey = String((obj.options as { memo_key?: string }).memo_key ?? '');
      }
      const data = buildHolderAccountUpdate({ accountId: s.viewed.id, holderId, memoKey, currentOptions: optionsOf(acc) });
      await s.sign([['account_update', data]]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const openRekey = async () => {
    setErr(null);
    if (!s.provider) { setErr(t('未检测到小熊钱包。请安装扩展后刷新本页。', 'CubWallet was not detected. Install the extension and refresh.')); return; }
    if (!s.connected || !s.viewed || s.connected.id !== s.viewed.id) { setErr(t('请先连接当前账户，再打开钱包里的更新密钥流程。', 'Connect the current account before opening the wallet key-update flow.')); return; }
    try {
      await s.provider.request({ method: 'bts_openAccountRekey', params: { account: s.viewed.id } });
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="stack" data-testid="page-permissions">
      <section className="card">
        <div className="page-head">
          <div>
            <h2>{t('账户权限', 'Account permissions')}</h2>
          </div>
        </div>
        <div className="perm-tabbar">
          <CapsuleTabs value={tab} onChange={setTab} items={[['active', t('资金权限', 'Active')], ['owner', t('账户权限', 'Owner')], ['memo', t('备注密钥', 'Memo key')], ['whitelist', t('账户白名单管理', 'Account whitelist')], ['custom', t('自定义权限', 'Custom authority')], ['risk', t('高风险操作', 'High-risk actions')]]} testid="perm-tabs" />
          {editingAuth ? (
            <div className="perm-save-actions">
              <button type="button" className="ghost" data-testid="perm-reset" disabled={!dirty || busy} onClick={resetDraft}>{t('重置', 'Reset')}</button>
              <button type="button" className={`primary ${dirty ? 'ready' : ''}`} data-testid="perm-submit" disabled={!dirty || busy || !owner || !active} onClick={() => void submitAuth()}>{submitText}</button>
            </div>
          ) : null}
        </div>
      </section>
      <section className="card">
        {tab === 'active' && active ? (
          <AuthEditor
            label={t('资金权限', 'Active')}
            description={t('资金权限决定谁可以动用该账户的资金。可用于设置多签。', 'Active permissions define the accounts that have permission to spend funds for this account. They can be used to set up a multi-signature scheme.')}
            value={active}
            onChange={setActive}
            testid="perm-active-editor"
          />
        ) : null}
        {tab === 'owner' && owner ? (
          <AuthEditor
            label={t('账户权限', 'Owner')}
            description={t('账户权限决定谁能控制该账户。所有者可以覆盖全部密钥并更改任何账户设置。', 'Owner permissions define who has control over the account. Owners may overwrite all keys and change any account settings.')}
            value={owner}
            onChange={setOwner}
            testid="perm-owner-editor"
          />
        ) : null}
        {tab === 'memo' ? (
          <div className="stack" data-testid="perm-memo-editor">
            <h3>{t('备注密钥', 'Memo key')}</h3>
            <p className="muted">{t('备注密钥用于接收加密备注。解密备注需要控制对应的备注私钥。', 'The memo key is where you receive memos. To decode the memos you need to control the private key for the memo key.')}</p>
            <p className="muted">{t('使用没有花费权限的公私钥对，可以把备注的只读访问权交给第三方。', 'By using a public/private key pair without spending authority, you may give read-only access to your memos to third parties.')}</p>
            <div className="perm-memo-row">
              <span className="perm-kind-icon key"><Icon name="key" size={18} /></span>
              <label className="perm-memo-field">
                <span className="amount-label">{t('备注公钥', 'Memo public key')}</span>
                <input data-testid="perm-memo-key" value={memo} onChange={(e) => setMemo(e.target.value)} spellCheck={false} />
              </label>
              <span className={`perm-input-status ${memoStatus === 'valid' ? 'ok' : memoStatus === 'invalid' ? 'bad' : ''}`} data-testid="perm-memo-status">
                {memoStatus === 'valid' ? t('有效公钥', 'Valid public key') : memoStatus === 'invalid' ? t('无效公钥', 'Invalid public key') : t('未填写', 'Empty')}
              </span>
            </div>
          </div>
        ) : null}
        {editingAuth ? (
          <>
            <p className="small muted" data-testid="perm-tab-hint">{t('保存时只提交有改动的权限字段，未修改的资金权限、账户权限或备注密钥不会被覆盖。', 'Save submits only the permission fields that changed. Unchanged active authority, owner authority, or memo key are left untouched.')}</p>
            <SubmitHint hint={!s.canSign ? s.signHint : null} />
            {history && history.length ? (
              <div className="perm-history" data-testid="perm-history">
                <h3>{t('近期操作', 'Recent activity')}</h3>
                <div className="perm-table-wrap">
                  <table className="perm-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>{t('类型', 'Type')}</th>
                        <th>{t('详情', 'Info')}</th>
                        <th>{t('手续费', 'Fee')}</th>
                        <th>{t('时间', 'Time')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((row) => (
                        <tr key={row.id}>
                          <td>{row.id}</td>
                          <td><span className="weight-pill">{row.type}</span></td>
                          <td>{row.info}</td>
                          <td>{row.fee}</td>
                          <td>{row.time}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
        {tab === 'whitelist' ? (
          <div className="stack" data-testid="perm-whitelist">
            <h3>{t('账户白名单管理', 'Account whitelist')}</h3>
            <p className="muted">{t('这是账户级名单操作，与某一个发行资产无关。', 'This is an account-level listing action and is not tied to a selected issued asset.')}</p>
            <TextField label={t('目标账户', 'Account to list')} value={listAcc} onChange={setListAcc} testid="whitelist-account" />
            <CapsuleTabs value={listing} onChange={setListing} items={WHITELIST_LISTING.map((x) => [String(x.id), t(x.zh, x.en)])} />
            <div className="actions"><button type="button" className="primary" data-testid="whitelist-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
              if (!s.viewed) return;
              setBusy(true); setErr(null);
              try {
                const target = await lookupAccount(listAcc);
                if (!target) throw new Error(t('找不到账户', 'Account not found'));
                await s.sign([buildAccountWhitelist(s.viewed.id, target.id, Number(listing))]);
              } catch (e) { setErr((e as Error).message); }
              finally { setBusy(false); }
            })()}>{s.propose.on ? submitText : t('提交名单变更', 'Submit listing')}</button></div>
          </div>
        ) : null}
        {tab === 'custom' ? (
          <div className="stack" data-testid="perm-custom">
            <p className="muted">{t('自定义权限允许指定账户在有效期内执行某一种操作。创建和修改需要 owner 权限。', 'A custom authority lets a chosen account perform one operation during a time window. Create and update need owner authority.')}</p>
            {customNote ? <div className="banner">{customNote}</div> : null}
            <div className="stack" data-testid="custom-auth-list">
              {customs.length === 0 ? <p className="muted">{t('当前账户没有自定义权限。', 'This account has no custom authorities.')}</p> : customs.map((c) => (
                <div key={c.id} className="subcard" data-testid="custom-auth-row">
                  <div className="row-title">{c.id} · {ALL_OPS[c.operationType]?.label ?? c.operationType}</div>
                  <div className="row-sub">{c.enabled ? t('启用', 'Enabled') : t('停用', 'Disabled')} · {formatProposalExpiration(c.validFrom).local} → {formatProposalExpiration(c.validTo).local}</div>
                  {customAuthKeys(c.auth).map((key) => <div key={key} className="perm-full-key">{key}</div>)}
                  <div className="actions">
                    <button type="button" className="ghost" data-testid="custom-edit" disabled={busy} onClick={() => {
                      const whoId = firstAuthAccount(c.auth);
                      setEditCa(c.id);
                      setEditEnabled(c.enabled);
                      setEditFrom(chainTimeToLocalInput(c.validFrom) || nowLocalInput());
                      setEditTo(chainTimeToLocalInput(c.validTo) || plusDaysLocalInput(30));
                      setEditWho(whoId);
                      setLoadedCa({ enabled: c.enabled, from: c.validFrom, to: c.validTo, who: whoId });
                      if (whoId) void accountsById([whoId]).then((m) => { if (m[whoId]?.name) setEditWho(m[whoId]!.name); }).catch(() => {});
                    }}>{t('修改', 'Edit')}</button>
                    <button type="button" className="ghost" disabled={!s.canSign || busy} onClick={() => void (async () => {
                      if (!s.viewed) return;
                      if (!(await confirmAction(c.enabled ? t('确认停用这条自定义权限？', 'Disable this custom authority?') : t('确认启用这条自定义权限？', 'Enable this custom authority?'), { danger: true }))) return;
                      setBusy(true); setErr(null);
                      try { await s.sign([buildCustomAuthorityUpdate({ account: s.viewed.id, authorityId: c.id, enabled: !c.enabled })]); }
                      catch (e) { setErr((e as Error).message); }
                      finally { setBusy(false); }
                    })()}>{c.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}</button>
                    <button type="button" className="danger" disabled={!s.canSign || busy} onClick={() => void (async () => {
                      if (!s.viewed) return;
                      if (!(await confirmAction(t('确认删除这条自定义权限？', 'Delete this custom authority?'), { danger: true }))) return;
                      setBusy(true); setErr(null);
                      try { await s.sign([buildCustomAuthorityDelete(s.viewed.id, c.id)]); }
                      catch (e) { setErr((e as Error).message); }
                      finally { setBusy(false); }
                    })()}>{t('删除', 'Delete')}</button>
                  </div>
                  {editCa === c.id ? (
                    <div className="stack" data-testid="custom-edit-form">
                      <p className="small muted">{t('操作类型', 'Operation type')}：{ALL_OPS[c.operationType]?.label ?? c.operationType}。{t('操作类型创建后不可修改，如需更换请新建或删除。', 'The operation type cannot be changed after creation. Create a new authority or delete this one to switch.')}</p>
                      <label className="check-line"><input type="checkbox" checked={editEnabled} onChange={(e) => setEditEnabled(e.target.checked)} /> {t('启用', 'Enabled')}</label>
                      <TextField label={t('授权账户', 'Authorized account')} value={editWho} onChange={setEditWho} testid="custom-edit-who" placeholder={t('输入账户名', 'Enter an account name')} />
                      <DateTimeField label={t('开始时间', 'Valid from')} value={editFrom} onChange={setEditFrom} testid="custom-edit-from" />
                      <DateTimeField label={t('结束时间', 'Valid to')} value={editTo} onChange={setEditTo} testid="custom-edit-to" />
                      <div className="actions"><button type="button" className="primary" data-testid="custom-edit-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
                        if (!s.viewed || !loadedCa) return;
                        setBusy(true); setErr(null);
                        try {
                          const who = await lookupAccount(editWho);
                          if (!who) throw new Error(t(`找不到授权账户 ${editWho}`, `Authorized account ${editWho} not found`));
                          const nextFrom = localInputToChainTime(editFrom);
                          const nextTo = localInputToChainTime(editTo);
                          const patch: { enabled?: boolean; validFrom?: string; validTo?: string; auth?: { weight_threshold: number; account_auths: [string, number][]; key_auths: [string, number][]; address_auths: [string, number][] } } = {};
                          if (editEnabled !== loadedCa.enabled) patch.enabled = editEnabled;
                          if (nextFrom !== loadedCa.from) patch.validFrom = nextFrom;
                          if (nextTo !== loadedCa.to) patch.validTo = nextTo;
                          if (who.id !== loadedCa.who) patch.auth = { weight_threshold: 1, account_auths: [[who.id, 1]], key_auths: [], address_auths: [] };
                          await s.sign([buildCustomAuthorityUpdate({ account: s.viewed.id, authorityId: c.id, ...patch })]);
                          setEditCa('');
                        } catch (e) { setErr((e as Error).message); }
                        finally { setBusy(false); }
                      })()}>{submitText}</button></div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            <h3>{t('创建自定义权限', 'Create custom authority')}</h3>
            <TextField label={t('按名称筛选操作', 'Filter operations by name')} value={opQuery} onChange={setOpQuery} testid="custom-op-filter" placeholder={t('转账 / 挂单 / transfer', 'transfer / order')} />
            <label className="amount-field">
              <span className="amount-label">{t('操作类型', 'Operation type')}</span>
              <span className="amount-box">
                <select data-testid="custom-op" value={caOp} onChange={(e) => setCaOp(e.target.value)}>
                  {opChoices.map((d) => <option key={d.id} value={String(d.id)}>{d.id} · {d.label}</option>)}
                </select>
              </span>
            </label>
            <TextField label={t('授权账户', 'Authorized account')} value={caWho} onChange={setCaWho} testid="custom-who" />
            <DateTimeField label={t('开始时间', 'Valid from')} value={caFrom} onChange={setCaFrom} testid="custom-from" />
            <DateTimeField label={t('结束时间', 'Valid to')} value={caTo} onChange={setCaTo} testid="custom-to" />
            <label className="check-line"><input type="checkbox" data-testid="custom-enabled" checked={caEnabled} onChange={(e) => setCaEnabled(e.target.checked)} /> {t('创建后立即启用', 'Enable immediately after creation')}</label>
            <div className="actions"><button type="button" className="primary" data-testid="custom-create-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
              if (!s.viewed) return;
              setBusy(true); setErr(null);
              try {
                const who = await lookupAccount(caWho);
                if (!who) throw new Error(t('找不到授权账户', 'Authorized account not found'));
                await s.sign([buildCustomAuthorityCreate({
                  account: s.viewed.id, enabled: caEnabled, validFrom: localInputToChainTime(caFrom), validTo: localInputToChainTime(caTo),
                  operationType: Number(caOp),
                  auth: { weight_threshold: 1, account_auths: [[who.id, 1]], key_auths: [], address_auths: [] },
                })]);
              } catch (e) { setErr((e as Error).message); }
              finally { setBusy(false); }
            })()}>{submitText}</button></div>
          </div>
        ) : null}
        {tab === 'risk' ? (
          <div className="stack">
            <TextField label={t('输入账户名确认', 'Type the account name to confirm')} value={confirmName} onChange={setConfirmName} testid="perm-confirm-name" />
            <div className="actions">
              <button type="button" className="danger" data-testid="perm-destroy" disabled={!s.canSign || busy} onClick={() => void submitHolder('destroy')}>{t('销毁账户', 'Destroy account')}</button>
              <button type="button" className="danger" data-testid="perm-abandon" disabled={!s.canSign || busy} onClick={() => void submitHolder('abandon')}>{t('放弃账户', 'Abandon account')}</button>
            </div>
            <TextField label={t('转移给账户', 'Transfer to account')} value={transferTo} onChange={setTransferTo} testid="perm-transfer-to" />
            <div className="actions"><button type="button" className="danger" data-testid="perm-transfer" disabled={!s.canSign || busy} onClick={() => void submitHolder('transfer')}>{t('转移账户权限', 'Transfer authority')}</button></div>
            <h3>{t('更新助记词或私钥', 'Update phrase or private key')}</h3>
            <p className="warn">{t('助记词、账户密码和私钥只在扩展里输入。网页不会读取或保存它们。打开后可选择助记词 / 脑密钥、账户密码 / 12 词，或私钥 WIF，新密钥会存进钱包。', 'Enter the phrase, account password, or private key only in the extension. This page never reads or stores them. The wallet flow supports a mnemonic or brain key, an account password or 12-word phrase, and a WIF key, and saves the new keys in the wallet.')}</p>
            <div className="actions"><button type="button" className="danger" data-testid="perm-rekey" disabled={!s.canSign || busy} onClick={() => void openRekey()}>{t('在钱包中更新密钥', 'Update keys in the wallet')}</button></div>
          </div>
        ) : null}
        {err ? <div className="banner bad">{err}</div> : null}
      </section>
    </div>
  );
}
