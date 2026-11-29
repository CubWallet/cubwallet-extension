import React, { useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT } from './prefs';
import { Tabs } from './kit';
import { NETWORKS, NetworkId } from '../lib/networks';
import type { AccountMeta } from '../lib/messages';

export type ImportMode = 'password' | 'wif' | 'watch';

/** Import an existing on-chain account (name + password / backup phrase, WIF, or watch-only). */
export function ImportAccountForm({ network, onImported, allowWatch = true, compact }: { network: NetworkId; onImported: (names: string[]) => void; allowWatch?: boolean; compact?: boolean }) {
  const t = useT();
  const [mode, setMode] = useState<ImportMode>('password');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const { busy, error, run } = useAsync();
  const items: [ImportMode, string][] = [['password', t('账户名 + 密码', 'Name + password')], ['wif', t('私钥 WIF', 'Private key')]];
  if (allowWatch) items.push(['watch', t('观察账户', 'Watch-only')]);
  const submit = () => run(async () => {
    let r: AccountMeta | AccountMeta[];
    if (mode === 'password') {
      // a 12-word backup phrase is normalised (lower case, single spaces); other passwords are used verbatim
      const words = secret.trim().split(/\s+/);
      const pw = words.length === 12 && words.every((w) => /^[a-zA-Z]+$/.test(w)) ? words.map((w) => w.toLowerCase()).join(' ') : secret;
      r = await send({ type: 'importAccountPassword', name, password: pw });
    } else if (mode === 'wif') r = await send({ type: 'importWif', wif: secret });
    else r = await send({ type: 'addWatchOnly', name });
    setSecret('');
    onImported((Array.isArray(r) ? r : [r]).map((a) => a.name));
  });
  return (
    <form className="import-form" data-testid="import-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Tabs value={mode} onChange={(m) => { setMode(m); setSecret(''); }} items={items} testid="import-tabs" />
      {!compact ? <p className="muted small">{t(`网络:${NETWORKS[network].label}。导入时与链上权限比对,只保存匹配的私钥;私钥加密保存在本机。`, `Network: ${network}. Keys are checked against the on-chain authorities; only matching keys are stored, encrypted on this device.`)}</p> : null}
      {mode !== 'wif' && (
        <label className="field">
          <span className="field-label">{t('账户名', 'Account name')}</span>
          <input data-testid="imp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('例如 committee-account', 'e.g. committee-account')} autoComplete="off" spellCheck={false} />
        </label>
      )}
      {mode === 'password' && (
        <label className="field">
          <span className="field-label">{t('账户密码或 12 词备份短语', 'Account password or 12-word backup phrase')}</span>
          <input type="password" data-testid="imp-secret" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
          <span className="hint">{t('参考钱包「账户名 + 密码」登录规则派生 owner / active / memo。', 'Reference-wallet "account + password" key derivation (owner / active / memo).')}</span>
        </label>
      )}
      {mode === 'wif' && (
        <label className="field">
          <span className="field-label">{t('WIF 私钥', 'WIF private key')}</span>
          <input type="password" data-testid="imp-secret" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="5K…" autoComplete="off" />
          <span className="hint">{t('通过链上 get_key_references 查找对应账户。', 'Accounts are found on chain via get_key_references.')}</span>
        </label>
      )}
      {mode === 'watch' && <p className="muted small">{t('观察账户只保存账户名,可查看余额和历史,不能签名。', 'Watch-only accounts can view balances and history but cannot sign.')}</p>}
      <ErrorBox error={error} />
      <button className="primary big" type="submit" data-testid="imp-submit" disabled={busy || (mode !== 'wif' && !name) || (mode !== 'watch' && !secret)}>
        {busy ? t('正在链上校验…', 'Checking on chain…') : mode === 'watch' ? t('添加观察账户', 'Add watch-only account') : t('导入', 'Import')}
      </button>
    </form>
  );
}
