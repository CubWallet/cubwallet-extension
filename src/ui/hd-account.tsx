/**
 * Create one HD account from a seed already stored in the service worker.
 * The page only shows public keys. Registration reuses the existing create-account flow.
 */
import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { shownError } from '../lib/amount';
import { useT } from './prefs';
import { CopyChip } from './kit';
import { NameStep } from './create-account';
import { canSubmitAccountCreate, NETWORKS, NetworkId } from '../lib/networks';
import type { HdPublicKeys } from '../lib/messages';

export function HdCreateAccountFlow({ network, walletPassword, seedId, accountIndex, fingerprint, onDone, onBackFromStart }: {
  network: NetworkId;
  walletPassword: string;
  seedId: string;
  accountIndex: number;
  fingerprint: string;
  onDone: (r: { imported: boolean; name: string }) => void;
  onBackFromStart?: () => void;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const short = fingerprint.slice(0, 4).toUpperCase();
  if (!name) {
    return (
      <>
        <p className="muted small" data-testid="hd-account-index">{t(`种子 ${short} · 账户 #${accountIndex}`, `Seed ${short} · account #${accountIndex}`)}</p>
        <NameStep network={network} initial="" onBack={onBackFromStart} onNext={setName} />
      </>
    );
  }
  return <HdRegisterStep network={network} name={name} walletPassword={walletPassword} seedId={seedId} accountIndex={accountIndex} onDone={onDone} onBack={() => setName('')} />;
}

function HdRegisterStep({ network, name, walletPassword, seedId, accountIndex, onDone, onBack }: {
  network: NetworkId; name: string; walletPassword: string; seedId: string; accountIndex: number;
  onDone: (r: { imported: boolean; name: string }) => void; onBack: () => void;
}) {
  const t = useT();
  const net = NETWORKS[network];
  const canSubmit = canSubmitAccountCreate(network);
  const [pubs, setPubs] = useState<HdPublicKeys | null>(null);
  const [manual, setManual] = useState(!canSubmit);
  const { busy, error, run } = useAsync();
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  useEffect(() => {
    void send<HdPublicKeys>({ type: 'previewHdKeys', seedId, accountIndex, password: walletPassword }).then(setPubs, () => setPubs(null));
  }, [seedId, accountIndex, walletPassword]);
  return (
    <div className="ob-step" data-testid="hd-register">
      <button type="button" className="ob-back" data-testid="ob-back" aria-label={t('返回', 'Back')} onClick={onBack}>‹</button>
      <h1 className="ob-title">{t('在链上注册账户', 'Register the account on chain')}</h1>
      <p className="muted">{t(
        `与以太坊不同,BitShares 账户必须先在链上注册(需要手续费),才能收款。账户名:${name}`,
        `Unlike Ethereum, a BitShares account must be registered on chain (a fee is required) before it can receive funds. Name: ${name}`)}</p>
      <p className="small muted">{t('将注册的公钥', 'Public keys to register')}</p>
      {pubs ? (['owner', 'active', 'memo'] as const).map((r) => (
        <div key={r} className="kv"><span>{r}</span><CopyChip text={pubs[r]} display={`${pubs[r].slice(0, 12)}…${pubs[r].slice(-6)}`} /></div>
      )) : <p className="muted small">{t('正在派生公钥…', 'Deriving public keys…')}</p>}
      {canSubmit && !manual ? (
        <div className="card">
          <b>{t('通过第三方服务免费注册', 'Free registration via a third-party service')}</b>
          <p className="small muted">{t(
            `将把账户名和 3 个公钥(不含私钥)发送给第三方服务,由其支付费用并在 ${net.label} 上创建账户。账户名和公钥会公开在链上。`,
            `Sends the name and the 3 public keys (never private keys) to a third-party service, which pays the fee and creates the account on ${network}. Name and keys become public on chain.`)}</p>
          <button className="primary big" data-testid="hd-register-submit" disabled={busy || !pubs} onClick={() => void run(async () => {
            await send({ type: 'registerHdAccount', name, seedId, accountIndex, walletPassword });
            onDone({ imported: true, name });
          })}>{busy ? t('正在注册并等待上链…', 'Registering, waiting for the block…') : t(`注册 ${name}`, `Register ${name}`)}</button>
          <button className="link" data-testid="hd-register-manual" onClick={() => setManual(true)}>{t('改为请他人注册 / 稍后注册', 'Ask someone else / register later')}</button>
        </div>
      ) : (
        <div className="card" data-testid="hd-register-keys">
          <b>{t('请使用以下公钥创建账户', 'Create the account with these public keys')}</b>
          {!canSubmit ? <p className="small muted">{t(`${net.label} 目前不能免费注册。`, `Free registration is not available on ${network}.`)}</p> : null}
          <p className="small muted">{t('注册完成后,回到这里导入该账户。种子助记词可以恢复由它派生的账户。', 'After it is registered, come back and import the account. The seed phrase restores the accounts derived from it.')}</p>
          <button data-testid="hd-register-check" disabled={busy} onClick={() => void run(async () => {
            setCheckMsg(null);
            try {
              await send({ type: 'importHdAccount', name, seedId, accountIndex, walletPassword });
              onDone({ imported: true, name });
            } catch (e) {
              setCheckMsg(shownError(e, t));
            }
          })}>{t('已注册,立即导入', 'Registered — import now')}</button>
          {checkMsg ? <div className="small bad">{checkMsg}</div> : null}
          {canSubmit ? <button className="link" onClick={() => setManual(false)}>{t('返回免费注册', 'Back to free registration')}</button> : null}
        </div>
      )}
      <ErrorBox error={error} />
      <div className="ob-actions col">
        <button type="button" data-testid="hd-register-later" onClick={() => onDone({ imported: false, name })} disabled={busy}>{t('稍后再说', 'Do it later')}</button>
      </div>
    </div>
  );
}
