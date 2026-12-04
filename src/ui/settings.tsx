import React, { useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs, LanguageSelect } from './prefs';
import { BrandLogo, MenuRow, PageHeader, Toggle } from './kit';
import { EsSettings, NodeList } from './networks';
import { passwordStrength } from '../lib/password';
import { NETWORKS, NetworkId } from '../lib/networks';
import { DEFAULT_EXPLORER, explorerLink } from '../lib/settings';
import type { WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { SecurityScreen } from './security';

export type SettingsPage = 'general' | 'security' | 'privacy' | 'advanced' | 'about' | 'permissions';

export function SettingsScreen({ state, nav, page }: { state: WalletState; nav: Nav; page?: SettingsPage }) {
  const t = useT();
  if (page === 'general') return <General nav={nav} />;
  if (page === 'security') return <Security state={state} nav={nav} />;
  if (page === 'privacy') return <Privacy nav={nav} />;
  if (page === 'advanced') return <Advanced state={state} nav={nav} />;
  if (page === 'about') return <About nav={nav} />;
  if (page === 'permissions' && state.selectedAccountId) return <SecurityScreen state={state} accountId={state.selectedAccountId} onBack={nav.back} />;
  return (
    <div className="screen" data-testid="settings">
      <PageHeader title={t('设置', 'Settings')} onBack={nav.back} />
      <div className="screen-body flush">
        <div className="drawer-group">{t('通用', 'General')}</div>
        <MenuRow icon="sliders" label={t('偏好与显示', 'Preferences and display')} sub={t('语言、主题、计价货币、零余额、默认网络', 'Language, theme, currency, zero balances, default network')} testid="settings-general" onClick={() => nav.go('settings', 'general')} />
        <div className="drawer-group">{t('安全与隐私', 'Security and privacy')}</div>
        <MenuRow icon="lock" label={t('安全与密码', 'Security and password')} sub={t('自动锁定、修改密码、导出私钥、备份短语', 'Auto-lock, change password, export keys, backup phrase')} testid="settings-security" onClick={() => nav.go('settings', 'security')} />
        {state.selectedAccountId ? <MenuRow icon="key" label={t('账户权限 (多签)', 'Account permissions (multi-sig)')} sub={t('active / owner 权限、阈值、密钥轮换、备注密钥', 'Active / owner authorities, thresholds, key rotation, memo key')} testid="settings-permissions" onClick={() => nav.go('settings', 'permissions')} /> : null}
        <MenuRow icon="shield" label={t('隐私与历史数据', 'Privacy and history data')} sub={t('Elasticsearch 地址、已连接站点', 'Elasticsearch endpoint, connected sites')} testid="settings-privacy" onClick={() => nav.go('settings', 'privacy')} />
        <div className="drawer-group">{t('更多', 'More')}</div>
        <MenuRow icon="wrench" label={t('高级', 'Advanced')} sub={t('节点、网络参数', 'Nodes, network parameters')} testid="settings-advanced" onClick={() => nav.go('settings', 'advanced')} />
        <MenuRow icon="info" label={t('帮助 / 入门说明', 'Help / getting started')} sub={t('创建账户、备份短语、收发、兑换、锁定', 'Accounts, backup phrase, send and receive, swap, lock')} testid="settings-help" onClick={() => nav.go('help')} />
        <MenuRow icon="info" label={t('关于小熊钱包', 'About CubWallet')} testid="settings-about" onClick={() => nav.go('settings', 'about')} />
      </div>
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return <div className="setting-row"><div><b>{title}</b>{desc ? <div className="small muted">{desc}</div> : null}</div><div className="setting-ctl">{children}</div></div>;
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
        <Row title={t('隐藏零余额资产', 'Hide zero balances')}><Toggle label="hide zero" testid="pref-hidezero" checked={p.hideZeroBalances} onChange={(v) => upd({ hideZeroBalances: v })} /></Row>
        <Row title={t('计价货币', 'Display currency')} desc={t('资产估值来自链上市场行情,无流动性时隐藏', 'Valuation from on-chain markets; hidden when there is no liquidity')}>
          <select data-testid="pref-currency" value={p.currency} onChange={(e) => upd({ currency: e.target.value })}>
            <option value="CNY">{t('人民币 (CNY)', 'Chinese Yuan (CNY)')}</option>
            <option value="USD">{t('美元 (USD)', 'US Dollar (USD)')}</option>
            <option value="BTS">BTS</option>
            <option value="none">{t('不显示', 'Hidden')}</option>
          </select>
        </Row>
        <Row title={t('自动更新资产白名单', 'Update asset whitelist')} desc={t('每天从项目仓库读取一次最新的兑换资产白名单,失败时用安装包自带的版本', 'Once a day, fetch the latest swap asset whitelist from the project repo; the bundled list is used otherwise')}><Toggle label="remote whitelist" testid="pref-remote-whitelist" checked={p.remoteWhitelist} onChange={(v) => upd({ remoteWhitelist: v })} /></Row>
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
        <Row title={t('自动锁定', 'Auto-lock')} desc={t('无操作多久后锁定钱包;电脑锁屏时立即锁定', 'Lock after inactivity; locks immediately when the screen locks')}>
          <select data-testid="pref-autolock" value={minutes} onChange={(e) => void run(() => setPrefs({ autoLockMinutes: Number(e.target.value) }))}>
            {[...new Set([...LOCK_OPTIONS, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m < 60 ? t(`${m} 分钟`, `${m} min`) : t(`${m / 60} 小时`, `${m / 60} h`)}</option>)}
          </select>
        </Row>
        <ErrorBox error={error} />
        <Row title={t('解锁状态保存', 'Unlock persistence')} desc={t('默认仅保存在内存中:扩展后台被回收后需要重新解锁(更安全)。若选择在浏览器会话中保持解锁,service worker 重启后仍保持解锁,安全性较低。', 'Default is memory-only: re-unlock after the service worker is recycled (safer). Keeping unlock in the browser session survives worker restarts and is less secure.')}>
          <select data-testid="pref-persist-unlock" value={settings?.preferences.persistUnlock ? '1' : '0'} onChange={(e) => void run(() => setPrefs({ persistUnlock: e.target.value === '1' }))}>
            <option value="0">{t('仅内存(推荐)', 'Memory only (recommended)')}</option>
            <option value="1">{t('在浏览器会话中保持解锁', 'Keep unlocked in this browser session')}</option>
          </select>
        </Row>
        {settings?.preferences.persistUnlock ? <div className="warn" data-testid="persist-unlock-warn">{t('警告:派生后的保险库密钥会写入 chrome.storage.session。关闭浏览器后会清除,但扩展后台被回收时钱包仍保持解锁。', 'Warning: the derived vault key is written to chrome.storage.session. It is cleared when the browser quits, but the wallet stays unlocked if the service worker is recycled.')}</div> : null}
        <h2>{t('修改钱包密码', 'Change wallet password')}</h2>
        <form className="col-form" data-testid="change-pw" onSubmit={(e) => { e.preventDefault(); setCpOk(false); void cpRun.run(async () => { await send({ type: 'changePassword', oldPassword: cp.old, newPassword: cp.pw }); setCp({ old: '', pw: '', pw2: '' }); setCpOk(true); }); }}>
          <input type="password" data-testid="cp-old" placeholder={t('当前密码', 'Current password')} value={cp.old} onChange={(e) => setCp({ ...cp, old: e.target.value })} autoComplete="current-password" />
          <input type="password" data-testid="cp-new" placeholder={t('新密码(至少 8 位)', 'New password (8+ chars)')} value={cp.pw} onChange={(e) => setCp({ ...cp, pw: e.target.value })} autoComplete="new-password" />
          <input type="password" data-testid="cp-new2" placeholder={t('确认新密码', 'Confirm new password')} value={cp.pw2} onChange={(e) => setCp({ ...cp, pw2: e.target.value })} autoComplete="new-password" />
          {cp.pw ? <span className="small muted">{t('强度', 'Strength')} {st.score}/4</span> : null}
          {cp.pw2 && cp.pw !== cp.pw2 ? <span className="small bad">{t('两次输入不一致', 'Passwords do not match')}</span> : null}
          <ErrorBox error={cpRun.error} />
          {cpOk ? <div className="ok" data-testid="cp-ok">{t('密码已修改,钱包已用新密码重新加密。', 'Password changed; the vault was re-encrypted.')}</div> : null}
          <button className="primary" type="submit" data-testid="cp-submit" disabled={cpRun.busy || !cp.old || cp.pw.length < 8 || cp.pw !== cp.pw2}>{cpRun.busy ? t('正在重新加密…', 'Re-encrypting…') : t('修改密码', 'Change password')}</button>
        </form>
        <h2>{t('导出私钥 / 查看备份短语', 'Export private keys / view backup phrase')}</h2>
        <p className="small muted">{t('每次查看都需要重新输入钱包密码。备份短语只对本次更新后创建或用 12 词导入的账户保存;更早的账户仍可导出私钥。', 'Each view asks for the wallet password again. Backup phrases are saved only for accounts created or imported with the 12 words after this update; older accounts can still export private keys.')}</p>
        {keyAccounts.length === 0 ? <div className="small muted">{t('当前网络没有带私钥的账户', 'No accounts with keys on this network')}</div> : null}
        {keyAccounts.map((a) => (
          <div key={a.id} className="export-row" data-testid="export-account">
            <div><b>{a.label || a.name}</b><div className="small muted">{a.id} · {a.hasBackupPhrase ? t('已保存备份短语', 'backup phrase saved') : t('未保存备份短语', 'no backup phrase saved')}</div></div>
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
      <PageHeader title={t('隐私与历史数据', 'Privacy and history data')} onBack={nav.back} />
      <div className="screen-body">
        <EsSettings />
        <p className="small muted">{t('Kibana 面板:kibana.bitshares.dev(只供浏览,钱包不使用)。测试网暂无 ES,测试网历史只用节点 API。', 'Kibana: kibana.bitshares.dev (for browsing; not used by the wallet). No ES for testnet; testnet history uses the node API.')}</p>
        <MenuRow icon="shield" label={t('已连接站点', 'Connected sites')} onClick={() => nav.go('permissions')} />
      </div>
    </div>
  );
}

function Advanced({ state, nav }: { state: WalletState; nav: Nav }) {
  const t = useT();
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
          <dt>chain_id</dt><dd className="mono break">{net.chainId}</dd>
          <dt>{t('地址前缀', 'Prefix')}</dt><dd>{net.prefix}</dd>
          <dt>{t('注册水龙头', 'Faucet')}</dt><dd>{net.faucet || t('无', 'none')}</dd>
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
        <p className="small muted">{t('开源 BitShares 浏览器钱包(MIT)。私钥只在后台 service worker 中解密使用。', 'Open-source BitShares wallet (MIT). Keys are decrypted only inside the background service worker.')}</p>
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
      <span className="hint">{t('留空 = 不显示浏览器链接。钱包会追加 #/tx/…、#/account/…、#/block/…、#/asset/…、#/op/…、#/pool/… 路由。示例:', 'Empty = no links. The wallet appends #/tx/…, #/account/…, #/block/…, #/asset/…, #/op/…, #/pool/… routes. Example:')} <span className="mono break">{sample ?? '-'}</span></span>
      <div className="row">
        <button type="button" className="primary" data-testid="explorer-save" disabled={busy || v === cur} onClick={() => void save(v)}>{t('保存', 'Save')}</button>
        <button type="button" data-testid="explorer-default" onClick={() => void save(DEFAULT_EXPLORER[network])}>{t('恢复默认', 'Default')}</button>
      </div>
      {saved ? <div className="ok small" data-testid="explorer-saved">{t('已保存', 'Saved')}</div> : null}
      <ErrorBox error={error} />
    </div>
  );
}
