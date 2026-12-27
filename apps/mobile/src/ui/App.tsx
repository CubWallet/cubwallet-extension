import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { renderSVG } from 'uqr';
import { formatAmount } from '../../../../src/lib/amount';
import { networkTitle } from '../../../../src/lib/networks';
import { MIN_NEW_PASSWORD_LENGTH, passwordStrength } from '../../../../src/lib/password';
import { BrowserController, hostOf } from '../core/browser-controller';
import { MobileEngine } from '../core/engine';
import type { AccountMeta, ApprovalRequest, BalanceView, Contact, HistoryRow, Language, WalletSnapshot } from '../core/types';
import {
  biometricAvailable, copyText, createPersistentStore, DappBrowser, disableBiometric,
  enableBiometric, isNative, unlockBiometric,
} from '../platform/native';
import { I18nProvider, useT } from './i18n';

type Tab = 'wallet' | 'browser' | 'activity' | 'settings';
type Screen =
  | { name: 'boot' }
  | { name: 'welcome' }
  | { name: 'password'; path: 'create' | 'import' }
  | { name: 'create-account'; password: string }
  | { name: 'import-account'; password: string }
  | { name: 'lock' }
  | { name: 'main' }
  | { name: 'send' }
  | { name: 'accounts' }
  | { name: 'permissions' }
  | { name: 'nodes' }
  | { name: 'backup' };

export function App() {
  const engineRef = useRef<MobileEngine | null>(null);
  const browserRef = useRef(new BrowserController());
  const [ready, setReady] = useState(false);
  const [snap, setSnap] = useState<WalletSnapshot | null>(null);
  const [screen, setScreen] = useState<Screen>({ name: 'boot' });
  const [tab, setTab] = useState<Tab>('wallet');
  const [tick, setTick] = useState(0);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [accountSheet, setAccountSheet] = useState(false);
  const [bioOk, setBioOk] = useState(false);

  const refresh = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = await engine.snapshot();
    setSnap(next);
    setTick((n) => n + 1);
    if (!next.initialized) setScreen({ name: 'welcome' });
    else if (!next.unlocked) setScreen((s) => (s.name === 'boot' || s.name === 'main' || s.name === 'lock' ? { name: 'lock' } : s));
    else setScreen((s) => (s.name === 'boot' || s.name === 'lock' || s.name === 'welcome' ? { name: 'main' } : s));
  }, []);

  useEffect(() => {
    let unsub = () => {};
    void (async () => {
      const store = await createPersistentStore();
      const engine = new MobileEngine(store);
      engineRef.current = engine;
      unsub = engine.subscribe(() => { void refresh(); });
      setBioOk(await biometricAvailable());
      await refresh();
      setReady(true);
      try { await engine.connect(); } catch { /* node may be offline at first paint */ }
      await refresh();
    })();
    const onHide = () => { if (document.visibilityState === 'hidden') engineRef.current?.lock(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { unsub(); document.removeEventListener('visibilitychange', onHide); };
  }, [refresh]);

  useEffect(() => {
    const goBack = () => {
      if (engineRef.current?.pendingApproval) { engineRef.current.rejectPending(); return true; }
      if (receiveOpen) { setReceiveOpen(false); return true; }
      if (accountSheet) { setAccountSheet(false); return true; }
      if (screen.name !== 'main' && screen.name !== 'lock' && screen.name !== 'welcome' && screen.name !== 'boot') {
        setScreen(snap?.unlocked ? { name: 'main' } : snap?.initialized ? { name: 'lock' } : { name: 'welcome' });
        return true;
      }
      return false;
    };
    const onPop = () => { goBack(); };
    window.addEventListener('popstate', onPop);
    let remove = () => {};
    if (isNative()) {
      void CapApp.addListener('backButton', () => {
        if (!goBack()) void CapApp.exitApp();
      }).then((h) => { remove = () => { void h.remove(); }; });
    }
    return () => { window.removeEventListener('popstate', onPop); remove(); };
  }, [screen, receiveOpen, accountSheet, snap]);

  useEffect(() => {
    if (!isNative() || !engineRef.current) return;
    if (engineRef.current.pendingApproval || receiveOpen || accountSheet || screen.name !== 'main' || tab !== 'browser') {
      void DappBrowser.hide();
    }
  }, [tick, screen, tab, receiveOpen, accountSheet]);

  if (!ready || !engineRef.current || !snap) {
    return <div className="welcome center"><p>CubWallet</p></div>;
  }

  const engine = engineRef.current;
  const lang = snap.language;

  return (
    <I18nProvider lang={lang}>
      <div className="app" onPointerDown={() => engine.touch()}>
        {screen.name === 'welcome' && <Welcome onCreate={() => setScreen({ name: 'password', path: 'create' })} onImport={() => setScreen({ name: 'password', path: 'import' })} onLang={(l) => void engine.setLanguage(l).then(refresh)} />}
        {screen.name === 'password' && (
          <PasswordStep
            onBack={() => setScreen({ name: 'welcome' })}
            onDone={async (pw) => {
              await engine.createWallet(pw);
              setScreen(screen.path === 'create' ? { name: 'create-account', password: pw } : { name: 'import-account', password: pw });
            }}
          />
        )}
        {screen.name === 'create-account' && <CreateAccount engine={engine} password={screen.password} onDone={() => { setScreen({ name: 'main' }); void refresh(); }} onSkip={() => { setScreen({ name: 'main' }); void refresh(); }} />}
        {screen.name === 'import-account' && <ImportAccount engine={engine} password={screen.password} onDone={() => { setScreen({ name: 'main' }); void refresh(); }} />}
        {screen.name === 'lock' && (
          <LockScreen
            bioOk={bioOk && snap.biometricEnabled}
            onUnlock={async (pw) => { await engine.unlock(pw); await engine.connect().catch(() => undefined); await refresh(); }}
            onBio={async () => {
              const secret = await unlockBiometric();
              await engine.unlockWithSessionKey(secret);
              await engine.connect().catch(() => undefined);
              await refresh();
            }}
          />
        )}
        {screen.name === 'main' && (
          <>
            <div className="app-main">
              {tab === 'wallet' && (
                <WalletHome
                  engine={engine}
                  snap={snap}
                  tick={tick}
                  onAccounts={() => setAccountSheet(true)}
                  onSend={() => setScreen({ name: 'send' })}
                  onReceive={() => setReceiveOpen(true)}
                  onSwap={() => { browserRef.current.open('https://bitshares-tool.deed.page/'); setTab('browser'); setTick((n) => n + 1); }}
                />
              )}
              {tab === 'browser' && <BrowserTab engine={engine} browser={browserRef.current} tick={tick} onTick={() => setTick((n) => n + 1)} />}
              {tab === 'activity' && <ActivityTab engine={engine} snap={snap} />}
              {tab === 'settings' && (
                <SettingsHome
                  snap={snap}
                  onAccounts={() => setScreen({ name: 'accounts' })}
                  onPermissions={() => setScreen({ name: 'permissions' })}
                  onNodes={() => setScreen({ name: 'nodes' })}
                  onBackup={() => setScreen({ name: 'backup' })}
                  onLock={() => engine.lock()}
                  onAutoLock={(m) => void engine.setAutoLockMinutes(m).then(refresh)}
                  onLang={(l) => void engine.setLanguage(l).then(refresh)}
                  bioOk={bioOk}
                  onBio={async (on) => {
                    if (on) {
                      const secret = engine.exportSessionKey();
                      if (!secret) throw new Error('请先解锁');
                      await enableBiometric(secret);
                      await engine.enableBiometricFlag(true);
                    } else {
                      await disableBiometric();
                      await engine.enableBiometricFlag(false);
                    }
                    await refresh();
                  }}
                />
              )}
            </div>
            <nav className="tabbar">
              {([['wallet', '钱包', 'Wallet'], ['browser', '浏览器', 'Browser'], ['activity', '活动', 'Activity'], ['settings', '设置', 'Settings']] as const).map(([id, zh, en]) => (
                <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{lang === 'en' ? en : zh}</button>
              ))}
            </nav>
          </>
        )}
        {screen.name === 'send' && <SendFlow engine={engine} snap={snap} onBack={() => setScreen({ name: 'main' })} />}
        {screen.name === 'accounts' && <AccountsPage engine={engine} snap={snap} onBack={() => setScreen({ name: 'main' })} onImport={() => setScreen({ name: 'import-account', password: '' })} />}
        {screen.name === 'permissions' && <PermissionsPage engine={engine} onBack={() => setScreen({ name: 'main' })} />}
        {screen.name === 'nodes' && <NodesPage engine={engine} snap={snap} onBack={() => setScreen({ name: 'main' })} />}
        {screen.name === 'backup' && <BackupPage engine={engine} snap={snap} onBack={() => setScreen({ name: 'main' })} />}
        {receiveOpen && snap.selectedAccountId && <ReceiveSheet snap={snap} onClose={() => setReceiveOpen(false)} />}
        {accountSheet && <AccountSheet engine={engine} snap={snap} onClose={() => setAccountSheet(false)} onManage={() => { setAccountSheet(false); setScreen({ name: 'accounts' }); }} />}
        {engine.pendingApproval && <ApprovalSheet engine={engine} approval={engine.pendingApproval} />}
      </div>
    </I18nProvider>
  );
}

function Welcome({ onCreate, onImport, onLang }: { onCreate: () => void; onImport: () => void; onLang: (l: Language) => void }) {
  const { t, lang } = useT();
  return (
    <div className="welcome">
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button className="btn ghost" style={{ width: 'auto', minHeight: 36 }} onClick={() => onLang(lang === 'zh' ? 'en' : 'zh')}>{lang === 'zh' ? 'English' : '中文'}</button>
      </div>
      <div className="center" style={{ marginTop: 24 }}>
        <img className="logo" src="./logo.png" alt="" />
        <h1 className="h1" style={{ marginTop: 16 }}>{t('欢迎使用小熊钱包', 'Welcome to CubWallet')}</h1>
        <p className="muted">{t('面向 BitShares 的手机钱包。私钥只加密保存在这台设备上。', 'A BitShares mobile wallet. Keys stay encrypted on this device.')}</p>
      </div>
      <div className="stack" style={{ marginTop: 'auto' }}>
        <button className="btn primary" onClick={onCreate}>{t('创建新钱包', 'Create a new wallet')}</button>
        <button className="btn" onClick={onImport}>{t('导入已有账户', 'Import an existing account')}</button>
      </div>
    </div>
  );
}

function PasswordStep({ onBack, onDone }: { onBack: () => void; onDone: (pw: string) => Promise<void> }) {
  const { t } = useT();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const st = passwordStrength(pw);
  return (
    <div className="pad stack">
      <button className="btn ghost" style={{ width: 'auto' }} onClick={onBack}>{t('返回', 'Back')}</button>
      <h2 className="h2">{t('设置钱包密码', 'Create a wallet password')}</h2>
      <p className="muted small">{t('密码用于加密本机保险库，无法找回。', 'This password encrypts the vault on this device and cannot be recovered.')}</p>
      <label className="field"><span>{t('新密码', 'New password')}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
      <label className="field"><span>{t('确认密码', 'Confirm password')}</span><input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
      <p className="small muted">{t('强度', 'Strength')}: {st.label}</p>
      <label className="small"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t('我理解密码丢失后无法恢复钱包', 'I understand the wallet cannot be recovered if I lose this password')}</label>
      {err && <p className="error">{err}</p>}
      <button className="btn primary" disabled={busy || pw.length < MIN_NEW_PASSWORD_LENGTH || pw !== pw2 || !ack} onClick={() => {
        setBusy(true); setErr('');
        void onDone(pw).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false));
      }}>{t('继续', 'Continue')}</button>
    </div>
  );
}

function CreateAccount({ engine, password, onDone, onSkip }: { engine: MobileEngine; password: string; onDone: () => void; onSkip: () => void }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const words = useMemo(() => engine.generateCreatePhrase(), [engine]);
  const [confirmed, setConfirmed] = useState(false);
  const [pubs, setPubs] = useState<{ owner: string; active: string; memo: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="pad stack">
      <h2 className="h2">{t('创建账户', 'Create account')}</h2>
      <p className="muted small">{t('将生成 12 词备份短语。账户需已在链上注册后才能导入本钱包。', 'A 12-word backup phrase will be generated. The account must already exist on chain before it can be imported.')}</p>
      <label className="field"><span>{t('账户名', 'Account name')}</span><input value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="none" /></label>
      <div className="phrase">{words.map((w, i) => <div key={w + i}>{i + 1}. {w}</div>)}</div>
      <label className="small"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> {t('我已抄写下备份短语', 'I have written down the backup phrase')}</label>
      {pubs && (
        <div className="card small">
          <div>owner: {pubs.owner}</div>
          <div>active: {pubs.active}</div>
          <div>memo: {pubs.memo}</div>
        </div>
      )}
      {err && <p className="error">{err}</p>}
      <button className="btn primary" disabled={!confirmed || busy} onClick={() => {
        setBusy(true); setErr('');
        void engine.createAccountFromPhrase(name, words, password).then(onDone).catch((e) => {
          const ex = e as Error & { pubs?: { owner: string; active: string; memo: string } };
          if (ex.pubs) setPubs(ex.pubs);
          setErr(ex.message);
        }).finally(() => setBusy(false));
      }}>{pubs ? t('已完成注册，导入账户', 'Registered, import account') : t('创建并导入', 'Create and import')}</button>
      <button className="btn ghost" onClick={onSkip}>{t('稍后导入账户', 'Import an account later')}</button>
    </div>
  );
}

function ImportAccount({ engine, password, onDone }: { engine: MobileEngine; password: string; onDone: () => void }) {
  const { t } = useT();
  const [mode, setMode] = useState<'password' | 'brain' | 'wif' | 'watch'>('password');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [walletPw, setWalletPw] = useState(password);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [hits, setHits] = useState<{ id: string; name: string }[] | null>(null);
  return (
    <div className="pad stack">
      <h2 className="h2">{t('导入账户', 'Import account')}</h2>
      <div className="tabs-line">
        {([['password', '密码', 'Password'], ['brain', '助记词', 'Phrase'], ['wif', 'WIF', 'WIF'], ['watch', '观察', 'Watch']] as const).map(([id, zh, en]) => (
          <button key={id} className={mode === id ? 'on' : ''} onClick={() => { setMode(id); setHits(null); }}>{t(zh, en)}</button>
        ))}
      </div>
      {mode !== 'wif' && mode !== 'brain' && <label className="field"><span>{t('账户名', 'Account name')}</span><input value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="none" /></label>}
      {mode !== 'watch' && <label className="field"><span>{mode === 'wif' ? 'WIF' : t('密码或助记词', 'Password or phrase')}</span><textarea value={secret} onChange={(e) => setSecret(e.target.value)} /></label>}
      {mode !== 'watch' && <label className="field"><span>{t('钱包密码（保存 owner 时需要）', 'Wallet password (needed to store owner key)')}</span><input type="password" value={walletPw} onChange={(e) => setWalletPw(e.target.value)} /></label>}
      {hits && hits.map((h) => <button key={h.id} className="btn" onClick={() => {
        setBusy(true);
        void engine.importBrainKey(secret, h.id, walletPw || undefined).then(onDone).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false));
      }}>{h.name}</button>)}
      {err && <p className="error">{err}</p>}
      <button className="btn primary" disabled={busy} onClick={() => {
        setBusy(true); setErr('');
        void (async () => {
          if (!engine.snapshot) return;
          const snap = await engine.snapshot();
          if (!snap.unlocked && walletPw) await engine.unlock(walletPw);
          if (mode === 'password') await engine.importAccountPassword(name, secret, walletPw || undefined);
          else if (mode === 'wif') await engine.importWif(secret, walletPw || undefined);
          else if (mode === 'watch') await engine.addWatchOnly(name);
          else {
            const found = await engine.lookupBrainKey(secret);
            if (found.length === 1) await engine.importBrainKey(secret, found[0]!.id, walletPw || undefined);
            else { setHits(found); return; }
          }
          onDone();
        })().catch((e) => setErr((e as Error).message)).finally(() => setBusy(false));
      }}>{t('导入', 'Import')}</button>
    </div>
  );
}

function LockScreen({ onUnlock, onBio, bioOk }: { onUnlock: (pw: string) => Promise<void>; onBio: () => Promise<void>; bioOk: boolean }) {
  const { t } = useT();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="welcome">
      <div className="center" style={{ marginTop: 48 }}>
        <h1 className="h1">{t('钱包已锁定', 'Wallet locked')}</h1>
        <p className="muted">{t('输入密码以继续', 'Enter your password to continue')}</p>
      </div>
      <label className="field"><span>{t('密码', 'Password')}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void onUnlock(pw).catch((err) => setErr((err as Error).message)); }} /></label>
      {err && <p className="error">{err}</p>}
      <button className="btn primary" onClick={() => void onUnlock(pw).catch((e) => setErr((e as Error).message))}>{t('解锁', 'Unlock')}</button>
      {bioOk && <button className="btn" onClick={() => void onBio().catch((e) => setErr((e as Error).message))}>{t('使用生物识别解锁', 'Unlock with biometrics')}</button>}
    </div>
  );
}

function WalletHome({ engine, snap, tick, onAccounts, onSend, onReceive, onSwap }: {
  engine: MobileEngine; snap: WalletSnapshot; tick: number;
  onAccounts: () => void; onSend: () => void; onReceive: () => void; onSwap: () => void;
}) {
  const { t, lang } = useT();
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [pane, setPane] = useState<'assets' | 'history'>('assets');
  const account = snap.accounts.find((a) => a.id === snap.selectedAccountId);
  useEffect(() => {
    void engine.getBalances().then(setBalances).catch(() => setBalances([]));
    void engine.getHistory().then(setHistory).catch(() => setHistory([]));
  }, [engine, snap.selectedAccountId, tick]);
  const core = balances.find((b) => b.asset_id === '1.3.0');
  return (
    <>
      <div className="topbar">
        <button className="pill" onClick={onAccounts}>
          <strong>{account?.label || account?.name || t('账户', 'Account')}</strong>
          <span className="muted small">{account?.name}</span>
        </button>
        <div className="pill">
          <span className={`dot ${snap.node ? 'on' : ''}`} />
          <span className="small">{networkTitle(snap.network, lang)}</span>
        </div>
      </div>
      <div className="hero">
        <div className="muted small">{t('总览', 'Portfolio')}</div>
        <div className="balance">{core ? `${formatAmount(core.amount, core.precision)} ${core.symbol}` : '—'}</div>
        <div className="muted small">{snap.node ?? t('节点未连接', 'Node offline')}</div>
      </div>
      <div className="actions">
        <button className="action" onClick={onSend}><strong>↑</strong><span>{t('发送', 'Send')}</span></button>
        <button className="action" onClick={onReceive}><strong>↓</strong><span>{t('接收', 'Receive')}</span></button>
        <button className="action" onClick={onSwap}><strong>⇄</strong><span>{t('兑换', 'Swap')}</span></button>
        <button className="action" onClick={() => void engine.connect()}><strong>↻</strong><span>{t('刷新', 'Refresh')}</span></button>
      </div>
      <div className="tabs-line">
        <button className={pane === 'assets' ? 'on' : ''} onClick={() => setPane('assets')}>{t('资产', 'Assets')}</button>
        <button className={pane === 'history' ? 'on' : ''} onClick={() => setPane('history')}>{t('活动', 'Activity')}</button>
      </div>
      <div className="list">
        {pane === 'assets' && balances.map((b) => (
          <div className="row" key={b.asset_id}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <div className="asset-icon">{b.symbol.slice(0, 1)}</div>
              <div><div>{b.symbol}</div><div className="muted small">{b.asset_id}</div></div>
            </div>
            <strong>{formatAmount(b.amount, b.precision)}</strong>
          </div>
        ))}
        {pane === 'history' && history.map((h) => (
          <div className="row" key={h.id}><div>{h.brief}</div><span className="muted small">{h.time ?? ''}</span></div>
        ))}
        {pane === 'assets' && !balances.length && <p className="muted pad">{t('暂无资产或尚未连上节点', 'No assets yet, or the node is offline')}</p>}
      </div>
    </>
  );
}

function ReceiveSheet({ snap, onClose }: { snap: WalletSnapshot; onClose: () => void }) {
  const { t } = useT();
  const account = snap.accounts.find((a) => a.id === snap.selectedAccountId)!;
  const svg = renderSVG(account.name, { border: 2 });
  return (
    <div className="sheet-mask" onClick={onClose}>
      <div className="sheet center" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <h2 className="h2">{t('接收', 'Receive')}</h2>
        <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <p><strong>{account.name}</strong></p>
        <p className="muted small">{account.id}</p>
        <button className="btn primary" onClick={() => void copyText(account.name)}>{t('复制账户名', 'Copy account name')}</button>
      </div>
    </div>
  );
}

function AccountSheet({ engine, snap, onClose, onManage }: { engine: MobileEngine; snap: WalletSnapshot; onClose: () => void; onManage: () => void }) {
  const { t } = useT();
  return (
    <div className="sheet-mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <h2 className="h2">{t('切换账户', 'Switch account')}</h2>
        {snap.accounts.map((a) => (
          <button key={a.id} className="row" style={{ width: '100%', background: 'none', border: 0 }} onClick={() => void engine.selectAccount(a.id).then(onClose)}>
            <div><div>{a.label || a.name}</div><div className="muted small">{a.name}</div></div>
            {a.id === snap.selectedAccountId ? <span>✓</span> : null}
          </button>
        ))}
        <button className="btn" onClick={onManage}>{t('管理账户', 'Manage accounts')}</button>
      </div>
    </div>
  );
}

function SendFlow({ engine, snap, onBack }: { engine: MobileEngine; snap: WalletSnapshot; onBack: () => void }) {
  const { t } = useT();
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [assetId, setAssetId] = useState('1.3.0');
  const [memo, setMemo] = useState('');
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [hints, setHints] = useState<{ id: string; name: string }[]>([]);
  const [checked, setChecked] = useState('');
  const [preview, setPreview] = useState<{ feeText: string; toName: string } | null>(null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  useEffect(() => { void engine.getBalances().then(setBalances); }, [engine, snap.selectedAccountId]);
  useEffect(() => { void engine.getContacts().then(setContacts); }, [engine]);
  useEffect(() => {
    const q = to.trim();
    if (q.length < 1) { setHints([]); setChecked(''); return; }
    const timer = setTimeout(() => {
      void engine.suggestAccounts(q).then(setHints).catch(() => setHints([]));
      void engine.lookupAccount(q).then((acc) => setChecked(acc ? acc.name : '')).catch(() => setChecked(''));
    }, 250);
    return () => clearTimeout(timer);
  }, [engine, to]);
  return (
    <div className="app-main no-tabs pad stack">
      <button className="btn ghost" style={{ width: 'auto' }} onClick={onBack}>{t('返回', 'Back')}</button>
      <h2 className="h2">{t('发送', 'Send')}</h2>
      <label className="field"><span>{t('收款账户', 'Recipient')}</span><input value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }} autoCapitalize="none" /></label>
      {checked && <p className="small muted">{t('已确认账户', 'Account found')}: {checked}</p>}
      {contacts.length > 0 && (
        <div className="stack">
          {contacts.map((c) => (
            <button key={c.name} className="btn ghost" onClick={() => { setTo(c.name); setPreview(null); }}>{c.label || c.name}</button>
          ))}
        </div>
      )}
      {hints.map((h) => (
        <button key={h.id} className="btn ghost" onClick={() => { setTo(h.name); setPreview(null); }}>{h.name}</button>
      ))}
      <label className="field"><span>{t('资产', 'Asset')}</span>
        <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
          {balances.map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol}</option>)}
        </select>
      </label>
      <label className="field"><span>{t('数量', 'Amount')}</span><input value={amount} onChange={(e) => { setAmount(e.target.value); setPreview(null); }} inputMode="decimal" /></label>
      <label className="field"><span>{t('备注（可选）', 'Memo (optional)')}</span><input value={memo} onChange={(e) => setMemo(e.target.value)} /></label>
      {preview && <div className="card"><div>{t('收款账户', 'Recipient')}: {preview.toName}</div><div>{t('手续费', 'Fee')}: {preview.feeText}</div></div>}
      {err && <p className="error">{err}</p>}
      {ok && <p>{ok}</p>}
      {!preview ? (
        <button className="btn primary" onClick={() => {
          setErr('');
          void engine.previewTransfer({ to, assetId, amount, memo }).then((p) => setPreview({ feeText: p.feeText, toName: p.toName })).catch((e) => setErr((e as Error).message));
        }}>{t('预览手续费', 'Preview fee')}</button>
      ) : (
        <button className="btn primary" onClick={() => {
          setErr('');
          void engine.sendTransfer({ to, assetId, amount, memo }).then(async (r) => {
            await engine.saveContact({ name: preview.toName });
            setOk(`${t('已提交', 'Submitted')} ${r.txid}`);
          }).catch((e) => setErr((e as Error).message));
        }}>{t('确认并签名', 'Confirm and sign')}</button>
      )}
    </div>
  );
}

function BrowserTab({ engine, browser, tick, onTick }: { engine: MobileEngine; browser: BrowserController; tick: number; onTick: () => void }) {
  const { t } = useT();
  const [url, setUrl] = useState(browser.active?.url ?? '');
  const [tabsOpen, setTabsOpen] = useState(false);
  const [overlayHidden, setOverlayHidden] = useState(false);
  const active = browser.active;
  const approvalOpen = !!engine.pendingApproval;

  useEffect(() => {
    if (!isNative()) return;
    let remove = () => {};
    void DappBrowser.addListener('dappRequest', (ev: { id: number; method: string; params?: unknown; origin: string; tabId: string }) => {
      void engine.handleDapp(ev.origin, ev.method, ev.params).then(
        (result) => DappBrowser.reply({ id: ev.id, result }),
        (e) => DappBrowser.reply({ id: ev.id, error: (e as Error).message }),
      );
    }).then((h) => { remove = h.remove; });
    void DappBrowser.addListener('nav', (ev: { tabId?: string; url?: string; title?: string; canGoBack?: boolean; canGoForward?: boolean; hidden?: boolean; openTabs?: boolean }) => {
      if (ev.openTabs) { setTabsOpen(true); setOverlayHidden(true); return; }
      if (ev.hidden) { setOverlayHidden(true); return; }
      if (!ev.tabId || !ev.url) return;
      browser.update(ev.tabId, { url: ev.url, title: ev.title || hostOf(ev.url), canGoBack: !!ev.canGoBack, canGoForward: !!ev.canGoForward });
      if (browser.activeId === ev.tabId) setUrl(ev.url);
      onTick();
    }).then((h) => {
      const prev = remove;
      remove = () => { prev(); void h.remove(); };
    });
    return () => remove();
  }, [engine, browser, onTick]);

  useEffect(() => {
    if (!isNative()) return;
    if (approvalOpen || tabsOpen) {
      void DappBrowser.hide();
      return;
    }
    if (active && !overlayHidden) void DappBrowser.show({ tabId: active.id });
    else if (!active) void DappBrowser.hide();
  }, [active?.id, tick, approvalOpen, tabsOpen, overlayHidden]);

  useEffect(() => () => { if (isNative()) void DappBrowser.hide(); }, []);

  const open = (href: string) => {
    const tab = browser.open(href);
    setUrl(tab.url);
    setOverlayHidden(false);
    onTick();
    if (isNative()) void DappBrowser.open({ tabId: tab.id, url: tab.url });
  };

  return (
    <>
      <div className="browser-bar">
        <button className="icon-btn" onClick={() => active && isNative() && void DappBrowser.goBack({ tabId: active.id })}>‹</button>
        <button className="icon-btn" onClick={() => active && isNative() && void DappBrowser.goForward({ tabId: active.id })}>›</button>
        <input value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') open(url); }} placeholder={t('输入网址', 'Enter URL')} />
        <button className="icon-btn" onClick={() => active && isNative() && void DappBrowser.reload({ tabId: active.id })}>↻</button>
        <button className="icon-btn" onClick={() => setTabsOpen(true)}>{browser.tabs.length || '+'}</button>
      </div>
      {!active && (
        <div className="pad">
          <h2 className="h2">{t('浏览器', 'Browser')}</h2>
          {!isNative() && <p className="muted small">{t('内置浏览器在安卓 App 中打开独立 WebView，并注入 window.cubwallet。', 'The in-app browser opens a dedicated WebView on Android and injects window.cubwallet.')}</p>}
          {browser.shortcuts.map((s) => (
            <button key={s.url} className="shortcut" style={{ width: '100%', background: 'none', border: 0, color: 'inherit' }} onClick={() => open(s.url)}>
              <span>{s.title}</span><span className="muted small">{hostOf(s.url)}</span>
            </button>
          ))}
        </div>
      )}
      {active && (!isNative() || overlayHidden) && (
        <div className="pad stack">
          <p className="muted">{isNative() ? t('浏览器已暂停，可继续浏览或管理标签。', 'Browser paused. Resume or manage tabs.') : t('内置浏览器在安卓 App 中打开独立 WebView，并注入 window.cubwallet。', 'The in-app browser opens a dedicated WebView on Android and injects window.cubwallet.')}</p>
          <p>{active.url}</p>
          {isNative() && <button className="btn primary" onClick={() => { setOverlayHidden(false); void DappBrowser.show({ tabId: active.id }); }}>{t('继续浏览', 'Resume browsing')}</button>}
        </div>
      )}
      {tabsOpen && (
        <div className="sheet-mask" onClick={() => setTabsOpen(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="grab" />
            <h2 className="h2">{t('标签页', 'Tabs')}</h2>
            {browser.tabs.map((tab) => (
              <div className="row" key={tab.id}>
                <button className="btn ghost" onClick={() => { browser.activate(tab.id); setUrl(tab.url); setTabsOpen(false); setOverlayHidden(false); onTick(); if (isNative()) void DappBrowser.show({ tabId: tab.id }); }}>{tab.title}</button>
                <button className="icon-btn" onClick={() => { browser.close(tab.id); if (isNative()) void DappBrowser.close({ tabId: tab.id }); onTick(); }}>×</button>
              </div>
            ))}
            <button className="btn primary" onClick={() => { setTabsOpen(false); }}>{t('完成', 'Done')}</button>
          </div>
        </div>
      )}
    </>
  );
}

function ActivityTab({ engine, snap }: { engine: MobileEngine; snap: WalletSnapshot }) {
  const { t } = useT();
  const [rows, setRows] = useState<HistoryRow[]>([]);
  useEffect(() => { void engine.getHistory().then(setRows).catch(() => setRows([])); }, [engine, snap.selectedAccountId]);
  return (
    <div className="pad">
      <h2 className="h2">{t('活动', 'Activity')}</h2>
      {rows.map((h) => <div className="row" key={h.id}><div>{h.brief}</div><span className="muted small">{h.time ?? ''}</span></div>)}
      {!rows.length && <p className="muted">{t('暂无记录', 'No activity yet')}</p>}
    </div>
  );
}

function SettingsHome({ snap, onAccounts, onPermissions, onNodes, onBackup, onLock, onAutoLock, onLang, bioOk, onBio }: {
  snap: WalletSnapshot; onAccounts: () => void; onPermissions: () => void; onNodes: () => void; onBackup: () => void;
  onLock: () => void; onAutoLock: (minutes: number) => void; onLang: (l: Language) => void; bioOk: boolean; onBio: (on: boolean) => Promise<void>;
}) {
  const { t, lang } = useT();
  return (
    <div className="pad stack">
      <h2 className="h2">{t('设置', 'Settings')}</h2>
      <button className="btn" onClick={onAccounts}>{t('账户管理', 'Accounts')}</button>
      <button className="btn" onClick={onPermissions}>{t('已授权站点', 'Connected sites')}</button>
      <button className="btn" onClick={onNodes}>{t('网络与节点', 'Network and nodes')}</button>
      <button className="btn" onClick={() => onLang(lang === 'zh' ? 'en' : 'zh')}>{t('切换到 English', 'Switch to 中文')}</button>
      <button className="btn" onClick={onBackup}>{t('导出备份', 'Export backup')}</button>
      <label className="field"><span>{t('自动锁定', 'Auto-lock')}</span>
        <select value={snap.autoLockMinutes} onChange={(e) => onAutoLock(Number(e.target.value))}>
          {[1, 5, 15, 30, 60, 240].map((m) => <option key={m} value={m}>{m} {t('分钟', 'min')}</option>)}
        </select>
      </label>
      {bioOk && <button className="btn" onClick={() => void onBio(!snap.biometricEnabled)}>{snap.biometricEnabled ? t('关闭生物识别', 'Disable biometrics') : t('开启生物识别', 'Enable biometrics')}</button>}
      <button className="btn danger" onClick={onLock}>{t('立即锁定', 'Lock now')}</button>
    </div>
  );
}

function AccountsPage({ engine, snap, onBack, onImport }: { engine: MobileEngine; snap: WalletSnapshot; onBack: () => void; onImport: () => void }) {
  const { t } = useT();
  return (
    <div className="app-main no-tabs pad stack">
      <button className="btn ghost" style={{ width: 'auto' }} onClick={onBack}>{t('返回', 'Back')}</button>
      <h2 className="h2">{t('账户管理', 'Accounts')}</h2>
      {snap.accounts.map((a: AccountMeta) => (
        <div className="card" key={a.id}>
          <div>{a.label || a.name}</div>
          <div className="muted small">{a.name} · {a.id}{a.watchOnly ? ` · ${t('观察', 'Watch-only')}` : ''}</div>
          <button className="btn danger" style={{ marginTop: 8 }} onClick={() => void engine.removeAccount(a.id)}>{t('移除', 'Remove')}</button>
        </div>
      ))}
      <button className="btn primary" onClick={onImport}>{t('导入账户', 'Import account')}</button>
    </div>
  );
}

function PermissionsPage({ engine, onBack }: { engine: MobileEngine; onBack: () => void }) {
  const { t } = useT();
  const [perms, setPerms] = useState<Record<string, unknown>>({});
  useEffect(() => { void engine.getPermissions().then(setPerms); }, [engine]);
  const origins = Object.keys(perms);
  return (
    <div className="app-main no-tabs pad stack">
      <button className="btn ghost" style={{ width: 'auto' }} onClick={onBack}>{t('返回', 'Back')}</button>
      <h2 className="h2">{t('已授权站点', 'Connected sites')}</h2>
      {origins.map((o) => (
        <div className="card" key={o}>
          <div>{o}</div>
          <button className="btn danger" style={{ marginTop: 8 }} onClick={() => void engine.revokeOrigin(o).then(() => engine.getPermissions().then(setPerms))}>{t('撤销', 'Revoke')}</button>
        </div>
      ))}
      {!origins.length && <p className="muted">{t('还没有已授权站点', 'No connected sites')}</p>}
    </div>
  );
}

function NodesPage({ engine, snap, onBack }: { engine: MobileEngine; snap: WalletSnapshot; onBack: () => void }) {
  const { t, lang } = useT();
  const [nodes, setNodes] = useState<string[]>([]);
  useEffect(() => { void engine.getSettings().then((s) => setNodes(s.networks[snap.network].nodes.map((n) => n.url).filter((url) => !/^(wss?|https?):\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(url)))); }, [engine, snap.network]);
  return (
    <div className="app-main no-tabs pad stack">
      <button className="btn ghost" style={{ width: 'auto' }} onClick={onBack}>{t('返回', 'Back')}</button>
      <h2 className="h2">{t('网络与节点', 'Network and nodes')}</h2>
      <button className="btn" onClick={() => void engine.setNetwork(snap.network === 'mainnet' ? 'testnet' : 'mainnet')}>{networkTitle(snap.network, lang)}</button>
      {nodes.map((url) => (
        <button key={url} className="btn" onClick={() => void engine.setActiveNode(url).then(() => engine.connect())}>{url}{snap.node === url ? ' ✓' : ''}</button>
      ))}
    </div>
  );
}

function BackupPage({ engine, snap, onBack }: { engine: MobileEngine; snap: WalletSnapshot; onBack: () => void }) {
  const { t } = useT();
  const [pw, setPw] = useState('');
  const [out, setOut] = useState('');
  const [err, setErr] = useState('');
  const id = snap.selectedAccountId;
  return (
    <div className="app-main no-tabs pad stack">
      <button className="btn ghost" style={{ width: 'auto' }} onClick={onBack}>{t('返回', 'Back')}</button>
      <h2 className="h2">{t('导出备份', 'Export backup')}</h2>
      <label className="field"><span>{t('钱包密码', 'Wallet password')}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
      {err && <p className="error">{err}</p>}
      {out && <pre className="card small" style={{ whiteSpace: 'pre-wrap' }}>{out}</pre>}
      <button className="btn" onClick={() => {
        if (!id) return;
        void engine.revealBackup(id, pw).then((p) => setOut(p || t('没有保存备份短语', 'No backup phrase saved'))).catch((e) => setErr((e as Error).message));
      }}>{t('显示备份短语', 'Show backup phrase')}</button>
      <button className="btn" onClick={() => {
        if (!id) return;
        void engine.revealKeys(id, pw).then((keys) => setOut(keys.map((k) => `${k.role}: ${k.wif}`).join('\n'))).catch((e) => setErr((e as Error).message));
      }}>{t('显示私钥', 'Show private keys')}</button>
    </div>
  );
}

function ApprovalSheet({ engine, approval }: { engine: MobileEngine; approval: ApprovalRequest }) {
  const { t } = useT();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="sheet-mask">
      <div className="sheet">
        <div className="grab" />
        <h2 className="h2">{approval.kind === 'connect' ? t('连接请求', 'Connection request') : approval.kind === 'message' ? t('签名消息', 'Sign message') : t('签名请求', 'Signature request')}</h2>
        <p className="muted">{approval.origin}</p>
        {approval.accountName && <p>{t('账户', 'Account')}: {approval.accountName}</p>}
        {(approval.summaries ?? []).map((s) => <div className="card" key={s} style={{ marginBottom: 8 }}>{s}</div>)}
        {approval.messageText && <div className="card">{approval.messageText}</div>}
        {approval.feeText && <p>{t('手续费', 'Fee')}: {approval.feeText}</p>}
        {approval.requiresOwner && <label className="field"><span>{t('钱包密码（owner）', 'Wallet password (owner)')}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>}
        {err && <p className="error">{err}</p>}
        <div className="stack">
          <button className="btn primary" onClick={() => void engine.approvePending(pw || undefined).catch((e) => setErr((e as Error).message))}>{t('确认', 'Confirm')}</button>
          <button className="btn danger" onClick={() => engine.rejectPending()}>{t('拒绝', 'Reject')}</button>
        </div>
      </div>
    </div>
  );
}
