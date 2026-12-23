import React, { useEffect, useState } from 'react';
import { cloneAuthority, validateAuthority, type Authority } from '../../../../src/lib/authority';
import { buildHolderAccountUpdate, buildRekeyAccountUpdate, holderForKind, NULL_ACCOUNT_ID, TEMP_ACCOUNT_ID } from '../../../../src/lib/account-control';
import type { AccountOptions } from '../../../../src/lib/voting';
import { loadAccountObject, lookupAccount } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { CapsuleTabs, TextField } from '../components/ui';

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

function AuthEditor({ label, value, onChange }: { label: string; value: Authority; onChange: (a: Authority) => void }) {
  const t = useT();
  const [kind, setKind] = useState<'key' | 'account'>('key');
  const [who, setWho] = useState('');
  const [weight, setWeight] = useState('1');
  return (
    <div className="stack">
      <h3>{label}</h3>
      <TextField label={t('阈值', 'Threshold')} value={String(value.weight_threshold)} onChange={(v) => onChange({ ...value, weight_threshold: Number(v) || 0 })} />
      {value.key_auths.map(([k, w]) => <div key={k} className="auth-item"><span>{k} · {w}</span><button type="button" className="ghost" onClick={() => onChange({ ...value, key_auths: value.key_auths.filter(([x]) => x !== k) })}>{t('移除', 'Remove')}</button></div>)}
      {value.account_auths.map(([k, w]) => <div key={k} className="auth-item"><span>{k} · {w}</span><button type="button" className="ghost" onClick={() => onChange({ ...value, account_auths: value.account_auths.filter(([x]) => x !== k) })}>{t('移除', 'Remove')}</button></div>)}
      <CapsuleTabs value={kind} onChange={setKind} items={[['key', t('公钥', 'Public key')], ['account', t('账户', 'Account')]]} />
      <TextField label={kind === 'key' ? t('公钥', 'Public key') : t('账户名或 1.2.x', 'Name or 1.2.x')} value={who} onChange={setWho} />
      <TextField label={t('权重', 'Weight')} value={weight} onChange={setWeight} />
      <div className="actions"><button type="button" className="ghost" onClick={() => {
        const w = Number(weight) || 1;
        if (kind === 'key') onChange({ ...value, key_auths: [...value.key_auths, [who.trim(), w]] });
        else void lookupAccount(who).then((a) => { if (a) onChange({ ...value, account_auths: [...value.account_auths, [a.id, w]] }); });
        setWho('');
      }}>{t('添加', 'Add')}</button></div>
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
  const [ownerPub, setOwnerPub] = useState('');
  const [activePub, setActivePub] = useState('');
  const [memoPub, setMemoPub] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  const submitRekey = async () => {
    if (!s.viewed || !acc) return;
    setBusy(true); setErr(null);
    try {
      if (confirmName.trim() !== s.viewed.name) throw new Error(t('请输入当前账户名以确认', 'Type the current account name to confirm'));
      const data = buildRekeyAccountUpdate({
        accountId: s.viewed.id, ownerPub: ownerPub.trim(), activePub: activePub.trim(), memoPub: memoPub.trim(), currentOptions: optionsOf(acc),
      });
      await s.sign([['account_update', data]]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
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
        {tab === 'memo' ? <TextField label={t('备注公钥', 'Memo public key')} value={memo} onChange={setMemo} testid="perm-memo-key" /> : null}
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
            <p className="warn">{t('请只填写新的公钥。新的助记词或私钥请在钱包外自行保管，本页不会读取它们。提交后需要用新密钥重新导入钱包。', 'Enter only the new public keys. Keep the new phrase or private key yourself; this page never reads them. After the change, import the new keys into the wallet.')}</p>
            <TextField label={t('新 owner 公钥', 'New owner public key')} value={ownerPub} onChange={setOwnerPub} testid="rekey-owner" />
            <TextField label={t('新 active 公钥', 'New active public key')} value={activePub} onChange={setActivePub} testid="rekey-active" />
            <TextField label={t('新备注公钥', 'New memo public key')} value={memoPub} onChange={setMemoPub} testid="rekey-memo" />
            <div className="actions"><button type="button" className="danger" data-testid="perm-rekey" disabled={!s.canSign || busy} onClick={() => void submitRekey()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
          </div>
        ) : null}
        {err ? <div className="banner bad">{err}</div> : null}
      </section>
    </div>
  );
}
