/**
 * Seed backup UI. Words come from the service worker; this page never generates or derives a seed.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT } from './prefs';
import { CountdownGate, CopyClearButton, HelpTip, Modal } from './kit';
import { PasswordField } from './unlock-fields';
import { quizIndices } from '../lib/backup';

export function SeedBackupStep({ words, onNext, onBack }: { words: string[]; onNext: () => void; onBack?: () => void }) {
  const t = useT();
  const [ready, setReady] = useState(false);
  const [holding, setHolding] = useState(false);
  const [seen, setSeen] = useState(false);
  const [acked, setAcked] = useState(false);
  const phrase = words.join(' ');
  const startHold = (e: React.SyntheticEvent) => { e.preventDefault(); setHolding(true); setSeen(true); };
  const endHold = () => setHolding(false);
  return (
    <div className="ob-step" data-testid="ob-seed">
      {onBack ? <button type="button" className="ob-back" data-testid="ob-back" aria-label={t('返回', 'Back')} onClick={onBack}>‹</button> : null}
      <h1 className="ob-title">{t('备份种子助记词', 'Back up the seed phrase')}</h1>
      <p className="muted">{t(
        `这 ${words.length} 个词可以恢复本钱包里由该种子派生的全部账户。只需备份一次。不要截图，不要发给任何人。`,
        `These ${words.length} words restore every account this wallet derives from the seed. Back them up once. Do not screenshot them or send them to anyone.`)}</p>
      {!ready ? (
        <CountdownGate testid="ob-seed-countdown" warning={t('请确认周围没有人能看到屏幕。倒计时结束后才能按住查看或复制。隐藏时单词不会出现在页面中。', 'Make sure no one can see your screen. After the countdown you can hold to view or copy. Hidden words are not rendered.')} onDone={() => setReady(true)} />
      ) : (
        <div data-testid="ob-seed-grid">
          <ol className="word-grid">
            {words.map((w, i) => <li key={i}><span className="n">{i + 1}.</span><span data-testid="ob-seed-word">{holding ? w : '•••••'}</span></li>)}
          </ol>
          <div className="row wrap">
            <button type="button" className="small-btn" data-testid="ob-seed-hold" onMouseDown={startHold} onMouseUp={endHold} onMouseLeave={endHold} onTouchStart={startHold} onTouchEnd={endHold}>{t('按住显示', 'Hold to reveal')}</button>
            <CopyClearButton text={phrase} testid="ob-seed-copy" label={t('复制', 'Copy')} />
          </div>
        </div>
      )}
      <label className="check">
        <input type="checkbox" data-testid="ob-seed-ack" checked={acked} onChange={(e) => setAcked(e.target.checked)} />
        <span>{t('我已抄写在纸上', 'I have written them down on paper')}</span>
      </label>
      <p className="small muted page-title-row">{t('和账户备份短语的区别', 'Different from an account backup phrase')}<HelpTip text={t('种子助记词管多个账户。旧的「每个账户一份 12 词」是账户密码，必须连同账户名一起保存。', 'The seed phrase controls many accounts. The older 12 words per account are an account password and must be kept together with the account name.')} /></p>
      <div className="ob-actions col">
        <button className="primary big" data-testid="ob-seed-next" disabled={!seen || !acked} onClick={onNext}>{t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}

export function SeedQuizStep({ words, onNext, onBack }: { words: string[]; onNext: () => void; onBack: () => void }) {
  const t = useT();
  const missing = useMemo(() => quizIndices(words.length, 3), [words]);
  const [filled, setFilled] = useState<Record<number, number>>({});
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
    <div className="ob-step" data-testid="ob-seed-quiz">
      <button type="button" className="ob-back" data-testid="ob-back" aria-label={t('返回', 'Back')} onClick={onBack}>‹</button>
      <h1 className="ob-title">{t('确认种子助记词', 'Confirm the seed phrase')}</h1>
      <p className="muted">{t('按正确顺序选择缺失的单词。未完成备份不能创建账户。', 'Select the missing words in order. The account cannot be created until the backup is confirmed.')}</p>
      <ol className="word-grid quiz">
        {words.map((w, i) => {
          const isMissing = missing.includes(i);
          return (
            <li key={i} className={isMissing ? (filled[i] !== undefined ? 'slot filled' : 'slot') : 'given'} data-testid={isMissing ? 'ob-seed-quiz-slot' : undefined}
              onClick={() => { if (isMissing && filled[i] !== undefined) { const f = { ...filled }; delete f[i]; setFilled(f); } }}>
              <span className="n">{i + 1}.</span><span>{isMissing ? wordAt(i) ?? '' : w}</span>
            </li>
          );
        })}
      </ol>
      <div className="chips">
        {chips.map((w, k) => <button key={k} type="button" className="word-chip" data-testid="ob-seed-quiz-chip" disabled={used.has(k)} onClick={() => pick(k)}>{w}</button>)}
      </div>
      {complete && !correct ? <div className="error" data-testid="ob-seed-quiz-wrong">{t('顺序不对。点击已填的单词可以撤销。', 'Not quite. Tap a filled word to undo it.')}</div> : null}
      <div className="ob-actions col">
        <button className="primary big" data-testid="ob-seed-quiz-next" disabled={!correct} onClick={onNext}>{t('继续', 'Continue')}</button>
      </div>
      {perfect && (
        <Modal onClose={() => setPerfect(false)} testid="ob-seed-quiz-perfect" title={t('完全正确!', 'Perfect')}>
          <p>{t('请记住:永远不要把种子助记词告诉任何人,小熊钱包也不会向你索要。', 'Remember: never share the seed phrase. CubWallet will never ask for it.')}</p>
          <button className="primary big" data-testid="ob-seed-quiz-gotit" onClick={() => { setPerfect(false); onNext(); }}>{t('知道了', 'Got it')}</button>
        </Modal>
      )}
    </div>
  );
}

/** Existing wallet with no seed: generate in the service worker, then backup and quiz like a new wallet. */
export function CreateWalletSeedFlow({ onReady, onCancel }: {
  onReady: (created: { seedId: string; fingerprint: string; password: string }) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [wordCount, setWordCount] = useState<12 | 24>(12);
  const [words, setWords] = useState<string[] | null>(null);
  const [seed, setSeed] = useState<{ seedId: string; fingerprint: string } | null>(null);
  const [quiz, setQuiz] = useState(false);
  const { busy, error, run } = useAsync();
  const generate = () => run(async () => {
    const prepared = await send<{ seedId: string; fingerprint: string; mnemonic: string; wordCount: 12 | 24 }>({
      type: 'prepareWalletSeed', password, wordCount,
    });
    const next = prepared.mnemonic.split(' ');
    setWordCount(prepared.wordCount);
    setSeed({ seedId: prepared.seedId, fingerprint: prepared.fingerprint });
    setWords(next);
  });
  if (quiz && words && seed) {
    return <SeedQuizStep words={words} onBack={() => setQuiz(false)} onNext={() => {
      const keep = password;
      setWords(null);
      setPassword('');
      onReady({ seedId: seed.seedId, fingerprint: seed.fingerprint, password: keep });
    }} />;
  }
  if (words) return <SeedBackupStep words={words} onBack={onCancel} onNext={() => setQuiz(true)} />;
  return (
    <div className="ob-step" data-testid="add-create-seed-flow">
      <h2>{t('创建种子', 'Create a seed')}</h2>
      <p className="note">{t('种子只在后台生成并加密保存。已有账户保持原样，不会迁移到这份种子。', 'The seed is generated and encrypted in the background. Existing accounts stay as they are and are not moved onto this seed.')}</p>
      <label className="field"><span className="field-label">{t('钱包密码', 'Wallet password')}</span>
        <PasswordField testid="add-create-seed-pw" value={password} onChange={setPassword} autoComplete="current-password" />
      </label>
      <label className="check">
        <input type="checkbox" data-testid="add-create-seed-24" checked={wordCount === 24} onChange={(e) => setWordCount(e.target.checked ? 24 : 12)} />
        <span>{t('高级选项:使用 24 个词', 'Advanced: use 24 words')}</span>
      </label>
      <ErrorBox error={error} />
      <div className="ob-actions col">
        <button type="button" className="primary" data-testid="add-create-seed-generate" disabled={!password || busy} onClick={() => void generate()}>{t('生成种子助记词', 'Generate seed phrase')}</button>
        <button type="button" className="link" data-testid="add-create-seed-cancel" onClick={onCancel}>{t('取消', 'Cancel')}</button>
      </div>
    </div>
  );
}
