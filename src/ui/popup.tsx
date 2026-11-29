import '../lib/hardening';
import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderSVG } from 'uqr';
import { send, useAsync, ErrorBox, Field } from './common';
import type { BalanceView, WalletState } from '../lib/messages';
import { NETWORKS, NetworkId } from '../lib/networks';
import { formatAmount } from '../lib/amount';
import { Onboarding } from './onboarding';
import { HistoryList } from './history';
import { PreferencesPanel, NodesPanel } from './settings-panels';
import type { SettingsView } from '../lib/messages';

/** home.html = full-page view (onboarding + expanded wallet); popup.html = toolbar popup */
const FULL = document.body.classList.contains('full');

type Screen = 'home' | 'add' | 'send' | 'receive' | 'settings';

function App() {
  const [state, setState] = useState<WalletState | null>(null);
  const [screen, setScreen] = useState<Screen>('home');
  const refresh = useCallback(async () => setState(await send<WalletState>({ type: 'getState' })), []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000); // reflect auto-lock
    return () => clearInterval(t);
  }, [refresh]);

  // once the full-page onboarding starts, keep it on screen until the user finishes (the
  // wallet becomes "initialized" halfway through, before the import / done steps)
  const [onboarding, setOnboarding] = useState(false);
  useEffect(() => { if (FULL && state && !state.initialized) setOnboarding(true); }, [state?.initialized]);

  if (!state) return <div className="center">加载中…</div>;
  if (onboarding || (FULL && !state.initialized)) {
    return <Onboarding network={state.network} onFinished={() => { history.replaceState(null, '', location.pathname); setOnboarding(false); void refresh(); }} />;
  }
  if (!state.initialized) return <OpenOnboarding />;
  if (FULL && location.hash === '#onboarding') history.replaceState(null, '', location.pathname);
  if (!state.unlocked) return <Unlock onDone={setState} />;
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  return (
    <div className="app">
      <Header state={state} onState={setState} />
      {screen === 'home' && (
        <Home state={state} onNav={setScreen} />
      )}
      {screen === 'add' && <AddAccount onDone={async () => { await refresh(); setScreen('home'); }} onBack={() => setScreen('home')} network={state.network} />}
      {screen === 'send' && account && <Send state={state} onBack={() => setScreen('home')} />}
      {screen === 'receive' && account && <Receive name={account.name} id={account.id} onBack={() => setScreen('home')} />}
      {screen === 'settings' && <Settings state={state} onState={setState} onBack={() => setScreen('home')} />}
    </div>
  );
}

function Header({ state, onState }: { state: WalletState; onState: (s: WalletState) => void }) {
  return (
    <header className="header">
      <div className="brand">BTS Wallet</div>
      <select
        aria-label="网络"
        value={state.network}
        onChange={async (e) => onState(await send({ type: 'setNetwork', network: e.target.value as NetworkId }))}
      >
        {Object.values(NETWORKS).map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
      </select>
      {!FULL && (
        <button className="link" title="在浏览器标签页中展开" aria-label="展开视图" data-testid="expand" onClick={async () => { await send({ type: 'openFullPage' }); window.close(); }}>⤢</button>
      )}
      <button className="link" onClick={async () => onState(await send({ type: 'lock' }))}>锁定</button>
    </header>
  );
}

/** Popup before a wallet exists: hand over to the full-page onboarding tab (MetaMask-style). */
function OpenOnboarding() {
  const [err, setErr] = useState<string | null>(null);
  const open = useCallback(() => {
    send({ type: 'openOnboarding' }).then(() => window.close(), (e) => setErr((e as Error).message));
  }, []);
  useEffect(() => { open(); }, [open]);
  return (
    <div className="page center-text" data-testid="popup-onboarding">
      <h1>欢迎使用 BTS Wallet</h1>
      <p className="muted">正在浏览器标签页中打开创建 / 导入钱包页面…</p>
      <ErrorBox error={err} />
      <button className="primary" onClick={open}>打开创建钱包页面</button>
    </div>
  );
}

function Unlock({ onDone }: { onDone: (s: WalletState) => void }) {
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAsync();
  return (
    <form className="page" onSubmit={(e) => { e.preventDefault(); void run(async () => onDone(await send({ type: 'unlock', password: pw }))); }}>
      <h1>解锁钱包</h1>
      <Field label="钱包密码"><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></Field>
      <ErrorBox error={error} />
      <button className="primary" disabled={busy} type="submit">{busy ? '解锁中…' : '解锁'}</button>
    </form>
  );
}

function Home({ state, onNav }: { state: WalletState; onNav: (s: Screen) => void }) {
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const [balances, setBalances] = useState<BalanceView[] | null>(null);
  const [hideZero, setHideZero] = useState(false);
  const { error, run } = useAsync();
  useEffect(() => {
    setBalances(null);
    if (account) void run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id })));
    void send<SettingsView>({ type: 'getSettings' }).then((s) => setHideZero(s.preferences.hideZeroBalances), () => {});
  }, [account?.id, state.network]);

  if (!account) {
    return (
      <div className="page">
        <p>当前网络下还没有账户。</p>
        <button className="primary" onClick={() => onNav('add')}>添加账户</button>
      </div>
    );
  }
  return (
    <div className="page">
      <AccountSelect state={state} />
      <div className="account-card">
        <div className="account-name">{account.name}</div>
        <div className="muted">{account.id}{account.watchOnly ? ' · 观察账户(无私钥)' : ''}</div>
      </div>
      <div className="actions">
        <button className="primary" disabled={account.watchOnly} onClick={() => onNav('send')}>发送</button>
        <button onClick={() => onNav('receive')}>接收</button>
        <button onClick={() => onNav('add')}>添加账户</button>
        <button onClick={() => onNav('settings')}>设置</button>
      </div>
      <h2>资产</h2>
      <ErrorBox error={error} />
      {balances === null && !error ? <div className="muted">正在从节点读取余额…</div> : null}
      {balances && balances.length === 0 ? <div className="muted">无余额</div> : null}
      <ul className="balances" data-testid="balances">
        {(balances ?? []).filter((b) => !hideZero || String(b.amount) !== '0').map((b) => (
          <li key={b.asset_id}>
            <span className="sym">{b.symbol}</span>
            <span className="amt">{formatAmount(b.amount, b.precision)}</span>
            <span className="muted small">{b.asset_id}</span>
          </li>
        ))}
      </ul>
      <div className="muted small">节点:{state.node ?? '未连接'}</div>
      <h2>活动</h2>
      <HistoryList accountId={account.id} network={state.network} />
    </div>
  );
}

function AccountSelect({ state }: { state: WalletState }) {
  if (state.accounts.length < 2) return null;
  return (
    <select
      aria-label="账户"
      value={state.selectedAccountId ?? ''}
      onChange={async (e) => { await send({ type: 'selectAccount', id: e.target.value }); location.reload(); }}
    >
      {state.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.watchOnly ? '(观察)' : ''}</option>)}
    </select>
  );
}

function AddAccount({ onDone, onBack, network }: { onDone: () => void; onBack: () => void; network: NetworkId }) {
  const [mode, setMode] = useState<'password' | 'wif' | 'watch'>('password');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const { busy, error, run } = useAsync();
  async function submit() {
    if (mode === 'password') await send({ type: 'importAccountPassword', name, password: secret });
    else if (mode === 'wif') await send({ type: 'importWif', wif: secret });
    else await send({ type: 'addWatchOnly', name });
    setSecret('');
    onDone();
  }
  return (
    <div className="page">
      <h1>添加账户 <span className="muted small">({NETWORKS[network].label})</span></h1>
      <div className="tabs">
        <button className={mode === 'password' ? 'tab active' : 'tab'} onClick={() => setMode('password')}>账户名+密码</button>
        <button className={mode === 'wif' ? 'tab active' : 'tab'} onClick={() => setMode('wif')}>WIF 私钥</button>
        <button className={mode === 'watch' ? 'tab active' : 'tab'} onClick={() => setMode('watch')}>观察账户</button>
      </div>
      {mode !== 'wif' && <Field label="账户名"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 committee-account" /></Field>}
      {mode === 'password' && (
        <Field label="账户密码(参考钱包/云钱包登录密码)" hint="按参考钱包规则派生 owner/active/memo 私钥,并与链上权限比对;只保存匹配的密钥。">
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
      )}
      {mode === 'wif' && (
        <Field label="WIF 私钥" hint="通过链上 get_key_references 查找该私钥对应的账户。">
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="5K..." />
        </Field>
      )}
      {mode === 'watch' && <p className="muted">观察账户只保存账户名,用于查看余额,无法签名。</p>}
      <ErrorBox error={error} />
      <div className="row">
        <button onClick={onBack}>返回</button>
        <button className="primary" disabled={busy} onClick={() => void run(submit)}>{busy ? '处理中…' : '添加'}</button>
      </div>
    </div>
  );
}

function Send({ state, onBack }: { state: WalletState; onBack: () => void }) {
  const account = state.accounts.find((a) => a.id === state.selectedAccountId)!;
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [to, setTo] = useState('');
  const [assetId, setAssetId] = useState('1.3.0');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAsync();
  useEffect(() => {
    void run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id })));
  }, [account.id]);
  const hasMemoKey = account.pubs.some((p) => p.role === 'memo');
  return (
    <div className="page">
      <h1>发送</h1>
      <p className="muted">从 {account.name}</p>
      <Field label="收款账户名"><input value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      <Field label="资产">
        <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
          {balances.map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol}(余额 {formatAmount(b.amount, b.precision)})</option>)}
          {balances.length === 0 ? <option value="1.3.0">{NETWORKS[state.network].coreSymbol}</option> : null}
        </select>
      </Field>
      <Field label="金额"><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></Field>
      <Field label="备注(可选,使用 memo 密钥加密)" hint={hasMemoKey ? undefined : '本钱包没有该账户的 memo 私钥,无法附加备注'}>
        <input value={memo} onChange={(e) => setMemo(e.target.value)} disabled={!hasMemoKey} />
      </Field>
      <ErrorBox error={error} />
      {sent ? <div className="ok">已打开确认窗口,请在其中核对并确认。</div> : null}
      <div className="row">
        <button onClick={onBack}>返回</button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => void run(async () => {
            await send({ type: 'prepareTransfer', from: account.id, to, assetId, amount, memo: memo || undefined });
            setSent(true);
          })}
        >{busy ? '构建交易…' : '下一步:确认'}</button>
      </div>
    </div>
  );
}

function Receive({ name, id, onBack }: { name: string; id: string; onBack: () => void }) {
  const svg = renderSVG(name, { border: 2 });
  return (
    <div className="page">
      <h1>接收</h1>
      <p className="muted">向此账户名转账即可。BitShares 使用账户名收款。</p>
      <div className="qr" data-testid="qr" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="account-card center-text">
        <div className="account-name">{name}</div>
        <div className="muted">{id}</div>
      </div>
      <div className="row">
        <button onClick={onBack}>返回</button>
        <button className="primary" onClick={() => void navigator.clipboard.writeText(name)}>复制账户名</button>
      </div>
    </div>
  );
}

function Settings({ state, onState, onBack }: { state: WalletState; onState: (s: WalletState) => void; onBack: () => void }) {
  const [perms, setPerms] = useState<Record<string, Record<string, string[]>>>({});
  const { error, run } = useAsync();
  useEffect(() => { void run(async () => setPerms(await send({ type: 'listPermissions' }))); }, []);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  return (
    <div className="page">
      <h1>设置</h1>
      <PreferencesPanel />
      <NodesPanel network={state.network} />
      <h2>已连接站点</h2>
      {Object.keys(perms).length === 0 ? <div className="muted">无</div> : null}
      <ul className="list">
        {Object.entries(perms).map(([origin, nets]) => (
          <li key={origin}>
            <span>{origin}<br /><span className="muted small">{Object.entries(nets).map(([n, ids]) => `${n}: ${ids.join(', ')}`).join(' · ')}</span></span>
            <button className="link" onClick={() => void run(async () => setPerms(await send({ type: 'revokePermission', origin })))}>撤销</button>
          </li>
        ))}
      </ul>
      {account && (
        <>
          <h2>当前账户</h2>
          <div className="muted small">{account.pubs.map((p) => `${p.role}: ${p.pub}`).join('\n') || '(观察账户)'}</div>
          <button className="danger" onClick={() => void run(async () => { if (confirm(`从钱包中移除 ${account.name}?`)) onState(await send({ type: 'removeAccount', id: account.id })); })}>
            从钱包移除此账户
          </button>
        </>
      )}
      <ErrorBox error={error} />
      <button onClick={onBack}>返回</button>
    </div>
  );
}

if (FULL) document.title = 'BTS Wallet';
createRoot(document.getElementById('root')!).render(<App />);
