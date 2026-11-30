import '../lib/hardening';
/**
 * Service worker: the ONLY context that ever sees decrypted private keys.
 * UI pages receive public data, decoded views and results — never key material, with one
 * explicit exception: 'revealKeys' (private-key export) after the user re-enters the wallet password.
 */
import { ChainClient, probeNode } from '../lib/chain';
import { applyNodeEdit, applyPreferenceUpdate, defaultSettings, detectBrowserLanguage, explorerLink, nodeOrder, Settings, validateEsUrl, validateNodeUrl } from '../lib/settings';
import { fetchHistory, probeEs } from '../lib/history';
import { bytesToHex, hexToBytes, wipe, wipeAll } from '../lib/bytes';
import { deriveAccountKeys, parsePublicKey, privateKeyToWif, publicKeyFromPrivate, publicKeyToString, wifToPrivateKey, KeyRole } from '../lib/keys';
import { deriveBrainKeySet } from '../lib/brain-key';
import { accountNameError, isCheapName } from '../lib/account-name';
import { phrasePublicKeys } from '../lib/backup';
import { popupBounds } from '../lib/popup-position';
import { faucetRequestBody, faucetRegisterUrl } from '../lib/faucet';
import { encryptMemo, decryptMemo, randomNonce } from '../lib/memo';
import { NETWORKS, NetworkId } from '../lib/networks';
import {
  deserializeTransaction, normalizeOperations, serializeTransaction, Transaction, OPS_BY_ID, Operation, requiredAuthorities,
  mergeAuthorities, assertSignable, RequiredAuth,
} from '../lib/ops';
import { collectIds, collectMemos, compactOpLine, describeOperation } from '../lib/describe';
import { signTransactionBytes, transactionId } from '../lib/tx';
import { createVault, decryptVault, encryptVault, unlockVault, VaultData, VaultAccount } from '../lib/vault';
import { extractOwnerKeys, mergeOwnerData, removeOwnerFromData, createOwnerRecord, unlockOwnerRecord, writeOwnerRecord, ownerKeysFor } from '../lib/owner-vault';
import { assertChainId, assertTxTiming } from '../lib/tx-guard';
import { assertWalletDefiOps, isLifetimeMember, opName } from '../lib/defi-ops';
import { assertVotingOnlyUpdate } from '../lib/voting';
import { applyDeltas, asBig, collateralRatioX1000, ratioWarning } from '../lib/smartcoin';
import { loadOpenOrders, loadPoolLiquidity, loadSmartcoinState, loadVotingInfo, lookupWitnessOrCommittee, searchBitassets } from './defi-data';
import { formatFlagSummary, marketFeePercent, parseAssetDescription } from '../lib/asset-info';
import type { SwapCheck, SwapPoolsView } from '../lib/messages';
import type { AccountMeta, ApprovalView, AssetDetails, BalanceView, Contact, HistoryEntry, HistoryResult, LifetimeStatus, NameCheck, RevealedKey, SettingsView, TransferPreview, UiRequest, UiResponse, WalletOpsPreview, WalletState } from '../lib/messages';
import { parseAmount } from '../lib/amount';
import { maxSpendable, maxSpendableDisplay } from '../lib/max-amount';
import { simulateOperations, simulationToView, withoutEntireBalanceHighRisk } from '../lib/simulate';
import { FIAT_SYMBOLS, invertPrice, pickBtsFiat, PRICE_CACHE_MS, tickerMid, totalFiatValue } from '../lib/prices';
import { mergePendingHistory, type PendingTx } from '../lib/pending';
import { marketRestriction, quoteExchange, PoolObject, SwapAsset } from '../lib/swap';
import * as store from './store';

// ---------------- chain clients ----------------
const clients: Partial<Record<NetworkId, ChainClient>> = {};
let settingsCache: Settings | null = null;
/** Load user settings (node lists / ES / preferences) once per worker life; call before using clients. */
async function ensureSettings(): Promise<Settings> {
  if (!settingsCache) {
    const raw = await chrome.storage.local.get('settings');
    if (raw.settings == null) {
      const fresh = defaultSettings();
      fresh.preferences.language = detectBrowserLanguage();
      await store.setSettings(fresh);
      settingsCache = fresh;
    } else {
      settingsCache = await store.getSettings();
    }
    for (const n of Object.keys(clients) as NetworkId[]) clients[n]!.setNodes(nodeOrder(settingsCache.networks[n]));
  }
  return settingsCache;
}
async function saveSettings(s: Settings) {
  await store.setSettings(s);
  settingsCache = s;
  for (const n of Object.keys(clients) as NetworkId[]) clients[n]!.setNodes(nodeOrder(s.networks[n]));
}
function client(n: NetworkId): ChainClient {
  return (clients[n] ??= new ChainClient(NETWORKS[n], 10_000, settingsCache ? nodeOrder(settingsCache.networks[n]) : undefined));
}

// ---------------- lock state ----------------
const ALARM = 'bts-autolock';

async function isUnlocked() {
  return (await store.getSessionKey()) !== null;
}

async function armAutoLock() {
  const meta = await store.getMeta();
  if (meta.autoLockMinutes > 0) await chrome.alarms.create(ALARM, { delayInMinutes: meta.autoLockMinutes });
}

let lastTouch = 0;
async function touch() {
  // throttle alarm resets to once per 20s
  if (Date.now() - lastTouch < 20_000) return;
  lastTouch = Date.now();
  if (await isUnlocked()) await armAutoLock();
}

async function lock() {
  await store.clearSessionKey();
  await chrome.alarms.clear(ALARM);
  broadcastToDapps({ event: 'lock' });
}

// ---------------- onboarding / full-page view ----------------
const HOME_PATH = 'home.html';
/** Focus an already-open extension tab (any hash) or open a new one. */
async function openHomeTab(hash: string) {
  const base = chrome.runtime.getURL(HOME_PATH);
  try {
    const ctxs = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] });
    const hit = ctxs.find((c) => c.documentUrl?.startsWith(base) && c.tabId !== undefined && c.tabId >= 0);
    if (hit) {
      await chrome.tabs.update(hit.tabId, { active: true, ...(hash ? { url: base + hash } : {}) });
      if (hit.windowId !== undefined && hit.windowId >= 0) await chrome.windows.update(hit.windowId, { focused: true });
      return;
    }
  } catch {
    /* fall through: open a new tab */
  }
  await chrome.tabs.create({ url: base + hash });
}
async function handleInstalled(details: { reason: string }) {
  // non-secret bookkeeping (also lets the smoke test confirm which reason fired)
  await chrome.storage.local.set({ lastInstalled: { reason: details.reason, version: chrome.runtime.getManifest().version, at: Date.now() } });
  // MetaMask-style: only a fresh install opens onboarding; updates / reloads never do.
  if (details.reason !== 'install') return;
  if (await store.getVaultBlob()) return;
  await openHomeTab('#onboarding');
}
chrome.runtime.onInstalled.addListener((d) => void handleInstalled(d));
// default network preference applies on browser start
chrome.runtime.onStartup.addListener(() => {
  void (async () => {
    const s = await ensureSettings();
    const meta = await store.getMeta();
    if (meta.network !== s.preferences.defaultNetwork) {
      meta.network = s.preferences.defaultNetwork;
      await store.setMeta(meta);
    }
  })();
});

// ---------------- settings / history ----------------
async function settingsView(): Promise<SettingsView> {
  const s = await ensureSettings();
  const meta = await store.getMeta();
  const nets = {} as SettingsView['networks'];
  for (const n of Object.keys(NETWORKS) as NetworkId[]) nets[n] = { ...s.networks[n], connected: clients[n]?.connectedUrl ?? null };
  return { preferences: { ...s.preferences, autoLockMinutes: meta.autoLockMinutes }, networks: nets };
}

async function getHistory(n: NetworkId, accountId: string, before: number | null | undefined, limit: number | undefined): Promise<HistoryResult> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  if (before != null && !(Number.isSafeInteger(before) && before >= 0)) throw new Error('分页参数无效');
  const s = await ensureSettings();
  const c = client(n);
  const page = await fetchHistory({ esUrl: s.networks[n].es, call: (api, m, p) => c.call(api, m, p) }, { accountId, before, limit: Math.min(50, limit ?? 20) });
  const ops = page.items.map((it) => it.op as Operation);
  const ids = collectIds({ operations: ops });
  const [accounts, assets] = await Promise.all([resolveAccounts(n, ids.accounts.slice(0, 200)), resolveAssets(n, ids.assets.slice(0, 100))]);
  const meta = await store.getMeta();
  const myAccounts = meta.accounts.filter((a) => a.network === n).map((a) => a.id);
  let items: HistoryEntry[] = page.items.map((it) => {
    const def = OPS_BY_ID.get(it.op[0]);
    let summary = def?.label ?? `操作 #${it.op[0]}`;
    let risk = def?.baseRisk ?? 'normal';
    try {
      const v = describeOperation(it.op as Operation, 0, { accounts, assets, myAccounts });
      summary = v.summary;
      risk = v.risk;
    } catch {
      /* unknown/unexpected shape: keep label */
    }
    const d = it.op[1] ?? {};
    const from = d.from ?? d.from_account ?? d.issuer, to = d.to ?? d.issue_to_account ?? d.to_account;
    const direction = from && to ? (from === accountId && to === accountId ? 'self' : to === accountId ? 'in' : from === accountId ? 'out' : undefined) : undefined;
    let brief = def?.label ?? `操作 #${it.op[0]}`;
    try { brief = compactOpLine(it.op as Operation, { accounts, assets, myAccounts }, accountId); } catch { /* keep label */ }
    return { id: it.id, time: it.time, block_num: it.block_num, trx_id: it.trx_id, trx_in_block: it.trx_in_block, op_in_trx: it.op_in_trx, opId: it.op[0], name: def?.name ?? `op_${it.op[0]}`, label: def?.label ?? `操作 #${it.op[0]}`, summary, brief, risk, direction, op: it.op as [number, Record<string, unknown>], result: it.result };
  });
  if (before == null) {
    const lang = s.preferences.language === 'en' ? 'en' : 'zh';
    items = mergePendingHistory(items, await store.getPendingTxs(), n, accountId, lang);
  }
  return { items, next: page.next, source: page.source, esError: page.esError };
}

const PENDING_ALARM = 'bts-pending';
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void lock();
  if (a.name === PENDING_ALARM) void pollPending();
});
try {
  chrome.notifications.onClicked.addListener((nid) => { void openTxNotification(nid); });
} catch {
  /* notifications permission may be missing in older installs until reload */
}
chrome.idle.setDetectionInterval(60);
chrome.idle.onStateChanged.addListener((s) => {
  if (s === 'locked') void lock();
});
// session storage defaults to TRUSTED_CONTEXTS; set explicitly so content scripts can never read it
void chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

async function unlockWithMigration(password: string) {
  const blob = await store.getVaultBlob();
  if (!blob) throw new Error('钱包未创建');
  const { key, data } = await unlockVault(password, blob);
  try {
    const { main, owner, migrated } = extractOwnerKeys(data);
    if (migrated) {
      const rec = await store.getOwnerVault();
      const existing = rec ? (await unlockOwnerRecord(password, rec)).data : { accounts: [] };
      const next = await writeOwnerRecord(password, rec, mergeOwnerData(existing, owner));
      await store.setOwnerVault(next);
      await store.setVaultBlob(await encryptVault(main, key, blob.kdf));
    }
    await syncHasOwnerKey();
    await store.setSessionKey(key);
  } finally {
    wipe(key);
  }
}

async function withVault<T>(fn: (data: VaultData) => Promise<T> | T): Promise<T> {
  const key = await store.getSessionKey();
  if (!key) throw new Error('钱包已锁定');
  const blob = await store.getVaultBlob();
  if (!blob) throw new Error('钱包未创建');
  try {
    const data = await decryptVault(blob, key);
    return await fn(data);
  } finally {
    wipe(key);
  }
}

async function saveVault(data: VaultData) {
  const key = await store.getSessionKey();
  const blob = await store.getVaultBlob();
  if (!key || !blob) throw new Error('钱包已锁定');
  try {
    await store.setVaultBlob(await encryptVault(data, key, blob.kdf));
  } finally {
    wipe(key);
  }
}

// ---------------- state ----------------
async function getState(): Promise<WalletState> {
  const meta = await store.getMeta();
  const blob = await store.getVaultBlob();
  return {
    initialized: !!blob,
    unlocked: await isUnlocked(),
    network: meta.network,
    accounts: meta.accounts.filter((a) => a.network === meta.network),
    selectedAccountId: meta.selected[meta.network] ?? meta.accounts.find((a) => a.network === meta.network)?.id ?? null,
    autoLockMinutes: meta.autoLockMinutes,
    node: clients[meta.network]?.connectedUrl ?? null,
  };
}

function validatePassword(pw: string) {
  if (typeof pw !== 'string' || pw.length < 8) throw new Error('钱包密码至少 8 位');
}

async function syncHasOwnerKey() {
  const rec = await store.getOwnerVault();
  const index = rec?.index ?? [];
  const meta = await store.getMeta();
  let changed = false;
  for (const a of meta.accounts) {
    const chainId = NETWORKS[a.network].chainId;
    const v = index.some((x) => x.id === a.id && x.chainId === chainId);
    if (!!a.hasOwnerKey !== v) { a.hasOwnerKey = v; changed = true; }
  }
  if (changed) await store.setMeta(meta);
}

async function persistOwnerKeys(password: string, add: VaultData) {
  const rec = await store.getOwnerVault();
  const existing = rec ? (await unlockOwnerRecord(password, rec)).data : { accounts: [] };
  const next = await writeOwnerRecord(password, rec, mergeOwnerData(existing, add));
  await store.setOwnerVault(next.index.length ? next : null);
  await syncHasOwnerKey();
}

async function addAccountToWallet(network: NetworkId, chainAccount: any, keys: { role: KeyRole; priv: Uint8Array }[], watchOnly: boolean, walletPassword?: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[network];
  const existing = meta.accounts.find((a) => a.id === chainAccount.id && a.network === network);
  const pubs = keys.map((k) => ({ role: k.role, pub: publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix) }));
  if (!watchOnly) {
    const ownerKeys = keys.filter((k) => k.role === 'owner');
    const rest = keys.filter((k) => k.role !== 'owner');
    if (ownerKeys.length && walletPassword) {
      const accKeys = ownerKeys.map((k) => ({ role: 'owner' as const, priv: bytesToHex(k.priv), pub: publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix) }));
      await persistOwnerKeys(walletPassword, { accounts: [{ id: chainAccount.id, name: chainAccount.name, chainId: net.chainId, keys: accKeys }] });
    }
    if (rest.length) {
      await withVault(async (data) => {
        let acc = data.accounts.find((a) => a.id === chainAccount.id && a.chainId === net.chainId);
        if (!acc) {
          acc = { id: chainAccount.id, name: chainAccount.name, chainId: net.chainId, keys: [] };
          data.accounts.push(acc);
        }
        for (const k of rest) {
          const pub = publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix);
          if (!acc.keys.some((x) => x.pub === pub && x.role === k.role)) acc.keys.push({ role: k.role, priv: bytesToHex(k.priv), pub });
        }
        await saveVault(data);
      });
    }
  }
  const entry: AccountMeta = existing ?? { id: chainAccount.id, name: chainAccount.name, network, watchOnly, pubs: [] };
  entry.watchOnly = existing ? existing.watchOnly && watchOnly : watchOnly;
  for (const p of pubs) if (!entry.pubs.some((x) => x.pub === p.pub && x.role === p.role)) entry.pubs.push(p);
  const rec = await store.getOwnerVault();
  entry.hasOwnerKey = !!rec?.index.some((x) => x.id === entry.id && x.chainId === net.chainId);
  if (!existing) meta.accounts.push(entry);
  meta.selected[network] = entry.id;
  await store.setMeta(meta);
  return entry;
}

function rolesMatching(chainAccount: any, pub: string): KeyRole[] {
  const roles: KeyRole[] = [];
  if ((chainAccount.owner?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('owner');
  if ((chainAccount.active?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('active');
  if (chainAccount.options?.memo_key === pub) roles.push('memo');
  return roles;
}

async function importAccountPassword(name: string, password: string, walletPassword?: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const acc = await client(meta.network).getAccountByName(name.trim().toLowerCase());
  if (!acc) throw new Error('链上不存在该账户');
  const derived = deriveAccountKeys(acc.name, password);
  try {
    const keys: { role: KeyRole; priv: Uint8Array }[] = [];
    for (const role of ['owner', 'active', 'memo'] as const) {
      const priv = derived[role];
      const pub = publicKeyToString(publicKeyFromPrivate(priv), net.prefix);
      // a password-derived key may legitimately be used for another role; store under every role it controls
      for (const r of rolesMatching(acc, pub)) keys.push({ role: r, priv });
    }
    if (!keys.some((k) => k.role === 'active' || k.role === 'owner')) throw new Error('账户名或密码不正确(派生公钥与链上权限不匹配)');
    return await addAccountToWallet(meta.network, acc, keys, false, walletPassword);
  } finally {
    wipe(derived.owner); wipe(derived.active); wipe(derived.memo);
  }
}

async function importWif(wif: string, walletPassword?: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const priv = wifToPrivateKey(wif);
  try {
    const pub = publicKeyToString(publicKeyFromPrivate(priv), net.prefix);
    const refs = (await client(meta.network).getKeyReferences([pub]))[0] ?? [];
    const ids = [...new Set(refs)];
    if (ids.length === 0) throw new Error('该私钥没有关联任何链上账户');
    const accounts = await client(meta.network).getObjects(ids);
    const added: AccountMeta[] = [];
    for (const acc of accounts) {
      if (!acc) continue;
      const roles = rolesMatching(acc, pub);
      if (roles.length === 0) continue;
      added.push(await addAccountToWallet(meta.network, acc, roles.map((role) => ({ role, priv })), false, walletPassword));
    }
    if (added.length === 0) throw new Error('该私钥不是任何账户的 owner/active/memo 密钥');
    return added;
  } finally {
    wipe(priv);
  }
}


export interface BrainKeyHit { id: string; name: string; roles: KeyRole[] }

async function lookupBrainKey(phrase: string): Promise<BrainKeyHit[]> {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const derived = await deriveBrainKeySet(phrase);
  try {
    const pubs = derived.map((k) => publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix));
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const p of pubs) if (!seen.has(p)) { seen.add(p); unique.push(p); }
    const refs = await client(meta.network).getKeyReferences(unique);
    const ids = [...new Set(refs.flat().filter(Boolean))];
    if (!ids.length) throw new Error('该助记词或脑密钥没有关联任何链上账户');
    const accounts = await client(meta.network).getObjects(ids);
    const hits: BrainKeyHit[] = [];
    for (const acc of accounts) {
      if (!acc) continue;
      const roles = new Set<KeyRole>();
      for (const pub of unique) for (const r of rolesMatching(acc, pub)) roles.add(r);
      if (roles.size === 0) continue;
      hits.push({ id: acc.id, name: acc.name, roles: [...roles] });
    }
    if (!hits.length) throw new Error('该助记词或脑密钥不是任何账户的 owner/active/memo 密钥');
    return hits;
  } finally {
    for (const k of derived) wipe(k.priv);
  }
}

async function importBrainKey(phrase: string, accountId: string, walletPassword?: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const [acc] = await client(meta.network).getObjects([accountId]);
  if (!acc) throw new Error('链上不存在该账户');
  const derived = await deriveBrainKeySet(phrase);
  try {
    const keys: { role: KeyRole; priv: Uint8Array }[] = [];
    const have = new Set<string>();
    for (const k of derived) {
      const pub = publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix);
      for (const role of rolesMatching(acc, pub)) {
        const sig = role + ':' + pub;
        if (have.has(sig)) continue;
        have.add(sig);
        keys.push({ role, priv: k.priv });
      }
    }
    if (!keys.some((k) => k.role === 'active' || k.role === 'owner')) throw new Error('该助记词与所选账户的权限不匹配');
    return await addAccountToWallet(meta.network, acc, keys, false, walletPassword);
  } finally {
    for (const k of derived) wipe(k.priv);
  }
}

async function addWatchOnly(name: string) {
  const meta = await store.getMeta();
  const acc = await client(meta.network).getAccountByName(name.trim().toLowerCase());
  if (!acc) throw new Error('链上不存在该账户');
  return addAccountToWallet(meta.network, acc, [], true);
}

async function removeAccount(id: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  await withVault(async (data) => {
    data.accounts = data.accounts.filter((a) => !(a.id === id && a.chainId === net.chainId));
    await saveVault(data);
  });
  meta.accounts = meta.accounts.filter((a) => !(a.id === id && a.network === meta.network));
  if (meta.selected[meta.network] === id) delete meta.selected[meta.network];
  await store.setMeta(meta);
}

// ---------------- account extras: rename, contacts, password, keys, registration ----------------
async function renameAccount(id: string, label: string) {
  const meta = await store.getMeta();
  const acc = meta.accounts.find((a) => a.id === id && a.network === meta.network);
  if (!acc) throw new Error('账户不存在');
  const l = String(label ?? '').trim();
  if (l.length > 40) throw new Error('名称最多 40 个字符');
  if (l) acc.label = l; else delete acc.label;
  await store.setMeta(meta);
}

async function saveContact(c: Contact, original?: string) {
  const name = String(c?.name ?? '').trim().toLowerCase();
  if (accountNameError(name)) throw new Error('账户名格式不正确');
  const label = String(c.label ?? '').trim().slice(0, 40);
  const note = String(c.note ?? '').trim().slice(0, 200);
  const list = (await store.getContacts()).filter((x) => x.name !== (original ?? name));
  if (list.some((x) => x.name === name)) throw new Error('该联系人已存在');
  if (list.length >= 500) throw new Error('联系人过多');
  list.push({ name, ...(label ? { label } : {}), ...(note ? { note } : {}) });
  list.sort((a, b) => (a.label ?? a.name).localeCompare(b.label ?? b.name));
  await store.setContacts(list);
  return list;
}

async function changePassword(oldPassword: string, newPassword: string) {
  validatePassword(newPassword);
  const blob = await store.getVaultBlob();
  if (!blob) throw new Error('钱包未创建');
  const { key: oldKey, data } = await unlockVault(oldPassword, blob); // throws '密码错误'
  wipe(oldKey);
  const rec = await store.getOwnerVault();
  let ownerData: VaultData | null = null;
  if (rec) ownerData = (await unlockOwnerRecord(oldPassword, rec)).data;
  const { blob: nb, key } = await createVault(newPassword, data);
  await store.setVaultBlob(nb);
  if (ownerData) await store.setOwnerVault(await createOwnerRecord(newPassword, ownerData));
  await store.setSessionKey(key);
  wipe(key);
  await armAutoLock();
}

async function verifyWalletPassword(password: string): Promise<true> {
  const blob = await store.getVaultBlob();
  if (!blob) throw new Error('钱包未创建');
  const { key } = await unlockVault(password, blob);
  wipe(key);
  return true;
}

async function revealKeys(accountId: string, password: string): Promise<RevealedKey[]> {
  const blob = await store.getVaultBlob();
  if (!blob) throw new Error('钱包未创建');
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const { key, data } = await unlockVault(password, blob); // password re-check every time
  wipe(key);
  const acc = data.accounts.find((a) => a.id === accountId && a.chainId === net.chainId);
  const keys = [...(acc?.keys ?? [])];
  const rec = await store.getOwnerVault();
  if (rec) {
    const od = await unlockOwnerRecord(password, rec);
    keys.push(...ownerKeysFor(od.data, accountId, net.chainId));
  }
  if (!keys.length) throw new Error('该账户没有保存私钥(观察账户)');
  return keys.map((k) => {
    const priv = hexToBytes(k.priv);
    try {
      return { role: k.role, pub: k.pub, wif: privateKeyToWif(priv) };
    } finally {
      wipe(priv);
    }
  });
}

async function removeOwnerKey(accountId: string, password: string) {
  await verifyWalletPassword(password);
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const rec = await store.getOwnerVault();
  if (!rec) throw new Error('没有单独保存的 owner 私钥');
  const od = await unlockOwnerRecord(password, rec);
  const nextData = removeOwnerFromData(od.data, accountId, net.chainId);
  if (nextData.accounts.length === od.data.accounts.length) throw new Error('该账户没有保存 owner 私钥');
  const next = await writeOwnerRecord(password, rec, nextData);
  await store.setOwnerVault(next.index.length ? next : null);
  await syncHasOwnerKey();
  return getState();
}

async function checkAccountName(raw: string): Promise<NameCheck> {
  const meta = await store.getMeta();
  const name = String(raw ?? '').trim().toLowerCase();
  const error = accountNameError(name);
  const faucet = NETWORKS[meta.network].faucet;
  if (error) return { name, error, available: null, cheap: isCheapName(name), faucet };
  const acc = await client(meta.network).getAccountByName(name);
  return { name, error: null, available: !acc, cheap: isCheapName(name), faucet };
}

function previewKeys(name: string, phrase: string, prefix: string) {
  const n = String(name ?? '').trim().toLowerCase();
  if (accountNameError(n)) throw new Error('账户名格式不正确');
  if (typeof phrase !== 'string' || phrase.length < 12) throw new Error('备份短语无效');
  return phrasePublicKeys(n, phrase, prefix);
}

/**
 * Register `name` through the network's public faucet (bitshares-ui protocol), then import it with the phrase.
 * This creates a real on-chain account; the faucet pays the fee. Only triggered by an explicit user click.
 */
async function registerAccount(rawName: string, phrase: string, walletPassword?: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  if (!net.faucet) throw new Error('当前网络没有可用的公共注册水龙头');
  const name = String(rawName ?? '').trim().toLowerCase();
  const chk = await checkAccountName(name);
  if (chk.error) throw new Error('账户名格式不正确');
  if (!chk.available) throw new Error('该账户名已被注册');
  if (!chk.cheap) throw new Error('公共水龙头只注册包含数字或连字符(-)的名称');
  const keys = previewKeys(name, phrase, net.prefix);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  let res: any;
  try {
    const r = await fetch(faucetRegisterUrl(net.faucet), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(faucetRequestBody(name, keys)),
      signal: ctl.signal,
      credentials: 'omit',
    });
    res = await r.json().catch(() => null);
    if (!r.ok && !res?.error) throw new Error(`水龙头返回 HTTP ${r.status}`);
  } catch (e) {
    throw new Error(`注册请求失败:${(e as Error).name === 'AbortError' ? '超时' : (e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res || res.error) {
    const err = res?.error;
    const msg = typeof err === 'string' ? err : err?.base ? [].concat(err.base).join('; ') : JSON.stringify(err ?? res);
    throw new Error(`水龙头拒绝注册:${msg}`);
  }
  // wait for the account to appear on chain (irreversible not required; usually 1 block)
  for (let i = 0; i < 20; i++) {
    if (await client(meta.network).getAccountByName(name)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return importAccountPassword(name, phrase, walletPassword);
}

// ---------------- balances / resolution ----------------
const assetCache = new Map<string, { symbol: string; precision: number; issuer: string }>();
async function resolveAssets(n: NetworkId, ids: string[]) {
  const key = (id: string) => `${n}:${id}`;
  const missing = ids.filter((id) => !assetCache.has(key(id)));
  if (missing.length) {
    const objs = await client(n).getObjects(missing);
    objs.forEach((o, i) => {
      if (o) assetCache.set(key(missing[i] as string), { symbol: o.symbol, precision: o.precision, issuer: o.issuer });
    });
  }
  const out: Record<string, { symbol: string; precision: number; issuer: string }> = {};
  for (const id of ids) {
    const a = assetCache.get(key(id));
    if (a) out[id] = a;
  }
  return out;
}

async function resolveAccounts(n: NetworkId, ids: string[]) {
  const out: Record<string, string> = {};
  if (!ids.length) return out;
  const objs = await client(n).getObjects(ids);
  objs.forEach((o, i) => {
    if (o?.name) out[ids[i] as string] = o.name;
  });
  return out;
}

async function getBalances(accountId: string): Promise<BalanceView[]> {
  const meta = await store.getMeta();
  const bals = await client(meta.network).getAccountBalances(accountId);
  const assets = await resolveAssets(meta.network, bals.map((b) => b.asset_id));
  return bals
    .map((b) => ({ asset_id: b.asset_id, amount: String(b.amount), symbol: assets[b.asset_id]?.symbol ?? b.asset_id, precision: assets[b.asset_id]?.precision ?? 0 }))
    .sort((a, b) => (a.asset_id === '1.3.0' ? -1 : b.asset_id === '1.3.0' ? 1 : a.symbol.localeCompare(b.symbol)));
}

// ---------------- transactions ----------------
const TEMP_ACCOUNT = '1.2.4'; // zero-threshold authority (fee payer of blind ops)

/** Authorities required by the top-level ops (nested proposal ops add nothing). */
function txAuthorities(ops: Operation[]): RequiredAuth {
  return mergeAuthorities(ops.map(requiredAuthorities));
}

/** Fill zero/missing fees from the node, recursively for proposals. */
function ensureFeeFields(ops: Operation[]) {
  for (const o of ops) {
    if (!o[1].fee) o[1].fee = { amount: 0, asset_id: '1.3.0' };
    if (OPS_BY_ID.get(o[0])?.name === 'proposal_create') ensureFeeFields(((o[1].proposed_ops as any[]) ?? []).map((w) => w.op));
  }
}
const isZeroFee = (f: any) => !f || f.amount === undefined || String(f.amount) === '0';
function applyFees(ops: Operation[], fees: any[], onlyZero: boolean[]) {
  ops.forEach((o, i) => {
    const r = fees[i];
    const top = Array.isArray(r) ? r[0] : r;
    if (onlyZero[i]) o[1].fee = { amount: String(top.amount), asset_id: top.asset_id };
    if (Array.isArray(r) && OPS_BY_ID.get(o[0])?.name === 'proposal_create') {
      const inner = ((o[1].proposed_ops as any[]) ?? []).map((w) => w.op as Operation);
      applyFees(inner, r[1] ?? [], inner.map((x) => isZeroFee((x[1] as any).fee) || String((x[1] as any).fee?.amount) === '0'));
    }
  });
}
function hasZeroFeeDeep(o: Operation): boolean {
  if (isZeroFee(o[1].fee)) return true;
  return OPS_BY_ID.get(o[0])?.name === 'proposal_create' && ((o[1].proposed_ops as any[]) ?? []).some((w) => hasZeroFeeDeep(w.op));
}

async function buildTransaction(n: NetworkId, operations: Operation[]): Promise<{ tx: Transaction; bytes: Uint8Array }> {
  const c = client(n);
  assertSignable(operations);
  const needFee = operations.map((o) => isZeroFee(o[1].fee));
  const needAny = operations.map(hasZeroFeeDeep);
  ensureFeeFields(operations);
  if (needAny.some(Boolean)) {
    const byAsset = new Map<string, number[]>();
    operations.forEach((o, i) => {
      if (!needAny[i]) return;
      const a = String((o[1].fee as any).asset_id ?? '1.3.0');
      byAsset.set(a, [...(byAsset.get(a) ?? []), i]);
    });
    for (const [assetId, idx] of byAsset) {
      const sub = idx.map((i) => operations[i] as Operation);
      const fees = await c.getRequiredFees(sub, assetId);
      applyFees(sub, fees, idx.map((i) => needFee[i] as boolean));
    }
  }
  const dgp = await c.getDynamicGlobalProperties();
  const headId = hexToBytes(dgp.head_block_id);
  const ref_block_prefix = new DataView(headId.buffer, headId.byteOffset + 4, 4).getUint32(0, true);
  const headTime = Date.parse(dgp.time + 'Z');
  const expiration = new Date(headTime + 10 * 60 * 1000).toISOString().slice(0, 19);
  const tx: Transaction = { ref_block_num: dgp.head_block_number & 0xffff, ref_block_prefix, expiration, operations, extensions: [] };
  const bytes = serializeTransaction(tx); // throws on anything we cannot model
  return { tx, bytes };
}

// ---- plaintext memos: encrypted here, in the service worker, with the sender's memo key ----
/** op name -> [sender field, recipient field, memo location] */
const MEMO_ROUTES: Record<string, [string, string, 'memo' | 'extensions.memo']> = {
  transfer: ['from', 'to', 'memo'],
  override_transfer: ['issuer', 'to', 'memo'],
  asset_issue: ['issuer', 'issue_to_account', 'memo'],
  withdraw_permission_claim: ['withdraw_to_account', 'withdraw_from_account', 'memo'],
  htlc_create: ['from', 'to', 'extensions.memo'],
};
const smokeMemoOverride = new Map<string, string>(); // SMOKE builds only

function plainMemoOf(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as any).plaintext === 'string' && Object.keys(v).length === 1) return (v as any).plaintext;
  return null;
}

/** Find plaintext memos (incl. nested proposals); returns the sender accounts involved. */
function plaintextMemoSenders(ops: Operation[], out = new Set<string>()): Set<string> {
  for (const o of ops) {
    const name = OPS_BY_ID.get(o[0])?.name ?? '';
    const route = MEMO_ROUTES[name];
    const d: any = o[1];
    if (route) {
      const holder = route[2] === 'memo' ? d : d.extensions && !Array.isArray(d.extensions) ? d.extensions : null;
      if (holder && plainMemoOf(holder.memo) !== null) out.add(String(d[route[0]]));
    } else if (d.memo !== undefined && plainMemoOf(d.memo) !== null) throw new Error(`${name} 不支持明文备注`);
    if (name === 'proposal_create') plaintextMemoSenders(((d.proposed_ops as any[]) ?? []).map((w) => w.op), out);
  }
  return out;
}

async function encryptPlainMemos(n: NetworkId, ops: Operation[]) {
  const senders = plaintextMemoSenders(ops);
  if (!senders.size) return;
  const net = NETWORKS[n];
  const walk = async (list: Operation[]) => {
    for (const o of list) {
      const name = OPS_BY_ID.get(o[0])?.name ?? '';
      const d: any = o[1];
      const route = MEMO_ROUTES[name];
      if (route) {
        if (route[2] === 'extensions.memo' && (!d.extensions || Array.isArray(d.extensions))) {
          /* no memo */
        } else {
          const holder = route[2] === 'memo' ? d : d.extensions;
          const text = plainMemoOf(holder.memo);
          if (text !== null) {
            if (new TextEncoder().encode(text).length > 2048) throw new Error('备注过长(最多 2048 字节)');
            const [fromAcc, toAcc] = await client(n).getObjects([String(d[route[0]]), String(d[route[1]])]);
            if (!fromAcc || !toAcc) throw new Error('备注的发送方或接收方账户不存在');
            const fromMemoPub: string = (__SMOKE__ && smokeMemoOverride.get(fromAcc.id)) || fromAcc.options.memo_key;
            const toMemoPub: string = toAcc.options.memo_key;
            const nonce = randomNonce();
            holder.memo = await withVault(async (data) => {
              const k = data.accounts.find((a) => a.id === fromAcc.id && a.chainId === net.chainId)?.keys.find((x) => x.pub === fromMemoPub);
              if (!k) throw new Error(`本钱包没有账户 ${fromAcc.name} 当前的备注(memo)私钥,无法加密备注`);
              const priv = hexToBytes(k.priv);
              try {
                const ct = await encryptMemo(priv, parsePublicKey(toMemoPub).bytes, nonce, text);
                return { from: fromMemoPub, to: toMemoPub, nonce, message: bytesToHex(ct) };
              } finally {
                wipe(priv);
              }
            });
          }
        }
      }
      if (name === 'proposal_create') await walk(((d.proposed_ops as any[]) ?? []).map((w) => w.op));
    }
  };
  await walk(ops);
}

// ---------------- approvals ----------------
interface Pending {
  view: ApprovalView;
  bytes?: Uint8Array;
  windowId?: number;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
const pending = new Map<string, Pending>();
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

async function openApproval(view: ApprovalView): Promise<unknown> {
  for (const p of pending.values()) if (p.view.origin === view.origin) throw new Error('该站点已有待处理的请求');
  if (pending.size >= 5) throw new Error('待处理请求过多');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(view.id, new Error('请求超时')), APPROVAL_TIMEOUT_MS);
    const p: Pending = { view, resolve, reject, timer };
    pending.set(view.id, p);
    chrome.windows
      .getLastFocused({ windowTypes: ['normal'] })
      .catch(() => null)
      .then((win) => {
        const opts = { url: chrome.runtime.getURL(`approval.html?id=${view.id}`), type: 'popup' as const, focused: true };
        const b = popupBounds(win);
        // Chrome rejects bounds that are not mostly on screen (we can't read the screen size without
        // the system.display permission) -> fall back to Chrome's default placement.
        return chrome.windows.create({ ...opts, ...b }).catch(() => chrome.windows.create({ ...opts, width: b.width, height: b.height }));
      })
      .then((w) => {
        p.windowId = w?.id;
      })
      .catch((e) => finish(view.id, e as Error));
  });
}

function finish(id: string, result: Error | { value: unknown }) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  if (result instanceof Error) p.reject(result);
  else p.resolve(result.value);
}

chrome.windows.onRemoved.addListener((windowId) => {
  for (const [id, p] of pending) if (p.windowId === windowId) finish(id, new Error('用户关闭了确认窗口'));
});


async function assertTxGuards(n: NetworkId, tx: { expiration: string }) {
  const net = NETWORKS[n];
  const c = client(n);
  const [chainId, dgp] = await Promise.all([
    c.call<string>('database', 'get_chain_id', []),
    c.getDynamicGlobalProperties(),
  ]);
  assertChainId(net.chainId, String(chainId));
  const head = String(dgp?.time ?? dgp?.head_block_time ?? '');
  assertTxTiming(tx.expiration, head);
}

async function resolveAccountExact(raw: string): Promise<{ name: string; id: string } | null> {
  const meta = await store.getMeta();
  const name = String(raw ?? '').trim().toLowerCase();
  if (!name) return null;
  const acc = await client(meta.network).getAccountByName(name);
  return acc ? { name: acc.name, id: acc.id } : null;
}

async function getAssetDetails(assetId: string, accountId?: string): Promise<AssetDetails> {
  const meta = await store.getMeta();
  const n = meta.network;
  const id = String(assetId ?? '').trim();
  if (!/^1\.3\.\d+$/.test(id)) throw new Error('资产 ID 格式不正确');
  const [asset] = await client(n).getObjects([id]);
  if (!asset) throw new Error('链上没有该资产');
  const dynId = asset.dynamic_asset_data_id;
  const issuerId = String(asset.issuer ?? '');
  const extraIds = [dynId, issuerId].filter(Boolean);
  const extra = extraIds.length ? await client(n).getObjects(extraIds) : [];
  const byId = new Map(extra.filter(Boolean).map((o: any) => [o.id, o]));
  const dyn = dynId ? byId.get(dynId) : undefined;
  const issuer = issuerId ? byId.get(issuerId) : undefined;
  const desc = parseAssetDescription(asset.options?.description);
  const flags = Number(asset.options?.flags ?? 0);
  const perms = Number(asset.options?.issuer_permissions ?? 0);
  let balance: string | undefined;
  if (accountId) {
    try {
      const bals = await client(n).getAccountBalances(accountId);
      const hit = bals.find((b) => b.asset_id === id);
      balance = hit ? String(hit.amount) : '0';
    } catch { /* leave unset */ }
  }
  return {
    id: asset.id,
    symbol: asset.symbol,
    precision: asset.precision,
    issuer: issuerId,
    issuerName: issuer?.name,
    description: desc.main,
    shortName: desc.shortName,
    currentSupply: String(dyn?.current_supply ?? '0'),
    maxSupply: String(asset.options?.max_supply ?? '0'),
    marketFeePercent: marketFeePercent(asset.options?.market_fee_percent),
    maxMarketFee: String(asset.options?.max_market_fee ?? '0'),
    flags,
    issuerPermissions: perms,
    flagSummaryZh: formatFlagSummary(flags, 'zh'),
    flagSummaryEn: formatFlagSummary(flags, 'en'),
    permissionSummaryZh: formatFlagSummary(perms, 'zh'),
    permissionSummaryEn: formatFlagSummary(perms, 'en'),
    balance,
  };
}

async function viewForSign(n: NetworkId, origin: string, tx: Transaction, bytes: Uint8Array, broadcast: boolean): Promise<ApprovalView> {
  const net = NETWORKS[n];
  // everything shown is derived from the bytes, not from caller-supplied JSON
  const decoded = deserializeTransaction(bytes, net.prefix);
  const meta = await store.getMeta();
  const req = txAuthorities(decoded.operations);
  const signers: { accountId: string; role: string; enoughWeight: boolean }[] = [];
  const pairs: [string, 'owner' | 'active'][] = [
    ...req.owner.map((a) => [a, 'owner'] as [string, 'owner']),
    ...req.active.filter((a) => a !== TEMP_ACCOUNT).map((a) => [a, 'active'] as [string, 'active']),
  ];
  const chainAccs = pairs.length ? await client(n).getObjects(pairs.map((p) => p[0])) : [];
  pairs.forEach(([accountId, role], i) => {
    const acc = chainAccs[i];
    const mine = meta.accounts.find((a) => a.id === accountId && a.network === n);
    // owner keys may also satisfy active
    const myPubs = new Set((mine?.pubs ?? []).filter((p) => p.role === role || (role === 'active' && p.role === 'owner')).map((p) => p.pub));
    const check = (auth: any) => !!auth && (auth.key_auths ?? []).filter(([k]: [string]) => myPubs.has(k)).reduce((s: number, [, w]: [string, number]) => s + w, 0) >= auth.weight_threshold;
    signers.push({ accountId, role, enoughWeight: check(acc?.[role]) || (role === 'active' && check(acc?.owner)) });
  });
  const myPubSet = new Set(meta.accounts.filter((a) => a.network === n).flatMap((a) => a.pubs.map((p) => p.pub)));
  const keys = req.keys.map((pub) => ({ pub, have: myPubSet.has(pub) }));

  // on-chain contents of proposals being approved / deleted
  const proposals: Record<string, { operations: Operation[]; expiration_time?: string } | null> = {};
  const propIds = decoded.operations.filter((o) => ['proposal_update', 'proposal_delete'].includes(OPS_BY_ID.get(o[0])?.name ?? '')).map((o) => String(o[1].proposal));
  if (propIds.length) {
    const objs = await client(n).getObjects(propIds);
    propIds.forEach((pid, i) => {
      const o = objs[i];
      proposals[pid] = o ? { operations: o.proposed_transaction?.operations ?? [], expiration_time: o.expiration_time } : null;
    });
  }
  const ids = collectIds({ operations: [...decoded.operations, ...Object.values(proposals).flatMap((p) => p?.operations ?? [])] });
  const swaps = await swapChecks(n, decoded.operations);
  for (const sw of swaps) if (sw.pool) ids.assets.push(sw.pool.asset_a, sw.pool.asset_b, sw.pool.share_asset);
  ids.assets = [...new Set(ids.assets)];

  const memos: Record<string, string> = {};
  const found = collectMemos(decoded.operations);
  if (found.length && (await isUnlocked())) {
    await withVault(async (data) => {
      for (const { path, memo: m } of found) {
        const k = data.accounts.flatMap((a) => a.keys).find((x) => x.pub === m.from || x.pub === m.to);
        if (!k) continue;
        const priv = hexToBytes(k.priv);
        try {
          const other = parsePublicKey(k.pub === m.from ? m.to : m.from).bytes;
          memos[path] = await decryptMemo(priv, other, String(m.nonce), hexToBytes(m.message));
        } catch {
          memos[path] = '(备注解密失败)';
        } finally {
          wipe(priv);
        }
      }
    });
  }
  const accounts = await resolveAccounts(n, ids.accounts);
  const assets = await resolveAssets(n, ids.assets);
  const myAccounts = meta.accounts.filter((a) => a.network === n).map((a) => a.id);
  const simulation = await buildSimulation(n, decoded.operations, accounts, assets, myAccounts, signers, proposals);
  let txError: string | undefined;
  try {
    await assertTxGuards(n, decoded);
  } catch (e) {
    txError = (e as Error).message;
  }
  const ownerAccounts = [...req.owner];
  for (const a of req.active) {
    if (a === TEMP_ACCOUNT) continue;
    const mine = meta.accounts.find((m) => m.id === a && m.network === n);
    const hasActive = (mine?.pubs ?? []).some((p) => p.role === 'active');
    if (!hasActive && mine?.hasOwnerKey && !ownerAccounts.includes(a)) ownerAccounts.push(a);
  }
  const requiresOwner = ownerAccounts.length > 0;
  return {
    id: crypto.randomUUID(),
    kind: 'sign',
    origin,
    network: n,
    chainId: net.chainId,
    prefix: net.prefix,
    createdAt: Date.now(),
    txHex: bytesToHex(bytes),
    broadcast,
    accounts,
    assets,
    memos,
    signers,
    keys,
    proposals,
    myAccounts,
    swaps,
    simulation,
    requiresOwner,
    ownerAccounts,
    txError,
  };
}

// ---------------- liquidity pool swap ----------------
const EXCHANGE_OP = 63;
async function swapAssets(n: NetworkId, ids: string[]): Promise<Record<string, SwapAsset>> {
  const objs = await client(n).call<any[]>('database', 'get_assets', [ids]);
  const out: Record<string, SwapAsset> = {};
  for (const o of objs) if (o) out[o.id] = { id: o.id, symbol: o.symbol, precision: o.precision, options: { flags: o.options.flags, market_fee_percent: o.options.market_fee_percent, max_market_fee: String(o.options.max_market_fee), extensions: o.options.extensions, whitelist_markets: o.options.whitelist_markets ?? [], blacklist_markets: o.options.blacklist_markets ?? [] } };
  return out;
}
const poolView = (p: any): PoolObject => ({ id: p.id, asset_a: p.asset_a, asset_b: p.asset_b, balance_a: String(p.balance_a), balance_b: String(p.balance_b), share_asset: p.share_asset, taker_fee_percent: p.taker_fee_percent, withdrawal_fee_percent: p.withdrawal_fee_percent, virtual_value: String(p.virtual_value) });

/** Every top-level liquidity_pool_exchange op: re-quote against the pool as it is on chain now. */
async function swapChecks(n: NetworkId, ops: Operation[]): Promise<SwapCheck[]> {
  const list = ops.map((o, i) => ({ o, i })).filter(({ o }) => o[0] === EXCHANGE_OP);
  if (!list.length) return [];
  const poolIds = [...new Set(list.map(({ o }) => String(o[1].pool)))];
  let pools: any[] = [];
  try {
    pools = await client(n).call<any[]>('database', 'get_liquidity_pools', [poolIds, false, false]);
  } catch {
    /* shown as unknown */
  }
  const byId = new Map(pools.filter(Boolean).map((p) => [p.id, poolView(p)]));
  const assets = byId.size ? await swapAssets(n, [...new Set([...byId.values()].flatMap((p) => [p.asset_a, p.asset_b]))]) : {};
  return list.map(({ o, i }) => {
    const d = o[1] as any;
    const pool = byId.get(String(d.pool)) ?? null;
    const c: SwapCheck = { path: String(i), pool, minToReceive: String(d.min_to_receive.amount) };
    if (!pool) return { ...c, error: '链上找不到该流动池' };
    try {
      const q = quoteExchange(pool, d.amount_to_sell.asset_id, BigInt(d.amount_to_sell.amount), assets);
      if (q.receiveAsset !== d.min_to_receive.asset_id) throw new Error('接收资产与流动池不匹配');
      return { ...c, expectedReceive: q.receive.toString(), enough: q.receive >= BigInt(d.min_to_receive.amount), priceImpactBps: q.priceImpactBps };
    } catch (e) {
      return { ...c, error: (e as Error).message };
    }
  });
}

/** All pools that contain `asset` (paged), plus the asset parameters needed to quote. */
async function swapPools(asset: string): Promise<SwapPoolsView> {
  const n = (await store.getMeta()).network;
  if (!/^1\.3\.\d+$/.test(asset)) throw new Error('资产 id 格式不正确');
  const pools: PoolObject[] = [];
  let start: string | null = null;
  let truncated = false;
  for (let page = 0; page < 5; page++) {
    const r: any[] = await client(n).call<any[]>('database', 'get_liquidity_pools_by_one_asset', [asset, 101, start, false]);
    const fresh = r.filter((p) => !pools.some((x) => x.id === p.id));
    pools.push(...fresh.map(poolView));
    if (r.length < 101) break;
    start = `1.19.${Number(String(r[r.length - 1].id).split('.')[2]) + 1}`;
    if (page === 4) truncated = true;
  }
  const live = pools.filter((p) => BigInt(p.balance_a) > 0n && BigInt(p.balance_b) > 0n);
  const assets = await swapAssets(n, [...new Set([asset, ...live.flatMap((p) => [p.asset_a, p.asset_b, p.share_asset])])]);
  return { asset, pools: live, assets, truncated };
}

async function searchAssets(query: string) {
  const n = (await store.getMeta()).network;
  const q = query.trim().toUpperCase();
  if (!q) return [];
  if (/^1\.3\.\d+$/.test(q)) {
    const r = await client(n).call<any[]>('database', 'get_assets', [[q]]);
    return r.filter(Boolean).map((a) => ({ id: a.id, symbol: a.symbol, precision: a.precision }));
  }
  if (!/^[A-Z0-9.]{1,16}$/.test(q)) return [];
  const r = await client(n).call<any[]>('database', 'list_assets', [q, 10]);
  return r.filter((a) => a.symbol.startsWith(q)).map((a) => ({ id: a.id, symbol: a.symbol, precision: a.precision }));
}

async function prepareSwap(_req: Extract<UiRequest, { type: 'prepareSwap' }>) {
  throw new Error('请在兑换页内确认后提交(不再打开确认窗口)');
}

/** Build, re-quote, sign and broadcast a pool swap with no approval popup (caller already confirmed in the wallet UI). */
async function executeSwap(req: Extract<UiRequest, { type: 'executeSwap' }>): Promise<{ txid: string }> {
  const meta = await store.getMeta();
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === req.account && a.network === n);
  if (!acct || acct.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  if (!(await isUnlocked())) throw new Error('请先解锁');
  if (!/^\d{1,19}$/.test(req.amountToSell) || !/^\d{1,19}$/.test(req.minToReceive)) throw new Error('数量格式不正确');
  const sell = BigInt(req.amountToSell), min = BigInt(req.minToReceive);
  if (sell <= 0n || min <= 0n) throw new Error('数量必须大于 0');
  const [raw] = await client(n).call<any[]>('database', 'get_liquidity_pools', [[req.pool], false, false]);
  if (!raw) throw new Error('流动池不存在');
  const pool = poolView(raw);
  const assets = await swapAssets(n, [pool.asset_a, pool.asset_b]);
  const restricted = marketRestriction(assets[pool.asset_a]!, assets[pool.asset_b]!);
  if (restricted) throw new Error(restricted);
  const q = quoteExchange(pool, req.sellAsset, sell, assets);
  if (q.receive < min) throw new Error(`价格已变动:当前只能得到 ${q.receive},低于最低接收 ${min},请刷新报价`);
  const ops = normalizeOperations([['liquidity_pool_exchange', {
    fee: { amount: 0, asset_id: '1.3.0' }, account: acct.id, pool: pool.id,
    amount_to_sell: { amount: sell.toString(), asset_id: req.sellAsset }, min_to_receive: { amount: min.toString(), asset_id: q.receiveAsset }, extensions: [],
  }]]);
  const { bytes } = await buildTransaction(n, ops);
  const { signed, txid } = await signBytes(n, bytes);
  const decoded = deserializeTransaction(bytes, NETWORKS[n].prefix);
  let brief = '兑换';
  try { brief = compactOpLine(decoded.operations[0]!, { accounts: { [acct.id]: acct.name }, assets, myAccounts: [acct.id] }, acct.id); } catch { /* keep */ }
  await broadcastAndTrack(n, acct.id, brief, signed, txid);
  return { txid };
}

async function signBytes(n: NetworkId, bytes: Uint8Array, ownerPassword?: string): Promise<{ signed: Transaction; txid: string }> {
  const net = NETWORKS[n];
  const decoded = deserializeTransaction(bytes, net.prefix); // re-validate exactly what we sign
  assertSignable(decoded.operations);
  await assertTxGuards(n, decoded);
  const req = txAuthorities(decoded.operations);
  return withVault(async (data) => {
    const chosen = new Map<string, Uint8Array>(); // pub -> priv
    const add = (k: { pub: string; priv: string }) => {
      if (!chosen.has(k.pub)) chosen.set(k.pub, hexToBytes(k.priv));
    };
    const mainKeys = (id: string) => (data.accounts.find((a) => a.id === id && a.chainId === net.chainId)?.keys ?? []).filter((k) => k.role !== 'owner');
    let ownerData: VaultData | null = null;
    try {
      const needOwner = req.owner.length > 0 || req.active.some((a) => a !== TEMP_ACCOUNT && !mainKeys(a).some((k) => k.role === 'active'));
      if (needOwner) {
        if (!ownerPassword) throw new Error('此交易需要 owner 私钥。请在确认窗口重新输入钱包密码并明确同意。');
        const rec = await store.getOwnerVault();
        if (!rec) throw new Error('钱包中没有单独保护的 owner 私钥');
        ownerData = (await unlockOwnerRecord(ownerPassword, rec)).data;
      }
      const ownerKeys = (id: string) => ownerData ? ownerKeysFor(ownerData, id, net.chainId) : [];
      for (const a of req.owner) {
        const ks = ownerKeys(a);
        if (!ks.length) throw new Error(`本钱包没有账户 ${a} 的 OWNER 私钥`);
        ks.forEach(add);
      }
      for (const a of req.active) {
        if (a === TEMP_ACCOUNT) continue;
        let ks = mainKeys(a).filter((k) => k.role === 'active');
        if (!ks.length && ownerPassword) ks = ownerKeys(a); // owner may satisfy active, only after explicit consent
        if (!ks.length) throw new Error(`本钱包没有账户 ${a} 的 active 私钥`);
        ks.forEach(add);
      }
      const all = [
        ...data.accounts.filter((a) => a.chainId === net.chainId).flatMap((a) => a.keys.filter((k) => k.role !== 'owner')),
        ...(ownerData ? ownerData.accounts.filter((a) => a.chainId === net.chainId).flatMap((a) => a.keys) : []),
      ];
      for (const pub of req.keys) {
        const k = all.find((x) => x.pub === pub);
        if (!k) throw new Error(`本钱包没有公钥 ${pub} 对应的私钥`);
        if (k.role === 'owner' && !ownerPassword) throw new Error('dApp 不能在未明确同意的情况下使用 owner 私钥');
        add(k);
      }
      for (const au of req.authorities) {
        const ks = all.filter((x) => (au?.key_auths ?? []).some(([pub]: [string]) => pub === x.pub) && (x.role !== 'owner' || !!ownerPassword));
        for (const [acc] of au?.account_auths ?? []) ks.push(...mainKeys(acc).filter((k) => k.role === 'active'));
        if (!ks.length && (au?.weight_threshold ?? 0) > 0) throw new Error('本钱包没有满足盲输入所需权限的密钥');
        ks.forEach(add);
      }
      if (!chosen.size) throw new Error('没有可用于签名的密钥');
      const signatures = signTransactionBytes(net.chainId, bytes, [...chosen.values()]);
      return { signed: { ...decoded, signatures }, txid: transactionId(bytes) };
    } finally {
      wipeAll(chosen.values());
    }
  });
}

async function signStored(p: Pending, ownerPassword?: string): Promise<{ signed: Transaction; txid: string }> {
  const v = p.view;
  if (!p.bytes || !v.txHex || bytesToHex(p.bytes) !== v.txHex) throw new Error('internal: bytes mismatch');
  return signBytes(v.network, p.bytes, ownerPassword);
}

async function resolveApproval(id: string, approved: boolean, accountIds?: string[], ownerPassword?: string, confirmName?: string) {
  const p = pending.get(id);
  if (!p) throw new Error('请求不存在或已过期。若钱包刚锁定或后台被回收,请在 dApp 中重新发起请求。');
  if (!approved) {
    finish(id, new Error('用户拒绝了请求'));
    return { rejected: true };
  }
  if (!(await isUnlocked())) throw new Error('请先解锁');
  if (p.view.kind === 'sign' && p.view.txError) throw new Error(p.view.txError);
  if (p.view.kind === 'sign' && p.view.requiresOwner) {
    const expected = p.view.ownerAccounts?.[0] ? (p.view.accounts?.[p.view.ownerAccounts[0]] || p.view.ownerAccounts[0]) : (p.view.signers?.[0] && (p.view.accounts?.[p.view.signers[0].accountId] || p.view.signers[0].accountId)) || '';
    if (!confirmName || confirmName.trim().toLowerCase() !== String(expected).trim().toLowerCase()) {
      throw new Error('请输入账户名以确认使用 owner 私钥');
    }
    if (!ownerPassword) throw new Error('请输入钱包密码以使用 owner 私钥');
  }
  if (p.view.kind === 'connect') {
    const meta = await store.getMeta();
    const valid = (accountIds ?? []).filter((a) => meta.accounts.some((m) => m.id === a && m.network === p.view.network));
    if (!valid.length) throw new Error('请选择至少一个账户');
    const perms = await store.getPermissions();
    perms[p.view.origin] = { ...(perms[p.view.origin] ?? {}), [p.view.network]: valid };
    await store.setPermissions(perms);
    const accounts = meta.accounts.filter((m) => valid.includes(m.id) && m.network === p.view.network).map((m) => ({ id: m.id, name: m.name }));
    finish(id, { value: accounts });
    return { accounts };
  }
  const { signed, txid } = await signStored(p, ownerPassword);
  let broadcasted = false;
  if (p.view.broadcast) {
    const accId = (p.view.signers?.[0]?.accountId) || (p.view.myAccounts?.[0]) || '';
    let brief = '交易';
    try {
      const d0 = deserializeTransaction(p.bytes!, NETWORKS[p.view.network].prefix);
      brief = compactOpLine(d0.operations[0]!, { accounts: p.view.accounts ?? {}, assets: p.view.assets ?? {}, myAccounts: p.view.myAccounts ?? [] }, accId);
    } catch { /* keep */ }
    await broadcastAndTrack(p.view.network, accId, brief, signed, txid);
    broadcasted = true;
  }
  const result = { txid, broadcasted, signed_transaction: signed };
  finish(id, { value: result });
  return result;
}

async function prepareTransfer(_req: Extract<UiRequest, { type: 'prepareTransfer' }>) {
  throw new Error('请在发送页内确认后提交(不再打开确认窗口)');
}

async function buildInternalTransfer(req: { from: string; to: string; assetId: string; amount: string; memo?: string }) {
  const meta = await store.getMeta();
  const n = meta.network;
  const from = meta.accounts.find((a) => a.id === req.from && a.network === n);
  if (!from || from.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  const to = await client(n).getAccountByName(req.to.trim().toLowerCase());
  if (!to) throw new Error('收款账户不存在');
  const asset = (await resolveAssets(n, [req.assetId]))[req.assetId];
  if (!asset) throw new Error('资产不存在');
  const amount = parseAmount(req.amount, asset.precision);
  const op: Record<string, unknown> = {
    fee: { amount: 0, asset_id: '1.3.0' }, from: from.id, to: to.id, amount: { amount: amount.toString(), asset_id: req.assetId }, extensions: [],
  };
  if (req.memo && req.memo.length) op.memo = { plaintext: req.memo };
  const ops = normalizeOperations([['transfer', op]]);
  await encryptPlainMemos(n, ops);
  const { tx, bytes } = await buildTransaction(n, ops);
  return { meta, n, from, to, asset, amount, ops, tx, bytes };
}

async function previewTransfer(req: Extract<UiRequest, { type: 'previewTransfer' }>): Promise<TransferPreview> {
  const { n, from, to, asset, amount, tx, bytes } = await buildInternalTransfer(req);
  const view = await viewForSign(n, 'internal:wallet', tx, bytes, true);
  const simulation = withoutEntireBalanceHighRisk(view.simulation!);
  const fee = (tx.operations[0]?.[1] as { fee?: { amount?: string | number; asset_id?: string } } | undefined)?.fee;
  const feeAsset = String(fee?.asset_id ?? '1.3.0');
  const feeAmt = String(fee?.amount ?? '0');
  const feeMeta = (view.assets ?? {})[feeAsset] ?? (await resolveAssets(n, [feeAsset]))[feeAsset];
  return {
    to: { name: String(to.name), id: String(to.id) },
    from: { name: from.name, id: from.id },
    amount: amount.toString(),
    assetId: req.assetId,
    symbol: asset.symbol,
    precision: asset.precision,
    fee: feeAmt,
    feeAsset,
    feeSymbol: feeMeta?.symbol ?? 'BTS',
    feePrecision: feeMeta?.precision ?? 5,
    memo: req.memo,
    simulation,
    requiresOwner: !!view.requiresOwner,
    ownerAccounts: view.ownerAccounts,
    confirmName: simulation.confirmName || (view.requiresOwner ? from.name : ''),
    txError: view.txError,
  };
}

async function executeTransfer(req: Extract<UiRequest, { type: 'executeTransfer' }>): Promise<{ txid: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const { n, from, to, asset, bytes } = await buildInternalTransfer(req);
  const decoded = deserializeTransaction(bytes, NETWORKS[n].prefix);
  const auth = txAuthorities(decoded.operations);
  const needOwner = auth.owner.length > 0 || auth.active.some((a) => {
    if (a === TEMP_ACCOUNT) return false;
    const mine = from.id === a ? from : null;
    return mine ? !(mine.pubs ?? []).some((p) => p.role === 'active') && !!mine.hasOwnerKey : false;
  });
  if (needOwner) {
    if (!req.confirmName || req.confirmName.trim().toLowerCase() !== from.name.trim().toLowerCase()) {
      throw new Error('请输入账户名以确认使用 owner 私钥');
    }
    if (!req.ownerPassword) throw new Error('请输入钱包密码以使用 owner 私钥');
  }
  const { signed, txid } = await signBytes(n, bytes, req.ownerPassword);
  let brief = '转账';
  try {
    brief = compactOpLine(decoded.operations[0]!, { accounts: { [from.id]: from.name, [to.id]: to.name }, assets: { [req.assetId]: { symbol: asset.symbol, precision: asset.precision } }, myAccounts: [from.id] }, from.id);
  } catch { /* keep */ }
  await broadcastAndTrack(n, from.id, brief, signed, txid);
  try { await store.rememberRecipient({ name: String(to.name), id: String(to.id), lastUsed: Date.now() }); } catch { /* ignore */ }
  return { txid };
}





const accountFiatCache = new Map<string, { usd: number | null; at: number }>();

async function getAccountFiatTotals(accountIds: string[]): Promise<{ totals: Record<string, { usd: number | null }> }> {
  const meta = await store.getMeta();
  const n = meta.network;
  const totals: Record<string, { usd: number | null }> = {};
  const jobs = accountIds.filter((id, i, a) => a.indexOf(id) === i).map(async (id) => {
    const key = `${n}:${id}`;
    const hit = accountFiatCache.get(key);
    if (hit && Date.now() - hit.at < PRICE_CACHE_MS) {
      totals[id] = { usd: hit.usd };
      return;
    }
    try {
      const bals = await getBalances(id);
      const priced = await getPrices(bals.map((b) => b.asset_id));
      const usd = totalFiatValue(bals, priced.assets, 'USD');
      accountFiatCache.set(key, { usd, at: Date.now() });
      totals[id] = { usd };
    } catch {
      totals[id] = { usd: null };
    }
  });
  await Promise.all(jobs);
  return { totals };
}

function sumOpFees(ops: Operation[]): { amount: string; asset_id: string } {
  const by = new Map<string, bigint>();
  for (const o of ops) {
    const fee = (o[1] as { fee?: { amount?: string | number; asset_id?: string } }).fee;
    const id = String(fee?.asset_id ?? '1.3.0');
    by.set(id, (by.get(id) ?? 0n) + BigInt(String(fee?.amount ?? 0)));
  }
  const first = [...by.entries()][0] ?? ['1.3.0', 0n];
  // if multiple fee assets, still report the first (core) plus we rely on simulation for detail
  const core = by.get('1.3.0');
  if (core != null) return { amount: core.toString(), asset_id: '1.3.0' };
  return { amount: first[1].toString(), asset_id: first[0] };
}

async function buildInternalWalletOps(accountId: string, operations: unknown[]) {
  const meta = await store.getMeta();
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
  if (!acct || acct.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  const ops = normalizeOperations(operations as any);
  assertWalletDefiOps(ops, acct.id);
  const { tx, bytes } = await buildTransaction(n, ops);
  return { meta, n, acct, ops: tx.operations, tx, bytes };
}

async function previewWalletOps(req: Extract<UiRequest, { type: 'previewWalletOps' }>): Promise<WalletOpsPreview> {
  const { n, acct, ops, tx, bytes } = await buildInternalWalletOps(req.accountId, req.operations);
  const c = client(n);
  for (const o of ops) {
    if (opName(o) === 'account_update') {
      const [acc] = await c.call<any[]>('database', 'get_accounts', [[acct.id]]);
      if (!acc?.options) throw new Error('无法读取链上账户选项');
      assertVotingOnlyUpdate(o[1] as Record<string, unknown>, acct.id, acc.options);
    }
  }
  const view = await viewForSign(n, 'internal:wallet', tx, bytes, true);
  const simulation = view.simulation!;
  for (const o of ops) {
    if (opName(o) !== 'call_order_update') continue;
    try {
      const d = o[1] as any;
      const debtId = String(d.delta_debt?.asset_id ?? '');
      const colId = String(d.delta_collateral?.asset_id ?? '');
      const [asset] = await c.call<any[]>('database', 'get_assets', [[debtId]]);
      if (!asset?.bitasset_data_id) continue;
      const [ba] = await c.getObjects([asset.bitasset_data_id]);
      if (!ba?.current_feed?.settlement_price) continue;
      const fullRows = await c.call<any[]>('database', 'get_full_accounts', [[acct.id], false]);
      const full = Array.isArray(fullRows?.[0]) ? fullRows[0][1] : fullRows?.[0];
      const existing = (full?.call_orders ?? []).find((x: any) => String(x.call_price?.quote?.asset_id) === debtId);
      const cur = { collateral: asBig(existing?.collateral ?? 0), debt: asBig(existing?.debt ?? 0) };
      const next = applyDeltas(cur, asBig(d.delta_collateral?.amount ?? 0), asBig(d.delta_debt?.amount ?? 0));
      if (next.debt === 0n && next.collateral === 0n) continue;
      const cr = collateralRatioX1000(next.collateral, next.debt, ba.current_feed.settlement_price, debtId);
      const mcr = Number(ba.current_feed.maintenance_collateral_ratio ?? 1750);
      const tcr = d.extensions && !Array.isArray(d.extensions) ? d.extensions.target_collateral_ratio : undefined;
      const warn = ratioWarning(cr, mcr, tcr != null ? Number(tcr) : undefined);
      if (warn) {
        simulation.highRiskReasons = [...(simulation.highRiskReasons ?? []), { zh: warn.zh, en: warn.en }];
        if (warn.level === 'danger') {
          simulation.highRisk = true;
          simulation.confirmName = simulation.confirmName || acct.name;
        }
      }
    } catch { /* keep preview even if ratio check fails */ }
  }
  const fee = sumOpFees(ops);
  const feeMeta = (view.assets ?? {})[fee.asset_id] ?? (await resolveAssets(n, [fee.asset_id]))[fee.asset_id];
  return {
    simulation,
    requiresOwner: !!view.requiresOwner,
    ownerAccounts: view.ownerAccounts,
    confirmName: simulation.confirmName || (view.requiresOwner ? acct.name : ''),
    txError: view.txError,
    fee: fee.amount,
    feeAsset: fee.asset_id,
    feeSymbol: feeMeta?.symbol ?? NETWORKS[n].coreSymbol,
    feePrecision: feeMeta?.precision ?? 5,
  };
}

async function executeWalletOps(req: Extract<UiRequest, { type: 'executeWalletOps' }>): Promise<{ txid: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const { n, acct, bytes } = await buildInternalWalletOps(req.accountId, req.operations);
  const decoded = deserializeTransaction(bytes, NETWORKS[n].prefix);
  const auth = txAuthorities(decoded.operations);
  const needOwner = auth.owner.length > 0 || auth.active.some((a) => {
    if (a === TEMP_ACCOUNT) return false;
    const mine = acct.id === a ? acct : null;
    return mine ? !(mine.pubs ?? []).some((p) => p.role === 'active') && !!mine.hasOwnerKey : false;
  });
  if (needOwner) {
    if (!req.confirmName || req.confirmName.trim().toLowerCase() !== acct.name.trim().toLowerCase()) {
      throw new Error('请输入账户名以确认使用 owner 私钥');
    }
    if (!req.ownerPassword) throw new Error('请输入钱包密码以使用 owner 私钥');
  }
  const { signed, txid } = await signBytes(n, bytes, req.ownerPassword);
  let brief = '去中心化金融';
  try {
    brief = decoded.operations.map((o) => compactOpLine(o, { accounts: { [acct.id]: acct.name }, assets: {}, myAccounts: [acct.id] }, acct.id)).join('; ');
  } catch { /* keep */ }
  await broadcastAndTrack(n, acct.id, brief, signed, txid);
  return { txid };
}

async function getLifetimeStatus(accountId: string): Promise<LifetimeStatus> {
  const meta = await store.getMeta();
  const n = meta.network;
  const c = client(n);
  const acc = await c.call<any>('database', 'get_accounts', [[accountId]]).then((r) => r?.[0]);
  if (!acc) throw new Error('账户不存在');
  const isLifetime = isLifetimeMember({ id: acc.id, lifetime_referrer: acc.lifetime_referrer, membership_expiration_date: acc.membership_expiration_date });
  const ops = normalizeOperations([['account_upgrade', {
    fee: { amount: 0, asset_id: '1.3.0' },
    account_to_upgrade: accountId,
    upgrade_to_lifetime_member: true,
    extensions: [],
  }]]);
  const fees = await c.getRequiredFees(ops, '1.3.0');
  const top = Array.isArray(fees[0]) ? fees[0][0] : fees[0];
  const feeAsset = String(top?.asset_id ?? '1.3.0');
  const feeAmt = String(top?.amount ?? 0);
  const assets = await resolveAssets(n, [feeAsset]);
  const metaA = assets[feeAsset];
  return {
    isLifetime,
    accountId,
    fee: feeAmt,
    feeAsset,
    feeSymbol: metaA?.symbol ?? NETWORKS[n].coreSymbol,
    feePrecision: metaA?.precision ?? 5,
  };
}

async function getChainObject(id: string): Promise<any> {
  if (!/^\d+\.\d+\.\d+$/.test(id)) throw new Error('对象 ID 格式不正确');
  const meta = await store.getMeta();
  const [obj] = await client(meta.network).call<any[]>('database', 'get_objects', [[id]]);
  if (!obj) throw new Error('对象不存在');
  return obj;
}

// ---------------- simulation / prices / pending -----------------
async function buildSimulation(
  n: NetworkId,
  ops: Operation[],
  accounts: Record<string, string>,
  assets: Record<string, { symbol: string; precision: number }>,
  myAccounts: string[],
  signers: { accountId: string }[],
  proposals: Record<string, { operations: Operation[] } | null>,
) {
  const perspective = signers[0]?.accountId ?? myAccounts[0] ?? '';
  const accountName = (perspective && accounts[perspective])
    || (await store.getMeta()).accounts.find((a) => a.id === perspective)?.name
    || perspective;
  const balances: Record<string, bigint> = {};
  if (perspective) {
    try {
      const bals = await client(n).getAccountBalances(perspective);
      for (const b of bals) balances[b.asset_id] = BigInt(String(b.amount));
    } catch { /* preview still works without balances */ }
  }
  const assetState: Record<string, { flags?: number; issuer_permissions?: number }> = {};
  const updateIds = ops
    .filter((o) => OPS_BY_ID.get(o[0])?.name === 'asset_update')
    .map((o) => String(o[1].asset_to_update ?? ''))
    .filter((id) => /^1\.3\.\d+$/.test(id));
  if (updateIds.length) {
    try {
      const objs = await client(n).getObjects(updateIds);
      objs.forEach((o, i) => {
        const id = updateIds[i]!;
        if (o?.options) assetState[id] = { flags: o.options.flags, issuer_permissions: o.options.issuer_permissions };
      });
    } catch { /* conservative high-risk if missing */ }
  }
  const proposalOps: Record<string, Operation[]> = {};
  for (const [pid, pr] of Object.entries(proposals)) if (pr) proposalOps[pid] = pr.operations;
  const sim = simulateOperations(ops, {
    accountId: perspective,
    accountName,
    myAccountIds: myAccounts,
    accountNames: accounts,
    assets,
    balances,
    assetState,
    proposalOps,
  });
  return simulationToView(sim);
}

async function upsertPending(row: PendingTx) {
  const list = await store.getPendingTxs();
  const i = list.findIndex((x) => x.txid === row.txid);
  if (i >= 0) list[i] = { ...list[i], ...row, updatedAt: Date.now() };
  else list.unshift(row);
  // drop completed/failed older than 24h
  const cut = Date.now() - 24 * 3600_000;
  await store.setPendingTxs(list.filter((x) => x.status === 'pending' || x.updatedAt >= cut).slice(0, 50));
}

async function markPending(txid: string, status: PendingTx['status'], payload?: unknown, error?: string) {
  const list = await store.getPendingTxs();
  const cur = list.find((x) => x.txid === txid);
  if (!cur || cur.status === status) {
    if (cur && error) { cur.error = error; cur.updatedAt = Date.now(); await store.setPendingTxs(list); }
    return;
  }
  let blockNum: number | undefined = cur.blockNum;
  if (payload && typeof payload === 'object') {
    const arr = Array.isArray(payload) ? payload : [payload];
    const first = arr[0] as any;
    const bn = first?.block_num ?? first?.blockNum ?? (Array.isArray(first) ? first[0] : undefined);
    if (typeof bn === 'number') blockNum = bn;
  }
  cur.status = status;
  cur.updatedAt = Date.now();
  cur.blockNum = blockNum;
  if (error) cur.error = error;
  await store.setPendingTxs(list);
  await notifyPending(cur);
}

async function notifyPending(p: PendingTx) {
  try {
    const s = await ensureSettings();
    const en = s.preferences.language === 'en';
    const title = p.status === 'completed'
      ? (en ? 'Transaction confirmed' : '交易已完成')
      : p.status === 'failed'
        ? (en ? 'Transaction failed' : '交易失败')
        : (en ? 'Transaction pending' : '交易处理中');
    const msg = p.error ? `${p.brief} — ${p.error}` : p.brief;
    await chrome.notifications.create(`tx:${p.network}:${p.txid}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title,
      message: msg.slice(0, 180),
      priority: 1,
    });
  } catch { /* ignore notification failures */ }
}

async function openTxNotification(nid: string) {
  if (!nid.startsWith('tx:')) return;
  const rest = nid.slice(3);
  const colon = rest.indexOf(':');
  const network = (colon > 0 ? rest.slice(0, colon) : 'mainnet') as NetworkId;
  const txid = colon > 0 ? rest.slice(colon + 1) : rest;
  const s = await ensureSettings();
  const url = explorerLink(s.networks[network]?.explorer ?? '', 'tx', txid);
  if (url) await chrome.tabs.create({ url });
  try { await chrome.notifications.clear(nid); } catch { /* */ }
}

async function broadcastAndTrack(n: NetworkId, accountId: string, brief: string, signed: Transaction, txid: string) {
  await upsertPending({ txid, network: n, accountId, brief, status: 'pending', createdAt: Date.now(), updatedAt: Date.now() });
  const onIncluded = (payload: unknown) => { void markPending(txid, 'completed', payload); };
  try {
    await client(n).broadcastTransactionWithCallback(signed, onIncluded);
  } catch (e) {
    const msg = (e as Error).message || '';
    if (/callback|no such method|unregistered|unknown method|Invalid method/i.test(msg)) {
      try {
        await client(n).broadcastTransaction(signed);
      } catch (e2) {
        await markPending(txid, 'failed', undefined, (e2 as Error).message);
        throw e2;
      }
    } else {
      await markPending(txid, 'failed', undefined, msg);
      throw e;
    }
  }
  schedulePendingWatch();
}

function schedulePendingWatch() {
  void pollPending();
  void chrome.alarms.create(PENDING_ALARM, { periodInMinutes: 1 });
  setTimeout(() => { void pollPending(); }, 4000);
  setTimeout(() => { void pollPending(); }, 12000);
}

async function pollPending() {
  const list = await store.getPendingTxs();
  const open = list.filter((p) => p.status === 'pending');
  if (!open.length) {
    await chrome.alarms.clear(PENDING_ALARM);
    return;
  }
  for (const p of open) {
    try {
      const tx = await client(p.network).getRecentTransactionById(p.txid);
      if (tx) await markPending(p.txid, 'completed', tx);
    } catch { /* still pending or API missing */ }
    // give up after 10 minutes
    if (Date.now() - p.createdAt > 10 * 60_000) {
      const again = (await store.getPendingTxs()).find((x) => x.txid === p.txid);
      if (again && again.status === 'pending') await markPending(p.txid, 'failed', undefined, '等待确认超时');
    }
  }
}

interface PriceMap {
  bts: { CNY: number | null; USD: number | null };
  assets: Record<string, { bts: number | null; CNY: number | null; USD: number | null }>;
  asOf: number;
}
const priceCache: { at: number; btsCny: number | null; btsUsd: number | null; perAsset: Record<string, number> } = {
  at: 0, btsCny: null, btsUsd: null, perAsset: {},
};
let smokePriceOverride: PriceMap | null = null;

async function tickerBtsPerQuote(n: NetworkId, base: string, quote: string, invert: boolean): Promise<number | null> {
  try {
    const mid = tickerMid(await client(n).getTicker(base, quote));
    return invert ? invertPrice(mid) : mid;
  } catch {
    return null;
  }
}

async function btsPerAsset(n: NetworkId, id: string, symbol: string): Promise<number | null> {
  if (id === '1.3.0' || symbol === 'BTS') return 1;
  const tries: [string, string, boolean][] = [
    ['BTS', symbol, false],
    [symbol, 'BTS', true],
    ['BTS', id, false],
    [id, 'BTS', true],
  ];
  for (const [b, q, inv] of tries) {
    const p = await tickerBtsPerQuote(n, b, q, inv);
    if (p) return p;
  }
  return null;
}

async function refreshBtsFiat(n: NetworkId) {
  const cny: Array<number | null> = [];
  for (const sym of FIAT_SYMBOLS.CNY) {
    const p = (await tickerBtsPerQuote(n, sym, 'BTS', false)) ?? (await tickerBtsPerQuote(n, 'BTS', sym, true));
    if (p) { cny.push(p); break; }
  }
  const usd: Array<number | null> = [];
  for (const sym of FIAT_SYMBOLS.USD) {
    const p = (await tickerBtsPerQuote(n, sym, 'BTS', false)) ?? (await tickerBtsPerQuote(n, 'BTS', sym, true));
    if (p) { usd.push(p); break; }
  }
  priceCache.btsCny = pickBtsFiat(cny);
  priceCache.btsUsd = pickBtsFiat(usd);
  priceCache.perAsset['1.3.0'] = 1;
  priceCache.at = Date.now();
}

async function getPrices(assetIds: string[]): Promise<PriceMap> {
  if (smokePriceOverride) return smokePriceOverride;
  const meta = await store.getMeta();
  const n = meta.network;
  if (Date.now() - priceCache.at > PRICE_CACHE_MS) await refreshBtsFiat(n);
  const assets = await resolveAssets(n, assetIds.filter((id) => /^1\.3\.\d+$/.test(id)));
  const out: PriceMap['assets'] = {};
  for (const id of assetIds) {
    let bts = id === '1.3.0' ? 1 : (priceCache.perAsset[id] ?? null);
    if (bts == null) {
      bts = await btsPerAsset(n, id, assets[id]?.symbol ?? id);
      if (bts != null) priceCache.perAsset[id] = bts;
    }
    const cny = bts != null && priceCache.btsCny ? bts * priceCache.btsCny : null;
    const usd = bts != null && priceCache.btsUsd ? bts * priceCache.btsUsd : null;
    out[id] = { bts, CNY: cny, USD: usd };
  }
  return { bts: { CNY: priceCache.btsCny, USD: priceCache.btsUsd }, assets: out, asOf: priceCache.at };
}

async function lookupAccountsUi(prefix: string, limit?: number) {
  const meta = await store.getMeta();
  const q = prefix.trim().toLowerCase();
  if (!q) return [];
  return (await client(meta.network).lookupAccounts(q, limit ?? 10)).map(([name, id]) => ({ name, id }));
}

async function estimateTransferFee(req: Extract<import('../lib/messages').UiRequest, { type: 'estimateTransferFee' }>) {
  const meta = await store.getMeta();
  const n = meta.network;
  const from = meta.accounts.find((a) => a.id === req.from && a.network === n);
  if (!from) throw new Error('账户不存在');
  let toId = from.id;
  if (req.to && req.to.trim()) {
    try {
      const acc = await client(n).getAccountByName(req.to.trim().toLowerCase());
      if (acc?.id) toId = acc.id;
    } catch { /* estimate against self */ }
  }
  const op: Record<string, unknown> = {
    fee: { amount: 0, asset_id: '1.3.0' }, from: from.id, to: toId,
    amount: { amount: '1', asset_id: req.assetId }, extensions: [],
  };
  if (req.memo && req.memo.length) op.memo = { plaintext: req.memo };
  const ops = normalizeOperations([['transfer', op]]);
  try { if (req.memo) await encryptPlainMemos(n, ops); } catch { /* fee without encrypted memo */ }
  const fees = await client(n).getRequiredFees(ops, '1.3.0');
  const top = Array.isArray(fees[0]) ? fees[0][0] : fees[0];
  const feeAmt = BigInt(String(top?.amount ?? 0));
  const feeAsset = String(top?.asset_id ?? '1.3.0');
  const bals = await client(n).getAccountBalances(from.id);
  const rawBal = bals.find((b) => b.asset_id === req.assetId);
  const balance = BigInt(String(rawBal?.amount ?? 0));
  const asset = (await resolveAssets(n, [req.assetId, feeAsset]))[req.assetId];
  const precision = asset?.precision ?? 5;
  const same = feeAsset === req.assetId;
  const max = maxSpendable(balance, feeAmt, same);
  return {
    fee: feeAmt.toString(),
    feeAsset,
    feeSameAsset: same,
    max: max.toString(),
    maxDisplay: maxSpendableDisplay(balance, feeAmt, same, precision),
    precision,
  };
}

async function previewSwap(req: Extract<import('../lib/messages').UiRequest, { type: 'previewSwap' }>) {
  const meta = await store.getMeta();
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === req.account && a.network === n);
  if (!acct) throw new Error('账户不存在');
  if (!/^\d{1,19}$/.test(req.amountToSell) || !/^\d{1,19}$/.test(req.minToReceive)) throw new Error('数量格式不正确');
  const [raw] = await client(n).call<any[]>('database', 'get_liquidity_pools', [[req.pool], false, false]);
  if (!raw) throw new Error('流动池不存在');
  const pool = poolView(raw);
  const assets = await swapAssets(n, [pool.asset_a, pool.asset_b]);
  const ops = normalizeOperations([['liquidity_pool_exchange', {
    fee: { amount: 0, asset_id: '1.3.0' }, account: acct.id, pool: pool.id,
    amount_to_sell: { amount: req.amountToSell, asset_id: req.sellAsset },
    min_to_receive: { amount: req.minToReceive, asset_id: assets[pool.asset_a] && req.sellAsset === pool.asset_a ? pool.asset_b : pool.asset_a },
    extensions: [],
  }]]);
  // min asset already provided via minToReceive asset from quote; rebuild with explicit receive asset from pool
  const receiveAsset = req.sellAsset === pool.asset_a ? pool.asset_b : pool.asset_a;
  ops[0]![1].min_to_receive = { amount: req.minToReceive, asset_id: receiveAsset };
  const { tx } = await buildTransaction(n, ops);
  const accounts = { [acct.id]: acct.name };
  const assetMap: Record<string, { symbol: string; precision: number }> = {};
  for (const [id, a] of Object.entries(assets)) assetMap[id] = { symbol: a.symbol, precision: a.precision };
  const resolved = await resolveAssets(n, ['1.3.0', req.sellAsset, receiveAsset]);
  for (const [id, a] of Object.entries(resolved)) assetMap[id] = { symbol: a.symbol, precision: a.precision };
  return buildSimulation(n, tx.operations, accounts, assetMap, [acct.id], [{ accountId: acct.id }], {});
}

// ---------------- UI message router ----------------
function isExtensionPage(sender: chrome.runtime.MessageSender) {
  return sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
}

declare const __SMOKE__: boolean;

async function handleUi(req: UiRequest): Promise<unknown> {
  await ensureSettings();
  if (__SMOKE__ && (req as any).type === 'debugOnInstalled') {
    // SMOKE-TEST BUILD ONLY: run the real onInstalled handler with a given reason
    // (headless Chromium cannot reload a command-line-loaded extension).
    await handleInstalled({ reason: String((req as any).reason) });
    return true;
  }
  if (__SMOKE__ && (req as any).type === 'debugImportUnchecked') {
    // SMOKE-TEST BUILD ONLY (stripped from release builds): attach a WIF to an
    // existing chain account WITHOUT authority checks, so the signing pipeline can be
    // exercised end-to-end without owning a real account. Signatures produced this
    // way are not valid for the chain account and nothing is broadcast.
    const r = req as any;
    const meta = await store.getMeta();
    const acc = await client(meta.network).getAccountByName(r.name);
    const priv = wifToPrivateKey(r.wif);
    try {
      if (r.memo) smokeMemoOverride.set(acc.id, publicKeyToString(publicKeyFromPrivate(priv), NETWORKS[meta.network].prefix));
      const roles: { role: KeyRole; priv: Uint8Array }[] = [{ role: 'active', priv }, { role: 'owner', priv }];
      if (r.memo) roles.push({ role: 'memo', priv });
      return await addAccountToWallet(meta.network, acc, roles, false);
    } finally {
      wipe(priv);
    }
  }
  if (__SMOKE__ && (req as any).type === 'debugInjectPending') {
    const rows = Array.isArray((req as any).items) ? (req as any).items as PendingTx[] : [];
    for (const row of rows) await upsertPending(row);
    return store.getPendingTxs();
  }
  if (__SMOKE__ && (req as any).type === 'debugInjectPrices') {
    smokePriceOverride = (req as any).prices ?? null;
    return true;
  }
  switch (req.type) {
    case 'openOnboarding':
      if (await store.getVaultBlob()) return false;
      await openHomeTab('#onboarding');
      return true;
    case 'getSettings':
      return settingsView();
    case 'updatePreferences': {
      const { autoLockMinutes, ...rest } = (req.prefs ?? {}) as Record<string, unknown>;
      if (autoLockMinutes !== undefined) {
        const m = Number(autoLockMinutes);
        if (!(Number.isInteger(m) && m >= 1 && m <= 240)) throw new Error('自动锁定时间需在 1~240 分钟');
        const meta = await store.getMeta();
        meta.autoLockMinutes = m;
        await store.setMeta(meta);
        if (await isUnlocked()) await armAutoLock();
      }
      const s = await ensureSettings();
      if (Object.keys(rest).length) {
        const next = applyPreferenceUpdate(s.preferences, rest);
        const persistChanged = Object.prototype.hasOwnProperty.call(rest, 'persistUnlock') && next.persistUnlock !== s.preferences.persistUnlock;
        await saveSettings({ ...s, preferences: next });
        if (persistChanged) await store.applySessionPersistence();
      }
      return settingsView();
    }
    case 'editNodes': {
      if (!NETWORKS[req.network]) throw new Error('unknown network');
      const s = await ensureSettings();
      const next = applyNodeEdit(s.networks[req.network], req.edit, req.network);
      await saveSettings({ ...s, networks: { ...s.networks, [req.network]: next } });
      return settingsView();
    }
    case 'testNode': {
      if (!NETWORKS[req.network]) throw new Error('unknown network');
      return probeNode(validateNodeUrl(req.url), NETWORKS[req.network].chainId);
    }
    case 'testEs': {
      const url = validateEsUrl(req.url);
      if (!url) throw new Error('ES 地址为空');
      return probeEs(url);
    }
    case 'getHistory': {
      const meta = await store.getMeta();
      return getHistory(meta.network, req.accountId, req.before, req.limit);
    }
    case 'openFullPage':
      await openHomeTab('');
      return true;
    case 'ping':
      return 'pong';
    case 'getState':
      return getState();
    case 'createWallet': {
      if (await store.getVaultBlob()) throw new Error('钱包已存在');
      validatePassword(req.password);
      const { blob, key } = await createVault(req.password, { accounts: [] });
      await store.setVaultBlob(blob);
      await store.setSessionKey(key);
      wipe(key);
      await armAutoLock();
      return getState();
    }
    case 'unlock': {
      await unlockWithMigration(req.password);
      await armAutoLock();
      broadcastToDapps({ event: 'unlock' });
      return getState();
    }
    case 'lock':
      await lock();
      return getState();
    case 'setNetwork': {
      if (!NETWORKS[req.network]) throw new Error('unknown network');
      const meta = await store.getMeta();
      meta.network = req.network;
      await store.setMeta(meta);
      broadcastToDapps({ event: 'chainChanged', data: { chainId: NETWORKS[req.network].chainId, network: req.network } });
      return getState();
    }
    case 'setAutoLock': {
      const m = Math.floor(req.minutes);
      if (!(m >= 1 && m <= 240)) throw new Error('自动锁定时间需在 1~240 分钟');
      const meta = await store.getMeta();
      meta.autoLockMinutes = m;
      await store.setMeta(meta);
      if (await isUnlocked()) await armAutoLock();
      return getState();
    }
    case 'selectAccount': {
      const meta = await store.getMeta();
      if (!meta.accounts.some((a) => a.id === req.id && a.network === meta.network)) throw new Error('账户不存在');
      meta.selected[meta.network] = req.id;
      await store.setMeta(meta);
      return getState();
    }
    case 'importAccountPassword':
      return importAccountPassword(req.name, req.password, req.walletPassword);
    case 'importWif':
      return importWif(req.wif, req.walletPassword);
    case 'lookupBrainKey':
      return lookupBrainKey(req.phrase);
    case 'importBrainKey':
      return importBrainKey(req.phrase, req.accountId, req.walletPassword);
    case 'addWatchOnly':
      return addWatchOnly(req.name);
    case 'removeAccount':
      await removeAccount(req.id);
      return getState();
    case 'getBalances':
      return getBalances(req.accountId);
    case 'renameAccount':
      await renameAccount(req.id, req.label);
      return getState();
    case 'listContacts':
      return store.getContacts();
    case 'listRecentRecipients':
      return store.getRecentRecipients();
    case 'saveContact':
      return saveContact(req.contact, req.original);
    case 'deleteContact': {
      const list = (await store.getContacts()).filter((c) => c.name !== req.name);
      await store.setContacts(list);
      return list;
    }
    case 'changePassword':
      await changePassword(req.oldPassword, req.newPassword);
      return true;
    case 'revealKeys':
      return revealKeys(req.accountId, req.password);
    case 'verifyPassword':
      return verifyWalletPassword(req.password);
    case 'removeOwnerKey':
      return removeOwnerKey(req.accountId, req.password);
    case 'resolveAccount':
      return resolveAccountExact(req.name);
    case 'getAssetDetails':
      return getAssetDetails(req.assetId, req.accountId);
    case 'checkAccountName':
      return checkAccountName(req.name);
    case 'previewKeys': {
      const meta = await store.getMeta();
      return previewKeys(req.name, req.phrase, NETWORKS[meta.network].prefix);
    }
    case 'registerAccount':
      return registerAccount(req.name, req.phrase, req.walletPassword);
    case 'prepareTransfer':
      return prepareTransfer(req);
    case 'previewTransfer':
      return previewTransfer(req);
    case 'executeTransfer':
      return executeTransfer(req);
    case 'searchAssets':
      return searchAssets(req.query);
    case 'swapPools':
      return swapPools(req.asset);
    case 'prepareSwap':
      return prepareSwap(req);
    case 'executeSwap':
      return executeSwap(req);
    case 'previewSwap':
      return previewSwap(req);
    case 'lookupAccounts':
      return lookupAccountsUi(req.prefix, req.limit);
    case 'estimateTransferFee':
      return estimateTransferFee(req);
    case 'getPrices':
      return getPrices(req.assetIds);
    case 'getAccountFiatTotals':
      return getAccountFiatTotals(req.accountIds);
    case 'previewWalletOps':
      return previewWalletOps(req);
    case 'executeWalletOps':
      return executeWalletOps(req);
    case 'getLifetimeStatus':
      return getLifetimeStatus(req.accountId);
    case 'getChainObject':
      return getChainObject(req.id);
    case 'getSmartcoinState':
      return loadSmartcoinState(client((await store.getMeta()).network), req.accountId, req.assetId);
    case 'searchBitassets':
      return searchBitassets(client((await store.getMeta()).network), req.query);
    case 'getPoolLiquidity':
      return loadPoolLiquidity(client((await store.getMeta()).network), req.poolId, req.accountId);
    case 'getOpenOrders':
      return loadOpenOrders(client((await store.getMeta()).network), req.accountId);
    case 'getVotingInfo':
      return loadVotingInfo(client((await store.getMeta()).network), req.accountId);
    case 'lookupVoteCandidates':
      return lookupWitnessOrCommittee(client((await store.getMeta()).network), req.kind, req.prefix);
    case 'getPendingTxs':
      return store.getPendingTxs();
    case 'getApproval': {
      const p = pending.get(req.id);
      if (!p) throw new Error('请求不存在或已过期。若钱包刚锁定或后台被回收,请在 dApp 中重新发起请求。');
      // refresh memo decryption after an unlock that happened inside the approval window
      if (p.view.kind === 'sign' && p.bytes && Object.keys(p.view.memos ?? {}).length === 0 && (await isUnlocked())) {
        const refreshed = await viewForSign(p.view.network, p.view.origin, deserializeTransaction(p.bytes, p.view.prefix), p.bytes, !!p.view.broadcast);
        p.view = { ...refreshed, id: p.view.id, createdAt: p.view.createdAt };
      }
      if (p.view.kind === 'connect') {
        const meta = await store.getMeta();
        p.view.candidates = meta.accounts.filter((a) => a.network === p.view.network).map((a) => ({ id: a.id, name: a.name, watchOnly: a.watchOnly }));
      }
      return p.view;
    }
    case 'resolveApproval':
      return resolveApproval(req.id, req.approved, req.accountIds, req.ownerPassword, req.confirmName);
    case 'listPermissions':
      return store.getPermissions();
    case 'revokePermission': {
      const perms = await store.getPermissions();
      delete perms[req.origin];
      await store.setPermissions(perms);
      return perms;
    }
    default:
      throw new Error(`unknown request: ${(req as { type?: string }).type}`);
  }
}

chrome.runtime.onMessage.addListener((req: UiRequest, sender, sendResponse: (r: UiResponse) => void) => {
  if (!isExtensionPage(sender)) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  void touch();
  handleUi(req).then(
    (result) => sendResponse({ ok: true, result }),
    (e) => sendResponse({ ok: false, error: (e as Error).message || String(e) }),
  );
  return true;
});

// ---------------- dApp provider (content-script ports) ----------------
const dappPorts = new Set<chrome.runtime.Port>();

function broadcastToDapps(msg: { event: string; data?: unknown }) {
  for (const p of dappPorts) {
    try {
      p.postMessage({ type: 'event', ...msg });
    } catch {
      /* ignore */
    }
  }
}

function allowedOrigin(origin: string | undefined): origin is string {
  if (!origin) return false;
  return /^https:\/\/[^/]+$/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

async function permittedAccounts(origin: string, n: NetworkId): Promise<{ id: string; name: string }[]> {
  const perms = await store.getPermissions();
  const ids = perms[origin]?.[n] ?? [];
  const meta = await store.getMeta();
  return meta.accounts.filter((a) => a.network === n && ids.includes(a.id)).map((a) => ({ id: a.id, name: a.name }));
}

async function handleDapp(origin: string, method: string, params: any): Promise<unknown> {
  const meta = await store.getMeta();
  const n = meta.network;
  switch (method) {
    case 'bts_chainId':
      return { chainId: NETWORKS[n].chainId, network: n };
    case 'bts_accounts':
      return (await isUnlocked()) ? permittedAccounts(origin, n) : [];
    case 'bts_requestAccounts': {
      const existing = await permittedAccounts(origin, n);
      if (existing.length && (await isUnlocked())) return existing;
      const view: ApprovalView = {
        id: crypto.randomUUID(), kind: 'connect', origin, network: n, chainId: NETWORKS[n].chainId, prefix: NETWORKS[n].prefix, createdAt: Date.now(),
      };
      return openApproval(view);
    }
    case 'bts_signTransaction':
    case 'bts_signAndBroadcast': {
      const allowed = await permittedAccounts(origin, n);
      if (!allowed.length) throw new Error('未授权:请先调用 bts_requestAccounts');
      const operations = normalizeOperations(params?.operations);
      const req = txAuthorities(operations);
      const accountsNeeded = [...req.owner, ...req.active].filter((a) => a !== TEMP_ACCOUNT);
      for (const s of [...accountsNeeded, ...plaintextMemoSenders(operations)]) {
        if (!allowed.some((a) => a.id === s)) throw new Error(`账户 ${s} 未授权给此站点`);
        const m = meta.accounts.find((a) => a.id === s && a.network === n);
        if (!m || m.watchOnly) throw new Error(`账户 ${s} 在钱包中没有私钥`);
      }
      const allowedPubs = new Set(meta.accounts.filter((a) => a.network === n && allowed.some((x) => x.id === a.id)).flatMap((a) => a.pubs.map((p) => p.pub)));
      for (const k of req.keys) if (!allowedPubs.has(k)) throw new Error(`公钥 ${k} 不属于已授权给此站点的账户`);
      for (const au of req.authorities) {
        if (!(au?.key_auths ?? []).some(([k]: [string]) => allowedPubs.has(k))) throw new Error('盲输入所需的密钥不属于已授权给此站点的账户(钱包不支持盲转账一次性密钥)');
      }
      await encryptPlainMemos(n, operations);
      const { tx, bytes } = await buildTransaction(n, operations);
      const view = await viewForSign(n, origin, tx, bytes, method === 'bts_signAndBroadcast');
      const pr = openApproval(view);
      const p = pending.get(view.id);
      if (p) p.bytes = bytes;
      return pr;
    }
    default:
      throw new Error(`不支持的方法: ${method}`);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'bts-dapp') return;
  const origin = port.sender?.origin;
  // only top-level frames from https (or localhost) origins
  if (!allowedOrigin(origin) || port.sender?.frameId !== 0 || port.sender?.id !== chrome.runtime.id) {
    port.disconnect();
    return;
  }
  dappPorts.add(port);
  port.onDisconnect.addListener(() => dappPorts.delete(port));
  port.onMessage.addListener((msg: { id: number; method: string; params?: unknown }) => {
    if (!msg || typeof msg.id !== 'number' || typeof msg.method !== 'string') return;
    void touch();
    ensureSettings().then(() => handleDapp(origin, msg.method, msg.params)).then(
      (result) => port.postMessage({ type: 'response', id: msg.id, result }),
      (e) => port.postMessage({ type: 'response', id: msg.id, error: (e as Error).message || String(e) }),
    );
  });
});
