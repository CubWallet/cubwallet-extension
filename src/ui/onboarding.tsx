import React, { useState } from 'react';
import { send, useAsync, ErrorBox, Field } from './common';
import type { WalletState } from '../lib/messages';
import { NETWORKS, NetworkId } from '../lib/networks';
import { passwordStrength } from '../lib/password';

type Step = 'welcome' | 'terms' | 'password' | 'import' | 'done';
type Path = 'create' | 'import';

const STEPS: Record<Path, Step[]> = { create: ['welcome', 'terms', 'password', 'done'], import: ['welcome', 'terms', 'password', 'import', 'done'] };
const STEP_LABEL: Record<Step, string> = { welcome: '开始', terms: '安全须知', password: '钱包密码', import: '导入账户', done: '完成' };

/** Full-page (home.html#onboarding) create / import flow, MetaMask-style. */
export function Onboarding({ network, onFinished }: { network: NetworkId; onFinished: () => void }) {
  const [step, setStep] = useState<Step>('welcome');
  const [path, setPath] = useState<Path>('create');
  const steps = STEPS[path];
  return (
    <div className="ob">
      <div className="ob-brand"><img src="icons/icon48.png" alt="" /> BTS Wallet <span className="muted small">BitShares 浏览器钱包</span></div>
      {step !== 'welcome' && (
        <ol className="ob-steps" data-testid="ob-steps">
          {steps.slice(1).map((s) => <li key={s} className={s === step ? 'active' : steps.indexOf(s) < steps.indexOf(step) ? 'done' : ''}>{STEP_LABEL[s]}</li>)}
        </ol>
      )}
      <div className="ob-card" data-testid={`ob-${step}`}>
        {step === 'welcome' && <Welcome network={network} onPick={(p) => { setPath(p); setStep('terms'); }} />}
        {step === 'terms' && <Terms onBack={() => setStep('welcome')} onNext={() => setStep('password')} />}
        {step === 'password' && <CreatePassword path={path} onBack={() => setStep('terms')} onNext={() => setStep(path === 'import' ? 'import' : 'done')} />}
        {step === 'import' && <ImportAccount network={network} onNext={() => setStep('done')} />}
        {step === 'done' && <Done path={path} onOpen={onFinished} />}
      </div>
    </div>
  );
}

function Welcome({ network, onPick }: { network: NetworkId; onPick: (p: Path) => void }) {
  return (
    <>
      <h1 className="ob-title">欢迎使用 BTS Wallet</h1>
      <p className="muted">一个面向 BitShares 的浏览器扩展钱包。私钥只在本机加密保存,每次签名前都会把交易逐项解码给你确认。</p>
      <div className="ob-choices">
        <button className="ob-choice" data-testid="ob-create" onClick={() => onPick('create')}>
          <b>创建新钱包</b>
          <span className="muted">设置钱包密码,在本机创建加密保险库。之后可以在钱包里添加账户。</span>
        </button>
        <button className="ob-choice" data-testid="ob-import" onClick={() => onPick('import')}>
          <b>导入已有账户</b>
          <span className="muted">已有 BitShares 账户:用“账户名 + 密码”(参考钱包/云钱包)或 WIF 私钥导入。</span>
        </button>
      </div>
      <p className="muted small">当前网络:{NETWORKS[network].label}(创建后可在钱包顶部切换)。BitShares 账户需要在链上注册,本钱包暂不支持注册新账户。</p>
    </>
  );
}

function Terms({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const [agree, setAgree] = useState(false);
  return (
    <>
      <h1 className="ob-title">安全须知</h1>
      <ul className="ob-list">
        <li><b>这是未经第三方审计的早期版本(MVP)。</b>请只用小额资产,或先在测试网试用。</li>
        <li>私钥用你设置的<b>钱包密码</b>在本机加密(PBKDF2-SHA256 60 万次 + AES-256-GCM),不会上传到任何服务器。</li>
        <li><b>钱包密码无法找回。</b>忘记密码只能删除钱包后用账户密码或私钥重新导入,请另外妥善备份账户密码 / 私钥。</li>
        <li>任何人拿到你的账户密码或私钥,就能转走你的资产。本钱包和任何正规网站都<b>不会</b>向你索要它们。</li>
        <li>网站请求签名时会弹出确认窗口。请逐项核对操作内容;看不懂或标为“高风险”的请求请直接拒绝。</li>
        <li>本软件按 MIT 许可“按原样”提供,不提供任何担保,使用风险由你自行承担。</li>
      </ul>
      <label className="ob-check"><input type="checkbox" data-testid="ob-agree" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> 我已阅读并理解以上内容</label>
      <div className="ob-actions">
        <button onClick={onBack}>返回</button>
        <button className="primary" data-testid="ob-terms-next" disabled={!agree} onClick={onNext}>同意并继续</button>
      </div>
    </>
  );
}

function CreatePassword({ path, onBack, onNext }: { path: Path; onBack: () => void; onNext: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [ack, setAck] = useState(false);
  const { busy, error, setError, run } = useAsync();
  const st = passwordStrength(pw);
  const mismatch = pw2.length > 0 && pw !== pw2;
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (pw.length < 8) return setError('钱包密码至少 8 位');
      if (pw !== pw2) return setError('两次输入的密码不一致');
      void run(async () => { await send<WalletState>({ type: 'createWallet', password: pw }); setPw(''); setPw2(''); onNext(); });
    }}>
      <h1 className="ob-title">设置钱包密码</h1>
      <p className="muted">此密码用于在<b>这台电脑的这个浏览器</b>上加密和解锁钱包{path === 'import' ? ',和你 BitShares 账户的登录密码不是同一个东西' : ''}。</p>
      <div className="ob-form">
        <Field label="新密码(至少 8 位)">
          <input type="password" data-testid="ob-pw" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="new-password" />
        </Field>
        <div className={`strength s${st.score}`} data-testid="ob-strength" aria-live="polite">
          <div className="bar"><i /><i /><i /><i /></div>
          <span>密码强度:<b>{pw ? st.label : '-'}</b>{pw && st.tips.length ? ` · ${st.tips.join(';')}` : ''}</span>
        </div>
        <Field label="确认密码">
          <input type="password" data-testid="ob-pw2" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
        </Field>
        {mismatch ? <div className="hint err">两次输入不一致</div> : null}
        <label className="ob-check"><input type="checkbox" data-testid="ob-pw-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /> 我明白这个密码丢失后无法恢复</label>
      </div>
      <ErrorBox error={error} />
      <div className="ob-actions">
        <button type="button" onClick={onBack} disabled={busy}>返回</button>
        <button className="primary" type="submit" data-testid="ob-create-wallet" disabled={busy || !ack || pw.length < 8 || pw !== pw2}>{busy ? '正在加密…' : '创建钱包'}</button>
      </div>
    </form>
  );
}

function ImportAccount({ network, onNext }: { network: NetworkId; onNext: () => void }) {
  const [mode, setMode] = useState<'password' | 'wif'>('password');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const { busy, error, run } = useAsync();
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      void run(async () => {
        const r: any = mode === 'password'
          ? await send({ type: 'importAccountPassword', name, password: secret })
          : await send({ type: 'importWif', wif: secret });
        setSecret('');
        setAdded((a) => [...a, r?.name ? `${r.name} (${r.id})` : mode === 'password' ? name : '已导入']);
      });
    }}>
      <h1 className="ob-title">导入 BitShares 账户</h1>
      <p className="muted">网络:{NETWORKS[network].label}。导入时会和链上的账户权限比对,只保存与链上公钥匹配的私钥。</p>
      <div className="tabs">
        <button type="button" className={mode === 'password' ? 'tab active' : 'tab'} onClick={() => setMode('password')}>账户名 + 密码</button>
        <button type="button" className={mode === 'wif' ? 'tab active' : 'tab'} onClick={() => setMode('wif')}>WIF 私钥</button>
      </div>
      <div className="ob-form">
        {mode === 'password' && (
          <>
            <Field label="账户名"><input data-testid="ob-acc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 my-account" autoComplete="off" /></Field>
            <Field label="账户密码(参考钱包 / 云钱包登录密码)" hint="按参考钱包规则派生 owner / active / memo 私钥。">
              <input type="password" data-testid="ob-acc-pw" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
            </Field>
          </>
        )}
        {mode === 'wif' && (
          <Field label="WIF 私钥" hint="通过链上 get_key_references 查找该私钥对应的账户。">
            <input type="password" data-testid="ob-wif" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="5K…" autoComplete="off" />
          </Field>
        )}
      </div>
      {added.length ? <div className="ok" data-testid="ob-added">已导入:{added.join('、')}</div> : null}
      <ErrorBox error={error} />
      <div className="ob-actions">
        <button type="button" data-testid="ob-import-skip" onClick={onNext} disabled={busy}>{added.length ? '完成' : '跳过,稍后添加'}</button>
        <button className="primary" type="submit" data-testid="ob-import-submit" disabled={busy || !secret || (mode === 'password' && !name)}>{busy ? '正在校验…' : '导入'}</button>
      </div>
    </form>
  );
}

function Done({ path, onOpen }: { path: Path; onOpen: () => void }) {
  return (
    <>
      <div className="ob-done-icon">✓</div>
      <h1 className="ob-title">钱包已就绪</h1>
      <p className="muted">{path === 'create' ? '钱包已创建。现在可以在钱包里添加账户:账户名 + 密码、WIF 私钥或观察账户。' : '钱包已创建。之后也可以随时在钱包里继续添加账户。'}</p>
      <div className="ob-pin" data-testid="ob-pin">
        <b>把 BTS Wallet 固定到工具栏</b>
        <ol>
          <li>点击浏览器右上角的<b>扩展程序</b>图标(拼图形状 🧩)。</li>
          <li>在列表中找到 <b>BTS Wallet</b>,点击旁边的<b>图钉</b> 📌。</li>
          <li>之后点击工具栏上的 BTS Wallet 图标即可打开钱包。</li>
        </ol>
      </div>
      <div className="ob-actions">
        <button className="primary" data-testid="ob-open-wallet" onClick={onOpen}>打开钱包</button>
      </div>
    </>
  );
}
