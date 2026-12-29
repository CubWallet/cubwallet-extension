import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs, LanguageSelect } from './prefs';
import { headerPrimaryName, registrationServiceStatus } from './product-copy';
import { BrandLogo, HelpTip, MenuRow, PageHeader, Toggle } from './kit';
import { EsSettings, NodeList } from './networks';
import { MIN_NEW_PASSWORD_LENGTH, passwordStrength } from '../lib/password';
import { TRANSFER_MIN_SAVE_MS, transferMinDraft, transferMinFeedback, transferMinOnCommit } from '../lib/settings';
import { NETWORKS, NetworkId } from '../lib/networks';
import { DEFAULT_EXPLORER, explorerLink } from '../lib/settings';
import type { WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { SecurityScreen } from './security';
import { openManage } from '../lib/manage-link';
import { openAccountManageFromUi } from './open-account-manage';

export type SettingsPage = 'general' | 'security' | 'privacy' | 'advanced' | 'about' | 'permissions' | 'rekey';

export function SettingsScreen({ state, nav, page }: { state: WalletState; nav: Nav; page?: SettingsPage }) {
  const t = useT();
  if (page === 'general') return <General nav={nav} />;
  if (page === 'security') return <Security state={state} nav={nav} />;
  if (page === 'privacy') return <Privacy nav={nav} />;
  if (page === 'advanced') return <Advanced state={state} nav={nav} />;
  if (page === 'about') return <About nav={nav} />;
  if ((page === 'permissions' || page === 'rekey') && state.selectedAccountId) return <SecurityScreen state={state} accountId={state.selectedAccountId} onBack={nav.back} openRekey={page === 'rekey'} />;
  return (
    <div className="screen" data-testid="settings">
      <PageHeader title={t('设置', 'Settings')} onBack={nav.back} />
      <div className="screen-body flush">
        <div className="drawer-group">{t('通用', 'General')}</div>
        <MenuRow icon="sliders" label={t('偏好与显示', 'Preferences and display')} testid="settings-general" onClick={() => nav.go('settings', 'general')} />
        <div className="drawer-group">{t('安全与隐私', 'Security and privacy')}</div>
        <MenuRow icon="contacts" label={t('账户管理', 'Account management')} testid="settings-account-manage" onClick={() => void openAccountManageFromUi(nav)} />
        <MenuRow icon="lock" label={t('安全与密码', 'Security and password')} testid="settings-security" onClick={() => nav.go('settings', 'security')} />
        {state.selectedAccountId ? <MenuRow icon="key" label={t('账户权限 (多签)', 'Account permissions (multi-sig)')} testid="settings-permissions" onClick={() => {
          const account = state.accounts.find((a) => a.id === state.selectedAccountId);
          openManage({ account: account?.name, network: state.network, section: 'permissions' });
        }} /> : null}
        <MenuRow icon="shield" label={t('隐私与历史数据', 'Privacy and history data')} testid="settings-privacy" onClick={() => nav.go('settings', 'privacy')} />
        <div className="drawer-group">{t('更多', 'More')}</div>
        <MenuRow icon="wrench" label={t('高级', 'Advanced')} testid="settings-advanced" onClick={() => nav.go('settings', 'advanced')} />
        <MenuRow icon="info" label={t('帮助 / 入门说明', 'Help / getting started')} testid="settings-help" onClick={() => nav.go('help')} />
        <MenuRow icon="info" label={t('关于小熊钱包', 'About CubWallet')} testid="settings-about" onClick={() => nav.go('settings', 'about')} />
      </div>
    </div>
  );
}

function TransferMinField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const [text, setText] = useState(value);
  const [touched, setTouched] = useState(false);
  const [paused, setPaused] = useState(false);
  const textRef = useRef(value);
  const savedRef = useRef(value);
  const commitRef = useRef(onCommit);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);
  commitRef.current = onCommit;
  textRef.current = text;
  useEffect(() => {
    if (value !== savedRef.current) {
      savedRef.current = value;
      textRef.current = value;
      setText(value);
      setTouched(false);
      setPaused(false);
    }
  }, [value]);
  const persist = (draft: string) => {
    const next = transferMinOnCommit(draft);
    if (next.value == null) return;
    if (next.value !== draft.trim()) {
      textRef.current = next.value;
      if (mounted.current) setText(next.value);
    }
    if (next.value === savedRef.current) return;
    savedRef.current = next.value;
    commitRef.current(next.value);
  };
  useEffect(() => {
    mounted.current = true;
    const saveIfReady = () => {
      const state = transferMinDraft(textRef.current);
      if (state === 'valid' || state === 'empty') persist(textRef.current);
    };
    const onHide = () => { if (document.visibilityState === 'hidden') saveIfReady(); };
    window.addEventListener('pagehide', saveIfReady);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
      window.removeEventListener('pagehide', saveIfReady);
      document.removeEventListener('visibilitychange', onHide);
      saveIfReady();
    };
  }, []);
  const state = transferMinDraft(text);
  const showKept = (state === 'invalid' || state === 'incomplete') && (touched || paused);
  const commitNow = () => {
    window.clearTimeout(timer.current);
    setTouched(true);
    if (state === 'valid' || state === 'empty') persist(text);
    else setPaused(true);
  };
  return (
    <div className="setting-row setting-row-stack" data-testid="pref-transfer-min-row">
      <div className="setting-stack-head">
        <b>{t('到账最低金额', 'Minimum transfer amount')}</b>
        <input
          className="pref-min-input"
          data-testid="pref-transfer-min"
          aria-label={t('到账最低金额', 'Minimum transfer amount')}
          aria-invalid={state === 'invalid' || undefined}
          inputMode="decimal"
          placeholder="0"
          value={text}
          onBlur={commitNow}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitNow(); } }}
          onChange={(e) => {
            const v = e.target.value.trim();
            textRef.current = v;
            setText(v);
            setPaused(false);
            window.clearTimeout(timer.current);
            const next = transferMinDraft(v);
            if (next === 'valid' || next === 'empty') timer.current = window.setTimeout(() => persist(v), TRANSFER_MIN_SAVE_MS);
            else timer.current = window.setTimeout(() => setPaused(true), TRANSFER_MIN_SAVE_MS);
          }}
        />
      </div>
      <div className="small muted page-title-row">{t('到账门槛', 'Alert threshold')}<HelpTip text={t('小于这个数量不提醒，按该资产的单位计算。0 表示全部提醒。', 'Skip smaller amounts, counted in that asset\'s units. 0 notifies every transfer.')} /></div>
      {state === 'invalid' ? <div className="small bad" role="alert" data-testid="pref-transfer-min-error">{transferMinFeedback('invalid', value, lang === 'en', showKept)}</div> : null}
      {state === 'incomplete' && showKept ? <div className="small muted" data-testid="pref-transfer-min-kept">{transferMinFeedback('incomplete', value, lang === 'en', true)}</div> : null}
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return <div className="setting-row"><div><b className="page-title-row">{title}{desc ? <HelpTip text={desc} /> : null}</b></div><div className="setting-ctl">{children}</div></div>;
}

function General({ nav }: { nav: Nav }) {
  const t = useT();
  const { settings, setPrefs } = usePrefs();
  const { error, run } = useAsync();
  if (!settings) return null;
  const p = settings.preferences;
  const upd = (prefs: Record<string, unknown>) => void run(() => setPrefs(prefs));
  return (
    <div className="screen" data-testid="settings-general-page">
      <PageHeader title={t('偏好与显示', 'Preferences and display')} onBack={nav.back} />
      <div className="screen-body">
        <Row title={t('语言', 'Language')}><LanguageSelect testid="pref-language" /></Row>
        <Row title={t('主题', 'Theme')}>
          <select data-testid="pref-theme" value={p.theme} onChange={(e) => upd({ theme: e.target.value })}>
            <option value="system">{t('跟随系统', 'System')}</option><option value="light">{t('浅色', 'Light')}</option><option value="dark">{t('深色', 'Dark')}</option>
          </select>
        </Row>
        <Row title={t('隐藏零余额资产', 'Hide zero balances')}><Toggle label={t('隐藏零余额资产', 'Hide zero balances')} testid="pref-hidezero" checked={p.hideZeroBalances} onChange={(v) => upd({ hideZeroBalances: v })} /></Row>
        <Row title={t('计价货币', 'Display currency')} desc={t('资产估值来自链上市场行情,无流动性时隐藏', 'Valuation from on-chain markets; hidden when there is no liquidity')}>
          <select data-testid="pref-currency" value={p.currency} onChange={(e) => upd({ currency: e.target.value })}>
            <option value="CNY">{t('人民币 (CNY)', 'Chinese Yuan (CNY)')}</option>
            <option value="USD">{t('美元 (USD)', 'US Dollar (USD)')}</option>
            <option value="EUR">{t('欧元 (EUR)', 'Euro (EUR)')}</option>
            <option value="BTS">BTS</option>
            <option value="none">{t('不显示', 'Hidden')}</option>
          </select>
        </Row>
        <Row title={t('自动更新资产白名单', 'Update asset whitelist')} desc={t('每天从项目仓库读取一次最新的兑换资产白名单,失败时用安装包自带的版本', 'Once a day, fetch the latest swap asset whitelist from the project repo; the bundled list is used otherwise')}><Toggle label={t('自动更新资产白名单', 'Update asset whitelist')} testid="pref-remote-whitelist" checked={p.remoteWhitelist} onChange={(v) => upd({ remoteWhitelist: v })} /></Row>
        <Row title={t('待批准提案提醒', 'Proposal approval alerts')} desc={t('在图标上显示数量,并在首页和系统通知里提醒新提案', 'Show a count on the icon, plus a home banner and a notification for new proposals')}><Toggle label={t('待批准提案提醒', 'Proposal approval alerts')} testid="pref-proposal-alerts" checked={p.proposalAlerts} onChange={(v) => upd({ proposalAlerts: v })} /></Row>
        <Row title={t('债仓爆仓提醒', 'Debt liquidation alerts')} desc={t('抵押率进入预警区间时在首页高亮,并在级别变化时通知', 'Highlight positions on the home screen and notify when the risk level changes')}>
          <Toggle label={t('债仓爆仓提醒', 'Debt liquidation alerts')} testid="pref-call-alerts" checked={p.callOrderAlerts} onChange={(v) => upd({ callOrderAlerts: v })} />
        </Row>
        <Row title={t('收款到账提醒', 'Incoming transfer alerts')} desc={t('账户收到转账时通知金额、资产和付款账户。备注只显示为「有备注」。', 'Notify the amount, asset, and sender when an account receives a transfer. A memo is shown only as “Has a memo”.')}>
          <Toggle label={t('收款到账提醒', 'Incoming transfer alerts')} testid="pref-transfer-alerts" checked={p.transferAlerts} onChange={(v) => upd({ transferAlerts: v })} />
        </Row>
        <TransferMinField value={p.transferAlertMin} onCommit={(v) => upd({ transferAlertMin: v })} />
        <Row title={t('挂单成交提醒', 'Limit order fill alerts')} desc={t('限价单全部成交或部分成交时，通知市场以及支付和收到的数量。', 'Notify the market and the amounts paid and received when a limit order is fully or partially filled.')}>
          <Toggle label={t('挂单成交提醒', 'Limit order fill alerts')} testid="pref-fill-alerts" checked={p.orderFillAlerts} onChange={(v) => upd({ orderFillAlerts: v })} />
        </Row>
        <Row title={t('债仓预警高出维持抵押率', 'Warn above maintenance ratio')} desc={t('例如 0.3 表示维持抵押率 + 0.3 就开始预警', 'For example 0.3 warns at the maintenance ratio plus 0.3')}>
          <input data-testid="pref-call-threshold" type="number" min={0} max={5} step={0.1} value={(p.callOrderWarnExtra / 1000).toString()} onChange={(e) => {
            const n = Math.round(Number(e.target.value) * 1000);
            if (Number.isInteger(n)) upd({ callOrderWarnExtra: n });
          }} />
        </Row>
        <Row title={t('默认网络', 'Default network')} desc={t('浏览器启动时切换到此网络', 'Selected when the browser starts')}>
          <select data-testid="pref-network" value={p.defaultNetwork} onChange={(e) => upd({ defaultNetwork: e.target.value })}>
            {Object.values(NETWORKS).map((n) => <option key={n.id} value={n.id}>{n.id === 'mainnet' ? t('主网', 'Mainnet') : t('测试网', 'Testnet')}</option>)}
          </select>
        </Row>
        <ErrorBox error={error} />
      </div>
    </div>
  );
}

function SeedBackupSettings({ nav }: { nav: Nav }) {
  const t = useT();
  const [seeds, setSeeds] = useState<{ seedId: string; fingerprint: string }[]>([]);
  useEffect(() => { void send<{ seedId: string; fingerprint: string }[]>({ type: 'listSeeds' }).then(setSeeds, () => setSeeds([])); }, []);
  if (!seeds.length) return null;
  return (
    <div data-testid="settings-seed-backup">
      <h2>{t('备份种子助记词', 'Back up the seed phrase')}</h2>
      <p className="small muted">{t('每次查看都需要输入钱包密码，并确认风险。种子可以控制由它派生的全部账户。', 'Each view needs the wallet password and a risk confirmation. The seed controls every account derived from it.')}</p>
      {seeds.map((s) => (
        <button key={s.seedId} type="button" className="wide" data-testid="settings-backup-seed" onClick={() => {
          if (document.body.classList.contains('full')) nav.go('account-export', `seed|${s.seedId}`);
          else void openAccountManageFromUi(nav);
        }}>{t(`备份种子 ${s.fingerprint.slice(0, 4).toUpperCase()}`, `Back up seed ${s.fingerprint.slice(0, 4).toUpperCase()}`)}</button>
      ))}
    </div>
  );
}

const LOCK_OPTIONS = [1, 5, 15, 30, 60, 240];

function Security({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
  const { settings, setPrefs } = usePrefs();
  const { error, run } = useAsync();
  const [cp, setCp] = useState({ old: '', pw: '', pw2: '' });
  const [cpOk, setCpOk] = useState(false);
  const cpRun = useAsync();
  const st = passwordStrength(cp.pw);
  const minutes = settings?.preferences.autoLockMinutes ?? state.autoLockMinutes;
  const keyAccounts = state.accounts.filter((a) => !a.watchOnly);
  return (
    <div className="screen" data-testid="settings-security-page">
      <PageHeader title={t('安全与密码', 'Security and password')} onBack={nav.back} />
      <div className="screen-body">
        <Row title={t('自动锁定', 'Auto-lock')} desc={t('最后一次操作后多久锁定钱包(含网页发来的请求);电脑锁屏或关闭浏览器时立即锁定', 'How long after your last activity (dApp requests included) the wallet locks; it locks immediately when the screen locks or the browser quits')}>
          <select data-testid="pref-autolock" value={minutes} onChange={(e) => void run(() => setPrefs({ autoLockMinutes: Number(e.target.value) }))}>
            {[...new Set([...LOCK_OPTIONS, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m < 60 ? t(`${m} 分钟`, `${m} min`) : t(`${m / 60} 小时`, `${m / 60} h`)}</option>)}
          </select>
        </Row>
        <ErrorBox error={error} />
        <h2>{t('修改钱包密码', 'Change wallet password')}</h2>
        <form className="col-form" data-testid="change-pw" onSubmit={(e) => { e.preventDefault(); setCpOk(false); void cpRun.run(async () => { await send({ type: 'changePassword', oldPassword: cp.old, newPassword: cp.pw }); setCp({ old: '', pw: '', pw2: '' }); setCpOk(true); }); }}>
          <input type="password" data-testid="cp-old" placeholder={t('当前密码', 'Current password')} value={cp.old} onChange={(e) => setCp({ ...cp, old: e.target.value })} autoComplete="current-password" />
          <input type="password" data-testid="cp-new" placeholder={t('新密码(至少 10 位)', 'New password (10+ chars)')} value={cp.pw} onChange={(e) => setCp({ ...cp, pw: e.target.value })} autoComplete="new-password" />
          <input type="password" data-testid="cp-new2" placeholder={t('确认新密码', 'Confirm new password')} value={cp.pw2} onChange={(e) => setCp({ ...cp, pw2: e.target.value })} autoComplete="new-password" />
          {cp.pw ? <span className="small muted">{t('强度', 'Strength')} {st.score}/4</span> : null}
          {cp.pw2 && cp.pw !== cp.pw2 ? <span className="small bad">{t('两次输入不一致', 'Passwords do not match')}</span> : null}
          <ErrorBox error={cpRun.error} />
          {cpOk ? <div className="ok" data-testid="cp-ok">{t('密码已修改,钱包已用新密码重新加密。', 'Password changed; the vault was re-encrypted.')}</div> : null}
          <button className="primary" type="submit" data-testid="cp-submit" disabled={cpRun.busy || !cp.old || cp.pw.length < MIN_NEW_PASSWORD_LENGTH || cp.pw !== cp.pw2}>{cpRun.busy ? t('正在重新加密…', 'Re-encrypting…') : t('修改密码', 'Change password')}</button>
        </form>
        <SeedBackupSettings nav={nav} />
        <h2>{t('导出私钥 / 查看备份短语', 'Export private keys / view backup phrase')}</h2>
        <p className="small muted">{t('每次查看都需要输入钱包密码。', 'The wallet password is asked every time.')}</p>
        {keyAccounts.length === 0 ? <div className="small muted">{t('当前网络没有带私钥的账户', 'No accounts with keys on this network')}</div> : null}
        {keyAccounts.map((a) => (
          <div key={a.id} className="export-row" data-testid="export-account">
            <div><b>{headerPrimaryName(a)}</b><div className="small muted">{headerPrimaryName(a) !== a.name ? `${a.name} · ` : ''}{a.hasBackupPhrase ? t('已保存备份短语', 'backup phrase saved') : t('未保存备份短语', 'no backup phrase saved')}</div></div>
            <div className="row">
              <button type="button" className="small-btn" data-testid="export-key" onClick={() => nav.go('reveal', a.id)}>{t('导出私钥', 'Export private key')}</button>
              <button type="button" className="small-btn" data-testid="view-phrase" onClick={() => nav.go('reveal', `${a.id}|phrase`)}>{t('查看备份短语', 'View backup phrase')}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Privacy({ nav }: { nav: Nav }) {
  const t = useT();
  return (
    <div className="screen" data-testid="settings-privacy-page">
      <PageHeader title={t('隐私与历史数据', 'Privacy and history data')} hint={t('Kibana 面板:kibana.bitshares.dev(只供浏览,钱包不使用)。测试网暂无 ES,测试网历史只用节点 API。', 'Kibana: kibana.bitshares.dev (for browsing; not used by the wallet). No ES for testnet; testnet history uses the node API.')} onBack={nav.back} />
      <div className="screen-body">
        <EsSettings />
        <MenuRow icon="shield" label={t('已连接站点', 'Connected sites')} onClick={() => nav.go('permissions')} />
      </div>
    </div>
  );
}

function Advanced({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
  const { lang } = usePrefs();
  const net = NETWORKS[state.network];
  return (
    <div className="screen" data-testid="settings-advanced-page">
      <PageHeader title={t('高级', 'Advanced')} onBack={nav.back} />
      <div className="screen-body">
        <h2>{t('节点', 'Nodes')} · {state.network}</h2>
        <NodeList network={state.network} />
        <h2>{t('区块浏览器', 'Block explorer')} · {state.network}</h2>
        <ExplorerSettings network={state.network} />
        <h2>{t('网络参数', 'Network parameters')}</h2>
        <dl className="kv-list small">
          <dt>{t('链标识', 'Chain id')}</dt><dd className="mono break">{net.chainId}</dd>
          <dt>{t('地址前缀', 'Prefix')}</dt><dd>{net.prefix}</dd>
          <dt>{t('免费注册', 'Free registration')}</dt><dd data-testid="registration-status">{registrationServiceStatus(net.faucet.length > 0, lang)}</dd>
        </dl>
        <a className="btn" href="https://cubwallet.github.io/test-dapp/" target="_blank" rel="noreferrer noopener">{t('dApp 测试页面', 'dApp test page')}</a>
      </div>
    </div>
  );
}

function About({ nav }: { nav: Nav }) {
  const t = useT();
  const m = chrome.runtime.getManifest();
  return (
    <div className="screen" data-testid="settings-about-page">
      <PageHeader title={t('关于', 'About')} onBack={nav.back} />
      <div className="screen-body center-text">
        <BrandLogo size={96} />
        <h2>CubWallet · 小熊钱包</h2>
        <div data-testid="about-version">{t('版本', 'Version')} {m.version}</div>
        <div className="small muted">{t('扩展 ID', 'Extension ID')}:{chrome.runtime.id}</div>
        <p className="small muted">{t('开源 BitShares 浏览器钱包(MIT)。私钥加密保存在本机。', 'Open-source BitShares wallet (MIT). Keys are stored encrypted on this device.')}</p>
        <a className="btn" href="https://github.com/CubWallet/cubwallet-extension" target="_blank" rel="noreferrer noopener">GitHub</a>
      </div>
    </div>
  );
}

function ExplorerSettings({ network }: { network: NetworkId }) {
  const t = useT();
  const { settings, apply } = usePrefs();
  const [val, setVal] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAsync();
  if (!settings) return null;
  const cur = settings.networks[network].explorer;
  const v = val ?? cur;
  const save = (url: string) => run(async () => { apply(await send({ type: 'editNodes', network, edit: { op: 'setExplorer', url } })); setVal(null); setSaved(true); setTimeout(() => setSaved(false), 1500); });
  const sample = explorerLink(v.trim(), 'tx', 'TRX_ID');
  return (
    <div className="col-form" data-testid="explorer-settings">
      <input data-testid="explorer-url" value={v} onChange={(e) => setVal(e.target.value)} placeholder={DEFAULT_EXPLORER[network]} spellCheck={false} />
      <span className="hint page-title-row">{t('浏览器链接', 'Explorer links')}<HelpTip text={t('留空 = 不显示浏览器链接。钱包会追加 #/tx/…、#/account/…、#/block/…、#/asset/…、#/op/…、#/pool/… 路由。', 'Empty = no links. The wallet appends #/tx/…, #/account/…, #/block/…, #/asset/…, #/op/…, #/pool/… routes.')} />{sample ? <> · <span className="mono break">{sample}</span></> : null}</span>
      <div className="row">
        <button type="button" className="primary" data-testid="explorer-save" disabled={busy || v === cur} onClick={() => void save(v)}>{t('保存', 'Save')}</button>
        <button type="button" data-testid="explorer-default" onClick={() => void save(DEFAULT_EXPLORER[network])}>{t('恢复默认', 'Default')}</button>
      </div>
      {saved ? <div className="ok small" data-testid="explorer-saved">{t('已保存', 'Saved')}</div> : null}
      <ErrorBox error={error} />
    </div>
  );
}
