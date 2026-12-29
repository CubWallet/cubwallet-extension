import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { Avatar, ChainIdNote, CopyChip, Icon, IconButton, MenuRow, PageHeader, Tabs, CountdownGate, HoldToReveal, CopyClearButton } from './kit';
import { PasswordField } from './unlock-fields';
import { ImportAccountForm } from './import-account';
import { CreateAccountFlow } from './create-account';
import { HdCreateAccountFlow } from './hd-account';
import { SeedImportForm } from './seed-import';
import { CreateWalletSeedFlow } from './seed-backup';
import type { SeedPublicInfo } from '../lib/messages';
import { networkTitle } from '../lib/networks';
import { formatDisplayTotal } from '../lib/prices';
import type { Currency } from '../lib/settings';
import { connectedSiteLine, headerPrimaryName } from './product-copy';
import { nextDefaultAccountLabel } from '../lib/account-label';
import { keyRoleLabel } from '../lib/key-role';
import type { AccountMeta, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { openAccountManageFromUi } from './open-account-manage';
import { ConnDot, WithConnDot, useSite } from './site-status';

/** Account switcher (MetaMask "Accounts"): search, select, rename, remove, add. */
export function AccountsScreen({ state, nav }: { state: WalletState; nav: Nav }) {
  const site = useSite(state);
  const t = useT();
  const { lang, settings } = usePrefs();
  const currency: Currency = settings?.preferences.currency ?? 'CNY';
  const explorer = useExplorer(state.network);
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [copyFlash, setCopyFlash] = useState<{ id: string; kind: 'name' | 'id'; ok: boolean } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removePw, setRemovePw] = useState('');
  const { error, run } = useAsync();
  const [fiat, setFiat] = useState<Record<string, { amount: number | null; currency: Currency }>>({});
  const list = state.accounts.filter((a) => !q || a.name.includes(q.toLowerCase()) || (a.label ?? '').toLowerCase().includes(q.toLowerCase()) || a.id.includes(q));
  useEffect(() => {
    const ids = state.accounts.map((a) => a.id);
    if (!ids.length) { setFiat({}); return; }
    let cancel = false;
    void send<{ totals: Record<string, { amount: number | null; currency: Currency }> }>({ type: 'getAccountFiatTotals', accountIds: ids })
      .then((r) => { if (!cancel) setFiat(r.totals); }, () => { if (!cancel) setFiat({}); });
    return () => { cancel = true; };
  }, [state.accounts.map((a) => a.id).join(','), state.network, currency]);
  return (
    <div className="screen" data-testid="accounts">
      <PageHeader title={t('账户', 'Accounts')} onBack={nav.back} />
      <div className="screen-body">
        <label className="search"><Icon name="search" size={16} /><input data-testid="accounts-search" placeholder={t('搜索账户', 'Search your accounts')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="small muted">{networkTitle(state.network, lang)}</div>
        {site.origin ? <div className="small muted site-legend" data-testid="site-legend"><ConnDot on /> {connectedSiteLine(site.origin, lang)}</div> : null}
        <ul className="acct-list">
          {list.map((a) => (
            <li key={a.id} className={a.id === state.selectedAccountId ? 'sel' : ''} data-testid="account-row" data-name={a.name}>
              {renaming?.id === a.id ? (
                <form className="row grow" onSubmit={(e) => { e.preventDefault(); void run(async () => { nav.setState(await send({ type: 'renameAccount', id: a.id, label: renaming.value })); setRenaming(null); }); }}>
                  <input data-testid="rename-input" autoFocus value={renaming.value} maxLength={40} onChange={(e) => setRenaming({ id: a.id, value: e.target.value })} placeholder={nextDefaultAccountLabel(state.accounts.filter((x) => x.id !== a.id).map((x) => x.label))} />
                  <button type="submit" className="primary small-btn" data-testid="rename-save">{t('保存', 'Save')}</button>
                  <button type="button" className="small-btn" onClick={() => setRenaming(null)}>{t('取消', 'Cancel')}</button>
                </form>
              ) : (
                <>
                  <button type="button" className="row-btn grow" data-testid="account-select" onClick={() => void run(async () => { nav.setState(await send({ type: 'selectAccount', id: a.id })); nav.back(); })}>
                    <WithConnDot site={site} accountId={a.id}><Avatar name={a.name} /></WithConnDot>
                    <span className="grow left"><b>{headerPrimaryName(a)}</b>
                      <span className="menu-sub">{headerPrimaryName(a) !== a.name ? `${a.name}` : ''}{a.watchOnly ? `${headerPrimaryName(a) !== a.name ? ' · ' : ''}${t('观察', 'watch-only')}` : ''}</span></span>
                    <span className="acct-fiat" data-testid="account-fiat">{formatDisplayTotal(fiat[a.id]?.amount ?? null, fiat[a.id]?.currency ?? currency)}</span>
                    {a.id === state.selectedAccountId ? <Icon name="check" /> : null}
                  </button>
                  <IconButton icon="more" label={t('账户选项', 'Account options')} testid="account-menu" onClick={() => setMenu(menu === a.id ? null : a.id)} />
                </>
              )}
              {menu === a.id && (
                <div className="popover" data-testid="account-popover">
                  <MenuRow icon="wrench" label={t('重命名(本地备注名)', 'Rename (local label)')} testid="acct-rename" right={<span />} onClick={() => { setMenu(null); setRenaming({ id: a.id, value: a.label ?? '' }); }} />
                  <MenuRow icon="copy" label={copyFlash?.id === a.id && copyFlash.kind === 'name' ? (copyFlash.ok ? t('已复制 ✓', 'Copied ✓') : t('复制失败', 'Copy failed')) : t('复制账户名', 'Copy account name')} testid="acct-copy-name" right={<span />} onClick={() => {
                    void navigator.clipboard.writeText(a.name).then(() => {
                      setCopyFlash({ id: a.id, kind: 'name', ok: true });
                      window.setTimeout(() => { setCopyFlash(null); setMenu(null); }, 1000);
                    }, () => { setCopyFlash({ id: a.id, kind: 'name', ok: false }); });
                  }} />
                  <MenuRow icon="copy" label={copyFlash?.id === a.id && copyFlash.kind === 'id' ? (copyFlash.ok ? t('已复制 ✓', 'Copied ✓') : t('复制失败', 'Copy failed')) : t('复制账户编号', 'Copy account id')} testid="acct-copy-id" right={<span />} onClick={() => {
                    void navigator.clipboard.writeText(a.id).then(() => {
                      setCopyFlash({ id: a.id, kind: 'id', ok: true });
                      window.setTimeout(() => { setCopyFlash(null); setMenu(null); }, 1000);
                    }, () => { setCopyFlash({ id: a.id, kind: 'id', ok: false }); });
                  }} />
                  {explorer('account', a.name) ? <MenuRow icon="external" label={t('在区块浏览器查看', 'View on explorer')} testid="acct-explorer" right={<span />} onClick={() => { window.open(explorer('account', a.name)!, '_blank', 'noopener'); setMenu(null); }} /> : null}
                  {!a.watchOnly ? <MenuRow icon="key" label={t('账户详情 / 导出私钥 / 备份短语', 'Details / private key / backup phrase')} testid="acct-details" right={<span />} onClick={() => { setMenu(null); nav.go('reveal', a.id); }} /> : null}
                  <MenuRow icon="close" danger label={t('从钱包移除', 'Remove from wallet')} testid="acct-remove" right={<span />} onClick={() => { setMenu(null); setRemoving(a.id); setRemovePw(''); }} />
                </div>
              )}
              {removing === a.id && (
                <div className="confirm-box" data-testid="remove-confirm">
                  {a.origin?.kind === 'hd' ? (
                    <>
                      <span>{t(`确定隐藏 ${a.name}？这是隐藏，不是删除链上账户。链上账户不受影响，种子会保留。之后可以在账户管理页恢复，账户序号仍会保留。`, `Hide ${a.name}? This hides the account; the on-chain account is unchanged and the seed is kept. You can restore it later on the account management page, and the account index stays reserved.`)}</span>
                      <PasswordField testid="remove-hd-pw" value={removePw} onChange={setRemovePw} placeholder={t('输入钱包密码', 'Enter wallet password')} autoComplete="current-password" />
                    </>
                  ) : (
                    <span>{t(`从钱包中移除 ${a.name}？本机保存的私钥会被删除（链上账户不受影响）。`, `Remove ${a.name}? Its stored keys are deleted from this device (the on-chain account is unaffected).`)}</span>
                  )}
                  <div className="row">
                    <button type="button" onClick={() => { setRemoving(null); setRemovePw(''); }}>{t('取消', 'Cancel')}</button>
                    <button type="button" className="danger" data-testid="remove-yes" disabled={a.origin?.kind === 'hd' && !removePw} onClick={() => void run(async () => {
                      if (a.origin?.kind === 'hd') nav.setState(await send({ type: 'hideHdAccount', id: a.id, password: removePw }));
                      else nav.setState(await send({ type: 'removeAccount', id: a.id }));
                      setRemoving(null);
                      setRemovePw('');
                    })}>{a.origin?.kind === 'hd' ? t('确认隐藏', 'Confirm hide') : t('移除', 'Remove')}</button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
        {state.accounts.length === 0 ? <div className="empty">{t('当前网络还没有账户', 'No accounts on this network')}</div> : null}
        <ErrorBox error={error} />
        <button className="wide" data-testid="open-account-manage" onClick={() => void openAccountManageFromUi(nav)}>{t('账户管理', 'Account management')}</button>
        <button className="wide add-acct" data-testid="add-account" onClick={() => nav.go('add-account')}><Icon name="plus" /> {t('添加账户', 'Add account')}</button>
      </div>
    </div>
  );
}

export function AddAccountScreen({ state, nav, initial }: { state: WalletState; nav: Nav; initial?: string }) {
  const t = useT();
  const startCreate = initial === 'create' || initial === 'hd' || !initial;
  const importMode = initial === 'password' || initial === 'brain' || initial === 'wif' || initial === 'watch' ? initial : undefined;
  const [mode, setMode] = useState<'import' | 'create' | 'seed'>(initial === 'seed' ? 'seed' : initial === 'password' || initial === 'brain' || initial === 'wif' || initial === 'watch' ? 'import' : startCreate ? 'create' : 'import');
  const [legacy, setLegacy] = useState(initial === 'create');
  const [creatingSeed, setCreatingSeed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [seeds, setSeeds] = useState<SeedPublicInfo[] | null>(null);
  const [seedId, setSeedId] = useState('');
  const [walletPw, setWalletPw] = useState('');
  const finish = async () => { nav.setState(await send({ type: 'getState' })); nav.home(); };
  const reloadSeeds = () => send<SeedPublicInfo[]>({ type: 'listSeeds' }).then((list) => {
    setSeeds(list);
    setSeedId(list[0]?.seedId ?? '');
    return list;
  }, () => { setSeeds([]); return [] as SeedPublicInfo[]; });
  useEffect(() => {
    void reloadSeeds();
  }, [initial]);
  const selected = seeds?.find((s) => s.seedId === seedId) ?? seeds?.[0];
  const noSeed = !!seeds && !seeds.length && !legacy;
  return (
    <div className="screen" data-testid="add-account-screen">
      <PageHeader title={t('添加账户', 'Add account')} onBack={nav.back} />
      <div className="screen-body">
        <Tabs value={mode} onChange={setMode} items={[['import', t('导入现有账户', 'Import existing')], ['create', t('创建新账户', 'Create new')], ['seed', t('导入种子', 'Import seed')]]} testid="add-mode" />
        {mode === 'seed' ? <SeedImportForm onImported={() => void finish()} /> : null}
        {mode === 'import' ? (
          <ImportAccountForm network={state.network} onImported={() => void finish()} initialMode={importMode} />
        ) : null}
        {mode === 'create' ? (
          <div className="ob-embedded">
            {creatingSeed ? (
              <CreateWalletSeedFlow
                onCancel={() => setCreatingSeed(false)}
                onReady={(created) => {
                  setWalletPw(created.password);
                  setCreatingSeed(false);
                  setLegacy(false);
                  void reloadSeeds();
                }}
              />
            ) : !legacy && selected ? (
              <>
                {seeds && seeds.length > 1 ? (
                  <label className="field"><span className="field-label">{t('种子', 'Seed')}</span>
                    <select data-testid="hd-seed-pick" value={selected.seedId} onChange={(e) => setSeedId(e.target.value)}>
                      {seeds.map((s) => <option key={s.seedId} value={s.seedId}>{s.fingerprint.slice(0, 4).toUpperCase()}</option>)}
                    </select>
                  </label>
                ) : null}
                <label className="field"><span className="field-label">{t('钱包密码', 'Wallet password')}</span>
                  <input type="password" data-testid="hd-create-pw" value={walletPw} onChange={(e) => setWalletPw(e.target.value)} autoComplete="current-password" />
                </label>
                {walletPw ? <HdCreateAccountFlow network={state.network} walletPassword={walletPw} seedId={selected.seedId} accountIndex={selected.nextAccountIndex} fingerprint={selected.fingerprint} onDone={(r) => { if (r.imported) void finish(); else setMsg(t(`「${r.name}」尚未注册；注册后可用种子助记词导入。`, `"${r.name}" is not registered yet; once it is, import it with the seed phrase.`)); }} /> : <p className="muted small">{t('输入钱包密码后，将显示下一个账户序号和公钥。', 'Enter the wallet password to see the next account index and public keys.')}</p>}
                <button type="button" className="link" data-testid="add-legacy-create" onClick={() => setLegacy(true)}>{t('创建新账户（每账户一份备份短语）', 'Create a new account (one backup phrase per account)')}</button>
              </>
            ) : noSeed ? (
              <div data-testid="add-no-seed">
                <p className="note">{t('还没有种子。请先创建种子或导入种子。已有账户保持原样，不会迁移。', 'No seed yet. Create a seed or import a seed first. Existing accounts stay as they are and are not migrated.')}</p>
                <button type="button" className="wide primary" data-testid="add-create-seed" onClick={() => setCreatingSeed(true)}>{t('创建种子', 'Create a seed')}</button>
                <button type="button" className="wide" data-testid="add-import-seed" onClick={() => setMode('seed')}>{t('导入种子', 'Import a seed')}</button>
                <button type="button" className="link" data-testid="add-legacy-create" onClick={() => setLegacy(true)}>{t('创建新账户（每账户一份备份短语）', 'Create a new account (one backup phrase per account)')}</button>
              </div>
            ) : (
              <>
                <CreateAccountFlow network={state.network} onDone={(r) => { if (r.imported) void finish(); else setMsg(t(`「${r.name}」尚未注册；注册后用「导入现有账户 → 账户名 + 密码」和 12 个单词导入。`, `"${r.name}" is not registered yet; once it is, import it with name + the 12 words.`)); }} />
              </>
            )}
          </div>
        ) : null}
        {msg ? <div className="note" data-testid="add-pending">{msg}</div> : null}
      </div>
    </div>
  );
}

/** Account details: public keys, and private-key export behind the wallet password. */
export function RevealScreen({ state, nav, accountId: arg }: { state: WalletState; nav: Nav; accountId: string }) {
  const t = useT();
  const { lang } = usePrefs();
  // route arg is "<account id>" or "<account id>|phrase" (open with the backup-phrase section in view)
  const [accountId, focus] = arg.split('|');
  const a = state.accounts.find((x) => x.id === accountId) as AccountMeta | undefined;
  const [pw, setPw] = useState('');
  const [keys, setKeys] = useState<{ role: string; pub: string; wif: string }[] | null>(null);
  const [ack, setAck] = useState(false);
  const [phase, setPhase] = useState<'auth' | 'countdown' | 'keys'>('auth');
  const [removeOn, setRemoveOn] = useState(false);
  const [removePw, setRemovePw] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [labelValue, setLabelValue] = useState('');
  const { busy, error, run, setError } = useAsync();
  const rm = useAsync();
  const renameRun = useAsync();
  if (!a) return null;
  const startExport = () => run(async () => {
    await send({ type: 'verifyPassword', password: pw });
    setPhase('countdown');
    setError(null);
  });
  const loadKeys = () => run(async () => {
    try {
      setKeys(await send({ type: 'revealKeys', accountId: a.id, password: pw }));
      setPw('');
      setPhase('keys');
    } catch (e) {
      setPhase('auth');
      throw e;
    }
  });
  return (
    <div className="screen" data-testid="reveal-screen">
      <PageHeader title={headerPrimaryName(a)} onBack={nav.back} />
      <div className="screen-body">
        <div className="center-text">
          <Avatar name={a.name} size={48} />
          <div data-testid="details-chain-name"><b>{a.name}</b></div>
          <ChainIdNote id={a.id} />
          {renaming ? (
            <form className="row" data-testid="details-rename-form" onSubmit={(e) => { e.preventDefault(); void renameRun.run(async () => { nav.setState(await send({ type: 'renameAccount', id: a.id, label: labelValue })); setRenaming(false); }); }}>
              <input data-testid="details-rename-input" autoFocus value={labelValue} maxLength={40} onChange={(e) => setLabelValue(e.target.value)} placeholder={nextDefaultAccountLabel(state.accounts.filter((x) => x.id !== a.id).map((x) => x.label))} />
              <button type="submit" className="primary small-btn" data-testid="details-rename-save" disabled={renameRun.busy}>{t('保存', 'Save')}</button>
              <button type="button" className="small-btn" onClick={() => setRenaming(false)}>{t('取消', 'Cancel')}</button>
            </form>
          ) : (
            <button type="button" className="small-btn" data-testid="details-rename" onClick={() => { setLabelValue(a.label ?? ''); setRenaming(true); }}>{t('重命名本地标签', 'Rename local label')}</button>
          )}
          <ErrorBox error={renameRun.error} />
        </div>
        {a.hasOwnerKey ? (
          <div className="ok" data-testid="owner-protected">{t('owner 私钥已单独保护', 'Owner private key is stored separately')}</div>
        ) : null}
        {a.hasOwnerKey ? (
          <div className="col-form">
            {!removeOn ? (
              <button type="button" className="small-btn danger" data-testid="remove-owner" onClick={() => setRemoveOn(true)}>{t('从钱包移除 owner 私钥', 'Remove owner key from wallet')}</button>
            ) : (
              <form className="card" data-testid="remove-owner-form" onSubmit={(e) => { e.preventDefault(); void rm.run(async () => { nav.setState(await send({ type: 'removeOwnerKey', accountId: a.id, password: removePw })); setRemoveOn(false); setRemovePw(''); }); }}>
                <p className="warn">{t('移除后本钱包将无法签署需要 owner 权限的交易。此操作不会改变链上权限。', 'After removal this wallet cannot sign operations that need owner authority. On-chain permissions are unchanged.')}</p>
                <input type="password" data-testid="remove-owner-pw" placeholder={t('输入钱包密码确认', 'Enter wallet password to confirm')} value={removePw} onChange={(e) => setRemovePw(e.target.value)} />
                <ErrorBox error={rm.error} />
                <div className="row">
                  <button type="button" onClick={() => { setRemoveOn(false); setRemovePw(''); }}>{t('取消', 'Cancel')}</button>
                  <button type="submit" className="primary" data-testid="remove-owner-confirm" disabled={!removePw || rm.busy}>{t('确认移除', 'Confirm removal')}</button>
                </div>
              </form>
            )}
          </div>
        ) : null}
        <BackupPhraseSection account={a} focus={focus === 'phrase'} />
        <h2>{t('公钥', 'Public keys')}</h2>
        <ul className="list">{a.pubs.map((p) => <li key={p.role + p.pub}><span className="tag">{keyRoleLabel(p.role, lang)}</span><CopyChip text={p.pub} display={`${p.pub.slice(0, 12)}…${p.pub.slice(-6)}`} /></li>)}</ul>
        <h2>{t('导出私钥', 'Export private key')}</h2>
        {phase === 'auth' || phase === 'countdown' ? (
          <form className="col-form" onSubmit={(e) => { e.preventDefault(); if (phase === 'auth') void startExport(); }}>
            <div className="warn">{t('警告：任何拿到私钥的人都可以完全控制该账户的资产。不要分享、不要粘贴到网页。', 'Warning: anyone with this key fully controls the account. Never share it or paste it into a website.')}</div>
            <label className="check"><input type="checkbox" data-testid="reveal-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /><span>{t('我明白风险', 'I understand the risk')}</span></label>
            <label className="field"><span className="field-label">{t('输入钱包密码', 'Enter wallet password')}</span><input type="password" data-testid="reveal-pw" value={pw} onChange={(e) => setPw(e.target.value)} disabled={phase !== 'auth'} /></label>
            <ErrorBox error={error} />
            {phase === 'auth' ? (
              <button className="primary" type="submit" data-testid="reveal-submit" disabled={!ack || !pw || busy}>{t('显示私钥', 'Reveal private key')}</button>
            ) : (
              <CountdownGate warning={t('请再次确认周围没有人能看到屏幕。倒计时结束后才能查看或复制私钥。', 'Make sure no one can see your screen. Keys can be viewed or copied only after the countdown.')} onDone={() => { if (phase === 'countdown') void loadKeys(); }} />
            )}
          </form>
        ) : (
          <div data-testid="revealed-keys">
            <p className="small muted">{t('默认隐藏。按住按钮显示；只能通过复制按钮拷贝，约 30 秒后会尝试清空剪贴板（浏览器可能不允许）。隐藏时私钥不会出现在页面中。', 'Hidden by default. Hold to reveal. Copy only via the button, which tries to clear the clipboard after ~30s (the browser may not allow it). Hidden values are not rendered in the page.')}</p>
            {(keys ?? []).map((k) => (
              <div key={k.role + k.pub} className="key-card"><span className="tag">{keyRoleLabel(k.role, lang)}</span><HoldToReveal value={k.wif} testid="revealed-wif" /><CopyClearButton text={k.wif} testid="copy-wif" /></div>
            ))}
            <button className="wide" onClick={() => { setKeys(null); setPhase('auth'); }}>{t('隐藏', 'Hide')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Saved 12-word backup phrase. Stored in its own encrypted blob (never decrypted on unlock); every view
 * re-checks the wallet password, waits for the countdown, and keeps words hidden unless held.
 * Accounts added before phrases were saved (or imported by private key / brain key) have none.
 */
function BackupPhraseSection({ account: a, focus }: { account: AccountMeta; focus: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pw, setPw] = useState('');
  const [ack, setAck] = useState(false);
  const [phase, setPhase] = useState<'auth' | 'countdown' | 'shown'>('auth');
  const [words, setWords] = useState<string[] | null>(null);
  const [holding, setHolding] = useState(false);
  const { busy, error, run, setError } = useAsync();
  useEffect(() => { if (focus) ref.current?.scrollIntoView({ block: 'start' }); }, [focus]);
  useEffect(() => () => setWords(null), []);
  const start = () => run(async () => {
    await send({ type: 'verifyPassword', password: pw });
    setPhase('countdown');
    setError(null);
  });
  const load = () => run(async () => {
    try {
      const r = await send<{ phrase: string | null }>({ type: 'revealBackupPhrase', accountId: a.id, password: pw });
      setPw('');
      if (!r.phrase) { setPhase('auth'); throw new Error(t('本钱包没有保存该账户的备份短语。', 'No backup phrase is saved for this account in this wallet.')); }
      setWords(r.phrase.split(' '));
      setPhase('shown');
    } catch (e) {
      setPhase('auth');
      throw e;
    }
  });
  const hide = () => { setWords(null); setHolding(false); setPhase('auth'); setAck(false); };
  const startHold = (e: React.SyntheticEvent) => { e.preventDefault(); setHolding(true); };
  const endHold = () => setHolding(false);
  const note = t(
    '账户名 + 这 12 个单词即可恢复账户。请离线保管。',
    'The account name + these 12 words restore the account. Keep them offline.');
  return (
    <div ref={ref} data-testid="phrase-section">
      <h2>{t('查看备份短语', 'View backup phrase')}</h2>
      {!a.hasBackupPhrase ? (
        <div className="note small" data-testid="phrase-not-saved">{t(
          '本钱包没有保存这个账户的 12 词备份短语（在此功能之前添加的账户，或用私钥 / 脑密钥导入的账户）。私钥导出仍然可用，见下方「导出私钥」。',
          'This wallet did not save a 12-word backup phrase for this account (it was added before phrases were saved, or imported with a private key / brain key). Private-key export below still works.')}</div>
      ) : phase !== 'shown' ? (
        <form className="col-form" data-testid="phrase-form" onSubmit={(e) => { e.preventDefault(); if (phase === 'auth') void start(); }}>
          <div className="warn">{t('警告：拿到备份短语和账户名的人可以完全控制该账户，包括 owner 权限。不要分享、不要粘贴到网页。', 'Warning: anyone with the phrase and the account name fully controls the account, including owner authority. Never share it or paste it into a website.')}</div>
          <label className="check"><input type="checkbox" data-testid="phrase-ack" checked={ack} onChange={(e) => setAck(e.target.checked)} /><span>{t('我明白风险', 'I understand the risk')}</span></label>
          <label className="field"><span className="field-label">{t('输入钱包密码', 'Enter wallet password')}</span><input type="password" data-testid="phrase-pw" value={pw} onChange={(e) => setPw(e.target.value)} disabled={phase !== 'auth'} /></label>
          <ErrorBox error={error} />
          {phase === 'auth' ? (
            <button className="primary" type="submit" data-testid="phrase-submit" disabled={!ack || !pw || busy}>{t('查看备份短语', 'View backup phrase')}</button>
          ) : (
            <CountdownGate testid="phrase-countdown" warning={t('请确认周围没有人能看到屏幕。倒计时结束后才能按住查看或复制备份短语。', 'Make sure no one can see your screen. After the countdown you can hold to view or copy the phrase.')} onDone={() => { if (phase === 'countdown') void load(); }} />
          )}
        </form>
      ) : (
        <div data-testid="phrase-revealed">
          <ol className="word-grid">
            {(words ?? []).map((w, i) => <li key={i}><span className="n">{i + 1}.</span><span data-testid="phrase-word">{holding ? w : '•••••'}</span></li>)}
          </ol>
          <div className="row wrap">
            <button type="button" className="small-btn" data-testid="phrase-hold" onMouseDown={startHold} onMouseUp={endHold} onMouseLeave={endHold} onTouchStart={startHold} onTouchEnd={endHold}>{t('按住显示', 'Hold to reveal')}</button>
            <CopyClearButton text={(words ?? []).join(' ')} testid="phrase-copy" label={t('复制短语', 'Copy phrase')} />
            <button type="button" className="small-btn" data-testid="phrase-hide" onClick={hide}>{t('隐藏', 'Hide')}</button>
          </div>
          <p className="small muted">{t('默认隐藏，按住按钮才显示。复制后约 30 秒会尝试清空剪贴板。', 'Hidden by default; hold the button to show. The clipboard is cleared about 30 seconds after copying, if the browser allows.')}</p>
        </div>
      )}
      {a.hasBackupPhrase ? <div className="note small" data-testid="phrase-note">{note}</div> : null}
    </div>
  );
}
