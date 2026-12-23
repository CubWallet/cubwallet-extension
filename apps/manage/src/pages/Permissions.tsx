import React, { useEffect, useState } from 'react';
import { cloneAuthority, validateAuthority, type Authority } from '../../../../src/lib/authority';
import { buildHolderAccountUpdate, holderForKind, NULL_ACCOUNT_ID, TEMP_ACCOUNT_ID } from '../../../../src/lib/account-control';
import { parsePublicKey } from '../../../../src/lib/keys';
import type { AccountOptions } from '../../../../src/lib/voting';
import { accountsById, loadAccountObject, lookupAccount, type AccountRef } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { AccountAvatar, CapsuleTabs, TextField } from '../components/ui';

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

function AuthEditor({ label, value, onChange }: { label: string; value: Authority; onChange: (a: Authority) => void }) {
  const t = useT();
  const s = useSession();
  const [kind, setKind] = useState<'key' | 'account'>('key');
  const [who, setWho] = useState('');
  const [weight, setWeight] = useState('1');
  const [addErr, setAddErr] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, AccountRef>>({});
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    const ids = value.account_auths.map(([id]) => id);
    if (!ids.length) { setNames({}); return; }
    void accountsById(ids).then(setNames).catch(() => setNames({}));
  }, [value.account_auths.map(([id]) => id).join(',')]);

  const copy = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      setCopied(key);
      setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1200);
    } catch { setAddErr(t('复制失败', 'Copy failed')); }
  };

  const add = async () => {
    setAddErr(null);
    const w = Number(weight);
    if (!Number.isInteger(w) || w < 1) { setAddErr(t('权重必须是大于 0 的整数', 'Weight must be a positive integer')); return; }
    if (kind === 'key') {
      const key = who.trim();
      try {
        const parsed = parsePublicKey(key);
        const prefix = s.network === 'testnet' ? 'TEST' : 'BTS';
        if (parsed.prefix !== prefix) throw new Error('prefix');
      } catch {
        setAddErr(t('公钥无效', 'Invalid public key'));
        return;
      }
      if (value.key_auths.some(([k]) => k === key)) { setAddErr(t('这个公钥已经在成员里', 'This public key is already a member')); return; }
      onChange({ ...value, key_auths: [...value.key_auths, [key, w]] });
      setWho('');
      return;
    }
    const acc = await lookupAccount(who).catch(() => null);
    if (!acc) { setAddErr(t('找不到账户', 'Account not found')); return; }
    if (value.account_auths.some(([id]) => id === acc.id)) { setAddErr(t('这个账户已经在成员里', 'This account is already a member')); return; }
    onChange({ ...value, account_auths: [...value.account_auths, [acc.id, w]] });
    setWho('');
  };

  return (
    <div className="stack">
      <h3>{label}</h3>
      <TextField label={t('阈值', 'Threshold')} value={String(value.weight_threshold)} onChange={(v) => onChange({ ...value, weight_threshold: Number(v) || 0 })} />
      {value.key_auths.map(([k, w]) => (
        <div key={k} className="auth-item">
          <div className="auth-who">
            <div>
              <div className="row-title" title={k}>{shortKey(k)}</div>
              <div className="auth-meta">
                <span className="weight-pill">{t('权重', 'Weight')} {w}</span>
                <button type="button" className="copy-btn" onClick={() => void copy(k)}>{copied === k ? t('已复制', 'Copied') : t('复制公钥', 'Copy key')}</button>
              </div>
            </div>
          </div>
          <button type="button" className="ghost" onClick={() => onChange({ ...value, key_auths: value.key_auths.filter(([x]) => x !== k) })}>{t('移除', 'Remove')}</button>
        </div>
      ))}
      {value.account_auths.map(([k, w]) => {
        const acc = names[k];
        return (
          <div key={k} className="auth-item">
            <div className="auth-who">
              <AccountAvatar name={acc?.name ?? k} size={36} />
              <div>
                <div className="row-title">{acc?.name ?? t('正在读取账户…', 'Loading account…')}</div>
                <div className="row-sub">{k}</div>
                <span className="weight-pill">{t('权重', 'Weight')} {w}</span>
              </div>
            </div>
            <button type="button" className="ghost" onClick={() => onChange({ ...value, account_auths: value.account_auths.filter(([x]) => x !== k) })}>{t('移除', 'Remove')}</button>
          </div>
        );
      })}
      <CapsuleTabs value={kind} onChange={setKind} items={[['key', t('公钥', 'Public key')], ['account', t('账户', 'Account')]]} />
      <TextField label={kind === 'key' ? t('公钥', 'Public key') : t('账户名或 1.2.x', 'Name or 1.2.x')} value={who} onChange={setWho} />
      <TextField label={t('权重', 'Weight')} value={weight} onChange={setWeight} />
      {addErr ? <div className="banner bad">{addErr}</div> : null}
      <div className="actions"><button type="button" className="ghost" onClick={() => void add()}>{t('添加', 'Add')}</button></div>
    </div>
  );
}

export function PermissionsPage() {
  const t = useT();
  const s = useSession();
  const [tab, setTab] = useState<'active' | 'owner' | 'memo' | 'risk'>('active');
  const [acc, setAcc] = useState<Record<string, unknown> | null>(null);
  const [owner, setOwner] = useState<Authority | null>(null);
  const [active, setActive] = useState<Authority | null>(null);
  const [memo, setMemo] = useState('');
  const [transferTo, setTransferTo] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedMemo, setCopiedMemo] = useState(false);

  useEffect(() => {
    if (!s.viewed) return;
    void loadAccountObject(s.viewed.id).then((a) => {
      setAcc(a);
      setOwner(cloneAuthority(a.owner as Authority));
      setActive(cloneAuthority(a.active as Authority));
      setMemo(String((a.options as { memo_key?: string } | undefined)?.memo_key ?? ''));
    }).catch((e) => setErr((e as Error).message));
  }, [s.viewed?.id, s.refreshKey]);

  const submitAuth = async () => {
    if (!s.viewed || !acc || !owner || !active) return;
    setBusy(true); setErr(null);
    try {
      validateAuthority(owner, { prefix: s.network === 'testnet' ? 'TEST' : 'BTS', label: 'owner', selfId: s.viewed.id });
      validateAuthority(active, { prefix: s.network === 'testnet' ? 'TEST' : 'BTS', label: 'active', selfId: s.viewed.id });
      const opts = optionsOf(acc);
      await s.sign([['account_update', {
        fee: FEE, account: s.viewed.id, owner, active,
        new_options: { ...opts, memo_key: memo.trim() },
        extensions: [],
      }]]);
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
        <CapsuleTabs value={tab} onChange={setTab} items={[['active', 'Active'], ['owner', 'Owner'], ['memo', t('备注密钥', 'Memo key')], ['risk', t('高风险操作', 'High-risk actions')]]} />
      </section>
      <section className="card">
        {tab === 'active' && active ? <AuthEditor label="Active" value={active} onChange={setActive} /> : null}
        {tab === 'owner' && owner ? <AuthEditor label="Owner" value={owner} onChange={setOwner} /> : null}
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
        {tab !== 'risk' ? <div className="actions"><button type="button" className="primary" data-testid="perm-submit" disabled={!s.canSign || busy || !owner || !active} onClick={() => void submitAuth()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div> : null}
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
