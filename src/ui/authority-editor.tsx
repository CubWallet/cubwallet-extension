import React, { useState } from 'react';
import { send } from './common';
import { useT } from './prefs';
import { HelpTip, Icon, shortId } from './kit';
import { gloss } from '../lib/glossary';
import { shownError } from '../lib/amount';
import { totalWeight, type Authority } from '../lib/authority';

/** Editable owner/active authority: threshold, keys and accounts with weights. */
export function AuthorityEditor({
  role, value, onChange, names, onName, walletPubs, maxMembership, onGenerate, generating, testid,
}: {
  role: 'owner' | 'active';
  value: Authority;
  onChange: (a: Authority) => void;
  names: Record<string, string>;
  onName: (id: string, name: string) => void;
  walletPubs: Set<string>;
  maxMembership: number;
  /** generate a new key pair in the wallet and return its public key */
  onGenerate?: () => void;
  generating?: boolean;
  testid?: string;
}) {
  const t = useT();
  const [addKind, setAddKind] = useState<'key' | 'account'>('key');
  const [addVal, setAddVal] = useState('');
  const [addWeight, setAddWeight] = useState('1');
  const [err, setErr] = useState<string | null>(null);
  const total = totalWeight(value);
  const members = value.key_auths.length + value.account_auths.length;
  const ok = total >= value.weight_threshold && value.weight_threshold >= 1 && members > 0;
  const mineWeight = value.key_auths.filter(([k]) => walletPubs.has(k)).reduce((s, [, w]) => s + Number(w), 0);
  const setW = (kind: 'key_auths' | 'account_auths', k: string, w: number) => onChange({ ...value, [kind]: value[kind].map(([x, y]) => (x === k ? [x, w] : [x, y])) });
  const remove = (kind: 'key_auths' | 'account_auths', k: string) => onChange({ ...value, [kind]: value[kind].filter(([x]) => x !== k) });
  const num = (s: string) => Math.max(0, Math.floor(Number(s) || 0));
  const add = async () => {
    setErr(null);
    const v = addVal.trim();
    const w = num(addWeight) || 1;
    if (!v) return;
    try {
      if (members >= maxMembership) throw new Error(t(`成员数已达链上上限 ${maxMembership}`, `Member limit ${maxMembership} reached`));
      if (addKind === 'key') {
        if (!/^[A-Z]{2,8}[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(v)) throw new Error(t('公钥格式无效', 'Invalid public key'));
        if (value.key_auths.some(([k]) => k === v)) throw new Error(t('该公钥已存在', 'Key already present'));
        onChange({ ...value, key_auths: [...value.key_auths, [v, w]] });
      } else {
        const acc = await send<{ name: string; id: string } | null>({ type: 'resolveAccount', name: v.toLowerCase() });
        if (!acc) throw new Error(t('找不到该账户', 'Account not found'));
        if (value.account_auths.some(([k]) => k === acc.id)) throw new Error(t('该账户已存在', 'Account already present'));
        onName(acc.id, acc.name);
        onChange({ ...value, account_auths: [...value.account_auths, [acc.id, w]] });
      }
      setAddVal('');
      setAddWeight('1');
    } catch (e) {
      setErr(shownError(e, t));
    }
  };
  return (
    <div className="auth-editor" data-testid={testid ?? `auth-${role}`}>
      <div className="auth-head">
        <span className="field-label page-title-row">{t('阈值', 'Threshold')}<HelpTip text={gloss(t, 'threshold')} /></span>
        <input className="auth-num" data-testid={`auth-${role}-threshold`} inputMode="numeric" value={String(value.weight_threshold)} onChange={(e) => onChange({ ...value, weight_threshold: num(e.target.value) })} />
        <span className={`auth-sum ${ok ? '' : 'bad-text'} page-title-row`} data-testid={`auth-${role}-sum`}>{t('权重合计', 'Total')} {total}{mineWeight ? ` · ${t('本钱包', 'wallet')} ${mineWeight}` : ''}<HelpTip text={gloss(t, 'weight')} /></span>
      </div>
      <ul className="auth-list">
        {value.key_auths.map(([k, w]) => (
          <li key={k} data-testid={`auth-${role}-key`}>
            <span className="auth-ico"><Icon name="key" size={15} /></span>
            <span className="grow left mono auth-id" title={k}>{shortId(k, 10, 6)}{walletPubs.has(k) ? <span className="tag ok-tag">{t('本钱包', 'This wallet')}</span> : null}</span>
            <input className="auth-num" aria-label="weight" inputMode="numeric" value={String(w)} onChange={(e) => setW('key_auths', k, num(e.target.value))} />
            <button type="button" className="icon-btn" aria-label={t('移除', 'Remove')} data-testid={`auth-${role}-remove`} onClick={() => remove('key_auths', k)}><Icon name="close" size={14} /></button>
          </li>
        ))}
        {value.account_auths.map(([id, w]) => (
          <li key={id} data-testid={`auth-${role}-account`}>
            <span className="auth-ico"><Icon name="contacts" size={15} /></span>
            <span className="grow left auth-id"><b>{names[id] ?? t('账户', 'Account')}</b></span>
            <input className="auth-num" aria-label="weight" inputMode="numeric" value={String(w)} onChange={(e) => setW('account_auths', id, num(e.target.value))} />
            <button type="button" className="icon-btn" aria-label={t('移除', 'Remove')} onClick={() => remove('account_auths', id)}><Icon name="close" size={14} /></button>
          </li>
        ))}
        {members === 0 ? <li className="muted small">{t('没有成员,权限将无法满足', 'No members: the authority cannot be satisfied')}</li> : null}
      </ul>
      {!ok && members > 0 ? <div className="error small" data-testid={`auth-${role}-unsat`}>{t(`权重合计 ${total} 小于阈值 ${value.weight_threshold},该权限将永远无法满足`, `Total weight ${total} is below threshold ${value.weight_threshold}; it can never be satisfied`)}</div> : null}
      <div className="auth-add">
        <select value={addKind} onChange={(e) => setAddKind(e.target.value as 'key' | 'account')} data-testid={`auth-${role}-add-kind`}>
          <option value="key">{t('公钥', 'Key')}</option>
          <option value="account">{t('账户', 'Account')}</option>
        </select>
        <input className="grow" data-testid={`auth-${role}-add-value`} placeholder={addKind === 'key' ? 'BTS…' : t('账户名', 'account name')} value={addVal} onChange={(e) => setAddVal(e.target.value)} spellCheck={false} />
        <input className="auth-num" aria-label="weight" inputMode="numeric" value={addWeight} onChange={(e) => setAddWeight(e.target.value)} />
        <button type="button" className="small-btn" data-testid={`auth-${role}-add`} onClick={() => void add()}>{t('添加', 'Add')}</button>
      </div>
      {onGenerate ? (
        <button type="button" className="small-btn auth-gen" data-testid={`auth-${role}-generate`} disabled={generating} onClick={onGenerate}>
          {generating ? t('生成中…', 'Generating…') : t('在钱包中生成新密钥并加入', 'Generate a new key in the wallet and add it')}
        </button>
      ) : null}
      {err ? <div className="error small">{err}</div> : null}
    </div>
  );
}
