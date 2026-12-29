/**
 * Full-page onboarding (home.html#onboarding), modelled on MetaMask 13:
 * welcome (+language) -> create | import -> wallet password ("can't reset" checkbox)
 *   create: seed phrase (default 12 words) -> quiz -> account #0 name -> existing create-account flow
 *   import: name + password / backup phrase, WIF, watch-only
 * -> default node & history settings -> wallet ready (+ pin hint)
 */
import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, LanguageSelect, usePrefs } from './prefs';
import { BrandLogo, HelpTip, Toggle } from './kit';
import { MIN_NEW_PASSWORD_LENGTH, passwordStrength } from '../lib/password';
import { CreateAccountFlow } from './create-account';
import { ImportAccountForm } from './import-account';
import { SeedBackupStep, SeedQuizStep } from './seed-backup';
import { HdCreateAccountFlow } from './hd-account';
import { SeedImportForm } from './seed-import';
import { NodeList } from './networks';
import { DEFAULT_ES } from '../lib/settings';
import type { NetworkId } from '../lib/networks';

type Path = 'create' | 'import';
type Step = 'welcome' | 'password' | 'seed' | 'quiz' | 'account' | 'legacy' | 'import' | 'defaults' | 'done';

export function Onboarding({ network, onFinished }: { network: NetworkId; onFinished: () => void }) {
  const [step, setStep] = useState<Step>('welcome');
  const [path, setPath] = useState<Path>('create');
  const [walletPassword, setWalletPassword] = useState('');
  const [wordCount, setWordCount] = useState<12 | 24>(12);
  const [seed, setSeed] = useState<{ seedId: string; fingerprint: string; words: string[] } | null>(null);
  const [result, setResult] = useState<{ names: string[]; pendingName?: string }>({ names: [] });
  const total = path === 'create' ? 5 : 4;
  const index = { welcome: 0, password: 1, seed: 2, quiz: 3, account: 4, legacy: 4, import: 2, defaults: 5, done: 6 }[step];
  return (
    <div className="ob-shell" data-testid="onboarding">
      <header className="ob-top">
        <div className="ob-logo"><BrandLogo size={32} /> CubWallet <span className="ob-logo-zh">小熊钱包</span></div>
        <LanguageSelect testid="ob-lang" />
      </header>
      <main className="ob-card">
        {step !== 'welcome' && step !== 'done' ? <div className="ob-progress" aria-hidden="true"><span style={{ width: `${(index / total) * 100}%` }} /></div> : null}
        {step === 'welcome' && <Welcome onChoose={(p) => { setPath(p); setStep('password'); }} />}
        {step === 'password' && <CreatePassword path={path} onBack={() => setStep('welcome')} onCreated={(pw) => { setWalletPassword(pw); setStep(path === 'create' ? 'seed' : 'import'); }} />}
        {step === 'seed' && (
          <SeedSetup walletPassword={walletPassword} wordCount={wordCount} onWordCount={setWordCount}
            onReady={(s) => { setSeed(s); }}
            onNext={() => setStep('quiz')}
            onLegacy={() => setStep('legacy')} />
        )}
        {step === 'quiz' && seed && <SeedQuizStep words={seed.words} onBack={() => setStep('seed')} onNext={() => setStep('account')} />}
        {step === 'account' && seed && (
          <HdCreateAccountFlow network={network} walletPassword={walletPassword} seedId={seed.seedId} accountIndex={0} fingerprint={seed.fingerprint}
            onDone={(r) => { setSeed((s) => s ? { ...s, words: [] } : s); setResult(r.imported ? { names: [r.name] } : { names: [], pendingName: r.name }); setStep('defaults'); }} />
        )}
        {step === 'legacy' && (
          <CreateAccountFlow network={network} walletPassword={walletPassword} onBackFromStart={() => setStep('seed')} onImportInstead={() => { setPath('import'); setStep('import'); }}
            onDone={(r) => { setResult(r.imported ? { names: [r.name] } : { names: [], pendingName: r.name }); setStep('defaults'); }} />
        )}
        {step === 'import' && <ImportStep network={network} walletPassword={walletPassword} onNext={(names) => { setResult({ names }); setStep('defaults'); }} onCreateInstead={() => { setPath('create'); setStep('account'); }} />}
        {step === 'defaults' && <Defaults network={network} onNext={() => setStep('done')} />}
        {step === 'done' && <Done result={result} onOpen={onFinished} />}
      </main>
    </div>
  );
}

function Welcome({ onChoose }: { onChoose: (p: Path) => void }) {
  const t = useT();
  return (
    <div className="ob-step center-text" data-testid="ob-welcome">
      <div className="ob-hero"><BrandLogo size={144} /></div>
      <h1 className="ob-title page-title-row">{t('欢迎使用小熊钱包', 'Welcome to CubWallet')}<HelpTip text={t('开源、自托管的 BitShares 浏览器钱包。私钥只加密保存在这台设备上。', 'An open-source, self-custody BitShares wallet. Your keys stay encrypted on this device.')} /></h1>
      <div className="ob-actions col">
        <button className="primary big" data-testid="ob-create" onClick={() => onChoose('create')}>{t('创建新钱包', 'Create a new wallet')}</button>
        <button className="big" data-testid="ob-import" onClick={() => onChoose('import')}>{t('我已有 BitShares 账户', 'I have an existing account')}</button>
      </div>
      <p className="small muted terms" data-testid="ob-terms">{t(
        '继续即表示你理解:小熊钱包(CubWallet)是 MIT 许可的开源软件,按“原样”提供;私钥和密码只由你本人保管,开发者无法访问或恢复。',
        'By continuing you understand that CubWallet is MIT-licensed open-source software provided "as is"; only you hold your keys and password, and the developers cannot access or recover them.')}</p>
    </div>
  );
}

function CreatePassword({ path, onBack, onCreated }: { path: Path; onBack: () => void; onCreated: (pw: string) => void }) {
  const t = useT();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [ack, setAck] = useState(false);
  const { busy, error, run } = useAsync();
  const st = passwordStrength(pw);
  const labels = [t('太短', 'Too short'), t('弱', 'Weak'), t('中', 'Fair'), t('强', 'Strong'), t('很强', 'Very strong')];
  const mismatch = pw2.length > 0 && pw !== pw2;
  const valid = pw.length >= MIN_NEW_PASSWORD_LENGTH && pw === pw2 && ack;
  return (
    <form className="ob-step" data-testid="ob-password" onSubmit={(e) => { e.preventDefault(); if (valid) void run(async () => { await send({ type: 'createWallet', password: pw }); const keep = pw; setPw(''); setPw2(''); onCreated(keep); }); }}>
      <button type="button" className="ob-back" data-testid="ob-back" aria-label={t('返回', 'Back')} onClick={onBack}>‹</button>
      <h1 className="ob-title page-title-row">{t('设置钱包密码', 'Create a wallet password')}<HelpTip text={t('只用于在这台设备上解锁小熊钱包。', 'Unlocks CubWallet on this device only.')} /></h1>
      <label className="field">
        <span className="field-label">{t('新密码', 'New password')}</span>
        <input type={show ? 'text' : 'password'} data-testid="ob-pw" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus />
        <span className="hint">{t('至少 10 个字符', 'At least 10 characters')}</span>
      </label>
      {pw ? (
        <div className="strength" data-testid="ob-strength" data-score={st.score}>
          <div className="bar">{[0, 1, 2, 3].map((i) => <span key={i} className={i < st.score ? `on s${st.score}` : ''} />)}</div>
          <span>{t('强度', 'Strength')}:{labels[st.score]}</span>
        </div>
      ) : null}
      <label className="field">
        <span className="field-label">{t('确认密码', 'Confirm password')}</span>
        <div className="input-eye">
          <input type={show ? 'text' : 'password'} data-testid="ob-pw2" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
          <button type="button" className="link" onClick={() => setShow(!show)}>{show ? t('隐藏', 'Hide') : t('显示', 'Show')}</button>
        </div>
        {mismatch ? <span className="hint bad">{t('两次输入的密码不一致', 'Passwords do not match')}</span> : null}
      </label>
      <label className="check">
        <input type="checkbox" data-testid="ob-pw-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        <span>{t('我明白如果忘记这个密码,小熊钱包无法帮我重置。', 'I understand that if I lose this password, CubWallet cannot reset it.')}</span>
      </label>
      <ErrorBox error={error} />
      <div className="ob-actions col">
        <button className="primary big" type="submit" data-testid="ob-create-wallet" disabled={!valid || busy}>{busy ? t('正在加密…', 'Encrypting…') : t('创建密码', 'Create password')}</button>
      </div>
    </form>
  );
}

function SeedSetup({ walletPassword, wordCount, onWordCount, onReady, onNext, onLegacy }: {
  walletPassword: string;
  wordCount: 12 | 24;
  onWordCount: (n: 12 | 24) => void;
  onReady: (s: { seedId: string; fingerprint: string; words: string[] }) => void;
  onNext: () => void;
  onLegacy: () => void;
}) {
  const t = useT();
  const [words, setWords] = useState<string[] | null>(null);
  const [started, setStarted] = useState(false);
  const { busy, error, run } = useAsync();
  const generate = (count: 12 | 24) => run(async () => {
    const existing = await send<{ wordCount: 12 | 24 }[]>({ type: 'listSeeds' });
    const r = await send<{ seedId: string; fingerprint: string; mnemonic: string; wordCount: 12 | 24 }>({
      type: 'prepareWalletSeed', password: walletPassword, wordCount: existing[0]?.wordCount ?? count,
    });
    const next = r.mnemonic.split(' ');
    onWordCount(r.wordCount);
    setWords(next);
    onReady({ seedId: r.seedId, fingerprint: r.fingerprint, words: next });
  });
  useEffect(() => {
    void send<{ wordCount: 12 | 24 }[]>({ type: 'listSeeds' }).then((seeds) => {
      if (seeds.length) { setStarted(true); void generate(seeds[0]!.wordCount); }
    }, () => {});
  }, []);
  if (!started) {
    return (
      <div className="ob-step" data-testid="ob-seed-length">
        <h1 className="ob-title">{t('备份种子助记词', 'Back up the seed phrase')}</h1>
        <p className="muted">{t('默认生成 12 个词。这一份种子可以派生本钱包的多个账户,只需备份一次。', 'The default is 12 words. This one seed can derive many accounts in this wallet, and you only back it up once.')}</p>
        <label className="check">
          <input type="checkbox" data-testid="ob-seed-24" checked={wordCount === 24} onChange={(e) => onWordCount(e.target.checked ? 24 : 12)} />
          <span>{t('高级选项:使用 24 个词', 'Advanced: use 24 words')}</span>
        </label>
        <ErrorBox error={error} />
        <div className="ob-actions col">
          <button className="primary big" data-testid="ob-seed-generate" disabled={busy} onClick={() => { setStarted(true); void generate(wordCount); }}>{t('生成种子助记词', 'Generate seed phrase')}</button>
          <button type="button" className="link" data-testid="ob-legacy-create" onClick={onLegacy}>{t('改用每个账户一份 12 词备份短语', 'Use a separate 12-word backup phrase for each account')}</button>
        </div>
      </div>
    );
  }
  if (!words) {
    return (
      <div className="ob-step" data-testid="ob-seed-wait">
        <h1 className="ob-title">{t('正在生成种子助记词', 'Generating the seed phrase')}</h1>
        <ErrorBox error={error} />
        <button className="primary" disabled={busy} onClick={() => void generate(wordCount)}>{t('重试', 'Retry')}</button>
      </div>
    );
  }
  return <SeedBackupStep words={words} onNext={onNext} />;
}

function ImportStep({ network, walletPassword, onNext, onCreateInstead }: { network: NetworkId; walletPassword?: string; onNext: (names: string[]) => void; onCreateInstead: () => void }) {
  const t = useT();
  const [added, setAdded] = useState<string[]>([]);
  return (
    <div className="ob-step" data-testid="ob-import-step">
      <h1 className="ob-title">{t('导入 BitShares 账户', 'Import a BitShares account')}</h1>
      <SeedImportForm walletPassword={walletPassword} onImported={(n) => setAdded((a) => [...new Set([...a, ...n])])} />
      <ImportAccountForm network={network} walletPassword={walletPassword} onImported={(n) => setAdded((a) => [...new Set([...a, ...n])])} />
      {added.length ? <div className="ok" data-testid="ob-added">{t('已导入', 'Imported')}:{added.join(', ')}</div> : null}
      <div className="ob-actions col">
        <button className={added.length ? 'primary big' : 'big'} data-testid="ob-import-next" onClick={() => onNext(added)}>{added.length ? t('继续', 'Continue') : t('跳过,稍后添加', 'Skip for now')}</button>
        <button className="link" onClick={onCreateInstead}>{t('没有账户?创建新账户', 'No account? Create one')}</button>
      </div>
    </div>
  );
}

function Defaults({ network, onNext }: { network: NetworkId; onNext: () => void }) {
  const t = useT();
  const { settings, apply, reload } = usePrefs();
  const { error, run } = useAsync();
  useEffect(() => { void reload(); }, [reload]);
  const es = settings?.networks.mainnet.es ?? '';
  return (
    <div className="ob-step" data-testid="ob-defaults">
      <h1 className="ob-title page-title-row">{t('默认设置', 'Default settings')}<HelpTip text={t('这些设置以后都可以在「设置」里修改。', 'You can change these later in Settings.')} /></h1>
      <div className="setting-row">
        <div>
          <b className="page-title-row">{t('用 Elasticsearch 查询账户历史', 'Use Elasticsearch for account history')}<HelpTip text={t(`向 ${DEFAULT_ES.mainnet.replace('https://', '')} 发送你查询的账户 ID(只读、匿名)。关闭后只用节点 history API(较慢、条数有限)。`, `Sends the queried account id to ${DEFAULT_ES.mainnet.replace('https://', '')} (read-only, anonymous). Off = node history API only (slower, limited).`)} /></b>
        </div>
        <Toggle label="ES" testid="ob-es-toggle" checked={!!es} onChange={(v) => void run(async () => apply(await send({ type: 'editNodes', network: 'mainnet', edit: { op: 'setEs', url: v ? DEFAULT_ES.mainnet : '' } })))} />
      </div>
      <h2>{t('节点', 'Node')}<span className="muted small"> · {network}</span></h2>
      <NodeList network={network} compact />
      <ErrorBox error={error} />
      <div className="ob-actions col">
        <button className="primary big" data-testid="ob-defaults-next" onClick={onNext}>{t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}

function Done({ result, onOpen }: { result: { names: string[]; pendingName?: string }; onOpen: () => void }) {
  const t = useT();
  return (
    <div className="ob-step center-text" data-testid="ob-done">
      <div className="ob-done-icon">✓</div>
      <h1 className="ob-title">{t('钱包已就绪!', 'Your wallet is ready!')}</h1>
      {result.names.length ? <p className="muted">{t('已添加账户', 'Accounts added')}:<b>{result.names.join(', ')}</b></p> : null}
      {result.pendingName ? <p className="muted" data-testid="ob-done-pending">{t(`账户「${result.pendingName}」尚未注册。注册后可在钱包里导入该账户。若当时用的是种子助记词,用种子恢复;若用的是账户备份短语,用「账户名 + 密码」和 12 个单词导入。`, `"${result.pendingName}" is not registered yet. Import it after registration. Use the seed phrase if that is what you backed up, or "account name + password" with the 12 words.`)}</p> : null}
      {!result.names.length && !result.pendingName ? <p className="muted">{t('可以随时在钱包里添加账户。', 'You can add accounts in the wallet at any time.')}</p> : null}
      <div className="ob-pin" data-testid="ob-pin">
        <b>{t('把小熊钱包固定到工具栏', 'Pin CubWallet to the toolbar')}</b>
        <ol>
          <li>{t('点击浏览器右上角的扩展程序图标 🧩', 'Click the Extensions icon 🧩 at the top right')}</li>
          <li>{t('找到 CubWallet · 小熊钱包,点击旁边的图钉 📌', 'Find CubWallet and click the pin 📌')}</li>
          <li>{t('之后点击工具栏图标即可打开钱包', 'Then open the wallet from the toolbar icon')}</li>
        </ol>
      </div>
      <div className="ob-actions col">
        <button className="primary big" data-testid="ob-open-wallet" onClick={onOpen}>{t('打开钱包', 'Open wallet')}</button>
      </div>
    </div>
  );
}
