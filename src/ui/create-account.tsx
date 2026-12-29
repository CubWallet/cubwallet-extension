/**
 * New BitShares account: name (live availability) -> backup phrase (blur reveal) -> quiz -> register.
 * Used by the onboarding and by "Add account > Create new account".
 */
import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { shownError } from '../lib/amount';
import { useT } from './prefs';
import { CopyChip, Modal, CountdownGate, CopyClearButton, HelpTip } from './kit';
import { newBackupPhrase, phraseToPassword, quizIndices } from '../lib/backup';
import { NAME_ERRORS } from '../lib/account-name';
import { NETWORKS, NetworkId } from '../lib/networks';
import type { NameCheck } from '../lib/messages';

type Step = 'name' | 'phrase' | 'quiz' | 'register';

export function CreateAccountFlow({ network, onDone, onImportInstead, onBackFromStart, onStep, walletPassword }: {
  network: NetworkId;
  /** imported = account is on chain and in the wallet */
  onDone: (r: { imported: boolean; name: string }) => void;
  onImportInstead?: () => void;
  onBackFromStart?: () => void;
  onStep?: (s: Step) => void;
  walletPassword?: string;
}) {
  const [step, setStepRaw] = useState<Step>('name');
  const setStep = (s: Step) => { setStepRaw(s); onStep?.(s); };
  const [name, setName] = useState('');
  const [words, setWords] = useState<string[]>([]);
  return (
    <>
      {step === 'name' && <NameStep network={network} initial={name} onBack={onBackFromStart} onImportInstead={onImportInstead} onNext={(n) => { setName(n); setWords(newBackupPhrase()); setStep('phrase'); }} />}
      {step === 'phrase' && <PhraseStep words={words} name={name} onBack={() => setStep('name')} onNext={() => setStep('quiz')} />}
      {step === 'quiz' && <QuizStep words={words} onBack={() => setStep('phrase')} onNext={() => setStep('register')} />}
      {step === 'register' && <RegisterStep network={network} name={name} phrase={phraseToPassword(words)} walletPassword={walletPassword} onDone={onDone} />}
    </>
  );
}

function BackLink({ onClick }: { onClick?: () => void }) {
  const t = useT();
  if (!onClick) return null;
  return <button type="button" className="ob-back" data-testid="ob-back" aria-label={t('返回', 'Back')} onClick={onClick}>‹</button>;
}

export function NameStep({ network, initial, onNext, onBack, onImportInstead }: { network: NetworkId; initial: string; onNext: (n: string) => void; onBack?: () => void; onImportInstead?: () => void }) {
  const t = useT();
  const [name, setName] = useState(initial);
  const [chk, setChk] = useState<NameCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setChk(null); setErr(null);
    const n = name.trim().toLowerCase();
    if (!n) return;
    setChecking(true);
    const h = setTimeout(() => {
      send<NameCheck>({ type: 'checkAccountName', name: n }).then((r) => { if (r.name === name.trim().toLowerCase()) setChk(r); }, (e) => setErr(shownError(e, t))).finally(() => setChecking(false));
    }, 350);
    return () => { clearTimeout(h); setChecking(false); };
  }, [name]);
  const status = !name ? null : checking ? { cls: 'muted', text: t('正在检查链上…', 'Checking on chain…') }
    : err ? { cls: 'bad', text: err }
    : !chk ? null
    : chk.error ? { cls: 'bad', text: t(...(NAME_ERRORS[chk.error] ?? [chk.error, chk.error])) }
    : !chk.available ? { cls: 'bad', text: t('该名称已被注册。如果这是你的账户,请改为导入。', 'Taken. If it is yours, import it instead.') }
    : !chk.cheap ? { cls: 'warn-t', text: t('高级名称(不含数字或 -):费用较高,不能免费注册。建议加入数字或连字符。', 'Premium name (no digit or "-"): more expensive, and free registration is not available. Add a digit or "-".') }
    : { cls: 'good', text: t('可以注册 ✓', 'Available ✓') };
  const ok = !!chk && !chk.error && chk.available === true;
  return (
    <form className="ob-step" data-testid="ob-name" onSubmit={(e) => { e.preventDefault(); if (ok) onNext(chk!.name); }}>
      <BackLink onClick={onBack} />
      <h1 className="ob-title">{t('选择账户名', 'Choose an account name')}</h1>
      <p className="muted">{t(
        `BitShares 的账户名就是你的收款地址,需要在链上注册(${NETWORKS[network].label})。名称注册后不能修改。`,
        `On BitShares your account name is your address. It has to be registered on chain (${network}). It cannot be changed later.`)}</p>
      <label className="field">
        <span className="field-label">{t('账户名', 'Account name')}</span>
        <input data-testid="ob-new-name" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="my-name-2026" autoFocus autoComplete="off" spellCheck={false} />
        {status ? <span className={`hint ${status.cls}`} data-testid="ob-name-status">{status.text}</span> : <span className="hint page-title-row">{t('名称规则', 'Name rules')}<HelpTip text={t('小写字母开头;可含数字、- 和 .;含数字或 - 的名称可免费注册。', 'Start with a letter; digits, "-" and "." allowed; names with a digit or "-" register for free.')} /></span>}
      </label>
      <div className="ob-actions col">
        <button className="primary big" type="submit" data-testid="ob-name-next" disabled={!ok}>{t('继续', 'Continue')}</button>
        {onImportInstead ? <button type="button" className="link" onClick={onImportInstead}>{t('已经有账户?导入现有账户', 'Already have an account? Import it')}</button> : null}
      </div>
    </form>
  );
}

function PhraseStep({ words, name, onNext, onBack }: { words: string[]; name: string; onNext: () => void; onBack: () => void }) {
  const t = useT();
  const [ready, setReady] = useState(false);
  const [holding, setHolding] = useState(false);
  const [seen, setSeen] = useState(false);
  const phrase = words.join(' ');
  const startHold = (e: React.SyntheticEvent) => { e.preventDefault(); setHolding(true); setSeen(true); };
  const endHold = () => setHolding(false);
  return (
    <div className="ob-step" data-testid="ob-phrase">
      <BackLink onClick={onBack} />
      <h1 className="ob-title">{t('保存你的备份短语', 'Save your backup phrase')}</h1>
      <p className="muted">{t(
        `这 12 个单词是账户「${name}」的密码,用来派生 owner / active / memo 私钥。抄写在纸上并妥善保管;丢失后任何人都无法帮你找回。`,
        `These 12 words are the password of "${name}": the owner / active / memo keys are derived from them. Write them down and keep them safe; nobody can recover them for you.`)}</p>
      {!ready ? (
        <CountdownGate testid="ob-phrase-countdown" warning={t('请确认周围没有人能看到屏幕。倒计时结束后才能按住查看或复制备份短语。隐藏时单词不会出现在页面中。', 'Make sure no one can see your screen. After the countdown you can hold to view or copy the phrase. Hidden words are not rendered in the page.')} onDone={() => setReady(true)} />
      ) : (
        <div data-testid="ob-phrase-grid">
          <ol className="word-grid">
            {words.map((w, i) => <li key={i}><span className="n">{i + 1}.</span><span data-testid="ob-word">{holding ? w : '•••••'}</span></li>)}
          </ol>
          <div className="row wrap">
            <button type="button" className="small-btn" data-testid="ob-phrase-hold" onMouseDown={startHold} onMouseUp={endHold} onMouseLeave={endHold} onTouchStart={startHold} onTouchEnd={endHold}>{t('按住显示', 'Hold to reveal')}</button>
            <CopyClearButton text={phrase} testid="ob-phrase-copy" label={t('复制短语', 'Copy phrase')} />
          </div>
          <p className="small muted page-title-row">{t('剪贴板', 'Clipboard')}<HelpTip text={t('复制后约 30 秒会尝试清空剪贴板(浏览器可能不允许)。', 'The wallet will try to clear the clipboard after about 30 seconds (the browser may not allow it).')} /></p>
        </div>
      )}
      <p className="small muted" data-testid="ob-phrase-saved-note">{t(
        '账户加入钱包后,这 12 个单词会用钱包密码单独加密保存在本机,以后可在 设置 → 安全与密码 输入密码再次查看。仍请抄写在纸上:换电脑或删除扩展后只有纸上的备份能恢复账户。',
        'Once the account is in the wallet, the 12 words are stored on this device, encrypted separately with the wallet password, and can be viewed again in Settings → Security and password. Still write them down: after a new computer or removing the extension, only your paper backup restores the account.')}</p>
      <p className="small muted page-title-row">{t('兼容性说明', 'Compatibility')}<HelpTip text={t('按 BitShares 参考钱包的「账户名 + 密码」规则派生。在小熊钱包或参考钱包里用「账户名 + 密码」登录时,把这 12 个单词用空格分隔作为密码。这不是 BIP44 助记词。', 'Keys follow the BitShares reference-wallet "account + password" rule. To restore, use "account name + password" login with these 12 words separated by single spaces. It is not a BIP44 seed.')} /></p>
      <div className="ob-actions col">
        <button className="primary big" data-testid="ob-phrase-next" disabled={!seen} onClick={onNext}>{t('我已抄写,继续', 'I wrote it down, continue')}</button>
      </div>
    </div>
  );
}

function QuizStep({ words, onNext, onBack }: { words: string[]; onNext: () => void; onBack: () => void }) {
  const t = useT();
  const missing = useMemo(() => quizIndices(words.length, 3), [words]);
  const [filled, setFilled] = useState<Record<number, number>>({}); // slot index -> chip index
  const [perfect, setPerfect] = useState(false);
  const chips = useMemo(() => [...missing].sort(() => (crypto.getRandomValues(new Uint8Array(1))[0]! & 1) - 0.5).map((i) => words[i] as string), [missing, words]);
  const used = new Set(Object.values(filled));
  const wordAt = (i: number) => (filled[i] !== undefined ? chips[filled[i] as number] : undefined);
  const complete = missing.every((i) => filled[i] !== undefined);
  const correct = complete && missing.every((i) => wordAt(i) === words[i]);
  useEffect(() => { if (correct) setPerfect(true); }, [correct]);
  const pick = (k: number) => {
    const slot = missing.find((i) => filled[i] === undefined);
    if (slot !== undefined) setFilled({ ...filled, [slot]: k });
  };
  return (
    <div className="ob-step" data-testid="ob-quiz">
      <BackLink onClick={onBack} />
      <h1 className="ob-title">{t('确认备份短语', 'Confirm your backup phrase')}</h1>
      <p className="muted">{t('按正确顺序选择缺失的单词。', 'Select the missing words in the correct order.')}</p>
      <ol className="word-grid quiz">
        {words.map((w, i) => {
          const isMissing = missing.includes(i);
          return (
            <li key={i} className={isMissing ? (filled[i] !== undefined ? 'slot filled' : 'slot') : 'given'} data-testid={isMissing ? 'ob-quiz-slot' : undefined} data-index={i}
              onClick={() => { if (isMissing && filled[i] !== undefined) { const f = { ...filled }; delete f[i]; setFilled(f); } }}>
              <span className="n">{i + 1}.</span><span>{isMissing ? wordAt(i) ?? '' : w}</span>
            </li>
          );
        })}
      </ol>
      <div className="chips">
        {chips.map((w, k) => <button key={k} type="button" className="word-chip" data-testid="ob-quiz-chip" disabled={used.has(k)} onClick={() => pick(k)}>{w}</button>)}
      </div>
      {complete && !correct ? <div className="error" data-testid="ob-quiz-wrong">{t('顺序不对。点击已填的单词可以撤销。', 'Not quite. Tap a filled word to undo it.')}</div> : null}
      <div className="ob-actions col">
        <button className="primary big" data-testid="ob-quiz-next" disabled={!correct} onClick={onNext}>{t('继续', 'Continue')}</button>
      </div>
      {perfect && (
        <Modal onClose={() => setPerfect(false)} testid="ob-quiz-perfect" title={t('完全正确!', 'Perfect')}>
          <p>{t('请记住:永远不要把备份短语告诉任何人,小熊钱包也不会向你索要。', 'Remember: never share this phrase with anyone. CubWallet will never ask for it.')}</p>
          <button className="primary big" data-testid="ob-quiz-gotit" onClick={() => { setPerfect(false); onNext(); }}>{t('知道了', 'Got it')}</button>
        </Modal>
      )}
    </div>
  );
}

function RegisterStep({ network, name, phrase, walletPassword, onDone }: { network: NetworkId; name: string; phrase: string; walletPassword?: string; onDone: (r: { imported: boolean; name: string }) => void }) {
  const t = useT();
  const net = NETWORKS[network];
  const [pubs, setPubs] = useState<{ owner: string; active: string; memo: string } | null>(null);
  const [manual, setManual] = useState(!net.faucet);
  const { busy, error, run } = useAsync();
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const [wp, setWp] = useState(walletPassword ?? '');
  const ownerPw = walletPassword || wp;
  const ownerPwReady = ownerPw.trim().length > 0;
  useEffect(() => { void send({ type: 'previewKeys', name, phrase }).then(setPubs, () => {}); }, [name, phrase]);
  return (
    <div className="ob-step" data-testid="ob-register">
      <h1 className="ob-title">{t('在链上注册账户', 'Register the account on chain')}</h1>
      {!walletPassword ? (
        <label className="field">
          <span className="field-label">{t('钱包密码(用于单独加密 owner 私钥和备份短语,以后可在设置里再次查看短语)', 'Wallet password (encrypts the owner key and the backup phrase separately, so you can view the phrase again in Settings)')}</span>
          <input type="password" data-testid="reg-wallet-pw" value={wp} onChange={(e) => setWp(e.target.value)} autoComplete="current-password" />
          <span className="hint">{t('必须填写钱包密码以保存 owner 私钥。', 'Enter the wallet password so the owner key can be stored.')}</span>
        </label>
      ) : null}
      <p className="muted">{t(
        `与以太坊不同,BitShares 账户必须先在链上注册(需要手续费),才能收款。账户名:${name}`,
        `Unlike Ethereum, a BitShares account must be registered on chain (a fee is required) before it can receive funds. Name: ${name}`)}</p>
      {net.faucet && !manual ? (
        <div className="card">
          <b>{t('通过第三方服务免费注册', 'Free registration via a third-party service')}</b>
          <p className="small muted">{t(
            `将把账户名和 3 个公钥(不含私钥)发送给第三方服务,由其支付费用并在 ${net.label} 上创建账户。账户名和公钥会公开在链上。`,
            `Sends the name and the 3 public keys (never private keys) to a third-party service, which pays the fee and creates the account on ${network}. Name and keys become public on chain.`)}</p>
          <button className="primary big" data-testid="ob-register-faucet" disabled={busy || !pubs || !ownerPwReady} onClick={() => void run(async () => {
            await send({ type: 'registerAccount', name, phrase, walletPassword: ownerPw });
            onDone({ imported: true, name });
          })}>{busy ? t('正在注册并等待上链…', 'Registering, waiting for the block…') : t(`注册 ${name}`, `Register ${name}`)}</button>
          <button className="link" data-testid="ob-register-manual" onClick={() => setManual(true)}>{t('改为请他人注册 / 稍后注册', 'Ask someone else / register later')}</button>
        </div>
      ) : (
        <div className="card" data-testid="ob-register-keys">
          <b>{t('请注册人用以下公钥创建账户', 'Give these public keys to a registrar')}</b>
          {!net.faucet ? <p className="small muted">{t(`${net.label} 目前不能免费注册。`, `Free registration is not available on ${network}.`)}</p> : null}
          <p className="small muted">{t('可以请已有账户的朋友、交易所或网关用「注册账户」功能创建:', 'A friend with an account, an exchange or a gateway can create it with "register account":')}</p>
          {pubs ? (['owner', 'active', 'memo'] as const).map((r) => (
            <div key={r} className="kv"><span>{r}</span><CopyChip text={pubs[r]} display={`${pubs[r].slice(0, 12)}…${pubs[r].slice(-6)}`} /></div>
          )) : null}
          <div className="kv"><span>{t('账户名', 'name')}</span><CopyChip text={name} /></div>
          <p className="small muted">{t('注册完成后,在钱包里选择「添加账户 → 账户名 + 密码」,输入账户名和 12 个单词即可导入。', 'After it is registered, use "Add account → account name + password" with the name and the 12 words.')}</p>
          <button data-testid="ob-register-check" disabled={busy || !ownerPwReady} onClick={() => void run(async () => {
            setCheckMsg(null);
            try {
              await send({ type: 'importAccountPassword', name, password: phrase, walletPassword: ownerPw, requireOwnerKey: true });
              onDone({ imported: true, name });
            } catch (e) {
              setCheckMsg(shownError(e, t));
            }
          })}>{t('已注册,立即导入', 'Registered — import now')}</button>
          {checkMsg ? <div className="small bad">{checkMsg}</div> : null}
          {net.faucet ? <button className="link" onClick={() => setManual(false)}>{t('返回免费注册', 'Back to free registration')}</button> : null}
        </div>
      )}
      <ErrorBox error={error} />
      <div className="ob-actions col">
        <button type="button" data-testid="ob-register-later" onClick={() => onDone({ imported: false, name })} disabled={busy}>{t('稍后再说', 'Do it later')}</button>
      </div>
    </div>
  );
}
