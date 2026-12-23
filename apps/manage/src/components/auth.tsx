import React, { useEffect, useState } from 'react';
import type { Authority } from '../../../../src/lib/authority';
import { parsePublicKey } from '../../../../src/lib/keys';
import { accountsById, lookupAccount, type AccountRef } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { AccountAvatar, CapsuleTabs, TextField } from './ui';

function shortKey(key: string): string {
  return key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-6)}` : key;
}

export function AuthEditor({ label, value, onChange }: { label: string; value: Authority; onChange: (a: Authority) => void }) {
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
