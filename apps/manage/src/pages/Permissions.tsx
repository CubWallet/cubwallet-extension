import React, { useEffect, useMemo, useState } from 'react';
import { cloneAuthority, sameAuthority, validateAuthority, type Authority } from '../../../../src/lib/authority';
import { buildHolderAccountUpdate, holderForKind, NULL_ACCOUNT_ID, TEMP_ACCOUNT_ID } from '../../../../src/lib/account-control';
import { isLifetimeMember } from '../../../../src/lib/defi-ops';
import type { AccountOptions } from '../../../../src/lib/voting';
import { accountsById, loadAccountObject, lookupAccount } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { AuthEditor } from '../components/auth';
import { CapsuleTabs, DateTimeField, SubmitHint, TextField, useSubmitText } from '../components/ui';
import { loadCustomAuthorities, type CustomAuthView } from '../lib/account-lists';
import { buildAccountWhitelist, buildCustomAuthorityCreate, buildCustomAuthorityDelete, buildCustomAuthorityUpdate, firstAuthAccount, WHITELIST_LISTING } from '../lib/ops-build';
import { chainTimeToLocalInput, localInputToChainTime, nowLocalInput, plusDaysLocalInput } from '../lib/local-time';
import { ALL_OPS } from '../../../../src/lib/ops';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';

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

function shortKey(key: string): string {
  return key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-6)}` : key;
}

export function PermissionsPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const initialTab = s.route.mode === 'ltm' ? 'ltm' : s.route.mode === 'custom' ? 'custom' : s.route.mode === 'whitelist' ? 'whitelist' : 'active';
  const [tab, setTab] = useState<'active' | 'owner' | 'memo' | 'ltm' | 'risk' | 'custom' | 'whitelist'>(initialTab);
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
  const [lifetime, setLifetime] = useState<boolean | null>(null);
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
  const [copiedMemo, setCopiedMemo] = useState(false);
  const [loadedOwner, setLoadedOwner] = useState<Authority | null>(null);
  const [loadedActive, setLoadedActive] = useState<Authority | null>(null);
  const [loadedMemo, setLoadedMemo] = useState('');

  useEffect(() => {
    if (!s.viewed) return;
    void loadAccountObject(s.viewed.id).then((a) => {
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
      setLifetime(isLifetimeMember({ id: String(a.id), lifetime_referrer: String(a.lifetime_referrer ?? ''), membership_expiration_date: String(a.membership_expiration_date ?? '') }));
    }).catch((e) => setErr((e as Error).message));
  }, [s.viewed?.id, s.refreshKey]);
  useEffect(() => {
    if (s.route.mode === 'ltm') setTab('ltm');
    if (s.route.mode === 'custom') setTab('custom');
    if (s.route.mode === 'whitelist') setTab('whitelist');
  }, [s.route.mode]);
  useEffect(() => {
    if (!s.viewed) { setCustoms([]); return; }
    void loadCustomAuthorities(s.viewed.id).then((r) => { setCustoms(r.rows); setCustomNote(r.note ?? null); }).catch(() => setCustoms([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);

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

  const submitAuth = async () => {
    if (!s.viewed || !acc || !owner || !active) return;
    setBusy(true); setErr(null);
    try {
      const prefix = s.network === 'testnet' ? 'TEST' : 'BTS';
      const body: Record<string, unknown> = { fee: FEE, account: s.viewed.id, extensions: [] };
      if (tab === 'owner') {
        if (!loadedOwner || sameAuthority(owner, loadedOwner)) throw new Error(t('所有者权限没有改动', 'Owner authority is unchanged'));
        validateAuthority(owner, { prefix, label: 'owner', selfId: s.viewed.id });
        body.owner = owner;
      } else if (tab === 'active') {
        if (!loadedActive || sameAuthority(active, loadedActive)) throw new Error(t('活跃权限没有改动', 'Active authority is unchanged'));
        validateAuthority(active, { prefix, label: 'active', selfId: s.viewed.id });
        body.active = active;
      } else if (tab === 'memo') {
        if (memo.trim() === loadedMemo.trim()) throw new Error(t('备注密钥没有改动', 'Memo key is unchanged'));
        body.new_options = { ...optionsOf(acc), memo_key: memo.trim() };
      } else {
        throw new Error(t('请在当前页签提交本页改动', 'Submit changes from the current tab'));
      }
      await s.sign([['account_update', body]]);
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
            <p className="muted">{t('修改 owner 或高风险操作时，扩展会要求再次输入钱包密码。本页不收集助记词或私钥。', 'Changing owner or other high-risk actions makes the extension ask for the wallet password again. This page never asks for a phrase or private key.')}</p>
          </div>
        </div>
        <CapsuleTabs value={tab} onChange={setTab} items={[['active', t('活跃权限', 'Active')], ['owner', t('所有者权限', 'Owner')], ['memo', t('备注密钥', 'Memo key')], ['whitelist', t('账户白名单', 'Account whitelist')], ['custom', t('自定义权限', 'Custom authority')], ['ltm', t('终身会员', 'Lifetime member')], ['risk', t('高风险操作', 'High-risk actions')]]} testid="perm-tabs" />
      </section>
      <section className="card">
        {tab === 'active' && active ? <AuthEditor label={t('活跃权限', 'Active')} value={active} onChange={setActive} /> : null}
        {tab === 'owner' && owner ? <AuthEditor label={t('所有者权限', 'Owner')} value={owner} onChange={setOwner} /> : null}
        {tab === 'memo' ? (
          <div className="stack">
            <TextField label={t('备注公钥', 'Memo public key')} value={memo} onChange={setMemo} testid="perm-memo-key" />
            {memo ? (
              <div className="auth-item">
                <span title={memo}>{shortKey(memo)}</span>
                <button type="button" className="copy-btn" onClick={() => { void navigator.clipboard.writeText(memo).then(() => { setCopiedMemo(true); setTimeout(() => setCopiedMemo(false), 1200); }); }}>{copiedMemo ? t('已复制', 'Copied') : t('复制公钥', 'Copy key')}</button>
              </div>
            ) : null}
          </div>
        ) : null}
        {tab === 'active' || tab === 'owner' || tab === 'memo' ? (
          <>
            <p className="small muted" data-testid="perm-tab-hint">{t('本次只提交当前页签的改动。切换到其他页签后再提交，不会带上这边未确认的修改。', 'Only changes on this tab are submitted. Switching tabs and submitting will not include unconfirmed edits from another tab.')}</p>
            <div className="actions"><button type="button" className="primary" data-testid="perm-submit" disabled={!s.canSign || busy || !owner || !active} onClick={() => void submitAuth()}>{submitText}</button></div>
            <SubmitHint hint={!s.canSign ? s.signHint : null} />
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
                      setBusy(true); setErr(null);
                      try { await s.sign([buildCustomAuthorityUpdate({ account: s.viewed.id, authorityId: c.id, enabled: !c.enabled })]); }
                      catch (e) { setErr((e as Error).message); }
                      finally { setBusy(false); }
                    })()}>{c.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}</button>
                    <button type="button" className="danger" disabled={!s.canSign || busy} onClick={() => void (async () => {
                      if (!s.viewed) return;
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
                      <TextField label={t('授权账户（账户名或 1.2.x）', 'Authorized account (name or 1.2.x)')} value={editWho} onChange={setEditWho} testid="custom-edit-who" />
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
        {tab === 'ltm' ? (
          <div className="stack" data-testid="perm-ltm">
            {lifetime ? <div className="banner ok" data-testid="ltm-already">{t('该账户已经是终身会员。', 'This account is already a lifetime member.')}</div> : (
              <>
                <p>{t('升级为终身会员需要支付一次性会费，之后不必再缴年费。会费金额会在钱包确认页显示。', 'Upgrading to a lifetime member requires a one-time fee and no annual fee afterwards. The fee is shown on the wallet confirmation page.')}</p>
                <div className="actions"><button type="button" className="primary" data-testid="ltm-continue" disabled={!s.canSign || busy || lifetime == null} onClick={() => void (async () => {
                  if (!s.viewed) return;
                  setBusy(true); setErr(null);
                  try {
                    await s.sign([['account_upgrade', { fee: FEE, account_to_upgrade: s.viewed.id, upgrade_to_lifetime_member: true, extensions: [] }]]);
                  } catch (e) { setErr((e as Error).message); }
                  finally { setBusy(false); }
                })()}>{submitText}</button></div>
              </>
            )}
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
