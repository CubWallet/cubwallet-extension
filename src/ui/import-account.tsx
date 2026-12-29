import React, { useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT } from './prefs';
import { HelpTip, Tabs } from './kit';
import { PasswordField } from './unlock-fields';
import { backupPhraseWordHint } from '../lib/import-phrase';
import { networkTitle, NetworkId } from '../lib/networks';
import type { AccountMeta, BrainKeyHit } from '../lib/messages';

export type ImportMode = 'password' | 'brain' | 'wif' | 'watch';

/** Import an existing on-chain account (name + password / backup phrase, mnemonic/brain key, WIF, or watch-only). */
export function ImportAccountForm({ network, onImported, allowWatch = true, compact, walletPassword: initialWalletPw, initialMode }: { network: NetworkId; onImported: (names: string[]) => void; allowWatch?: boolean; compact?: boolean; walletPassword?: string; initialMode?: ImportMode }) {
  const t = useT();
  const [mode, setMode] = useState<ImportMode>(initialMode && (allowWatch || initialMode !== 'watch') ? initialMode : 'password');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [hits, setHits] = useState<BrainKeyHit[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [walletPw, setWalletPw] = useState(initialWalletPw ?? '');
  const { busy, error, run, setError } = useAsync();
  const wordHint = mode === 'password' ? backupPhraseWordHint(secret) : null;
  const items: [ImportMode, string][] = [
    ['password', t('账户名 + 密码', 'Name + password')],
    ['brain', t('助记词 / 脑密钥', 'Mnemonic / brain key')],
    ['wif', t('私钥 WIF', 'Private key')],
  ];
  if (allowWatch) items.push(['watch', t('观察账户', 'Watch-only')]);
  const resetMode = (m: ImportMode) => { setMode(m); setSecret(''); setHits(null); setPicked(null); setError(null); };
  const roleLabel = (roles: BrainKeyHit['roles']) => roles.map((r) => r === 'owner' ? 'owner' : r === 'active' ? 'active' : t('备注', 'memo')).join(' / ');
  const submit = () => run(async () => {
    let r: AccountMeta | AccountMeta[];
    if (mode === 'password') {
      const words = secret.trim().split(/\s+/);
      const pw = words.length === 12 && words.every((w) => /^[a-zA-Z]+$/.test(w)) ? words.map((w) => w.toLowerCase()).join(' ') : secret;
      r = await send({ type: 'importAccountPassword', name, password: pw, walletPassword: walletPw || undefined });
    } else if (mode === 'brain') {
      if (hits && picked) {
        r = await send({ type: 'importBrainKey', phrase: secret, accountId: picked, walletPassword: walletPw || undefined });
      } else {
        const found = await send<BrainKeyHit[]>({ type: 'lookupBrainKey', phrase: secret });
        setHits(found);
        setPicked(found[0]?.id ?? null);
        if (found.length === 1) {
          r = await send({ type: 'importBrainKey', phrase: secret, accountId: found[0]!.id, walletPassword: walletPw || undefined });
        } else {
          return; // wait for the user to pick an account
        }
      }
    } else if (mode === 'wif') r = await send({ type: 'importWif', wif: secret, walletPassword: walletPw || undefined });
    else r = await send({ type: 'addWatchOnly', name });
    setSecret('');
    setHits(null);
    setPicked(null);
    onImported((Array.isArray(r) ? r : [r]).map((a) => a.name));
  });
  return (
    <form className="import-form" data-testid="import-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Tabs value={mode} onChange={resetMode} items={items} testid="import-tabs" />
      {!compact ? <p className="muted small page-title-row">{t(`网络:${networkTitle(network, 'zh')}`, `Network: ${networkTitle(network, 'en')}`)}<HelpTip text={t('导入时与链上权限比对,只保存匹配的私钥;私钥加密保存在本机。', 'Keys are checked against the on-chain authorities; only matching keys are stored, encrypted on this device.')} /></p> : null}
      {mode !== 'watch' ? (
        <label className="field">
          <span className="field-label">{t('钱包密码(保存 owner 私钥和备份短语时需要)', 'Wallet password (required to store the owner key and backup phrase)')}</span>
          <PasswordField testid="imp-wallet-pw" value={walletPw} onChange={setWalletPw} autoComplete="current-password" />
          <span className="hint page-title-row">{t('密码用途', 'Why the password')}<HelpTip text={t('owner 私钥(以及用账户名 + 12 词导入时的备份短语)会单独加密保存。若不填写,只保存 active / memo 私钥。若匹配到的密钥只有 owner,必须填写钱包密码,否则无法导入。', 'The owner key (and the backup phrase, when you import with account name + 12 words) is stored in a separate encrypted blob. Leave empty to store only active / memo keys. If the matched keys are owner-only, the wallet password is required or the import is refused.')} /></span>
        </label>
      ) : null}
      {mode !== 'wif' && mode !== 'brain' && (

        <label className="field">
          <span className="field-label">{t('账户名', 'Account name')}</span>
          <input data-testid="imp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('例如 committee-account', 'e.g. committee-account')} autoComplete="off" spellCheck={false} />
        </label>
      )}
      {mode === 'password' && (
        <label className="field">
          <span className="field-label">{t('账户密码或 12 词备份短语', 'Account password or 12-word backup phrase')}</span>
          <PasswordField testid="imp-secret" value={secret} onChange={setSecret} autoComplete="off" />
          {wordHint != null ? <span className="hint" data-testid="imp-word-hint">{t(`当前 ${wordHint} 个单词，备份短语应为 12 个`, `Currently ${wordHint} words; a backup phrase should have 12`)}</span> : null}
          <span className="hint page-title-row">{t('派生规则', 'Derivation')}<HelpTip text={t('参考钱包「账户名 + 密码」登录规则派生 owner / active / memo。', 'Reference-wallet "account + password" key derivation (owner / active / memo).')} /></span>
        </label>
      )}
      {mode === 'brain' && (
        <label className="field">
          <span className="field-label">{t('助记词 / 脑密钥', 'Mnemonic / brain key')}</span>
          <textarea data-testid="imp-brain" value={secret} onChange={(e) => { setSecret(e.target.value); setHits(null); setPicked(null); }} rows={4} autoComplete="off" spellCheck={false} placeholder={t('用空格分隔的单词,兼容 bitshares 移动端助记词和轻钱包脑密钥', 'Space-separated words; compatible with the BitShares mobile mnemonic and light-wallet brain keys')} />
          <span className="hint page-title-row">{t('派生规则', 'Derivation')}<HelpTip text={t('按移动端规则派生 BIP39/BIP32（owner / active / memo）以及脑密钥序列 0–9 和无序号密钥,再查找对应账户。私钥只在后台处理。', 'Derives BIP39/BIP32 (owner / active / memo) plus brain-key sequences 0–9 and the sequence-less key, then looks up matching accounts. Private keys stay in the service worker.')} /></span>
        </label>
      )}
      {mode === 'brain' && hits && hits.length > 1 ? (
        <div className="brain-hits" data-testid="imp-brain-hits">
          <div className="field-label">{t('找到多个账户,请选择要导入的账户', 'Several accounts were found; choose one to import')}</div>
          <ul className="list">
            {hits.map((h) => (
              <li key={h.id}>
                <label className="radio">
                  <input type="radio" name="brain-account" data-testid="imp-brain-account" value={h.id} checked={picked === h.id} onChange={() => setPicked(h.id)} />
                  <span>{h.name} <span className="muted small">{roleLabel(h.roles)}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {mode === 'brain' && hits && hits.length === 1 ? (
        <div className="ok small" data-testid="imp-brain-hit">{t(`将导入 ${hits[0]!.name}（${roleLabel(hits[0]!.roles)}）`, `Will import ${hits[0]!.name} (${roleLabel(hits[0]!.roles)})`)}</div>
      ) : null}
      {mode === 'wif' && (
        <label className="field">
          <span className="field-label">{t('WIF 私钥', 'WIF private key')}</span>
          <PasswordField testid="imp-secret" value={secret} onChange={setSecret} placeholder="5K…" autoComplete="off" />
          <span className="hint page-title-row">{t('账户查找', 'Account lookup')}<HelpTip text={t('导入时按这把私钥在链上查找对应账户。', 'The matching account is looked up on chain from this key.')} /></span>
        </label>
      )}
      {mode === 'watch' && <p className="muted small">{t('观察账户只保存账户名,可查看余额和历史,不能签名。', 'Watch-only accounts can view balances and history but cannot sign.')}</p>}
      <ErrorBox error={error} />
      <button className="primary big" type="submit" data-testid="imp-submit" disabled={busy || (mode !== 'wif' && mode !== 'brain' && !name) || (mode !== 'watch' && !secret) || (mode === 'brain' && !!hits && hits.length > 1 && !picked)}>
        {busy ? t('正在链上校验…', 'Checking on chain…') : mode === 'watch' ? t('添加观察账户', 'Add watch-only account') : mode === 'brain' && hits && hits.length > 1 ? t('导入所选账户', 'Import selected account') : t('导入', 'Import')}
      </button>
    </form>
  );
}
