import React, { useEffect, useMemo, useState } from 'react';
import type { Authority } from '../../../../src/lib/authority';
import { accountsById, lookupAccount, type AccountRef } from '../lib/data';
import { useT } from '../lib/i18n';
import { classifyAuthInput, parseThreshold, parseWeight } from '../lib/permissions';
import { useSession } from '../lib/session';
import { HelpTip, Icon } from './ui';
import { gloss } from '../../../../src/lib/glossary';

type MemberKind = 'key' | 'account' | 'address';

export function AuthEditor({
  label, description, value, onChange, testid,
}: {
  label: string;
  description?: string;
  value: Authority;
  onChange: (a: Authority) => void;
  testid?: string;
}) {
  const t = useT();
  const s = useSession();
  const prefix = s.network === 'testnet' ? 'TEST' : 'BTS';
  const [who, setWho] = useState('');
  const [weight, setWeight] = useState('1');
  const [threshold, setThreshold] = useState(String(value.weight_threshold));
  const [addErr, setAddErr] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, AccountRef>>({});
  const [accountHit, setAccountHit] = useState<AccountRef | null>(null);
  const [accountMiss, setAccountMiss] = useState(false);
  const classified = useMemo(() => classifyAuthInput(who, prefix), [who, prefix]);
  const weightOk = parseWeight(weight) != null;

  useEffect(() => { setThreshold(String(value.weight_threshold)); }, [value.weight_threshold]);

  useEffect(() => {
    const ids = value.account_auths.map(([id]) => id);
    if (!ids.length) { setNames({}); return; }
    void accountsById(ids).then(setNames).catch(() => setNames({}));
  }, [value.account_auths.map(([id]) => id).join(',')]);

  useEffect(() => {
    setAccountHit(null);
    setAccountMiss(false);
    if (classified.kind !== 'account') return;
    let alive = true;
    const timer = setTimeout(() => {
      void lookupAccount(classified.value).then((acc) => {
        if (!alive) return;
        setAccountHit(acc);
        setAccountMiss(!acc);
      }).catch(() => { if (alive) { setAccountHit(null); setAccountMiss(true); } });
    }, 280);
    return () => { alive = false; clearTimeout(timer); };
  }, [classified.kind, classified.value]);

  const addReady = weightOk && (
    classified.kind === 'key'
    || (classified.kind === 'account' && !!accountHit)
  );

  const statusText = classified.kind === 'empty' ? ''
    : classified.kind === 'key' ? t('有效公钥', 'Valid public key')
    : classified.kind === 'invalid-key' ? t('无效公钥', 'Invalid public key')
    : classified.kind === 'address' ? t('地址权限暂不支持添加', 'Address authorities cannot be added here')
    : accountHit ? t(`账户 ${accountHit.name}`, `Account ${accountHit.name}`)
    : accountMiss ? t('找不到账户', 'Account not found')
    : t('正在识别账户…', 'Looking up account…');

  const add = async () => {
    setAddErr(null);
    const w = parseWeight(weight);
    if (w == null) { setAddErr(t('权重必须是 1–65535 的整数', 'Weight must be an integer from 1 to 65535')); return; }
    if (classified.kind === 'key') {
      if (value.key_auths.some(([k]) => k === classified.value)) { setAddErr(t('这个公钥已经在成员里', 'This public key is already a member')); return; }
      onChange({ ...value, key_auths: [...value.key_auths, [classified.value, w]] });
      setWho('');
      return;
    }
    if (classified.kind === 'account') {
      const acc = accountHit ?? await lookupAccount(classified.value).catch(() => null);
      if (!acc) { setAddErr(t('找不到账户', 'Account not found')); return; }
      if (s.viewed && acc.id === s.viewed.id) { setAddErr(t('不能把账户自己加入自己的权限', 'An account cannot be a member of its own authority')); return; }
      if (value.account_auths.some(([id]) => id === acc.id)) { setAddErr(t('这个账户已经在成员里', 'This account is already a member')); return; }
      onChange({ ...value, account_auths: [...value.account_auths, [acc.id, w]] });
      setWho('');
      return;
    }
    setAddErr(t('请输入合法公钥或链上账户名', 'Enter a valid public key or on-chain account name'));
  };

  const setMemberWeight = (kind: MemberKind, id: string, next: string) => {
    const w = parseWeight(next);
    if (w == null) return;
    if (kind === 'key') onChange({ ...value, key_auths: value.key_auths.map(([k, cur]) => k === id ? [k, w] : [k, cur]) });
    if (kind === 'account') onChange({ ...value, account_auths: value.account_auths.map(([k, cur]) => k === id ? [k, w] : [k, cur]) });
    if (kind === 'address') onChange({ ...value, address_auths: value.address_auths.map(([k, cur]) => k === id ? [k, w] : [k, cur]) });
  };

  const rows: Array<{ kind: MemberKind; id: string; label: string; sub?: string; weight: number }> = [
    ...value.key_auths.map(([k, w]) => ({ kind: 'key' as const, id: k, label: k, weight: w })),
    ...value.account_auths.map(([k, w]) => ({ kind: 'account' as const, id: k, label: names[k]?.name ?? t('正在读取账户…', 'Loading account…'), sub: k, weight: w })),
    ...value.address_auths.map(([k, w]) => ({ kind: 'address' as const, id: k, label: k, weight: w })),
  ];

  return (
    <div className="stack" data-testid={testid ?? 'auth-editor'}>
      <h3>{label}</h3>
      {description ? <p className="muted">{description}</p> : null}
      <label className="perm-threshold">
        <span className="page-title-row">{t('阈值', 'Threshold')}<HelpTip text={gloss(t, 'threshold')} /></span>
        <input
          data-testid="perm-threshold"
          inputMode="numeric"
          value={threshold}
          onChange={(e) => {
            const next = e.target.value.trim();
            setThreshold(next);
            const n = parseThreshold(next);
            if (n != null) onChange({ ...value, weight_threshold: n });
          }}
        />
      </label>
      <p className="small muted">{t('输入账户名或公钥，并设置权重。', 'Enter an account name or public key, then set the weight.')}</p>
      <div className="perm-add-row">
        <label className="perm-add-who">
          <span className={`perm-kind-icon ${classified.kind === 'key' || classified.kind === 'invalid-key' ? 'key' : classified.kind === 'account' ? 'account' : ''}`}>
            <Icon name={classified.kind === 'account' ? 'user' : 'key'} size={18} />
          </span>
          <input
            data-testid="perm-add-who"
            value={who}
            onChange={(e) => setWho(e.target.value)}
            placeholder={t('账户名或公钥', 'Account name or key')}
            spellCheck={false}
          />
          {statusText ? <span className={`perm-input-status ${classified.kind === 'invalid-key' || accountMiss ? 'bad' : classified.kind === 'key' || accountHit ? 'ok' : ''}`} data-testid="perm-add-status">{statusText}</span> : null}
        </label>
        <label className="perm-add-weight">
          <span className="sr-only">{t('权重', 'Weight')}</span>
          <input data-testid="perm-add-weight" inputMode="numeric" value={weight} onChange={(e) => setWeight(e.target.value.trim())} placeholder={t('权重', 'Weight')} />
        </label>
        <button type="button" className="primary" data-testid="perm-add" disabled={!addReady} onClick={() => void add()}>{t('添加', 'Add')}</button>
      </div>
      {addErr ? <div className="banner bad">{addErr}</div> : null}
      <div className="perm-table-wrap">
        <table className="perm-table" data-testid="perm-member-table">
          <thead>
            <tr>
              <th className="perm-col-icon" />
              <th>{t('账户 / 公钥 / 地址', 'Account / key / address')}</th>
              <th className="page-title-row">{t('权重', 'Weight')}<HelpTip text={gloss(t, 'weight')} /></th>
              <th>{t('操作', 'Action')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={4} className="muted">{t('还没有成员。', 'No members yet.')}</td></tr>
            ) : rows.map((row) => (
              <tr key={`${row.kind}:${row.id}`} data-testid="perm-member-row">
                <td className="perm-col-icon"><Icon name={row.kind === 'account' ? 'user' : 'key'} size={18} /></td>
                <td>
                  <div className="perm-full-key">{row.label}</div>
                  {row.sub ? <div className="row-sub perm-full-key">{row.sub}</div> : null}
                </td>
                <td>
                  <input
                    className="perm-weight-input"
                    data-testid="perm-member-weight"
                    inputMode="numeric"
                    defaultValue={String(row.weight)}
                    key={`${row.id}:${row.weight}`}
                    onBlur={(e) => setMemberWeight(row.kind, row.id, e.target.value.trim())}
                  />
                </td>
                <td>
                  <button type="button" className="ghost" data-testid="perm-member-remove" onClick={() => {
                    if (row.kind === 'key') onChange({ ...value, key_auths: value.key_auths.filter(([x]) => x !== row.id) });
                    if (row.kind === 'account') onChange({ ...value, account_auths: value.account_auths.filter(([x]) => x !== row.id) });
                    if (row.kind === 'address') onChange({ ...value, address_auths: value.address_auths.filter(([x]) => x !== row.id) });
                  }}>{t('移除', 'Remove')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
