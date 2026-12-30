import '../lib/hardening';
/**
 * Service worker: the ONLY context that ever sees decrypted private keys.
 * UI pages receive public data, decoded views and results — never key material, with
 * explicit exceptions: 'revealKeys', 'revealAccountKey', 'revealBackupPhrase' and seed backup
 * after the user re-enters the wallet password. These requests are accepted only from wallet UI pages.
 * Seed mnemonics are generated, decrypted and derived only in this worker. The UI must never derive.
 */
import { errorEnOf, presentError } from '../lib/error-en';
import { ChainClient, probeNode } from '../lib/chain';
import { applyNodeEdit, applyPreferenceUpdate, defaultSettings, detectBrowserLanguage, explorerLink, nodeOrder, RETIRED_NODE_URLS, Settings, validateEsUrl, validateNodeUrl, walletRpcNodeUrl, type Currency } from '../lib/settings';
import { fetchHistory, probeEs } from '../lib/history';
import { bytesToHex, hexToBytes, wipe, wipeAll } from '../lib/bytes';
import { deriveAccountKeys, randomPrivateKey, parsePublicKey, parsePublicKeyAllowNull, privateKeyToWif, publicKeyFromPrivate, publicKeyToString, wifToPrivateKey, KeyRole } from '../lib/keys';
import { deriveBrainKeySet, hdBitsharesKeysAt, hdSeedFingerprint } from '../lib/brain-key';
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { accountNameError, isCheapName } from '../lib/account-name';
import { phrasePublicKeys } from '../lib/backup';
import { popupBounds } from '../lib/popup-position';
import {
  APPROVAL_DISMISS_DELAY_MS, approvalIdFromUrl, dismissApprovalWindow, dismissOrphanApprovalWindows,
  type ApprovalWindowCloser, type OpenApprovalWindow,
} from '../lib/approval-window';
import { faucetRequestBody, faucetRegisterUrl } from '../lib/faucet';
import { encryptMemo, decryptMemo, randomNonce } from '../lib/memo';
import { parseMemoRequest } from '../lib/memo-request';
import { NETWORKS, NetworkId } from '../lib/networks';
import {
  deserializeTransaction, normalizeOperations, serializeTransaction, Transaction, OPS_BY_ID, Operation, requiredAuthorities,
  mergeAuthorities, assertSignable, RequiredAuth,
} from '../lib/ops';
import { collectIds, collectMemos, compactOpLine, describeOperation, describeTransaction, opTypeName } from '../lib/describe';
import { groupRoutedSwaps, historyFacts } from '../lib/history-export';
import { signTransactionBytes, transactionId } from '../lib/tx';
import {
  beginSignMessageRequest, dappText, findMemoPrivateKey, keyAuthPubs, looksLikeTransactionPreimage, memoKeyAlsoAuthority,
  messageSignBlock, missingMemoPhrase, MSG, MSG_ERR, NODE_MEMO_BLOCK, signMessageBytes,
  type DappLang, type MessageKeyCheck, type SignedMessage,
} from '../lib/sign-message';
import { createVault, decryptVault, encryptVault, unlockVault, VaultData, VaultAccount } from '../lib/vault';
import { normalizeBackupPhrase, unlockPhraseRecord, readPhraseRecord, writePhraseRecord, rekeyPhraseRecord, upsertPhrase, phraseFor, hasPhraseIn, removePhraseFromData, createPhraseRecord } from '../lib/phrase-vault';
import type { PhraseData } from '../lib/phrase-vault';
import { extractOwnerKeys, mergeOwnerData, removeOwnerFromData, createOwnerRecord, unlockOwnerRecord, writeOwnerRecord, ownerKeysFor } from '../lib/owner-vault';
import {
  createSeedRecord, findSeedByFingerprint, findSeedSecret, nextHdAccountIndex, normalizeSeedMnemonic,
  publicSeedIndex, rekeySeedRecord, seedFingerprintOf, setSeedAccountHidden, unlockSeedRecord,
  upsertSeedAccount, upsertSeedSecret, writeSeedRecord,
} from '../lib/seed-vault';
import type { SeedIndexEntry, SeedVaultRecord } from '../lib/seed-vault';
import { hdAccountStatus, scanHdAccounts } from '../lib/hd-discovery';
import { assertChainId, assertTxTiming } from '../lib/tx-guard';
import { assertWalletDefiOps, isLifetimeMember, opName } from '../lib/defi-ops';
import { assertWalletHolderOps, isWalletHolderOps } from '../lib/holder-ops';
import { aggregatorHopExpectedReceives, assertAggregatorOperations, fetchAggregatorAssets, fetchAggregatorBuild, fetchAggregatorQuote, type AggregatorCheck, type HopExpectedReceive } from '../lib/aggregator';
import { signApprovalConfirmBlocked } from '../lib/approval-load';
import { takeLimitSell, type LimitOrderLevel } from '../lib/order-fill';
import { assetWithExactSymbol } from '../lib/limit-order';
import { walletCanStillApprove } from '../lib/proposal-need';
import { ALERT_SCAN_PERIOD_MINUTES, alertAlarmName, configureAlerts, getHomeAlertsPreferCache, openAlertNotification, publishPendingApprovalCount, runAlertScan } from './alerts';
import { approvalQueueMeta } from '../lib/approval-queue';
import { isInternalPage, LAST_WEB_TAB_KEY, shouldRememberWebTab } from '../ui/full-site';
import { MANAGE_EVENT_TYPE, MANAGE_ORIGIN, isManageOrigin, isManagePageUrl, isManageRpcMethod, isManageRpcRequest } from '../lib/manage-bridge';
import { assertVotingOnlyUpdate, buildVotingOptions } from '../lib/voting';
import {
  assertSpecialAccount, buildHolderAccountUpdate, buildRekeyAccountUpdate, controlBroadcastBrief,
  holderForKind, isGenesisAccountId, rekeyAppliedOnChain, type AccountControlKind,
} from '../lib/account-control';
import { deriveReplacementKeys, replacementPubs, wipeReplacementKeys, type ReplacementKeys } from '../lib/account-rekey';
import {
  deriveOwnerSecretKeys, matchOwnerControlSaveKeys, ownerAuthorityCovered, ownerSecretMaterial,
  pubsOfOwnerSecret, selectOwnerControlPrivs, wipeOwnerSecretKeys, type OwnerSecretKey,
} from '../lib/account-owner-auth';
import { canonicalAuthority, checkReviewPeriod, cloneAuthority, DEFAULT_MAX_MEMBERSHIP, diffAuthority, LOSE_CONTROL_PHRASE, sameAuthority, validateAuthority, walletControls } from '../lib/authority';
import { assessSigning, OWNER_PASSWORD_MESSAGE, privsToSign, pubsHeldFromMaterial, resolveKeyMaterial, type VaultKeyMaterial } from '../lib/sign-auth';
import {
  hasIncomingTransaction, legacySignResult, mergeSignatures, parseIncomingTransaction, parseRequestedSigners,
  recoverSignaturePubs, signaturesAdded, transactionSignResult,
} from '../lib/incoming-tx';
import {
  activeOnlyOwnerBlocked, assessDappSigning, assertDappAuthoritiesAllowed, dappPrivsToSign,
  localOwnerRequirementIds, MAX_AUTHORITY_ACCOUNTS,
  PARTIAL_WEIGHT_EN, PARTIAL_WEIGHT_ZH, resolveDappSigners, type ChainAuthMap, type DappAccountRef,
} from '../lib/multisig-sign';
import { applyDeltas, asBig, collateralRatioX1000, feedAsDebtPerCollateral, ratioWarning } from '../lib/smartcoin';
import { humanPrice } from '../lib/order-update';
import { assertWitnessOnChain, loadAssetSettleState, loadOpenOrders, loadPoolLiquidity, loadSmartcoinState, loadVotingInfo, loadWitnessAccount, lookupWitnessOrCommittee, searchBitassets } from './defi-data';
import { loadCreatedPool, loadPoolCreateContext, loadPoolShare } from './pool-create-data';
import { loadAccountTickets, loadCreditDeals, loadCreditOffers, loadHtlcs, loadPoolChoices, loadSametFunds, loadUnpaidOnOffer, loadVestingBalances, loadWorkers } from './extra-data';
import { parseChainTime } from '../lib/credit';
import { formatFlagSummary, marketFeePercent, parseAssetDescription } from '../lib/asset-info';
import type { RankedAsset, SwapCheck, SwapHopView, SwapPoolsView, SwapRouteFee, SwapRouteView, SwapRoutesView, WhitelistItem, WhitelistView } from '../lib/messages';
import type { AccountSecurityView, ProposalParams, ProposalView, SecurityPreview, SecurityUpdateRequest } from '../lib/messages';
import type { AccountMeta, ApprovalView, AssetDetails, BalanceView, Contact, HistoryEntry, HistoryResult, LifetimeStatus, NameCheck, RevealedKey, SettingsView, TransferPreview, UiRequest, UiResponse, WalletOpsPreview, WalletState } from '../lib/messages';
import { biError, parseAmount } from '../lib/amount';
import bundledWhitelistJson from '../../assets/whitelist.json';
import { lookalikeOf, MAX_LOGO_BYTES, MAX_WHITELIST_BYTES, mergeWhitelist, pngDataUrl, pngProblem, validateWhitelist, WHITELIST_REMOTE_BASE, WHITELIST_REMOTE_URL, WhitelistEntry, WhitelistFile } from '../lib/whitelist';
import { AssetLiquidity, poolLiquidity, PoolLite } from '../lib/asset-rank';
import { marketMid, MarketMid } from '../lib/market-mid';
import { bucketToPairCandle, type MarketBucket, type MarketCandle } from '../lib/market-candles';
import { maxSpendable, maxSpendableDisplay } from '../lib/max-amount';
import { escalateSimulationRisk, simulateOperations, simulationToView, withoutEntireBalanceHighRisk, type SimulateCtx } from '../lib/simulate';
import { dappMethodTouchesAutoLock } from '../lib/dapp-activity';
import { assessSuppliedFees, FEE_REJECT_MESSAGE, FEE_UNKNOWN_REASON, type FeeQuote } from '../lib/fee-guard';
import { assertHighRiskConfirm, expectedSignerName, transactionIsHighRisk } from '../lib/sign-confirm';
import { assertSwapRouteConfirm } from '../lib/swap-guard';
import { accountUpdateIds, buildTxPreview, unavailablePreview, type PreviewCtx } from '../lib/tx-preview';
import { fetchBtsUsdPrice } from '../lib/bts-usd';
import { FIAT_SYMBOLS, invertPrice, pickBtsFiat, PRICE_CACHE_MS, tickerMid, totalDisplayValue } from '../lib/prices';
import {
  cachedAssetBts, emptyPriceCache, normalizePriceCache, PRICE_SESSION_KEY, priceCacheFresh, rememberAssetPrice, type PriceCacheState,
} from '../lib/price-cache';
import { mergePendingHistory, sortHistoryNewestFirst, type PendingTx } from '../lib/pending';
import { marketRestriction, quoteExchange, PoolObject, SwapAsset } from '../lib/swap';
import { findRoutes, indicativeRate, quoteRoute, reachableAssets, routeChainError, sequentialSwapChecks, type SwapRoute, type RouteHop } from '../lib/route';
import * as store from './store';
import type { Meta } from './store';
import { createAutoLock } from './autolock';
import type { Permissions } from './store';
import { orderedPermitted, connectCandidates, grantAccount, revokeAccount, promoteAccount } from '../lib/dapp-accounts';
import { assignMissingAccountLabels, nextDefaultAccountLabel, resolveAccountLabel } from '../lib/account-label';
import { isAccountManageUrl } from '../lib/account-manage';
import { loadHomeDefi } from './home-defi';
import { MIN_NEW_PASSWORD_LENGTH } from '../lib/password';
import { assertWritableImportKeys } from '../lib/import-keys';
import { CONTENT_SETTINGS_TYPE, contentSettingsView } from '../lib/content-settings';
import { withPasswordAttempt } from './password-limit';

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
      const storedNets = (raw.settings as Settings | undefined)?.networks;
      const storedHasRetired = Boolean(
        storedNets && (Object.keys(storedNets) as NetworkId[]).some((id) => {
          const ns = storedNets[id];
          return ns?.nodes?.some((n) => RETIRED_NODE_URLS.has(n.url)) || (ns?.active != null && RETIRED_NODE_URLS.has(ns.active));
        }),
      );
      const stored = raw.settings as { networks?: Partial<Record<NetworkId, { explorer?: string }>> };
      const explorerMigrated = (Object.keys(settingsCache.networks) as NetworkId[]).some((id) => {
        const prev = stored.networks?.[id]?.explorer;
        return prev !== undefined && prev !== settingsCache!.networks[id].explorer;
      });
      if (storedHasRetired || explorerMigrated) await store.setSettings(settingsCache);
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

const autoLock = createAutoLock({
  store,
  alarms: chrome.alarms,
  minutes: async () => (await store.getMeta()).autoLockMinutes,
  onLocked: () => broadcastToDapps({ event: 'lock' }),
  alarmName: ALARM,
});
const armAutoLock = autoLock.arm;
const enforceAutoLock = autoLock.enforce;
const touch = autoLock.touch;
const lock = autoLock.lock;

// ---------------- onboarding / full-page view ----------------
const HOME_PATH = 'home.html';
/** Focus an already-open extension tab (any hash) or open a new one. */
async function openHomeTab(hash: string, opts?: { refresh?: boolean }) {
  const base = chrome.runtime.getURL(HOME_PATH);
  try {
    const ctxs = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] });
    const hit = ctxs.find((c) => c.documentUrl?.startsWith(base) && c.tabId !== undefined && c.tabId >= 0);
    if (hit) {
      await chrome.tabs.update(hit.tabId, { active: true, ...(hash ? { url: base + hash } : {}) });
      // Same-document hash updates do not remount the page. hashchange covers the common
      // case; cw:navigate covers a tab whose hash changed without a hashchange event.
      // runtime.sendMessage reaches the extension page (tabs.sendMessage only hits content scripts).
      if (hash) {
        try { await chrome.runtime.sendMessage({ type: 'cw:navigate', hash, refresh: opts?.refresh === true }); } catch { /* page not listening yet, or the port closed after delivery */ }
      }
      if (hit.windowId !== undefined && hit.windowId >= 0) await chrome.windows.update(hit.windowId, { focused: true });
      return;
    }
  } catch {
    /* fall through: open a new tab */
  }
  await chrome.tabs.create({ url: base + hash });
}

/** Focus an already-open account-management tab, or open home.html#/account-manage.
 * Uses runtime.getContexts so no `tabs` permission is required. Extension pages only. */
async function openAccountManageTab() {
  const base = chrome.runtime.getURL(HOME_PATH);
  const hash = '#/account-manage';
  try {
    const ctxs = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] });
    const hit = ctxs.find((c) => typeof c.documentUrl === 'string' && isAccountManageUrl(c.documentUrl, base) && c.tabId !== undefined && c.tabId >= 0);
    if (hit) {
      await chrome.tabs.update(hit.tabId, { active: true });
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
      await store.mutateMeta((m) => { m.network = s.preferences.defaultNetwork; });
    }
    if ((await store.getPendingRekeys()).length) schedulePendingWatch();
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
    let summaryEn = opTypeName(def?.name ?? '', def?.label ?? '', 'en');
    let risk = def?.baseRisk ?? 'normal';
    try {
      const v = describeOperation(it.op as Operation, 0, { accounts, assets, myAccounts, lang: 'zh' });
      summary = v.summary;
      risk = v.risk;
      // History shows executed ops: the "virtual op, can't be signed" warning is a signing concern, not a risk.
      if (def?.virtual && risk === 'high' && !v.warnings.some((w) => w.startsWith('⚠️') && !w.includes('虚拟操作'))) risk = def.baseRisk;
    } catch {
      /* unknown/unexpected shape: keep label */
    }
    try {
      summaryEn = describeOperation(it.op as Operation, 0, { accounts, assets, myAccounts, lang: 'en' }).summary;
    } catch {
      /* keep the English type name */
    }
    const d = it.op[1] ?? {};
    const from = d.from ?? d.from_account ?? d.issuer, to = d.to ?? d.issue_to_account ?? d.to_account;
    const direction = from && to ? (from === accountId && to === accountId ? 'self' : to === accountId ? 'in' : from === accountId ? 'out' : undefined) : undefined;
    const zhLabel = def?.label ?? `操作 #${it.op[0]}`;
    let brief = zhLabel;
    let briefEn = opTypeName(def?.name ?? '', zhLabel, 'en');
    try { brief = compactOpLine(it.op as Operation, { accounts, assets, myAccounts }, accountId, 'zh'); } catch { /* keep label */ }
    try { briefEn = compactOpLine(it.op as Operation, { accounts, assets, myAccounts }, accountId, 'en'); } catch { /* keep english type */ }
    const facts = historyFacts(it.op as Operation, { accounts, assets }, accountId, direction);
    return { id: it.id, time: it.time, block_num: it.block_num, trx_id: it.trx_id, trx_in_block: it.trx_in_block, op_in_trx: it.op_in_trx, opId: it.op[0], name: def?.name ?? `op_${it.op[0]}`, label: zhLabel, labelEn: opTypeName(def?.name ?? '', zhLabel, 'en'), summary, summaryEn, brief, briefEn, risk, direction, op: it.op as [number, Record<string, unknown>], result: it.result, ...facts };
  });
  if (await isUnlocked()) await attachHistoryMemos(items, s.preferences.language === 'en' ? '(could not decrypt memo)' : '(备注解密失败)');
  items = groupRoutedSwaps(sortHistoryNewestFirst(items), assets);
  if (before == null) {
    const lang = s.preferences.language === 'en' ? 'en' : 'zh';
    items = mergePendingHistory(items, await store.getPendingTxs(), n, accountId, lang);
  }
  return { items, next: page.next, source: page.source, esError: page.esError };
}

/** Decrypt transfer memos for this response only. The plaintext is not written to storage. */
async function attachHistoryMemos(items: HistoryEntry[], failLabel: string): Promise<void> {
  const found: { index: number; memo: any }[] = [];
  items.forEach((it, index) => {
    if (!it.op) return;
    for (const m of collectMemos([it.op])) found.push({ index, memo: m.memo });
  });
  if (!found.length) return;
  await withVault(async (data) => {
    for (const { index, memo: m } of found) {
      const k = data.accounts.flatMap((a) => a.keys).find((x) => x.pub === m.from || x.pub === m.to);
      if (!k) continue;
      const priv = hexToBytes(k.priv);
      try {
        const other = parsePublicKey(k.pub === m.from ? m.to : m.from).bytes;
        items[index]!.memo = await decryptMemo(priv, other, String(m.nonce), hexToBytes(m.message));
      } catch {
        items[index]!.memo = failLabel;
      } finally {
        wipe(priv);
      }
    }
  });
}

const PENDING_ALARM = 'bts-pending';
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void enforceAutoLock(true);
  if (a.name === PENDING_ALARM) void pollPending();
  if (a.name === alertAlarmName()) void runAlertScan();
});
try {
  chrome.notifications.onClicked.addListener((nid) => { void openAlertNotification(nid, openHomeTab).then((handled) => { if (!handled) void openTxNotification(nid); }); });
  // Full view cannot use its own tab as the connected site. Remember the last
  // normal web tab the user activated (MetaMask tracks the active tab the same way)
  // so a background tab in this window still counts. No `tabs` permission: own
  // pages expose their URL, and other pages are confirmed via the content script.
  chrome.tabs.onActivated.addListener((info) => {
    void (async () => {
      const base = chrome.runtime.getURL('');
      let url: string | undefined;
      try {
        const tab = await chrome.tabs.get(info.tabId);
        url = tab.url || tab.pendingUrl;
      } catch { /* still try the content script when the URL is hidden */ }
      if (url && (url.startsWith(base) || isInternalPage(url, base))) return;
      if (url && shouldRememberWebTab(url, base)) {
        try { await chrome.storage.session.set({ [LAST_WEB_TAB_KEY]: info.tabId }); } catch { /* */ }
        return;
      }
      if (url) return;
      try {
        const r = await chrome.tabs.sendMessage(info.tabId, { type: 'bts-wallet:get-origin' });
        if (r && typeof r.origin === 'string') await chrome.storage.session.set({ [LAST_WEB_TAB_KEY]: info.tabId });
      } catch { /* wallet page, chrome://, or no content script */ }
    })();
  });
} catch {
  /* notifications permission may be missing in older installs until reload */
}
// every worker start (browser launch, or revived by an event after being recycled): honour a deadline that
// passed while we were asleep, and re-create the alarm if it went missing
void enforceAutoLock();
configureAlerts({
  client,
  getProposals,
  prepare: ensureSettings,
  onNetwork: (network) => {
    broadcastToDapps({ event: 'chainChanged', data: { chainId: NETWORKS[network].chainId, network } });
    void pokeDapps();
  },
});
// Every worker start (launch, update, or the event that revived a recycled worker).
// chrome.alarms.create with this name cancels and replaces the previous alarm, so an
// install that still has `bts-alerts` at 5 minutes is updated to ALERT_SCAN_PERIOD_MINUTES.
// The scan below and an onAlarm delivery for this same wake share one runAlertScan.
void chrome.alarms.create(alertAlarmName(), { periodInMinutes: ALERT_SCAN_PERIOD_MINUTES });
void runAlertScan();
chrome.idle.setDetectionInterval(60);
chrome.idle.onStateChanged.addListener((s) => {
  if (s === 'locked') void lock();
});
// session storage defaults to TRUSTED_CONTEXTS; set explicitly so content scripts can never read it
// (Firefox has no setAccessLevel: its storage.session is never exposed to content scripts)
try {
  void chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
} catch { /* Firefox / test environments without setAccessLevel */ }
// local storage defaults to TRUSTED_AND_UNTRUSTED_CONTEXTS, which lets content scripts read vault/meta.
// Restrict it so only extension pages and the service worker can touch chrome.storage.local.
try {
  void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
} catch { /* Firefox / test environments without setAccessLevel */ }

async function unlockWithMigration(password: string) {
  await withPasswordAttempt(async () => {
    await store.withStorageWriteLock(async () => {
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
        await syncHasOwnerKeyHeld();
        await syncHasBackupPhraseHeld();
        await store.setSessionKey(key, store.lockDeadlineFor((await store.getMeta()).autoLockMinutes));
      } finally {
        wipe(key);
      }
    });
  });
}

async function withVaultHeld<T>(fn: (data: VaultData) => Promise<T> | T): Promise<T> {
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

async function withVault<T>(fn: (data: VaultData) => Promise<T> | T): Promise<T> {
  return store.withStorageWriteLock(() => withVaultHeld(fn));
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

/**
 * Give every stored account a local label. Runs even while locked (labels are not in the vault).
 * Re-reads before writing so a concurrent import is not replaced by a stale account list.
 */
async function ensureAccountLabels(): Promise<Meta> {
  const first = await store.getMeta();
  if (!assignMissingAccountLabels(first.accounts).changed) return first;
  return store.mutateMeta((latest) => {
    const { accounts, changed } = assignMissingAccountLabels(latest.accounts);
    if (changed) latest.accounts = accounts;
  });
}

// ---------------- state ----------------
async function getState(): Promise<WalletState> {
  const meta = await ensureAccountLabels();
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
  if (typeof pw !== 'string' || pw.length < MIN_NEW_PASSWORD_LENGTH) throw new Error('钱包密码至少 10 位');
}

async function syncHasOwnerKeyHeld() {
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

async function syncHasOwnerKey() {
  return store.withStorageWriteLock(() => syncHasOwnerKeyHeld());
}

async function syncHasBackupPhraseHeld() {
  const rec = await store.getPhraseVault();
  const meta = await store.getMeta();
  let changed = false;
  for (const a of meta.accounts) {
    const v = hasPhraseIn(rec?.index, a.id, NETWORKS[a.network].chainId);
    if (!!a.hasBackupPhrase !== v) { a.hasBackupPhrase = v; changed = true; }
  }
  if (changed) await store.setMeta(meta);
}

async function syncHasBackupPhrase() {
  return store.withStorageWriteLock(() => syncHasBackupPhraseHeld());
}

function samePubs(a: { role: string; pub: string }[], b: { role: string; pub: string }[]): boolean {
  return a.length === b.length && a.every((p, i) => p.role === b[i]!.role && p.pub === b[i]!.pub);
}

/**
 * Replace cached pubs with the public keys the main-vault private keys actually derive.
 * Owner pubs stay only while the owner vault still has that account. A stored pub that
 * does not match its private key is dropped, so「本钱包」cannot disagree with signing.
 */
async function syncDerivedPubs(meta: Meta): Promise<void> {
  if (!(await isUnlocked())) return;
  let changed = false;
  await withVault(async (data) => {
    for (const a of meta.accounts) {
      if (a.watchOnly) continue;
      const net = NETWORKS[a.network];
      const keys = vaultMaterial(data, net.chainId, 'main').filter((k) => k.accountId === a.id);
      const hints = a.hasOwnerKey ? a.pubs.filter((p) => p.role === 'owner') : [];
      const next = pubsHeldFromMaterial(keys, net.prefix, hints);
      if (!samePubs(a.pubs, next)) { a.pubs = next; changed = true; }
    }
  });
  if (changed) await store.mutateMeta((latest) => {
    for (const a of meta.accounts) {
      const hit = latest.accounts.find((x) => x.id === a.id && x.network === a.network);
      if (hit) hit.pubs = a.pubs;
    }
  });
}

/** Decrypt the phrase blob, keeping only entries still listed in the public index (removed accounts drop out). */
async function readPhraseData(password: string): Promise<{ rec: Awaited<ReturnType<typeof store.getPhraseVault>>; data: PhraseData }> {
  const rec = await store.getPhraseVault();
  if (!rec) return { rec, data: { phrases: [] } };
  return { rec, data: await readPhraseRecord(password, rec) };
}

/**
 * Save the 12-word backup phrase for an account (new accounts, and "name + password" imports whose
 * password is a valid 12-word phrase). Needs the wallet password; it is verified against the main vault.
 * Never logged, never returned to dApps.
 */
async function persistBackupPhraseHeld(walletPassword: string, account: { id: string; name: string }, chainId: string, phrase: string, verified = false) {
  if (!verified) await verifyWalletPassword(walletPassword);
  const { rec, data } = await readPhraseData(walletPassword);
  const next = upsertPhrase(data, { id: account.id, name: account.name, chainId, phrase });
  await store.setPhraseVault(await writePhraseRecord(walletPassword, rec, next));
  await syncHasBackupPhraseHeld();
}

async function persistBackupPhrase(walletPassword: string, account: { id: string; name: string }, chainId: string, phrase: string, verified = false) {
  if (!verified) await verifyWalletPassword(walletPassword);
  return store.withStorageWriteLock(() => persistBackupPhraseHeld(walletPassword, account, chainId, phrase, true));
}

async function persistOwnerKeysHeld(password: string, add: VaultData) {
  const rec = await store.getOwnerVault();
  const existing = rec ? (await unlockOwnerRecord(password, rec)).data : { accounts: [] };
  const next = await writeOwnerRecord(password, rec, mergeOwnerData(existing, add));
  await store.setOwnerVault(next.index.length ? next : null);
  await syncHasOwnerKeyHeld();
}

async function persistOwnerKeys(password: string, add: VaultData) {
  return store.withStorageWriteLock(() => persistOwnerKeysHeld(password, add));
}

async function addAccountToWallet(network: NetworkId, chainAccount: any, keys: { role: KeyRole; priv: Uint8Array }[], watchOnly: boolean, walletPassword?: string) {
  assertWritableImportKeys(keys, watchOnly, walletPassword);
  if (!watchOnly && keys.some((k) => k.role === 'owner') && walletPassword) await verifyWalletPassword(walletPassword);
  await ensureAccountLabels();
  const net = NETWORKS[network];
  const pubs = keys.map((k) => ({ role: k.role, pub: publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix) }));
  let entry!: AccountMeta;
  await store.withStorageWriteLock(async () => {
    if (!watchOnly) {
      const ownerKeys = keys.filter((k) => k.role === 'owner');
      const rest = keys.filter((k) => k.role !== 'owner');
      if (ownerKeys.length && walletPassword) {
        const accKeys = ownerKeys.map((k) => ({ role: 'owner' as const, priv: bytesToHex(k.priv), pub: publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix) }));
        await persistOwnerKeysHeld(walletPassword, { accounts: [{ id: chainAccount.id, name: chainAccount.name, chainId: net.chainId, keys: accKeys }] });
      }
      if (rest.length) {
        await withVaultHeld(async (data) => {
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
    const meta = await store.getMeta();
    const existing = meta.accounts.find((a) => a.id === chainAccount.id && a.network === network);
    entry = existing ?? { id: chainAccount.id, name: chainAccount.name, network, watchOnly, pubs: [] };
    entry.watchOnly = existing ? existing.watchOnly && watchOnly : watchOnly;
    for (const p of pubs) if (!entry.pubs.some((x) => x.pub === p.pub && x.role === p.role)) entry.pubs.push(p);
    const rec = await store.getOwnerVault();
    entry.hasOwnerKey = !!rec?.index.some((x) => x.id === entry.id && x.chainId === net.chainId);
    entry.hasBackupPhrase = hasPhraseIn((await store.getPhraseVault())?.index, entry.id, net.chainId);
    if (!existing) {
      entry.label = nextDefaultAccountLabel(meta.accounts.filter((a) => a.network === network).map((a) => a.label));
      meta.accounts.push(entry);
    }
    meta.selected[network] = entry.id;
    await store.setMeta(meta);
  });
  void pokeDapps();
  return entry;
}

function rolesMatching(chainAccount: any, pub: string): KeyRole[] {
  const roles: KeyRole[] = [];
  if ((chainAccount.owner?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('owner');
  if ((chainAccount.active?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('active');
  if (chainAccount.options?.memo_key === pub) roles.push('memo');
  return roles;
}

async function importAccountPassword(name: string, password: string, walletPassword?: string, requireOwnerKey = false) {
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
    if (!requireOwnerKey) assertWritableImportKeys(keys, false, walletPassword);
    if (requireOwnerKey) {
      if (!walletPassword) throw new Error('创建账户需要输入钱包密码以保存 owner 私钥');
      if (!keys.some((k) => k.role === 'owner')) throw new Error('创建账户后未能保存 owner 私钥');
      await verifyWalletPassword(walletPassword);
    }
    // the password is a 12-word backup phrase (created in this wallet or typed on import): keep it, encrypted.
    // Check the wallet password before adding anything, so a typo does not leave a half-imported account.
    const phrase = walletPassword ? normalizeBackupPhrase(password) : null;
    if (phrase && walletPassword && !requireOwnerKey) await verifyWalletPassword(walletPassword);
    const entry = await addAccountToWallet(meta.network, acc, keys, false, walletPassword);
    if (requireOwnerKey && !entry.hasOwnerKey) throw new Error('创建账户后未能保存 owner 私钥');
    if (phrase && walletPassword) {
      await persistBackupPhrase(walletPassword, acc, net.chainId, phrase, true);
      entry.hasBackupPhrase = true;
    }
    return entry;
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
    const pending: { acc: any; roles: KeyRole[] }[] = [];
    for (const acc of accounts) {
      if (!acc) continue;
      const roles = rolesMatching(acc, pub);
      if (roles.length === 0) continue;
      pending.push({ acc, roles });
    }
    if (pending.length === 0) throw new Error('该私钥不是任何账户的 owner/active/memo 密钥');
    for (const row of pending) assertWritableImportKeys(row.roles.map((role) => ({ role })), false, walletPassword);
    const added: AccountMeta[] = [];
    for (const row of pending) {
      added.push(await addAccountToWallet(meta.network, row.acc, row.roles.map((role) => ({ role, priv })), false, walletPassword));
    }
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
    assertWritableImportKeys(keys, false, walletPassword);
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

async function removeAccount(id: string, password?: string) {
  const metaNow = await store.getMeta();
  const current = metaNow.accounts.find((a) => a.id === id && a.network === metaNow.network);
  if (current?.origin?.kind === 'hd') return hideHdAccount(id, password ?? '');
  await store.withStorageWriteLock(async () => {
    const meta = await store.getMeta();
    const net = NETWORKS[meta.network];
    await withVaultHeld(async (data) => {
      data.accounts = data.accounts.filter((a) => !(a.id === id && a.chainId === net.chainId));
      await saveVault(data);
    });
    meta.accounts = meta.accounts.filter((a) => !(a.id === id && a.network === meta.network));
    if (meta.selected[meta.network] === id) delete meta.selected[meta.network];
    await store.setMeta(meta);
    // Backup phrase: drop it from the public index now (it can no longer be revealed or re-attached);
    // the ciphertext entry is pruned the next time the phrase blob is re-encrypted with the password.
    const prec = await store.getPhraseVault();
    if (prec && hasPhraseIn(prec.index, id, net.chainId)) {
      await store.setPhraseVault({ ...prec, index: prec.index.filter((x) => !(x.id === id && x.chainId === net.chainId)) });
    }
  });
  void pokeDapps();
}

// ---------------- account extras: rename, contacts, password, keys, registration ----------------
async function renameAccount(id: string, label: string) {
  await ensureAccountLabels();
  await store.mutateMeta((latest) => {
    const hit = latest.accounts.find((a) => a.id === id && a.network === latest.network);
    if (!hit) throw new Error('账户不存在');
    const rest = latest.accounts.filter((a) => a.network === latest.network && a.id !== id).map((a) => a.label);
    hit.label = resolveAccountLabel(label, rest);
  });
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
  await withPasswordAttempt(async () => {
    await store.withStorageWriteLock(async () => {
      const blob = await store.getVaultBlob();
      if (!blob) throw new Error('钱包未创建');
      const { key: oldKey, data } = await unlockVault(oldPassword, blob); // throws '密码错误'
      wipe(oldKey);
      const rec = await store.getOwnerVault();
      let ownerData: VaultData | null = null;
      if (rec) ownerData = (await unlockOwnerRecord(oldPassword, rec)).data;
      const phraseRec = await store.getPhraseVault();
      const nextPhraseRec = phraseRec ? await rekeyPhraseRecord(oldPassword, newPassword, phraseRec) : null;
      const seedRec = await store.getSeedVault();
      const nextSeedRec = seedRec ? await rekeySeedRecord(oldPassword, newPassword, seedRec) : null;
      const { blob: nb, key } = await createVault(newPassword, data);
      await store.setVaultBlob(nb);
      if (ownerData) await store.setOwnerVault(await createOwnerRecord(newPassword, ownerData));
      if (phraseRec) await store.setPhraseVault(nextPhraseRec);
      if (seedRec) await store.setSeedVault(nextSeedRec);
      const rekeys = await store.getPendingRekeys();
      if (rekeys.length) {
        const nextRekeys = [];
        for (const job of rekeys) {
          if (!job.phraseRecord) { nextRekeys.push(job); continue; }
          const phraseData = await unlockPhraseRecord(oldPassword, job.phraseRecord);
          nextRekeys.push({ ...job, phraseRecord: await createPhraseRecord(newPassword, phraseData) });
        }
        await store.setPendingRekeys(nextRekeys);
      }
      await store.setSessionKey(key, store.lockDeadlineFor((await store.getMeta()).autoLockMinutes));
      wipe(key);
    });
  });
  await armAutoLock();
}

async function verifyWalletPassword(password: string): Promise<true> {
  return withPasswordAttempt(async () => {
    const blob = await store.getVaultBlob();
    if (!blob) throw new Error('钱包未创建');
    const { key } = await unlockVault(password, blob);
    wipe(key);
    return true as const;
  });
}

async function loadAccountVaultKeys(accountId: string, password: string): Promise<{ prefix: string; keys: { role: KeyRole; priv: string; pub: string }[] }> {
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
  return { prefix: net.prefix, keys };
}

function vaultKeyToRevealed(k: { role: KeyRole; priv: string; pub: string }, prefix: string): RevealedKey {
  const priv = hexToBytes(k.priv);
  try {
    let pub: string;
    try { pub = publicKeyToString(publicKeyFromPrivate(priv), prefix); }
    catch { throw new Error('保存的私钥无法推导出公钥'); }
    return { role: k.role, pub, wif: privateKeyToWif(priv) };
  } finally {
    wipe(priv);
  }
}

async function revealKeys(accountId: string, password: string): Promise<RevealedKey[]> {
  return withPasswordAttempt(async () => {
    const { prefix, keys } = await loadAccountVaultKeys(accountId, password);
    return keys.map((k) => vaultKeyToRevealed(k, prefix));
  });
}

/** One role only, after the wallet password is checked again. Never logged. */
async function revealAccountKey(accountId: string, role: KeyRole, password: string): Promise<RevealedKey> {
  if (role !== 'owner' && role !== 'active' && role !== 'memo') throw new Error('密钥角色无效');
  return withPasswordAttempt(async () => {
    const { prefix, keys } = await loadAccountVaultKeys(accountId, password);
    const hit = keys.find((k) => k.role === role);
    if (!hit) throw new Error('该账户没有保存该角色的私钥');
    return vaultKeyToRevealed(hit, prefix);
  });
}

/** The saved 12-word backup phrase, after re-checking the wallet password. null = not saved in this wallet. */
async function revealBackupPhrase(accountId: string, password: string): Promise<{ phrase: string | null }> {
  await verifyWalletPassword(password); // password re-check every time
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const rec = await store.getPhraseVault();
  if (!rec || !hasPhraseIn(rec.index, accountId, net.chainId)) return { phrase: null };
  const data = await unlockPhraseRecord(password, rec);
  return { phrase: phraseFor(data, accountId, net.chainId) };
}

async function removeOwnerKey(accountId: string, password: string) {
  await verifyWalletPassword(password);
  await store.withStorageWriteLock(async () => {
    const meta = await store.getMeta();
    const net = NETWORKS[meta.network];
    const rec = await store.getOwnerVault();
    if (!rec) throw new Error('没有单独保存的 owner 私钥');
    const od = await unlockOwnerRecord(password, rec);
    const nextData = removeOwnerFromData(od.data, accountId, net.chainId);
    if (nextData.accounts.length === od.data.accounts.length) throw new Error('该账户没有保存 owner 私钥');
    const next = await writeOwnerRecord(password, rec, nextData);
    await store.setOwnerVault(next.index.length ? next : null);
    const acc = meta.accounts.find((a) => a.id === accountId && a.network === meta.network);
    if (acc) acc.pubs = acc.pubs.filter((p) => p.role !== 'owner');
    await store.setMeta(meta);
    await syncHasOwnerKeyHeld();
  });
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

function seedPublicList(rec: SeedVaultRecord | null): import('../lib/messages').SeedPublicInfo[] {
  return publicSeedIndex(rec?.index ?? []).map((s) => ({
    seedId: s.seedId,
    fingerprint: s.fingerprint,
    wordCount: s.wordCount,
    createdAt: s.createdAt,
    nextAccountIndex: nextHdAccountIndex(s),
  }));
}

async function listSeeds() {
  return seedPublicList(await store.getSeedVault());
}

async function readSeedVault(password: string): Promise<{ rec: SeedVaultRecord; data: Awaited<ReturnType<typeof unlockSeedRecord>> }> {
  const rec = await store.getSeedVault();
  if (!rec || !rec.index.length) throw new Error('尚未创建种子助记词');
  return { rec, data: await unlockSeedRecord(password, rec) };
}

async function mnemonicForSeed(password: string, seedId: string): Promise<{ rec: SeedVaultRecord; entry: SeedIndexEntry; mnemonic: string }> {
  const { rec, data } = await readSeedVault(password);
  const entry = rec.index.find((s) => s.seedId === seedId);
  const secret = findSeedSecret(data, seedId);
  if (!entry || !secret) throw new Error('种子不存在');
  return { rec, entry, mnemonic: secret.mnemonic };
}

/**
 * Create the wallet seed in this worker, encrypt it immediately, and return the words once for backup.
 * If a seed already exists, unlock it and return the same words so onboarding can resume after a refresh.
 */
async function prepareWalletSeed(password: string, wordCount: 12 | 24 = 12) {
  if (wordCount !== 12 && wordCount !== 24) throw new Error('种子助记词无效');
  await verifyWalletPassword(password);
  return store.withStorageWriteLock(async () => {
    const existing = await store.getSeedVault();
    if (existing?.index.length) {
      const data = await unlockSeedRecord(password, existing);
      const first = existing.index[0]!;
      const secret = findSeedSecret(data, first.seedId);
      if (!secret) throw new Error('种子不存在');
      return { seedId: first.seedId, fingerprint: first.fingerprint, wordCount: first.wordCount, mnemonic: secret.mnemonic, created: false };
    }
    const mnemonic = generateMnemonic(wordlist, wordCount === 24 ? 256 : 128);
    const fingerprint = hdSeedFingerprint(mnemonic);
    const seedId = crypto.randomUUID();
    const rec = await createSeedRecord(password, {
      seeds: [{ seedId, mnemonic, passphrase: '', wordCount }],
    }, [{ seedId, fingerprint, wordCount, createdAt: Date.now(), accounts: [] }]);
    await store.setSeedVault(rec);
    return { seedId, fingerprint, wordCount, mnemonic, created: true };
  });
}

async function deriveHdPubs(mnemonic: string, accountIndex: number, prefix: string, keyIndex?: { owner?: number; active?: number; memo?: number }) {
  if (!(Number.isInteger(accountIndex) && accountIndex >= 0 && accountIndex < 50)) throw new Error('账户序号无效');
  const keys = await hdBitsharesKeysAt(mnemonic, accountIndex, keyIndex);
  try {
    return {
      owner: publicKeyToString(publicKeyFromPrivate(keys.owner), prefix),
      active: publicKeyToString(publicKeyFromPrivate(keys.active), prefix),
      memo: publicKeyToString(publicKeyFromPrivate(keys.memo), prefix),
      priv: keys,
    };
  } catch (e) {
    keys.owner.fill(0); keys.active.fill(0); keys.memo.fill(0);
    throw e;
  }
}

async function previewHdKeys(seedId: string, accountIndex: number, password: string) {
  await verifyWalletPassword(password);
  const meta = await store.getMeta();
  const { entry, mnemonic } = await mnemonicForSeed(password, seedId);
  const pubs = await deriveHdPubs(mnemonic, accountIndex, NETWORKS[meta.network].prefix);
  try {
    return {
      seedId,
      accountIndex,
      fingerprint: entry.fingerprint,
      owner: pubs.owner,
      active: pubs.active,
      memo: pubs.memo,
    };
  } finally {
    pubs.priv.owner.fill(0); pubs.priv.active.fill(0); pubs.priv.memo.fill(0);
  }
}

async function markHdOrigin(
  entry: AccountMeta,
  seedId: string,
  accountIndex: number,
  fingerprint: string,
  keyIndex = { owner: 0, active: 0, memo: 0 },
  status: 'ok' | 'rotated' | 'active-changed' | 'uncontrolled' = 'ok',
) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  await store.withStorageWriteLock(async () => {
    const latest = await store.getMeta();
    const hit = latest.accounts.find((a) => a.id === entry.id && a.network === meta.network);
    if (hit) {
      hit.origin = { kind: 'hd', seedId, accountIndex, keyIndex, fingerprint, status };
      await store.setMeta(latest);
    }
    const rec = await store.getSeedVault();
    if (!rec) return;
    const index = upsertSeedAccount(rec.index, seedId, {
      accountIndex, id: entry.id, name: entry.name, chainId: net.chainId, hidden: false,
    });
    await store.setSeedVault({ ...rec, index });
  });
  entry.origin = { kind: 'hd', seedId, accountIndex, keyIndex, fingerprint, status };
  return entry;
}

async function importHdAccount(rawName: string, seedId: string, accountIndex: number, walletPassword: string, keyIndex?: { owner: number; active: number; memo: number }) {
  if (!walletPassword) throw new Error('创建账户需要输入钱包密码以保存 owner 私钥');
  await verifyWalletPassword(walletPassword);
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const name = String(rawName ?? '').trim().toLowerCase();
  const acc = await client(meta.network).getAccountByName(name);
  if (!acc) throw new Error('链上不存在该账户');
  const { entry, mnemonic } = await mnemonicForSeed(walletPassword, seedId);
  const used = entry.accounts.find((a) => a.chainId === net.chainId && a.accountIndex === accountIndex && !a.hidden && a.id !== acc.id);
  if (used) throw new Error('该账户序号已被占用');
  const held: Uint8Array[] = [];
  try {
    const found = { owner: false, active: false, memo: false };
    const matchedIndex = { owner: 0, active: 0, memo: 0 };
    const keys: { role: KeyRole; priv: Uint8Array }[] = [];
    const hint = keyIndex ?? { owner: 0, active: 0, memo: 0 };
    const derivedAt = new Map<number, Awaited<ReturnType<typeof deriveHdPubs>>>();
    const pubsAt = async (k: number) => {
      const cached = derivedAt.get(k);
      if (cached) return cached;
      const derived = await deriveHdPubs(mnemonic, accountIndex, net.prefix, { owner: k, active: k, memo: k });
      derivedAt.set(k, derived);
      held.push(derived.priv.owner, derived.priv.active, derived.priv.memo);
      return derived;
    };
    for (const role of ['owner', 'active', 'memo'] as const) {
      const order = [hint[role], 0, 1, 2, 3, 4].filter((k, i, all) => k >= 0 && k <= 4 && all.indexOf(k) === i);
      for (const k of order) {
        const derived = await pubsAt(k);
        if (!rolesMatching(acc, derived[role]).includes(role)) continue;
        found[role] = true;
        matchedIndex[role] = k;
        for (const matchedRole of rolesMatching(acc, derived[role])) {
          if (!keys.some((row) => row.role === matchedRole && row.priv === derived.priv[role])) {
            keys.push({ role: matchedRole, priv: derived.priv[role] });
          }
        }
        break;
      }
    }
    // Import succeeds when owner or active still matches. Memo alone is not enough to sign.
    // Active/memo keys can be stored without owner; HD import already requires the wallet password,
    // so this does not bypass the owner-save rule used by assertWritableImportKeys.
    if (!found.owner && !found.active) throw new Error('种子派生的公钥与链上权限不匹配');
    assertWritableImportKeys(keys, false, walletPassword);
    const added = await addAccountToWallet(meta.network, acc, keys, false, walletPassword);
    // Newly registered accounts still require the owner key in registerHdAccount.
    if (found.owner && !added.hasOwnerKey) throw new Error('创建账户后未能保存 owner 私钥');
    const status = hdAccountStatus(found, matchedIndex);
    return markHdOrigin(added, seedId, accountIndex, entry.fingerprint, matchedIndex, status);
  } finally {
    for (const key of held) key.fill(0);
  }
}

/** Submit a new account name and the three public keys through the existing create-account flow. */
async function submitNewAccountRegistration(name: string, keys: { owner: string; active: string; memo: string }) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  if (!net.faucet) throw new Error('账户创建失败，请稍后再试');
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
    if (!r.ok && !res?.error) throw new Error(`账户创建失败 (HTTP ${r.status})`);
  } catch (e) {
    const err = e as Error;
    if (err.message.startsWith('账户创建失败')) throw err;
    const detail = err.name === 'AbortError' ? '超时' : err.message;
    throw new Error(`账户创建失败:${detail}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res || res.error) {
    const err = res?.error;
    const msg = typeof err === 'string' ? err : err?.base ? [].concat(err.base).join('; ') : JSON.stringify(err ?? res);
    throw new Error(`账户创建失败:${msg}`);
  }
  for (let i = 0; i < 20; i++) {
    if (await client(meta.network).getAccountByName(name)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/**
 * Register `name` through the network's public faucet (bitshares-ui protocol), then import it with the phrase.
 * This creates a real on-chain account; the faucet pays the fee. Only triggered by an explicit user click.
 */
async function registerAccount(rawName: string, phrase: string, walletPassword?: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  if (!walletPassword) throw new Error('创建账户需要输入钱包密码以保存 owner 私钥');
  await verifyWalletPassword(walletPassword);
  if (!net.faucet) throw new Error('账户创建失败，请稍后再试');
  const name = String(rawName ?? '').trim().toLowerCase();
  const chk = await checkAccountName(name);
  if (chk.error) throw new Error('账户名格式不正确');
  if (!chk.available) throw new Error('该账户名已被注册');
  if (!chk.cheap) throw new Error('该名称暂不能创建，请加入数字或连字符(-)');
  const keys = previewKeys(name, phrase, net.prefix);
  await submitNewAccountRegistration(name, keys);
  const entry = await importAccountPassword(name, phrase, walletPassword, true);
  if (!entry.hasOwnerKey) throw new Error('创建账户后未能保存 owner 私钥');
  return entry;
}

async function lookupKeyRefs(network: NetworkId, pubs: string[]): Promise<string[][]> {
  const out: string[][] = [];
  for (let i = 0; i < pubs.length; i += 20) {
    const chunk = pubs.slice(i, i + 20);
    const refs = await client(network).getKeyReferences(chunk);
    for (let j = 0; j < chunk.length; j++) out.push(refs[j] ?? []);
  }
  return out;
}

async function importSeedMnemonic(mnemonicInput: string, password: string) {
  await verifyWalletPassword(password);
  const normalized = normalizeSeedMnemonic(mnemonicInput);
  if (!normalized) throw new Error('种子助记词无效');
  const fingerprint = seedFingerprintOf(normalized.mnemonic);
  return store.withStorageWriteLock(async () => {
    const rec = await store.getSeedVault();
    const existing = findSeedByFingerprint(rec?.index, fingerprint);
    if (existing) return { seedId: existing.seedId, fingerprint, wordCount: existing.wordCount, created: false };
    const seedId = crypto.randomUUID();
    const data = rec ? await unlockSeedRecord(password, rec) : { seeds: [] };
    const index = [...(rec?.index ?? []), { seedId, fingerprint, wordCount: normalized.wordCount, createdAt: Date.now(), accounts: [] }];
    const nextData = upsertSeedSecret(data, { seedId, mnemonic: normalized.mnemonic, passphrase: '', wordCount: normalized.wordCount });
    await store.setSeedVault(await writeSeedRecord(password, rec, nextData, index));
    return { seedId, fingerprint, wordCount: normalized.wordCount, created: true };
  });
}

async function discoverSeedAccounts(seedId: string, password: string, startIndex = 0) {
  await verifyWalletPassword(password);
  if (startIndex >= 50) throw new Error('已到扫描上限');
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const { entry, mnemonic } = await mnemonicForSeed(password, seedId);
  const scanned = await scanHdAccounts({
    startIndex,
    derivePubs: async (accountIndex, keyIndex) => {
      const pubs = await deriveHdPubs(mnemonic, accountIndex, net.prefix, { owner: keyIndex, active: keyIndex, memo: keyIndex });
      pubs.priv.owner.fill(0); pubs.priv.active.fill(0); pubs.priv.memo.fill(0);
      return { owner: pubs.owner, active: pubs.active, memo: pubs.memo };
    },
    lookup: (pubs) => lookupKeyRefs(meta.network, pubs),
    loadAccounts: async (ids) => {
      const objs = await client(meta.network).getObjects(ids);
      return objs.filter(Boolean).map((acc: any) => ({
        id: String(acc.id),
        name: String(acc.name),
        owner: (acc.owner?.key_auths ?? []).map(([k]: [string]) => k),
        active: (acc.active?.key_auths ?? []).map(([k]: [string]) => k),
        memo: acc.options?.memo_key ?? null,
      }));
    },
  });
  return {
    seedId,
    fingerprint: entry.fingerprint,
    hits: scanned.hits.map((h) => ({ name: h.name, accountIndex: h.accountIndex, roles: h.roles, keyIndex: h.keyIndex })),
    scannedTo: scanned.scannedTo,
    stopReason: scanned.stopReason,
    canContinue: scanned.canContinue,
  };
}

async function importDiscoveredHdAccounts(seedId: string, password: string, accounts: { name: string; accountIndex: number }[]) {
  const added = [];
  for (const row of accounts) {
    const found = await discoverOne(seedId, password, row.accountIndex, row.name);
    added.push(await importHdAccount(row.name, seedId, row.accountIndex, password, found));
  }
  return added;
}

async function discoverOne(seedId: string, password: string, accountIndex: number, name: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const { mnemonic } = await mnemonicForSeed(password, seedId);
  const acc = await client(meta.network).getAccountByName(name);
  if (!acc) throw new Error('链上不存在该账户');
  const keyIndex = { owner: 0, active: 0, memo: 0 };
  for (const role of ['owner', 'active', 'memo'] as const) {
    for (let k = 0; k <= 4; k++) {
      const pubs = await deriveHdPubs(mnemonic, accountIndex, net.prefix, { owner: k, active: k, memo: k });
      const pub = pubs[role];
      pubs.priv.owner.fill(0); pubs.priv.active.fill(0); pubs.priv.memo.fill(0);
      if (rolesMatching(acc, pub).includes(role)) { keyIndex[role] = k; break; }
    }
  }
  return keyIndex;
}

async function createNextHdAccount(name: string, seedId: string, walletPassword: string) {
  const rec = await store.getSeedVault();
  const entry = rec?.index.find((s) => s.seedId === seedId);
  if (!entry) throw new Error('种子不存在');
  const accountIndex = nextHdAccountIndex(entry);
  if (accountIndex >= 50) throw new Error('已到扫描上限');
  return registerHdAccount(name, seedId, accountIndex, walletPassword);
}

async function hideHdAccount(id: string, password: string) {
  if (!password) throw new Error('隐藏种子账户需要输入钱包密码');
  await verifyWalletPassword(password);
  const meta = await store.getMeta();
  const acc = meta.accounts.find((a) => a.id === id && a.network === meta.network);
  if (!acc || acc.origin?.kind !== 'hd') throw new Error('该账户不是种子派生账户');
  const net = NETWORKS[meta.network];
  await store.withStorageWriteLock(async () => {
    await withVaultHeld(async (data) => {
      data.accounts = data.accounts.filter((a) => !(a.id === id && a.chainId === net.chainId));
      await saveVault(data);
    });
    const ownerRec = await store.getOwnerVault();
    if (ownerRec) {
      const od = await unlockOwnerRecord(password, ownerRec);
      const nextData = removeOwnerFromData(od.data, id, net.chainId);
      const next = await writeOwnerRecord(password, ownerRec, nextData);
      await store.setOwnerVault(next.index.length ? next : null);
    }
    const latest = await store.getMeta();
    latest.accounts = latest.accounts.filter((a) => !(a.id === id && a.network === meta.network));
    if (latest.selected[meta.network] === id) delete latest.selected[meta.network];
    await store.setMeta(latest);
    const seedRec = await store.getSeedVault();
    if (seedRec) await store.setSeedVault({ ...seedRec, index: setSeedAccountHidden(seedRec.index, net.chainId, id, true) });
    await syncHasOwnerKeyHeld();
  });
  void pokeDapps();
  return getState();
}

async function restoreHdAccount(seedId: string, accountIndex: number, password: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const rec = await store.getSeedVault();
  const hidden = rec?.index.find((s) => s.seedId === seedId)?.accounts.find((a) => a.chainId === net.chainId && a.accountIndex === accountIndex && a.hidden);
  if (!hidden) throw new Error('没有可恢复的隐藏账户');
  return importHdAccount(hidden.name, seedId, accountIndex, password);
}

async function revealSeedMnemonic(seedId: string, password: string): Promise<{ mnemonic: string }> {
  return withPasswordAttempt(async () => {
    await verifyWalletPassword(password);
    const { mnemonic } = await mnemonicForSeed(password, seedId);
    return { mnemonic };
  });
}

async function dropVaultRole(accountId: string, chainId: string, role: KeyRole) {
  await withVaultHeld(async (data) => {
    const acc = data.accounts.find((a) => a.id === accountId && a.chainId === chainId);
    if (!acc) return;
    acc.keys = acc.keys.filter((k) => k.role !== role);
    await saveVault(data);
  });
}

async function checkHdAccounts(password: string) {
  await verifyWalletPassword(password);
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const hd = meta.accounts.filter((a) => a.network === meta.network && a.origin?.kind === 'hd');
  if (!hd.length) return getState();
  const { data } = await readSeedVault(password);
  for (const acc of hd) {
    const origin = acc.origin;
    if (origin?.kind !== 'hd') continue;
    const secret = findSeedSecret(data, origin.seedId);
    if (!secret) continue;
    let chainAcc: any;
    try { chainAcc = (await client(meta.network).getObjects([acc.id]))[0]; }
    catch { continue; }
    if (!chainAcc) continue;
    const matched = { owner: -1, active: -1, memo: -1 };
    for (let k = 0; k <= 4; k++) {
      const pubs = await deriveHdPubs(secret.mnemonic, origin.accountIndex, net.prefix, { owner: k, active: k, memo: k });
      try {
        for (const role of ['owner', 'active', 'memo'] as const) {
          if (matched[role] < 0 && rolesMatching(chainAcc, pubs[role]).includes(role)) matched[role] = k;
        }
      } finally {
        pubs.priv.owner.fill(0); pubs.priv.active.fill(0); pubs.priv.memo.fill(0);
      }
    }
    let status: 'ok' | 'rotated' | 'active-changed' | 'uncontrolled' = 'ok';
    if (matched.owner < 0) status = 'uncontrolled';
    else if (matched.active < 0) status = 'active-changed';
    else if (matched.owner > 0 || matched.active > 0 || matched.memo > 0) status = 'rotated';
    if (status === 'rotated' || (matched.owner < 0 && matched.active >= 0)) {
      const keyIndex = {
        owner: Math.max(0, matched.owner),
        active: Math.max(0, matched.active),
        memo: Math.max(0, matched.memo),
      };
      try { await importHdAccount(acc.name, origin.seedId, origin.accountIndex, password, keyIndex); }
      catch { /* keep the previous local keys if the chain lookup fails */ }
    }
    // Drop only the roles that no longer match. Owner may have rotated away while active still matches.
    if (matched.active < 0) await dropVaultRole(acc.id, net.chainId, 'active');
    if (matched.memo < 0) await dropVaultRole(acc.id, net.chainId, 'memo');
    await store.mutateMeta((latest) => {
      const hit = latest.accounts.find((a) => a.id === acc.id && a.network === meta.network);
      if (hit?.origin?.kind === 'hd') hit.origin = { ...hit.origin, status, keyIndex: {
        owner: Math.max(0, matched.owner),
        active: Math.max(hit.origin.keyIndex.active, matched.active),
        memo: Math.max(0, matched.memo),
      } };
    });
  }
  return getState();
}

async function listHiddenHdAccounts() {
  const meta = await store.getMeta();
  const chainId = NETWORKS[meta.network].chainId;
  const rec = await store.getSeedVault();
  const out: { seedId: string; fingerprint: string; accountIndex: number; name: string }[] = [];
  for (const seed of rec?.index ?? []) {
    for (const acc of seed.accounts) {
      if (acc.hidden && acc.chainId === chainId) out.push({ seedId: seed.seedId, fingerprint: seed.fingerprint, accountIndex: acc.accountIndex, name: acc.name });
    }
  }
  return out;
}

async function registerHdAccount(rawName: string, seedId: string, accountIndex: number, walletPassword: string) {
  if (!walletPassword) throw new Error('创建账户需要输入钱包密码以保存种子');
  await verifyWalletPassword(walletPassword);
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  if (!net.faucet) throw new Error('账户创建失败，请稍后再试');
  const name = String(rawName ?? '').trim().toLowerCase();
  const chk = await checkAccountName(name);
  if (chk.error) throw new Error('账户名格式不正确');
  if (!chk.available) throw new Error('该账户名已被注册');
  if (!chk.cheap) throw new Error('该名称暂不能创建，请加入数字或连字符(-)');
  const pubs = await previewHdKeys(seedId, accountIndex, walletPassword);
  await submitNewAccountRegistration(name, pubs);
  const entry = await importHdAccount(name, seedId, accountIndex, walletPassword);
  if (!entry.hasOwnerKey) throw new Error('创建账户后未能保存 owner 私钥');
  return entry;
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

const BALANCE_REUSE_MS = 5_000;
const balanceRecent = new Map<string, { at: number; rows: BalanceView[] }>();
const balanceInflight = new Map<string, Promise<BalanceView[]>>();

async function getBalances(accountId: string, reuseMs = 0): Promise<BalanceView[]> {
  const meta = await store.getMeta();
  const key = `${meta.network}:${accountId}`;
  const hit = balanceRecent.get(key);
  if (reuseMs > 0 && hit && Date.now() - hit.at < reuseMs) return hit.rows;
  const pending = balanceInflight.get(key);
  if (pending) return pending;
  const job = (async () => {
    const bals = await client(meta.network).getAccountBalances(accountId);
    const assets = await resolveAssets(meta.network, bals.map((b) => b.asset_id));
    const rows = bals
      .map((b) => ({ asset_id: b.asset_id, amount: String(b.amount), symbol: assets[b.asset_id]?.symbol ?? b.asset_id, precision: assets[b.asset_id]?.precision ?? 0 }))
      .sort((a, b) => (a.asset_id === '1.3.0' ? -1 : b.asset_id === '1.3.0' ? 1 : a.symbol.localeCompare(b.symbol)));
    balanceRecent.set(key, { at: Date.now(), rows });
    return rows;
  })().finally(() => { balanceInflight.delete(key); });
  balanceInflight.set(key, job);
  return job;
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

type ChainAuthTree = Map<string, { active: ReturnType<typeof cloneAuthority>; owner: ReturnType<typeof cloneAuthority> } | null>;

interface SignRpcCache {
  authTree?: ChainAuthTree;
  fees: Map<string, unknown[]>;
  structFees: Map<string, unknown[]>;
  dgp?: any;
  chainId?: string;
}

function newSignRpcCache(): SignRpcCache {
  return { fees: new Map(), structFees: new Map() };
}

function stripFeeAmounts(ops: Operation[], assetId: string): unknown {
  return ops.map((o) => {
    const data = { ...(o[1] as Record<string, unknown>) };
    const fee = data.fee && typeof data.fee === 'object' ? { ...(data.fee as Record<string, unknown>), amount: 0 } : { amount: 0, asset_id: assetId };
    data.fee = fee;
    if (OPS_BY_ID.get(o[0])?.name === 'proposal_create') {
      data.proposed_ops = ((data.proposed_ops as { op: Operation }[] | undefined) ?? []).map((w) => ({
        ...w,
        op: (stripFeeAmounts([w.op], assetId) as [number, Record<string, unknown>][])[0],
      }));
    }
    return [o[0], data];
  });
}

function feeCacheKey(ops: Operation[], assetId: string): string {
  return `${assetId}:${JSON.stringify(ops)}`;
}

function structFeeCacheKey(ops: Operation[], assetId: string): string {
  return `${assetId}:${JSON.stringify(stripFeeAmounts(ops, assetId))}`;
}

function feeRowAmount(row: unknown): { amount: bigint; assetId: string } | null {
  const top = Array.isArray(row) ? row[0] : row;
  if (!top || typeof top !== 'object') return null;
  const fee = top as { amount?: unknown; asset_id?: unknown };
  try {
    return { amount: BigInt(String(fee.amount ?? 0)), assetId: String(fee.asset_id ?? '1.3.0') };
  } catch {
    return null;
  }
}

function suppliedFeesMatchRequired(ops: Operation[], rows: unknown[], assetId: string): boolean {
  if (rows.length !== ops.length) return false;
  return ops.every((op, i) => {
    const supplied = op[1].fee as { amount?: unknown; asset_id?: string } | undefined;
    const req = feeRowAmount(rows[i]);
    if (!req) return false;
    let amount = 0n;
    try { amount = BigInt(String(supplied?.amount ?? 0)); } catch { return false; }
    if (String(supplied?.asset_id ?? '1.3.0') !== assetId || req.assetId !== assetId || amount !== req.amount) return false;
    if (OPS_BY_ID.get(op[0])?.name !== 'proposal_create') return true;
    const inner = ((op[1].proposed_ops as { op: Operation }[] | undefined) ?? []).map((w) => w.op);
    const nested = Array.isArray(rows[i]) ? ((rows[i] as unknown[])[1] as unknown[] | undefined) : undefined;
    return Array.isArray(nested) ? suppliedFeesMatchRequired(inner, nested, assetId) : inner.length === 0;
  });
}

async function cachedRequiredFees(n: NetworkId, ops: Operation[], assetId: string, cache?: SignRpcCache): Promise<unknown[]> {
  const key = feeCacheKey(ops, assetId);
  const hit = cache?.fees.get(key);
  if (hit) return hit;
  const rows = await client(n).getRequiredFees(ops, assetId);
  cache?.fees.set(key, rows);
  cache?.structFees.set(structFeeCacheKey(ops, assetId), rows);
  return rows;
}

async function requiredFeesForAssessment(n: NetworkId, ops: Operation[], assetId: string, cache?: SignRpcCache): Promise<unknown[]> {
  const exact = cache?.fees.get(feeCacheKey(ops, assetId));
  if (exact) return exact;
  const structural = cache?.structFees.get(structFeeCacheKey(ops, assetId));
  if (structural && suppliedFeesMatchRequired(ops, structural, assetId)) {
    cache?.fees.set(feeCacheKey(ops, assetId), structural);
    return structural;
  }
  return cachedRequiredFees(n, ops, assetId, cache);
}

async function buildTransaction(n: NetworkId, operations: Operation[], cache?: SignRpcCache): Promise<{ tx: Transaction; bytes: Uint8Array }> {
  const c = client(n);
  assertSignable(operations);
  const needFee = operations.map((o) => isZeroFee(o[1].fee));
  const needAny = operations.map(hasZeroFeeDeep);
  ensureFeeFields(operations);
  const feeJob = (async () => {
    if (!needAny.some(Boolean)) return;
    const byAsset = new Map<string, number[]>();
    operations.forEach((o, i) => {
      if (!needAny[i]) return;
      const a = String((o[1].fee as any).asset_id ?? '1.3.0');
      byAsset.set(a, [...(byAsset.get(a) ?? []), i]);
    });
    await Promise.all([...byAsset.entries()].map(async ([assetId, idx]) => {
      const sub = idx.map((i) => operations[i] as Operation);
      const fees = await cachedRequiredFees(n, sub, assetId, cache);
      applyFees(sub, fees, idx.map((i) => needFee[i] as boolean));
    }));
  })();
  const dgpJob = cache?.dgp ? Promise.resolve(cache.dgp) : c.getDynamicGlobalProperties().then((dgp) => {
    if (cache) cache.dgp = dgp;
    return dgp;
  });
  const [, dgp] = await Promise.all([feeJob, dgpJob]);
  const headId = hexToBytes(dgp.head_block_id);
  const ref_block_prefix = new DataView(headId.buffer, headId.byteOffset + 4, 4).getUint32(0, true);
  const headTime = Date.parse(dgp.time + 'Z');
  const expiration = new Date(headTime + 10 * 60 * 1000).toISOString().slice(0, 19);
  const tx: Transaction = { ref_block_num: dgp.head_block_number & 0xffff, ref_block_prefix, expiration, operations, extensions: [] };
  const bytes = serializeTransaction(tx); // throws on anything we cannot model
  return { tx, bytes };
}

/** Compare supplied fees with get_required_fees. Does not rewrite operation bytes. */
async function assessOperationFees(n: NetworkId, ops: Operation[], cache?: SignRpcCache) {
  const assets = [...new Set(ops.flatMap(function walk(o: Operation): string[] {
    const id = String((o[1].fee as { asset_id?: string } | undefined)?.asset_id ?? '1.3.0');
    const inner = OPS_BY_ID.get(o[0])?.name === 'proposal_create'
      ? ((o[1].proposed_ops as { op: Operation }[] | undefined) ?? []).flatMap((w) => walk(w.op))
      : [];
    return [id, ...inner];
  }))];
  const quotes: FeeQuote[] = [];
  const byAsset = new Map<string, unknown[] | null>();
  await Promise.all(assets.map(async (assetId) => {
    try {
      byAsset.set(assetId, await requiredFeesForAssessment(n, ops, assetId, cache));
    } catch {
      byAsset.set(assetId, null);
    }
  }));
  const feeAmount = (op: Operation) => {
    const fee = op[1].fee as { amount?: unknown; asset_id?: string } | undefined;
    let amount = 0n;
    try { amount = BigInt(String(fee?.amount ?? 0)); } catch { amount = 0n; }
    return { amount, assetId: String(fee?.asset_id ?? '1.3.0') };
  };
  const requiredOf = (row: unknown): { amount: bigint; assetId: string } | null => {
    const top = Array.isArray(row) ? row[0] : row;
    if (!top || typeof top !== 'object') return null;
    const fee = top as { amount?: unknown; asset_id?: unknown };
    let amount = 0n;
    try { amount = BigInt(String(fee.amount ?? 0)); } catch { amount = 0n; }
    return { amount, assetId: String(fee.asset_id ?? '1.3.0') };
  };
  const walk = (list: Operation[], rowsFor: (assetId: string) => unknown[] | null, depth: number) => {
    if (depth > 3) return;
    list.forEach((op, i) => {
      const supplied = feeAmount(op);
      const rows = rowsFor(supplied.assetId);
      const req = rows ? requiredOf(rows[i]) : null;
      quotes.push({
        supplied: supplied.amount,
        suppliedAsset: supplied.assetId,
        required: req ? req.amount : null,
        requiredAsset: req ? req.assetId : null,
      });
      if (OPS_BY_ID.get(op[0])?.name === 'proposal_create') {
        const inner = ((op[1].proposed_ops as { op: Operation }[] | undefined) ?? []).map((w) => w.op);
        walk(inner, (assetId) => {
          const parentRows = rowsFor(assetId);
          const row = parentRows?.[i];
          return Array.isArray(row) ? ((row[1] as unknown[]) ?? []) : null;
        }, depth + 1);
      }
    });
  };
  walk(ops, (assetId) => byAsset.get(assetId) ?? null, 0);
  return assessSuppliedFees(quotes);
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
interface DappSignJob {
  mode: 'legacy' | 'transaction';
  existingSignatures: string[];
  requestedSigners?: string[];
  /** Sign with active authority only. Owner keys are never used. */
  activeOnly?: boolean;
}

const ACTIVE_ONLY_ZH = '此请求只允许使用活跃权限签名';

interface Pending {
  view: ApprovalView;
  bytes?: Uint8Array;
  /** Exact bytes for a message signature. Not a transaction. */
  messageBytes?: Uint8Array;
  /** bts_memoCrypt 的明文或密文。只留在后台，确认页看不到私钥。 */
  memoJob?: import('../lib/memo-request').MemoRequest;
  dappSign?: DappSignJob;
  windowId?: number;
  tabId?: number;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
const pending = new Map<string, Pending>();
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

function chromeApprovalWindows(): ApprovalWindowCloser {
  return {
    removeWindow: (windowId) => chrome.windows.remove(windowId),
    removeTab: (tabId) => chrome.tabs.remove(tabId),
    async listOpen() {
      const wins = await chrome.windows.getAll({ populate: true });
      const open: OpenApprovalWindow[] = [];
      for (const win of wins) {
        if (win.id == null) continue;
        for (const tab of win.tabs ?? []) {
          const approvalId = approvalIdFromUrl(tab.url ?? tab.pendingUrl);
          if (!approvalId) continue;
          open.push({ windowId: win.id, tabId: tab.id, approvalId });
        }
      }
      return open;
    },
  };
}

function scheduleDismissApproval(id: string, ref: { windowId?: number; tabId?: number }, immediate = false) {
  const run = () => { void dismissApprovalWindow(chromeApprovalWindows(), id, ref); };
  if (immediate) run();
  else setTimeout(run, APPROVAL_DISMISS_DELAY_MS);
}

/** 窗口已被用户关掉、但 onRemoved 没对上 windowId 时，清掉卡住的待处理请求，并扫掉已结束的残留确认窗。 */
async function reclaimStaleApprovals() {
  for (const [id, p] of [...pending.entries()]) {
    if (p.windowId == null) continue;
    try {
      await chrome.windows.get(p.windowId);
    } catch {
      await closeApproval(id, p);
    }
  }
  await dismissOrphanApprovalWindows(chromeApprovalWindows(), new Set(pending.keys()));
  void publishPendingApprovalCount(pending.size);
}

async function focusNextApproval() {
  for (const p of pending.values()) {
    if (p.windowId == null) continue;
    try {
      await chrome.windows.update(p.windowId, { focused: true });
      return;
    } catch { /* window may already be gone */ }
  }
}

function syncApprovalBadge() {
  void publishPendingApprovalCount(pending.size);
}

async function openApproval(view: ApprovalView, attach?: (p: Pending) => void): Promise<unknown> {
  await reclaimStaleApprovals();
  for (const p of pending.values()) {
    if (p.view.origin !== view.origin) continue;
    if (p.windowId != null) void chrome.windows.update(p.windowId, { focused: true }).catch(() => undefined);
    throw new Error('该站点已有待处理的请求');
  }
  if (pending.size >= 5) throw new Error('待处理请求过多');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(view.id, new Error('请求超时'), true), APPROVAL_TIMEOUT_MS);
    const p: Pending = { view, resolve, reject, timer };
    pending.set(view.id, p);
    syncApprovalBadge();
    attach?.(p);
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
      .then(async (w) => {
        const current = pending.get(view.id);
        const ref = { windowId: w?.id, tabId: w?.tabs?.[0]?.id };
        if (!current) {
          await dismissApprovalWindow(chromeApprovalWindows(), view.id, ref);
          return;
        }
        current.windowId = w?.id;
        current.tabId = w?.tabs?.[0]?.id;
        if (w?.id == null) return;
        try {
          await chrome.windows.get(w.id);
        } catch {
          void closeApproval(view.id, current);
        }
      })
      .catch((e) => finish(view.id, e as Error, true));
  });
}

function finish(id: string, result: Error | { value: unknown }, immediateDismiss = false) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  // 先结束 dApp 请求，再关窗，避免 onRemoved 把已完成的请求误判为用户关闭。
  scheduleDismissApproval(id, { windowId: p.windowId, tabId: p.tabId }, immediateDismiss);
  syncApprovalBadge();
  if (pending.size) void focusNextApproval();
  if (result instanceof Error) p.reject(result);
  else p.resolve(result.value);
}

chrome.windows.onRemoved.addListener((windowId) => {
  for (const [id, p] of pending) if (p.windowId === windowId) void closeApproval(id, p);
});

async function dappLanguage(): Promise<DappLang> {
  try {
    const s = await ensureSettings();
    return s.preferences.language === 'en' ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}

async function closeApproval(id: string, p: Pending) {
  const lang = await dappLanguage();
  const block = p.view.kind === 'message' ? p.view.message?.blockReason : undefined;
  finish(id, new Error(block ? dappText(lang, block) : dappText(lang, MSG.closed)));
}


async function assertTxGuards(n: NetworkId, tx: { expiration: string }, cache?: SignRpcCache) {
  const net = NETWORKS[n];
  const c = client(n);
  const [chainId, dgp] = await Promise.all([
    cache?.chainId
      ? Promise.resolve(cache.chainId)
      : c.call<string>('database', 'get_chain_id', []).then((id) => {
        if (cache) cache.chainId = String(id);
        return id;
      }),
    cache?.dgp
      ? Promise.resolve(cache.dgp)
      : c.getDynamicGlobalProperties().then((row) => {
        if (cache) cache.dgp = row;
        return row;
      }),
  ]);
  assertChainId(net.chainId, String(chainId));
  const head = String(dgp?.time ?? dgp?.head_block_time ?? '');
  assertTxTiming(tx.expiration, head);
}

async function loadRecipientAccount(n: NetworkId, raw: string): Promise<any | null> {
  const q = String(raw ?? '').trim();
  if (!q) return null;
  if (/^1\.2\.\d+$/.test(q)) {
    const [acc] = await client(n).getObjects([q]);
    return acc ?? null;
  }
  return client(n).getAccountByName(q.toLowerCase());
}

async function resolveAccountExact(raw: string): Promise<{ name: string; id: string } | null> {
  const meta = await store.getMeta();
  const acc = await loadRecipientAccount(meta.network, raw);
  return acc?.name && acc?.id ? { name: String(acc.name), id: String(acc.id) } : null;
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
    isBitasset: !!asset.bitasset_data_id,
  };
}

async function getIssuerAsset(assetId: string, accountId?: string): Promise<import('../lib/messages').IssuerAssetView> {
  const details = await getAssetDetails(assetId, accountId);
  const meta = await store.getMeta();
  const [asset] = await client(meta.network).getObjects([details.id]);
  const dynId = asset?.dynamic_asset_data_id as string | undefined;
  const baId = asset?.bitasset_data_id as string | undefined;
  const extra = await client(meta.network).getObjects([dynId, baId].filter(Boolean) as string[]);
  const byId = new Map(extra.filter(Boolean).map((o: any) => [o.id, o]));
  const dyn = dynId ? byId.get(dynId) : undefined;
  const ba = baId ? byId.get(baId) : undefined;
  const cer = asset?.options?.core_exchange_rate ?? {};
  const feeds: string[] = [];
  if (Array.isArray(ba?.feeds)) {
    for (const row of ba.feeds) {
      const id = Array.isArray(row) ? String(row[0]) : '';
      if (/^1\.2\.\d+$/.test(id)) feeds.push(id);
    }
  }
  if (Array.isArray(ba?.feed_producers)) {
    for (const id of ba.feed_producers) if (/^1\.2\.\d+$/.test(String(id))) feeds.push(String(id));
  }
  const producers = [...new Set(feeds)];
  const names = producers.length ? await resolveAccounts(meta.network, producers) : {};
  const ext = ba?.options?.extensions;
  const extObj = ext && !Array.isArray(ext) ? ext : {};
  const mcr = Number(extObj.maintenance_collateral_ratio ?? ba?.current_feed?.maintenance_collateral_ratio ?? 0) || undefined;
  const mssr = Number(extObj.maximum_short_squeeze_ratio ?? ba?.current_feed?.maximum_short_squeeze_ratio ?? 0) || undefined;
  return {
    id: details.id,
    symbol: details.symbol,
    precision: details.precision,
    issuer: details.issuer,
    issuerName: details.issuerName,
    description: details.description,
    shortName: details.shortName,
    currentSupply: details.currentSupply,
    accumulatedFees: String(dyn?.accumulated_fees ?? '0'),
    feePool: String(dyn?.fee_pool ?? '0'),
    maxSupply: details.maxSupply,
    marketFeePercent: details.marketFeePercent,
    marketFeeRaw: Number(asset?.options?.market_fee_percent ?? 0),
    maxMarketFee: details.maxMarketFee,
    flags: details.flags,
    issuerPermissions: details.issuerPermissions,
    coreExchangeBase: String(cer.base?.amount ?? '0'),
    coreExchangeQuote: String(cer.quote?.amount ?? '0'),
    coreExchangeBaseAsset: String(cer.base?.asset_id ?? details.id),
    coreExchangeQuoteAsset: String(cer.quote?.asset_id ?? '1.3.0'),
    isBitasset: !!baId,
    backingAsset: ba?.options?.short_backing_asset ? String(ba.options.short_backing_asset) : undefined,
    feedLifetimeSec: ba?.options?.feed_lifetime_sec != null ? Number(ba.options.feed_lifetime_sec) : undefined,
    minimumFeeds: ba?.options?.minimum_feeds != null ? Number(ba.options.minimum_feeds) : undefined,
    forceSettlementDelaySec: ba?.options?.force_settlement_delay_sec != null ? Number(ba.options.force_settlement_delay_sec) : undefined,
    forceSettlementOffsetPercent: ba?.options?.force_settlement_offset_percent != null ? Number(ba.options.force_settlement_offset_percent) : undefined,
    maximumForceSettlementVolume: ba?.options?.maximum_force_settlement_volume != null ? Number(ba.options.maximum_force_settlement_volume) : undefined,
    maintenanceCollateralRatio: mcr,
    maximumShortSqueezeRatio: mssr,
    feedProducers: producers,
    feedProducerNames: names,
    youAreIssuer: !!accountId && accountId === details.issuer,
    youCanPublishFeed: !!accountId && producers.includes(accountId),
    currentFeedInput: await currentFeedInputOf(meta.network, details.id, details.precision, ba),
  };
}

async function currentFeedInputOf(n: NetworkId, debtAssetId: string, debtPrecision: number, ba: any): Promise<string | undefined> {
  const settlement = ba?.current_feed?.settlement_price;
  if (!settlement?.base?.amount) return undefined;
  try {
    const oriented = feedAsDebtPerCollateral(settlement, debtAssetId);
    let backingPrec = 5;
    if (oriented.backing !== '1.3.0') {
      const [asset] = await client(n).getObjects([oriented.backing]);
      if (asset?.precision != null) backingPrec = Number(asset.precision);
    }
    return humanPrice(oriented.base, oriented.quote, debtPrecision, backingPrec);
  } catch {
    return undefined;
  }
}

async function decryptSignMemos(ops: Operation[]): Promise<Record<string, string>> {
  const memos: Record<string, string> = {};
  const found = collectMemos(ops);
  if (!found.length || !(await isUnlocked())) return memos;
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
  return memos;
}

async function viewForSign(n: NetworkId, origin: string, tx: Transaction, bytes: Uint8Array, broadcast: boolean, dapp?: DappSignJob, hopExpected: HopExpectedReceive[] = [], cache: SignRpcCache = newSignRpcCache()): Promise<ApprovalView> {
  const net = NETWORKS[n];
  // everything shown is derived from the bytes, not from caller-supplied JSON
  const decoded = deserializeTransaction(bytes, net.prefix);
  const meta = await store.getMeta();
  const req = txAuthorities(decoded.operations);
  const propIds = decoded.operations.filter((o) => ['proposal_update', 'proposal_delete'].includes(OPS_BY_ID.get(o[0])?.name ?? '')).map((o) => String(o[1].proposal));

  const assessedP = dapp
    ? dappSigningAssessment(n, origin, meta, req, bytes, dapp, cache).then((dappAssessed) => ({ dappAssessed, assessed: dappAssessed }))
    : signingAssessment(n, meta, req).then((assessed) => ({ dappAssessed: null as Awaited<ReturnType<typeof dappSigningAssessment>> | null, assessed }));
  const proposalsP = (async () => {
    const proposals: Record<string, { operations: Operation[]; expiration_time?: string } | null> = {};
    if (!propIds.length) return proposals;
    const objs = await client(n).getObjects(propIds);
    propIds.forEach((pid, i) => {
      const o = objs[i];
      proposals[pid] = o ? { operations: o.proposed_transaction?.operations ?? [], expiration_time: o.expiration_time } : null;
    });
    return proposals;
  })();
  const swapsP = swapChecks(n, decoded.operations);
  const booksP = fillOrKillBookQuotes(n, decoded.operations);
  const guardsP = assertTxGuards(n, decoded, cache).then(() => undefined as string | undefined, (e) => (e as Error).message);
  const feesP = assessOperationFees(n, decoded.operations, cache).then(
    (fees) => ({ fees, error: null as unknown }),
    (error) => ({ fees: null, error }),
  );
  const memosP = decryptSignMemos(decoded.operations);

  const [{ dappAssessed, assessed }, proposals, swaps, bookExpected, guardError, feeResult, memos] = await Promise.all([
    assessedP, proposalsP, swapsP, booksP, guardsP, feesP, memosP,
  ]);
  const signers = assessed.accounts.map((a) => ({ accountId: a.accountId, role: a.role, enoughWeight: a.enough }));
  const myPubSet = new Set(meta.accounts.filter((a) => a.network === n && !a.watchOnly).flatMap((a) => a.pubs.filter((p) => p.role !== 'owner' || a.hasOwnerKey).map((p) => p.pub)));
  const keys = req.keys.map((pub) => ({ pub, have: myPubSet.has(pub) }));

  const ids = collectIds({ operations: [...decoded.operations, ...Object.values(proposals).flatMap((p) => p?.operations ?? [])] });
  for (const sw of swaps) if (sw.pool) ids.assets.push(sw.pool.asset_a, sw.pool.asset_b, sw.pool.share_asset);
  ids.assets = [...new Set(ids.assets)];
  const accountIds = [...ids.accounts];
  if (dappAssessed) {
    accountIds.push(
      ...dappAssessed.members.flatMap((m) => [m.signerId, m.requiredId]),
      ...dappAssessed.accounts.map((a) => a.accountId),
    );
  }
  const myAccounts = meta.accounts.filter((a) => a.network === n).map((a) => a.id);
  const perspective = signers[0]?.accountId ?? myAccounts[0] ?? '';
  const accountsP = resolveAccounts(n, [...new Set(accountIds.filter(Boolean))]);
  const assetsP = (async () => {
    try {
      const assets = await resolveAssets(n, ids.assets);
      return { assets, absentAssets: ids.assets.filter((id) => /^1\.3\.\d+$/.test(id) && !assets[id]), assetFailed: false };
    } catch {
      return { assets: {} as Record<string, { symbol: string; precision: number; issuer?: string }>, absentAssets: [] as string[], assetFailed: true };
    }
  })();
  const balancesP = (async () => {
    const balances: Record<string, bigint> = {};
    if (!perspective) return { balances, loaded: false, failed: false };
    try {
      const bals = await client(n).getAccountBalances(perspective);
      for (const b of bals) balances[b.asset_id] = BigInt(String(b.amount));
      return { balances, loaded: true, failed: false };
    } catch {
      return { balances, loaded: false, failed: true };
    }
  })();
  const [accounts, assetResult, balanceResult] = await Promise.all([accountsP, assetsP, balancesP]);
  const { assets, absentAssets, assetFailed } = assetResult;
  const poolQuotes = swaps.flatMap((s) => {
    if (!s.pool || s.expectedReceive == null) return [];
    const op = decoded.operations[Number(s.path)];
    const receiveAsset = String((op?.[1] as { min_to_receive?: { asset_id?: string } } | undefined)?.min_to_receive?.asset_id ?? '');
    if (!receiveAsset) return [];
    try {
      const opIndex = Number(s.path);
      return [{
        poolId: s.pool.id,
        receiveAsset,
        expected: BigInt(s.expectedReceive),
        ...(Number.isInteger(opIndex) && opIndex >= 0 ? { opIndex } : {}),
      }];
    } catch { return []; }
  });
  const previewExpected = mergeHopExpected(hopExpected, bookExpected);
  let simulation = await buildSimulation(
    n, decoded.operations, accounts, assets, myAccounts, signers, proposals, poolQuotes,
    { absentAssets, failed: assetFailed || balanceResult.failed }, previewExpected,
    { balances: balanceResult.balances, loaded: balanceResult.loaded, failed: balanceResult.failed },
  );
  let txError: string | undefined = guardError;
  if (broadcast && assessed.refuseBroadcast && !txError) txError = assessed.noteZh || assessed.refuseBroadcast;
  if (dappAssessed && broadcast && !dappAssessed.weightSatisfied && !txError) txError = PARTIAL_WEIGHT_ZH;
  if (dapp?.activeOnly && !txError) {
    const localIds = [
      ...meta.accounts.filter((a) => a.network === n).map((a) => a.id),
      ...((await permittedAccounts(origin, n)).map((a) => a.id)),
      ...(dapp.requestedSigners ?? []),
    ];
    const chain = await loadChainAuthTree(n, [...req.owner, ...req.active], cache);
    if (activeOnlyOwnerBlocked(req.owner, localIds, chain) || assessed.needsOwner) txError = ACTIVE_ONLY_ZH;
  }
  if (feeResult.error) {
    simulation = escalateSimulationRisk(simulation, [FEE_UNKNOWN_REASON], simulation.confirmName);
  } else if (feeResult.fees) {
    if (feeResult.fees.reject && !txError) txError = FEE_REJECT_MESSAGE;
    if (feeResult.fees.high) simulation = escalateSimulationRisk(simulation, feeResult.fees.reasons, simulation.confirmName || accounts[signers[0]?.accountId ?? ''] || '');
  }
  const ownerAccounts = assessed.needsOwnerIds;
  const requiresOwner = assessed.needsOwner;
  const authNote = assessed.noteZh ? { zh: assessed.noteZh, en: assessed.noteEn } : undefined;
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
    activeOnly: !!dapp?.activeOnly,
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
    authNote,
    multisig: dappAssessed ? {
      members: dappAssessed.members.map((m) => ({
        signerId: m.signerId,
        signerName: accounts[m.signerId] || m.signerId,
        requiredId: m.requiredId,
        requiredName: accounts[m.requiredId] || m.requiredId,
        role: m.role,
      })),
      accounts: dappAssessed.accounts,
      weightSatisfied: dappAssessed.weightSatisfied,
      partialNote: dappAssessed.weightSatisfied ? undefined : { zh: PARTIAL_WEIGHT_ZH, en: PARTIAL_WEIGHT_EN },
    } : undefined,
  };
}

// ---------------- liquidity pool swap ----------------
const EXCHANGE_OP = 63;
async function swapAssets(n: NetworkId, ids: string[]): Promise<Record<string, SwapAsset>> {
  const objs = await client(n).call<any[]>('database', 'get_assets', [ids]);
  const out: Record<string, SwapAsset> = {};
  for (const o of objs) if (o) out[o.id] = { id: o.id, symbol: o.symbol, precision: o.precision, options: { flags: o.options.flags, market_fee_percent: o.options.market_fee_percent, max_market_fee: String(o.options.max_market_fee), extensions: o.options.extensions, whitelist_markets: o.options.whitelist_markets ?? [], blacklist_markets: o.options.blacklist_markets ?? [], whitelist_authorities: Array.isArray(o.options.whitelist_authorities) ? o.options.whitelist_authorities.map(String) : [] } };
  return out;
}
const poolView = (p: any): PoolObject => ({ id: p.id, asset_a: p.asset_a, asset_b: p.asset_b, balance_a: String(p.balance_a), balance_b: String(p.balance_b), share_asset: p.share_asset, taker_fee_percent: p.taker_fee_percent, withdrawal_fee_percent: p.withdrawal_fee_percent, virtual_value: String(p.virtual_value) });

/**
 * Every top-level liquidity_pool_exchange: re-quote in order. A later op that
 * trades a pool an earlier op already traded sees that pool after the earlier fill.
 */
async function swapChecks(n: NetworkId, ops: Operation[]): Promise<SwapCheck[]> {
  const list = ops.map((o, i) => ({ o, i })).filter(({ o }) => o[0] === EXCHANGE_OP);
  if (!list.length) return [];
  const poolIds = [...new Set(list.map(({ o }) => String(o[1].pool)))];
  let raw: any[] = [];
  try {
    raw = await client(n).call<any[]>('database', 'get_liquidity_pools', [poolIds, false, false]);
  } catch {
    /* shown as unknown */
  }
  const pools = raw.filter(Boolean).map(poolView);
  const assets = pools.length ? await swapAssets(n, [...new Set(pools.flatMap((p) => [p.asset_a, p.asset_b]))]) : {};
  return sequentialSwapChecks(ops, pools, assets);
}

/** Aggregator amount_out wins. A book estimate fills hops the quote did not cover. */
function mergeHopExpected(primary: HopExpectedReceive[], fallback: HopExpectedReceive[]): HopExpectedReceive[] {
  const seen = new Set(primary.map((row) => row.opIndex));
  return [...primary, ...fallback.filter((row) => !seen.has(row.opIndex))];
}

/**
 * Estimate fill-or-kill receives from the current order book.
 * Used when the signer preview has operations only, which is the trade-site and dApp path.
 * The public node returns at most 50 orders; an incomplete fill is left unestimated.
 */
async function fillOrKillBookQuotes(n: NetworkId, ops: Operation[]): Promise<HopExpectedReceive[]> {
  const jobs: { opIndex: number; sellAsset: string; sellAmount: bigint; receiveAsset: string }[] = [];
  ops.forEach((op, opIndex) => {
    if (op[0] !== 1 || op[1]?.fill_or_kill !== true) return;
    const sell = op[1].amount_to_sell as { amount?: unknown; asset_id?: unknown } | undefined;
    const recv = op[1].min_to_receive as { asset_id?: unknown } | undefined;
    const sellAsset = String(sell?.asset_id ?? '');
    const receiveAsset = String(recv?.asset_id ?? '');
    if (!/^1\.3\.\d+$/.test(sellAsset) || !/^1\.3\.\d+$/.test(receiveAsset)) return;
    try {
      const sellAmount = BigInt(String(sell?.amount ?? ''));
      if (sellAmount > 0n) jobs.push({ opIndex, sellAsset, sellAmount, receiveAsset });
    } catch { /* skip a malformed amount */ }
  });
  if (!jobs.length) return [];
  const books = new Map<string, LimitOrderLevel[]>();
  await Promise.all([...new Set(jobs.map((job) => `${job.receiveAsset}|${job.sellAsset}`))].map(async (key) => {
    const [receiveAsset, sellAsset] = key.split('|');
    try {
      const rows = await client(n).call<LimitOrderLevel[]>('database', 'get_limit_orders', [receiveAsset, sellAsset, 50]);
      books.set(key, Array.isArray(rows) ? rows.map((row) => ({ ...row, sell_price: row.sell_price ? { base: { ...row.sell_price.base }, quote: { ...row.sell_price.quote } } : undefined })) : []);
    } catch {
      books.set(key, []);
    }
  }));
  const out: HopExpectedReceive[] = [];
  for (const job of jobs) {
    const book = books.get(`${job.receiveAsset}|${job.sellAsset}`) ?? [];
    const filled = takeLimitSell(book, job.sellAmount, job.sellAsset, job.receiveAsset);
    if (filled != null && filled > 0n) out.push({ opIndex: job.opIndex, receiveAsset: job.receiveAsset, expected: filled });
  }
  return out;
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

/** Exact symbol on the current network. Does not use list_assets prefix order. */
async function lookupAssetSymbol(symbol: string) {
  const n = (await store.getMeta()).network;
  const q = String(symbol ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.]{0,15}$/.test(q)) return null;
  const rows = await client(n).call<any[]>('database', 'lookup_asset_symbols', [[q]]);
  const hit = assetWithExactSymbol(rows ?? [], q);
  return hit ? { id: hit.id, symbol: hit.symbol, precision: hit.precision } : null;
}

// ---------------- swap asset whitelist, liquidity ranking, custom assets ----------------

const WHITELIST_CACHE_KEY = 'whitelistRemote';
const WHITELIST_TTL_MS = 24 * 3600 * 1000;
const WHITELIST_RETRY_MS = 3 * 3600 * 1000;
const BUNDLED_WHITELIST: WhitelistEntry[] = (() => {
  try { return validateWhitelist(bundledWhitelistJson).file.assets; } catch { return []; }
})();
const BUNDLED_LOGOS = new Set(BUNDLED_WHITELIST.map((e) => e.logo));
interface WhitelistCache { fetchedAt: number; ok: boolean; file: WhitelistFile | null; logos: Record<string, string>; error?: string }
let whitelistRefreshing: Promise<void> | null = null;

async function readWhitelistCache(): Promise<WhitelistCache | null> {
  const r = await chrome.storage.local.get(WHITELIST_CACHE_KEY);
  return (r[WHITELIST_CACHE_KEY] as WhitelistCache | undefined) ?? null;
}

async function fetchBytes(url: string, maxBytes: number, timeoutMs = 8000): Promise<Uint8Array> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', cache: 'no-cache', redirect: 'error' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) throw new Error('too large');
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('too large');
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

async function refreshWhitelist(): Promise<void> {
  const prev = await readWhitelistCache();
  try {
    const bytes = await fetchBytes(WHITELIST_REMOTE_URL, MAX_WHITELIST_BYTES);
    const { file } = validateWhitelist(JSON.parse(new TextDecoder().decode(bytes)));
    const logos: Record<string, string> = {};
    let fetched = 0;
    for (const e of file.assets) {
      if (BUNDLED_LOGOS.has(e.logo) || logos[e.logo]) continue;
      if (prev?.logos?.[e.logo]) { logos[e.logo] = prev.logos[e.logo]!; continue; }
      if (fetched++ >= 50) break;
      try {
        const img = await fetchBytes(WHITELIST_REMOTE_BASE + e.logo, MAX_LOGO_BYTES);
        if (!pngProblem(img)) logos[e.logo] = pngDataUrl(img);
      } catch { /* entry keeps the identicon */ }
    }
    await chrome.storage.local.set({ [WHITELIST_CACHE_KEY]: { fetchedAt: Date.now(), ok: true, file, logos } satisfies WhitelistCache });
  } catch (e) {
    await chrome.storage.local.set({ [WHITELIST_CACHE_KEY]: { fetchedAt: Date.now(), ok: false, file: prev?.file ?? null, logos: prev?.logos ?? {}, error: (e as Error).message.slice(0, 120) } satisfies WhitelistCache });
  }
}

async function getWhitelist(force = false): Promise<WhitelistView> {
  const [meta, settings] = await Promise.all([store.getMeta(), store.getSettings()]);
  const n = meta.network;
  let cache = settings.preferences.remoteWhitelist ? await readWhitelistCache() : null;
  if (settings.preferences.remoteWhitelist) {
    const age = cache ? Date.now() - cache.fetchedAt : Infinity;
    const stale = !cache || age > (cache.ok ? WHITELIST_TTL_MS : WHITELIST_RETRY_MS);
    if (force || stale) {
      whitelistRefreshing ??= refreshWhitelist().finally(() => { whitelistRefreshing = null; });
      if (force) { await whitelistRefreshing; cache = await readWhitelistCache(); }
    }
  }
  const remote = cache?.file?.assets ?? null;
  const merged = mergeWhitelist(BUNDLED_WHITELIST, remote).filter((e) => e.network === n);
  const assets: WhitelistItem[] = merged.map((e) => ({
    ...e,
    logoUrl: BUNDLED_LOGOS.has(e.logo) ? `whitelist/${e.logo}` : cache?.logos?.[e.logo] ?? null,
  }));
  return { network: n, source: remote ? 'remote' : 'bundled', fetchedAt: cache?.fetchedAt ?? null, error: cache?.ok === false ? cache.error ?? null : null, assets };
}

/** Pool-based liquidity per asset (BTS), cached 10 minutes per network. */
const liquidityCache = new Map<NetworkId, { at: number; map: Map<string, AssetLiquidity> }>();
async function assetLiquidity(n: NetworkId): Promise<Map<string, AssetLiquidity>> {
  const c = liquidityCache.get(n);
  if (c && Date.now() - c.at < 10 * 60 * 1000) return c.map;
  const pools: PoolLite[] = [];
  let start: string | null = null;
  for (let guard = 0; guard < 30; guard++) {
    const page: PoolLite[] = await client(n).call<PoolLite[]>('database', 'list_liquidity_pools', [101, start, false]);
    pools.push(...(start ? page.filter((p) => p.id !== start) : page));
    if (page.length < 101) break;
    start = page[page.length - 1]!.id;
  }
  const ids = [...new Set(pools.flatMap((p) => [p.asset_a, p.asset_b]))];
  for (let i = 0; i < ids.length; i += 100) await resolveAssets(n, ids.slice(i, i + 100));
  const map = poolLiquidity(pools, (id) => assetCache.get(`${n}:${id}`)?.precision);
  liquidityCache.set(n, { at: Date.now(), map });
  return map;
}

/**
 * Search for the swap picker. Whitelisted matches come from the UI (it has the list); this returns
 * the other on-chain matches ranked by pool liquidity, with a lookalike hint, capped to `limit`.
 */
async function searchAssetsRanked(query: string, limit = 8): Promise<{ results: RankedAsset[]; more: number; hidden: number }> {
  const n = (await store.getMeta()).network;
  const q = query.trim().toUpperCase();
  if (!q) return { results: [], more: 0, hidden: 0 };
  const wl = (await getWhitelist()).assets;
  const verified = wl.map((e) => ({ id: e.id, symbol: e.symbol }));
  const wlIds = new Set(wl.map((e) => e.id));
  let cands: { id: string; symbol: string; precision: number; issuer: string }[] = [];
  if (/^1\.3\.\d+$/.test(q)) {
    const r = await client(n).call<any[]>('database', 'get_assets', [[q]]);
    cands = r.filter(Boolean);
  } else if (/^[A-Z0-9.]{1,16}$/.test(q)) {
    const prefixes = [...new Set(wl.map((e) => e.symbol.split('.')).filter((p) => p.length === 2).map((p) => p[0]!))];
    const queries = [q, ...(q.includes('.') ? [] : prefixes.map((p) => `${p}.${q}`))].slice(0, 8);
    const pages = await Promise.all(queries.map((s) => client(n).call<any[]>('database', 'list_assets', [s, 25]).then((r) => r.filter((a) => a.symbol.startsWith(s)), () => [])));
    const seen = new Set<string>();
    for (const a of pages.flat()) if (!seen.has(a.id)) { seen.add(a.id); cands.push(a); }
  }
  let liq = new Map<string, AssetLiquidity>();
  try { liq = await assetLiquidity(n); } catch { /* rank by name only */ }
  const ranked: RankedAsset[] = cands
    .filter((a) => !wlIds.has(a.id))
    .map((a) => ({ id: a.id, symbol: a.symbol, precision: a.precision, tvl_bts: Math.round(liq.get(a.id)?.tvl_bts ?? 0), pools: liq.get(a.id)?.pools ?? 0, lookalike: lookalikeOf(a.symbol, verified, a.id) }))
    .sort((a, b) => b.tvl_bts - a.tvl_bts || (a.symbol === q ? -1 : b.symbol === q ? 1 : 0) || a.symbol.length - b.symbol.length || a.symbol.localeCompare(b.symbol));
  // Hide assets with no pool liquidity unless the user typed their exact symbol / id: that is most of the noise.
  const visible = ranked.filter((a) => a.tvl_bts > 0 || a.symbol === q || a.id === q);
  const hidden = ranked.length - visible.length;
  return { results: visible.slice(0, limit), more: Math.max(0, visible.length - limit), hidden };
}

const CUSTOM_ASSETS_KEY = 'customAssets';
type CustomAsset = { id: string; symbol: string; precision: number };
async function getCustomAssets(): Promise<CustomAsset[]> {
  const n = (await store.getMeta()).network;
  const r = await chrome.storage.local.get(CUSTOM_ASSETS_KEY);
  const all = (r[CUSTOM_ASSETS_KEY] ?? {}) as Record<string, CustomAsset[]>;
  return Array.isArray(all[n]) ? all[n]! : [];
}
async function setCustomAsset(id: string, add: boolean): Promise<CustomAsset[]> {
  if (!/^1\.3\.\d+$/.test(id)) throw new Error('资产 ID 格式不正确');
  const n = (await store.getMeta()).network;
  const r = await chrome.storage.local.get(CUSTOM_ASSETS_KEY);
  const all = { ...((r[CUSTOM_ASSETS_KEY] ?? {}) as Record<string, CustomAsset[]>) };
  let list = (all[n] ?? []).filter((a) => a.id !== id);
  if (add) {
    // symbol and precision always come from the chain, never from the caller
    const a = (await resolveAssets(n, [id]))[id];
    if (!a) throw new Error('链上没有这个资产');
    list = [...list, { id, symbol: a.symbol, precision: a.precision }].slice(-50);
  }
  all[n] = list;
  await chrome.storage.local.set({ [CUSTOM_ASSETS_KEY]: all });
  return list;
}

/** Market mid price for a limit order: receive units per 1 sold unit. */
async function getMarketMid(sell: string, receive: string): Promise<MarketMid> {
  if (!/^1\.3\.\d+$/.test(sell) || !/^1\.3\.\d+$/.test(receive) || sell === receive) throw new Error('资产 ID 格式不正确');
  const n = (await store.getMeta()).network;
  // get_ticker(base, quote) quotes base per 1 quote: base = receive, quote = sell
  const [ticker, pools, assets] = await Promise.all([
    client(n).call<any>('database', 'get_ticker', [receive, sell]).catch(() => null),
    client(n).call<any[]>('database', 'get_liquidity_pools_by_both_assets', [sell, receive, 20]).catch(() => [] as any[]),
    resolveAssets(n, [sell, receive]),
  ]);
  let pool: number | null = null, depth = 0n;
  const ps = assets[sell]?.precision ?? 0, pr = assets[receive]?.precision ?? 0;
  for (const p of pools ?? []) {
    const bs = BigInt(p.asset_a === sell ? p.balance_a : p.balance_b), br = BigInt(p.asset_a === sell ? p.balance_b : p.balance_a);
    if (bs > 0n && br > 0n && bs > depth) { depth = bs; pool = (Number(br) / 10 ** pr) / (Number(bs) / 10 ** ps); }
  }
  return marketMid({ bid: ticker?.highest_bid, ask: ticker?.lowest_ask, last: ticker?.latest, pool });
}

/** One week of hourly candles for the limit-order chart. Price is receive per 1 sold. */
async function getMarketCandles(sell: string, receive: string): Promise<MarketCandle[]> {
  if (!/^1\.3\.\d+$/.test(sell) || !/^1\.3\.\d+$/.test(receive) || sell === receive) throw new Error('资产 ID 格式不正确');
  const n = (await store.getMeta()).network;
  const assets = await resolveAssets(n, [sell, receive]);
  const precision = { [sell]: assets[sell]?.precision ?? 0, [receive]: assets[receive]?.precision ?? 0 };
  const end = Date.now();
  const start = end - 7 * 86400_000;
  const toChain = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19);
  const rows = await client(n).call<MarketBucket[]>('history', 'get_market_history', [sell, receive, 3600, toChain(start), toChain(end)]).catch(() => [] as MarketBucket[]);
  const out: MarketCandle[] = [];
  for (const b of rows ?? []) {
    const c = bucketToPairCandle(b, sell, receive, precision);
    if (c && !out.some((x) => x.t === c.t)) out.push(c);
  }
  out.sort((a, b) => a.t - b.t);
  return out;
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

function vaultMaterial(data: VaultData, chainId: string, source: 'main' | 'owner'): VaultKeyMaterial[] {
  const out: VaultKeyMaterial[] = [];
  for (const a of data.accounts) {
    if (a.chainId !== chainId) continue;
    for (const k of a.keys) {
      if (source === 'main' ? k.role === 'owner' : k.role !== 'owner') continue;
      out.push({ accountId: a.id, role: k.role, privHex: k.priv, storedPub: k.pub, source });
    }
  }
  return out;
}

function heldPubSets(meta: Meta, n: NetworkId) {
  const mainPubs: string[] = [];
  const ownerPubs: string[] = [];
  const accountsWithOwnerKey: string[] = [];
  for (const a of meta.accounts) {
    if (a.network !== n || a.watchOnly) continue;
    if (a.hasOwnerKey) accountsWithOwnerKey.push(a.id);
    for (const p of a.pubs) {
      if (p.role === 'owner') { if (a.hasOwnerKey) ownerPubs.push(p.pub); }
      else mainPubs.push(p.pub);
    }
  }
  return { mainPubs, ownerPubs, accountsWithOwnerKey };
}

/** Coverage of the current on-chain authorities by pubs this wallet can derive. Does not select private keys. */
async function signingAssessment(n: NetworkId, meta: Meta, req: RequiredAuth) {
  await syncDerivedPubs(meta);
  const net = NETWORKS[n];
  const ids = [...new Set([...req.owner, ...req.active].filter((a) => a !== TEMP_ACCOUNT))];
  const objs = ids.length ? await client(n).getObjects(ids) : [];
  const chain = new Map<string, { active: ReturnType<typeof cloneAuthority>; owner: ReturnType<typeof cloneAuthority> } | null>();
  ids.forEach((id, i) => {
    const acc = objs[i];
    chain.set(id, acc?.active && acc?.owner ? { active: cloneAuthority(acc.active), owner: cloneAuthority(acc.owner) } : null);
  });
  const sets = heldPubSets(meta, n);
  return assessSigning({
    activeIds: req.active,
    ownerIds: req.owner,
    requiredPubs: req.keys,
    authorities: (req.authorities ?? []).map((a) => cloneAuthority(a)),
    chain,
    ...sets,
    ownerUnlocked: false,
    prefix: net.prefix,
  });
}

async function loadChainAuthTree(n: NetworkId, seeds: string[], cache?: SignRpcCache): Promise<ChainAuthTree> {
  if (cache?.authTree) return cache.authTree;
  const chain: ChainAuthTree = new Map();
  const queue = [...new Set(seeds.filter((id) => id && id !== TEMP_ACCOUNT))];
  while (queue.length && chain.size < MAX_AUTHORITY_ACCOUNTS) {
    const batch = queue.splice(0, Math.min(50, MAX_AUTHORITY_ACCOUNTS - chain.size)).filter((id) => !chain.has(id));
    if (!batch.length) continue;
    const objs = await client(n).getObjects(batch);
    batch.forEach((id, i) => {
      const acc = objs[i];
      const row = acc?.active && acc?.owner ? { active: cloneAuthority(acc.active), owner: cloneAuthority(acc.owner) } : null;
      chain.set(id, row);
      if (!row) return;
      for (const [mid] of [...row.active.account_auths, ...row.owner.account_auths]) {
        const next = String(mid);
        if (!chain.has(next) && !queue.includes(next)) queue.push(next);
      }
    });
  }
  if (cache) cache.authTree = chain;
  return chain;
}

function dappAccountRefs(meta: Meta, n: NetworkId, allowedIds: Set<string>): DappAccountRef[] {
  return meta.accounts.filter((a) => a.network === n && allowedIds.has(a.id)).map((a) => ({
    id: a.id, name: a.name, watchOnly: a.watchOnly, pubs: a.pubs, hasOwnerKey: a.hasOwnerKey,
  }));
}

function signerHeldPubs(signers: DappAccountRef[]) {
  const mainPubs: string[] = [];
  const ownerPubs: string[] = [];
  const accountsWithOwnerKey: string[] = [];
  for (const a of signers) {
    if (a.watchOnly) continue;
    if (a.hasOwnerKey) accountsWithOwnerKey.push(a.id);
    for (const p of a.pubs) {
      if (p.role === 'owner') { if (a.hasOwnerKey) ownerPubs.push(p.pub); }
      else mainPubs.push(p.pub);
    }
  }
  return { mainPubs, ownerPubs, accountsWithOwnerKey };
}

async function dappSigningAssessment(
  n: NetworkId, origin: string, meta: Meta, req: RequiredAuth, bytes: Uint8Array, dapp: DappSignJob, cache?: SignRpcCache,
) {
  await syncDerivedPubs(meta);
  const net = NETWORKS[n];
  const allowed = await permittedAccounts(origin, n);
  const permitted = dappAccountRefs(meta, n, new Set(allowed.map((a) => a.id)));
  const signers = resolveDappSigners(permitted, dapp.requestedSigners);
  const chain = await loadChainAuthTree(n, [...req.owner, ...req.active], cache);
  const existingPubs = recoverSignaturePubs(net.chainId, bytes, dapp.existingSignatures, net.prefix);
  const sets = signerHeldPubs(signers);
  const localIds = [
    ...meta.accounts.filter((a) => a.network === n).map((a) => a.id),
    ...permitted.map((a) => a.id),
    ...signers.map((s) => s.id),
  ];
  const ownerIds = dapp.activeOnly ? localOwnerRequirementIds(req.owner, localIds, chain) : req.owner;
  return assessDappSigning({
    activeIds: req.active,
    ownerIds,
    chain,
    prefix: net.prefix,
    existingPubs,
    signerAccountIds: signers.map((s) => s.id),
    signers,
    ownerUnlocked: false,
    ...sets,
  });
}

async function signBytes(
  n: NetworkId, bytes: Uint8Array, ownerPassword?: string, broadcast = true, dapp?: DappSignJob, origin?: string,
): Promise<{ signed: Transaction; txid: string; addedSignatures: string[]; weightSatisfied: boolean }> {
  const net = NETWORKS[n];
  const decoded = deserializeTransaction(bytes, net.prefix); // re-validate exactly what we sign
  assertSignable(decoded.operations);
  await assertTxGuards(n, decoded);
  const req = txAuthorities(decoded.operations);
  const meta = await store.getMeta();
  if (dapp && origin) {
    await syncDerivedPubs(meta);
    const allowed = await permittedAccounts(origin, n);
    const permitted = dappAccountRefs(meta, n, new Set(allowed.map((a) => a.id)));
    const signers = resolveDappSigners(permitted, dapp.requestedSigners);
    const chain = await loadChainAuthTree(n, [...req.owner, ...req.active]);
    const existingPubs = recoverSignaturePubs(net.chainId, bytes, dapp.existingSignatures, net.prefix);
    const hints = signerHeldPubs(signers);
    const signerIds = new Set(signers.map((s) => s.id));
    return withVault(async (data) => {
      const main = vaultMaterial(data, net.chainId, 'main').filter((k) => signerIds.has(k.accountId));
      const legacyOwner = vaultMaterial(data, net.chainId, 'owner').filter((k) => signerIds.has(k.accountId));
      const legacyPubs = resolveKeyMaterial(legacyOwner, net.prefix).map((k) => k.derivedPub);
      const localIds = [
        ...meta.accounts.filter((a) => a.network === n).map((a) => a.id),
        ...permitted.map((a) => a.id),
        ...signers.map((s) => s.id),
      ];
      const ownerIds = dapp.activeOnly ? localOwnerRequirementIds(req.owner, localIds, chain) : req.owner;
      const base = {
        activeIds: req.active,
        ownerIds,
        chain,
        prefix: net.prefix,
        existingPubs,
        signerAccountIds: [...signerIds],
        signers,
        accountsWithOwnerKey: hints.accountsWithOwnerKey,
      };
      let plan = assessDappSigning({
        ...base,
        keys: main,
        ownerPubs: [...hints.ownerPubs, ...legacyPubs],
        ownerUnlocked: false,
      });
      const privBytes: Uint8Array[] = [];
      try {
        if (dapp.activeOnly) {
          if (activeOnlyOwnerBlocked(req.owner, localIds, chain) || plan.needsOwner) throw new Error(ACTIVE_ONLY_ZH);
        } else if (plan.needsOwner) {
          if (!ownerPassword) throw new Error(OWNER_PASSWORD_MESSAGE);
          const rec = await store.getOwnerVault();
          const unlocked = rec ? vaultMaterial((await unlockOwnerRecord(ownerPassword, rec)).data, net.chainId, 'owner').filter((k) => signerIds.has(k.accountId)) : [];
          if (!rec) await verifyWalletPassword(ownerPassword);
          if (!unlocked.length && !legacyOwner.length) throw new Error('钱包中没有单独保护的 owner 私钥');
          plan = assessDappSigning({ ...base, keys: [...main, ...legacyOwner, ...unlocked], ownerUnlocked: true });
        }
        if (!plan.privs.length && dapp.existingSignatures.length && !plan.refuseSign) {
          const signed = { ...decoded, signatures: mergeSignatures(dapp.existingSignatures, []) };
          return { signed, txid: transactionId(bytes), addedSignatures: [], weightSatisfied: plan.weightSatisfied };
        }
        for (const k of dappPrivsToSign(plan, broadcast)) privBytes.push(hexToBytes(k.privHex));
        const added = signTransactionBytes(net.chainId, bytes, privBytes);
        const signatures = mergeSignatures(dapp.existingSignatures, added);
        const afterPubs = recoverSignaturePubs(net.chainId, bytes, signatures, net.prefix);
        const weightSatisfied = assessDappSigning({
          ...base, keys: [...main, ...legacyOwner], ownerUnlocked: true, existingPubs: afterPubs, mainPubs: hints.mainPubs, ownerPubs: hints.ownerPubs,
        }).weightSatisfied;
        if (broadcast && !weightSatisfied) throw new Error(PARTIAL_WEIGHT_ZH);
        return { signed: { ...decoded, signatures }, txid: transactionId(bytes), addedSignatures: signaturesAdded(dapp.existingSignatures, signatures), weightSatisfied };
      } finally {
        wipeAll(privBytes);
      }
    });
  }
  const ids = [...new Set([...req.owner, ...req.active].filter((a) => a !== TEMP_ACCOUNT))];
  const objs = ids.length ? await client(n).getObjects(ids) : [];
  const chain = new Map<string, { active: ReturnType<typeof cloneAuthority>; owner: ReturnType<typeof cloneAuthority> } | null>();
  ids.forEach((id, i) => {
    const acc = objs[i];
    chain.set(id, acc?.active && acc?.owner ? { active: cloneAuthority(acc.active), owner: cloneAuthority(acc.owner) } : null);
  });
  const hints = heldPubSets(meta, n);
  const base = {
    activeIds: req.active,
    ownerIds: req.owner,
    requiredPubs: req.keys,
    authorities: (req.authorities ?? []).map((a) => cloneAuthority(a)),
    chain,
    prefix: net.prefix,
    accountsWithOwnerKey: hints.accountsWithOwnerKey,
  };
  return withVault(async (data) => {
    const main = vaultMaterial(data, net.chainId, 'main');
    const legacyOwner = vaultMaterial(data, net.chainId, 'owner');
    const legacyPubs = resolveKeyMaterial(legacyOwner, net.prefix).map((k) => k.derivedPub);
    let plan = assessSigning({
      ...base,
      keys: main,
      ownerPubs: [...hints.ownerPubs, ...legacyPubs],
      ownerUnlocked: false,
    });
    const privBytes: Uint8Array[] = [];
    try {
      if (plan.needsOwner) {
        if (!ownerPassword) throw new Error(OWNER_PASSWORD_MESSAGE);
        const rec = await store.getOwnerVault();
        const unlocked = rec ? vaultMaterial((await unlockOwnerRecord(ownerPassword, rec)).data, net.chainId, 'owner') : [];
        if (!rec) await verifyWalletPassword(ownerPassword);
        if (!unlocked.length && !legacyOwner.length) throw new Error('钱包中没有单独保护的 owner 私钥');
        plan = assessSigning({ ...base, keys: [...main, ...legacyOwner, ...unlocked], ownerUnlocked: true });
      }
      for (const k of privsToSign(plan, broadcast)) privBytes.push(hexToBytes(k.privHex));
      const signatures = signTransactionBytes(net.chainId, bytes, privBytes);
      return { signed: { ...decoded, signatures }, txid: transactionId(bytes), addedSignatures: signatures, weightSatisfied: !plan.refuseBroadcast };
    } finally {
      wipeAll(privBytes);
    }
  });
}

async function signStored(p: Pending, ownerPassword?: string): Promise<{ signed: Transaction; txid: string; addedSignatures: string[]; weightSatisfied: boolean }> {
  const v = p.view;
  if (!p.bytes || !v.txHex || bytesToHex(p.bytes) !== v.txHex) throw new Error('internal: bytes mismatch');
  return signBytes(v.network, p.bytes, ownerPassword, !!v.broadcast, p.dappSign, v.origin);
}

async function resolveApproval(id: string, approved: boolean, accountIds?: string[], ownerPassword?: string, confirmName?: string) {
  const p = pending.get(id);
  if (!p) throw new Error('请求不存在或已过期。若钱包刚锁定或后台被回收,请在 dApp 中重新发起请求。');
  const lang = await dappLanguage();
  if (!approved) {
    const block = p.view.kind === 'message' ? p.view.message?.blockReason : undefined;
    finish(id, new Error(block ? dappText(lang, block) : dappText(lang, MSG.rejected)));
    return { rejected: true };
  }
  if (!(await isUnlocked())) throw new Error(p.view.kind === 'message' ? dappText(lang, MSG.unlock) : '请先解锁');
  if (p.view.kind === 'sign' && signApprovalConfirmBlocked(p.view)) {
    throw new Error(p.view.loadError || '交易详情尚未加载完成，请稍候');
  }
  if (p.view.kind === 'sign' && p.view.txError) throw new Error(p.view.txError);
  if (p.view.kind === 'sign') {
    if (!p.bytes || !p.view.txHex) throw new Error('internal: bytes mismatch');
    const decoded = deserializeTransaction(p.bytes, NETWORKS[p.view.network].prefix);
    const fresh = await viewForSign(p.view.network, p.view.origin, decoded, p.bytes, !!p.view.broadcast, p.dappSign);
    if (fresh.txError) throw new Error(fresh.txError);
    const desc = describeTransaction(decoded, {
      accounts: fresh.accounts ?? {},
      assets: fresh.assets ?? {},
      myAccounts: fresh.myAccounts ?? [],
      proposals: (fresh.proposals ?? {}) as Record<string, { operations: Operation[]; expiration_time?: string } | null>,
    });
    const high = transactionIsHighRisk({
      simHighRisk: fresh.simulation?.highRisk,
      simRisk: fresh.simulation?.risk,
      descRisk: desc.risk,
      ops: decoded.operations,
      requiresOwner: !!fresh.requiresOwner,
    });
    assertHighRiskConfirm({
      high,
      requiresOwner: !!fresh.requiresOwner,
      confirmName,
      expectedName: expectedSignerName({ ...fresh, simulation: fresh.simulation }),
      ownerPassword,
    });
  }
  if (p.view.kind === 'connect') {
    const meta = await store.getMeta();
    const valid = (accountIds ?? []).filter((a) => meta.accounts.some((m) => m.id === a && m.network === p.view.network));
    if (!valid.length) throw new Error('请选择至少一个账户');
    const perms = await store.getPermissions();
    const act = activeAccountId(meta, p.view.network);
    perms[p.view.origin] = { ...(perms[p.view.origin] ?? {}), [p.view.network]: act && valid.includes(act) ? [act, ...valid.filter((x) => x !== act)] : valid };
    await store.setPermissions(perms);
    const ordered = orderedPermitted(meta.accounts, valid, p.view.network, activeAccountId(meta, p.view.network));
    finish(id, { value: ordered });
    void pokeDapps();
    return { accounts: ordered };
  }
  if (p.view.kind === 'message') {
    const result = await signStoredMessage(p);
    finish(id, { value: result });
    return result;
  }
  if (p.view.kind === 'memo') {
    const result = await runMemoJob(p);
    finish(id, { value: result });
    return result;
  }
  const { signed, txid, addedSignatures, weightSatisfied } = await signStored(p, ownerPassword);
  let broadcasted = false;
  if (p.view.broadcast) {
    if (p.dappSign && !weightSatisfied) throw new Error(PARTIAL_WEIGHT_ZH);
    const accId = (p.view.signers?.[0]?.accountId) || (p.view.myAccounts?.[0]) || '';
    let brief = '交易';
    try {
      const d0 = deserializeTransaction(p.bytes!, NETWORKS[p.view.network].prefix);
      brief = compactOpLine(d0.operations[0]!, { accounts: p.view.accounts ?? {}, assets: p.view.assets ?? {}, myAccounts: p.view.myAccounts ?? [] }, accId);
    } catch { /* keep */ }
    await broadcastAndTrack(p.view.network, accId, brief, signed, txid);
    broadcasted = true;
  }
  const result = p.dappSign?.mode === 'transaction'
    ? transactionSignResult({ signed, txid, addedSignatures, weightSatisfied, broadcasted })
    : legacySignResult(txid, broadcasted, signed);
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
  const to = await loadRecipientAccount(n, req.to);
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
    authNote: view.authNote,
  };
}

async function executeTransfer(req: Extract<UiRequest, { type: 'executeTransfer' }>): Promise<{ txid: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const built = await buildInternalTransfer(req);
  const { n, from, to, asset, bytes } = built;
  const decoded = deserializeTransaction(bytes, NETWORKS[n].prefix);
  const auth = txAuthorities(decoded.operations);
  const assessed = await signingAssessment(n, built.meta, auth);
  if (assessed.refuseBroadcast && !assessed.needsOwner) throw biError(assessed.noteZh || assessed.refuseBroadcast, assessed.noteEn || assessed.refuseBroadcast);
  const needOwner = assessed.needsOwner;
  const preview = await previewTransfer({ type: 'previewTransfer', from: req.from, to: req.to, assetId: req.assetId, amount: req.amount, memo: req.memo });
  if (preview.txError) throw new Error(preview.txError);
  const high = transactionIsHighRisk({
    simHighRisk: preview.simulation.highRisk,
    simRisk: preview.simulation.risk,
    requiresOwner: preview.requiresOwner || needOwner,
    ops: decoded.operations,
  });
  assertHighRiskConfirm({
    high,
    requiresOwner: needOwner,
    confirmName: req.confirmName,
    expectedName: preview.confirmName || from.name,
    ownerPassword: req.ownerPassword,
  });
  const { signed, txid } = await signBytes(n, bytes, req.ownerPassword);
  let brief = '转账';
  try {
    brief = compactOpLine(decoded.operations[0]!, { accounts: { [from.id]: from.name, [to.id]: to.name }, assets: { [req.assetId]: { symbol: asset.symbol, precision: asset.precision } }, myAccounts: [from.id] }, from.id);
  } catch { /* keep */ }
  await broadcastAndTrack(n, from.id, brief, signed, txid);
  try { await store.rememberRecipient({ name: String(to.name), id: String(to.id), lastUsed: Date.now() }); } catch { /* ignore */ }
  return { txid };
}





const accountFiatCache = new Map<string, { amount: number | null; currency: string; at: number }>();

function fiatCurrencyOr(override: string | undefined, fallback: Currency): Currency {
  return override === 'none' || override === 'BTS' || override === 'USD' || override === 'CNY' || override === 'EUR' ? override : fallback;
}

async function getAccountFiatTotals(accountIds: string[], currencyOverride?: string): Promise<{ totals: Record<string, { amount: number | null; currency: string }> }> {
  const meta = await store.getMeta();
  const n = meta.network;
  const currency: Currency = fiatCurrencyOr(currencyOverride, (await ensureSettings()).preferences.currency);
  const totals: Record<string, { amount: number | null; currency: string }> = {};
  const jobs = accountIds.filter((id, i, a) => a.indexOf(id) === i).map(async (id) => {
    const key = `${n}:${currency}:${id}`;
    const hit = accountFiatCache.get(key);
    if (hit && Date.now() - hit.at < PRICE_CACHE_MS && hit.currency === currency) {
      totals[id] = { amount: hit.amount, currency };
      return;
    }
    if (currency === 'none') {
      totals[id] = { amount: null, currency };
      return;
    }
    try {
      const bals = await getBalances(id);
      const priced = await getPrices(bals.map((b) => b.asset_id));
      const amount = totalDisplayValue(bals, priced.assets, currency);
      accountFiatCache.set(key, { amount, currency, at: Date.now() });
      totals[id] = { amount, currency };
    } catch {
      totals[id] = { amount: null, currency };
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
  if (isWalletHolderOps(ops)) assertWalletHolderOps(ops, acct.id);
  else assertWalletDefiOps(ops, acct.id, NETWORKS[n].prefix);
  await assertWitnessOnChain(client(n), acct.id, ops);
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
  await checkProposalOps(n, acct, ops);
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
    authNote: view.authNote,
    fee: fee.amount,
    feeAsset: fee.asset_id,
    feeSymbol: feeMeta?.symbol ?? NETWORKS[n].coreSymbol,
    feePrecision: feeMeta?.precision ?? 5,
    accounts: view.accounts,
    assets: view.assets,
  };
}

async function executeWalletOps(req: Extract<UiRequest, { type: 'executeWalletOps' }>): Promise<{ txid: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const built = await buildInternalWalletOps(req.accountId, req.operations);
  const { n, acct, bytes, ops: builtOps } = built;
  await checkProposalOps(n, acct, builtOps);
  const decoded = deserializeTransaction(bytes, NETWORKS[n].prefix);
  const auth = txAuthorities(decoded.operations);
  const assessed = await signingAssessment(n, built.meta, auth);
  if (assessed.refuseBroadcast && !assessed.needsOwner) throw biError(assessed.noteZh || assessed.refuseBroadcast, assessed.noteEn || assessed.refuseBroadcast);
  const preview = await previewWalletOps({ type: 'previewWalletOps', accountId: req.accountId, operations: req.operations });
  if (preview.txError) throw new Error(preview.txError);
  const high = transactionIsHighRisk({
    simHighRisk: preview.simulation.highRisk,
    simRisk: preview.simulation.risk,
    requiresOwner: preview.requiresOwner || assessed.needsOwner,
    ops: decoded.operations,
  });
  assertHighRiskConfirm({
    high,
    requiresOwner: assessed.needsOwner,
    confirmName: req.confirmName,
    expectedName: preview.confirmName || acct.name,
    ownerPassword: req.ownerPassword,
  });
  const { signed, txid } = await signBytes(n, bytes, req.ownerPassword);
  let brief = '去中心化金融';
  try {
    brief = decoded.operations.map((o) => compactOpLine(o, { accounts: { [acct.id]: acct.name }, assets: {}, myAccounts: [acct.id] }, acct.id)).join('; ');
  } catch { /* keep */ }
  await broadcastAndTrack(n, acct.id, brief, signed, txid);
  return { txid };
}

function aggregatorCheckOf(req: { accountId: string; assetIn: string; assetOut: string; serviceFeeAmount: string; serviceFeeAsset: string; serviceFeeTo?: string }): AggregatorCheck {
  return {
    accountId: req.accountId,
    assetIn: req.assetIn,
    assetOut: req.assetOut,
    serviceFeeAmount: req.serviceFeeAmount,
    serviceFeeAsset: req.serviceFeeAsset,
    ...(req.serviceFeeTo ? { serviceFeeTo: req.serviceFeeTo } : {}),
  };
}

async function aggregatorAssets() {
  const meta = await store.getMeta();
  if (meta.network !== 'mainnet') throw new Error('聚合闪兑仅支持主网');
  return fetchAggregatorAssets();
}

async function aggregatorQuote(req: Extract<UiRequest, { type: 'aggregatorQuote' }>) {
  const meta = await store.getMeta();
  if (meta.network !== 'mainnet') throw new Error('聚合闪兑仅支持主网');
  return fetchAggregatorQuote(req.params);
}

async function aggregatorBuildTx(req: Extract<UiRequest, { type: 'aggregatorBuildTx' }>) {
  const meta = await store.getMeta();
  if (meta.network !== 'mainnet') throw new Error('聚合闪兑仅支持主网');
  return fetchAggregatorBuild(req.params);
}

async function buildInternalAggregatorOps(req: { accountId: string; operations: unknown[]; assetIn: string; assetOut: string; serviceFeeAmount: string; serviceFeeAsset: string; serviceFeeTo?: string }) {
  const meta = await store.getMeta();
  const n = meta.network;
  if (n !== 'mainnet') throw new Error('聚合闪兑仅支持主网');
  const acct = meta.accounts.find((a) => a.id === req.accountId && a.network === n);
  if (!acct || acct.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  const checked = assertAggregatorOperations(req.operations, aggregatorCheckOf(req));
  const ops = normalizeOperations(checked as any);
  const { tx, bytes } = await buildTransaction(n, ops);
  return { meta, n, acct, ops: tx.operations, tx, bytes };
}

async function previewAggregatorSwap(req: Extract<UiRequest, { type: 'previewAggregatorSwap' }>): Promise<WalletOpsPreview> {
  const { n, acct, ops, tx, bytes } = await buildInternalAggregatorOps(req);
  const hopExpected = aggregatorHopExpectedReceives(ops, { legs: req.legs, routes: req.quote?.routes });
  const view = await viewForSign(n, 'internal:wallet', tx, bytes, true, undefined, hopExpected);
  const simulation = view.simulation!;
  const fee = sumOpFees(ops);
  const feeMeta = (view.assets ?? {})[fee.asset_id] ?? (await resolveAssets(n, [fee.asset_id]))[fee.asset_id];
  return {
    simulation,
    requiresOwner: !!view.requiresOwner,
    ownerAccounts: view.ownerAccounts,
    confirmName: simulation.confirmName || (view.requiresOwner ? acct.name : ''),
    txError: view.txError,
    authNote: view.authNote,
    fee: fee.amount,
    feeAsset: fee.asset_id,
    feeSymbol: feeMeta?.symbol ?? NETWORKS[n].coreSymbol,
    feePrecision: feeMeta?.precision ?? 5,
    accounts: view.accounts,
    assets: view.assets,
  };
}

async function executeAggregatorSwap(req: Extract<UiRequest, { type: 'executeAggregatorSwap' }>): Promise<{ txid: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const built = await buildInternalAggregatorOps(req);
  const { n, acct, bytes } = built;
  const decoded = deserializeTransaction(bytes, NETWORKS[n].prefix);
  const auth = txAuthorities(decoded.operations);
  const assessed = await signingAssessment(n, built.meta, auth);
  if (assessed.refuseBroadcast && !assessed.needsOwner) throw biError(assessed.noteZh || assessed.refuseBroadcast, assessed.noteEn || assessed.refuseBroadcast);
  const preview = await previewAggregatorSwap({ type: 'previewAggregatorSwap', accountId: req.accountId, operations: req.operations, assetIn: req.assetIn, assetOut: req.assetOut, serviceFeeAmount: req.serviceFeeAmount, serviceFeeAsset: req.serviceFeeAsset, ...(req.serviceFeeTo ? { serviceFeeTo: req.serviceFeeTo } : {}) });
  if (preview.txError) throw new Error(preview.txError);
  const high = transactionIsHighRisk({
    simHighRisk: preview.simulation.highRisk,
    simRisk: preview.simulation.risk,
    requiresOwner: preview.requiresOwner || assessed.needsOwner,
    ops: decoded.operations,
  });
  assertHighRiskConfirm({
    high,
    requiresOwner: assessed.needsOwner,
    confirmName: req.confirmName,
    expectedName: preview.confirmName || acct.name,
    ownerPassword: req.ownerPassword,
  });
  const { signed, txid } = await signBytes(n, bytes, req.ownerPassword);
  let brief = '兑换';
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
  poolQuotes: { poolId: string; receiveAsset: string; expected: bigint; opIndex?: number }[] = [],
  assetNote?: { absentAssets?: string[]; failed?: boolean },
  hopExpected: HopExpectedReceive[] = [],
  preloadedBalances?: { balances: Record<string, bigint>; loaded: boolean; failed: boolean },
) {
  const meta = await store.getMeta();
  const perspective = signers[0]?.accountId ?? myAccounts[0] ?? '';
  const accountName = (perspective && accounts[perspective])
    || meta.accounts.find((a) => a.id === perspective)?.name
    || perspective;
  const balances: Record<string, bigint> = { ...(preloadedBalances?.balances ?? {}) };
  let balancesLoaded = !!preloadedBalances?.loaded;
  let queryFailed = !!assetNote?.failed || !!preloadedBalances?.failed;
  if (!preloadedBalances && perspective) {
    try {
      const bals = await client(n).getAccountBalances(perspective);
      for (const b of bals) balances[b.asset_id] = BigInt(String(b.amount));
      balancesLoaded = true;
    } catch { queryFailed = true; }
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
    } catch { queryFailed = true; }
  }
  const proposalOps: Record<string, Operation[]> = {};
  for (const [pid, pr] of Object.entries(proposals)) if (pr) proposalOps[pid] = pr.operations;
  const authorities: PreviewCtx['authorities'] = {};
  const subjectIds = accountUpdateIds(ops, proposalOps).filter((id) => /^1\.2\.\d+$/.test(id));
  if (subjectIds.length) {
    try {
      const objs = await client(n).getObjects(subjectIds);
      objs.forEach((o, i) => {
        const id = subjectIds[i]!;
        if (!o?.owner && !o?.active && !o?.options) return;
        authorities[id] = {
          owner: o.owner ? cloneAuthority(o.owner) : undefined,
          active: o.active ? cloneAuthority(o.active) : undefined,
          memoKey: o.options?.memo_key != null ? String(o.options.memo_key) : undefined,
          votingAccount: o.options?.voting_account != null ? String(o.options.voting_account) : undefined,
          ownerSpecial: o.owner_special_authority,
          activeSpecial: o.active_special_authority,
        };
      });
    } catch { queryFailed = true; }
  }
  const walletPubs = meta.accounts
    .filter((a) => a.network === n && !a.watchOnly)
    .flatMap((a) => a.pubs.filter((p) => p.role !== 'owner' || a.hasOwnerKey).map((p) => p.pub));
  const ctx: PreviewCtx = {
    accountId: perspective,
    accountName,
    myAccountIds: myAccounts,
    accountNames: accounts,
    assets,
    balances,
    balancesLoaded,
    queryFailed,
    assetState,
    proposalOps,
    authorities,
    walletPubs,
    poolQuotes,
    hopExpected,
    absentAssets: assetNote?.failed ? [] : (assetNote?.absentAssets ?? []),
  };
  const sim = simulateOperations(ops, ctx satisfies SimulateCtx);
  const view = simulationToView(sim);
  try {
    view.preview = buildTxPreview(ops, ctx);
  } catch {
    view.preview = unavailablePreview();
  }
  return view;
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
  if (status === 'completed' || status === 'failed') void finishPendingRekeys();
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
    await finishPendingRekeys();
    if (!(await store.getPendingRekeys()).length) await chrome.alarms.clear(PENDING_ALARM);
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
  await finishPendingRekeys();
}

interface PriceMap {
  bts: { CNY: number | null; USD: number | null; EUR: number | null };
  assets: Record<string, { bts: number | null; CNY: number | null; USD: number | null; EUR: number | null }>;
  asOf: number;
}
let priceCache: PriceCacheState = emptyPriceCache();
let priceCacheLoaded = false;
let smokePriceOverride: PriceMap | null = null;

async function loadPriceCache(network: string): Promise<void> {
  if (priceCacheLoaded && priceCache.network === network) return;
  priceCacheLoaded = true;
  try {
    const raw = await chrome.storage.session.get(PRICE_SESSION_KEY);
    const restored = normalizePriceCache(raw[PRICE_SESSION_KEY], network);
    if (restored) priceCache = restored;
    else if (priceCache.network !== network) priceCache = emptyPriceCache(network);
  } catch {
    if (priceCache.network !== network) priceCache = emptyPriceCache(network);
  }
}

async function savePriceCache(): Promise<void> {
  try { await chrome.storage.session.set({ [PRICE_SESSION_KEY]: priceCache }); } catch { /* session cache is best-effort */ }
}

async function tickerBtsPerQuote(n: NetworkId, base: string, quote: string, invert: boolean): Promise<{ ok: true; mid: number | null } | { ok: false }> {
  try {
    const mid = tickerMid(await client(n).getTicker(base, quote));
    return { ok: true, mid: invert ? invertPrice(mid) : mid };
  } catch {
    return { ok: false };
  }
}

async function btsPerAsset(n: NetworkId, id: string, symbol: string): Promise<{ bts: number | null; failed: boolean }> {
  if (id === '1.3.0' || symbol === 'BTS') return { bts: 1, failed: false };
  const tries: [string, string, boolean][] = [
    ['BTS', symbol, false],
    [symbol, 'BTS', true],
    ['BTS', id, false],
    [id, 'BTS', true],
  ];
  let sawSuccess = false;
  for (const [b, q, inv] of tries) {
    const r = await tickerBtsPerQuote(n, b, q, inv);
    if (!r.ok) continue;
    sawSuccess = true;
    if (r.mid) return { bts: r.mid, failed: false };
  }
  return { bts: null, failed: !sawSuccess };
}

async function refreshBtsFiat(n: NetworkId) {
  const cny: Array<number | null> = [];
  for (const sym of FIAT_SYMBOLS.CNY) {
    const a = await tickerBtsPerQuote(n, sym, 'BTS', false);
    const b = a.ok && a.mid ? a : await tickerBtsPerQuote(n, 'BTS', sym, true);
    const p = b.ok ? b.mid : null;
    if (p) { cny.push(p); break; }
  }
  const usd = await fetchBtsUsdPrice((method, ...params) => client(n).call('database', method, params)).catch(() => null);
  const eur: Array<number | null> = [];
  for (const sym of FIAT_SYMBOLS.EUR) {
    const a = await tickerBtsPerQuote(n, sym, 'BTS', false);
    const b = a.ok && a.mid ? a : await tickerBtsPerQuote(n, 'BTS', sym, true);
    const p = b.ok ? b.mid : null;
    if (p) { eur.push(p); break; }
  }
  priceCache.network = n;
  priceCache.btsCny = pickBtsFiat(cny);
  priceCache.btsUsd = usd;
  priceCache.btsEur = pickBtsFiat(eur);
  rememberAssetPrice(priceCache, '1.3.0', 1, Date.now());
  priceCache.at = Date.now();
}

async function getPrices(assetIds: string[]): Promise<PriceMap> {
  if (smokePriceOverride) return smokePriceOverride;
  const meta = await store.getMeta();
  const n = meta.network;
  await loadPriceCache(n);
  if (!priceCacheFresh(priceCache, n, Date.now())) await refreshBtsFiat(n);
  const assets = await resolveAssets(n, assetIds.filter((id) => /^1\.3\.\d+$/.test(id)));
  const now = Date.now();
  const looked = await Promise.all(assetIds.map(async (id) => {
    if (id === '1.3.0') return { id, bts: 1 as number | null };
    const cached = cachedAssetBts(priceCache, n, id, now);
    if (cached !== undefined) return { id, bts: cached };
    const found = await btsPerAsset(n, id, assets[id]?.symbol ?? id);
    if (!found.failed) rememberAssetPrice(priceCache, id, found.bts, Date.now());
    return { id, bts: found.bts };
  }));
  await savePriceCache();
  const out: PriceMap['assets'] = {};
  for (const row of looked) {
    const cny = row.bts != null && priceCache.btsCny ? row.bts * priceCache.btsCny : null;
    const usd = row.bts != null && priceCache.btsUsd ? row.bts * priceCache.btsUsd : null;
    const eurPx = row.bts != null && priceCache.btsEur ? row.bts * priceCache.btsEur : null;
    out[row.id] = { bts: row.bts, CNY: cny, USD: usd, EUR: eurPx };
  }
  return { bts: { CNY: priceCache.btsCny, USD: priceCache.btsUsd, EUR: priceCache.btsEur }, assets: out, asOf: priceCache.at };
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
      const acc = await loadRecipientAccount(n, req.to);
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
    feePrecision: (await resolveAssets(n, [feeAsset]))[feeAsset]?.precision ?? (feeAsset === '1.3.0' ? 5 : 0),
  };
}

/** Fee schedule lookup for a pool-creation transaction. Does not broadcast. */
async function estimatePoolCreateFee(accountId: string, operations: unknown[]) {
  const meta = await store.getMeta();
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
  if (!acct) throw new Error('账户不存在');
  const ops = normalizeOperations(operations);
  assertWalletDefiOps(ops, acct.id, NETWORKS[n].prefix);
  const fees = await client(n).getRequiredFees(ops, '1.3.0');
  const lines = ops.map((op, i) => {
    const top = Array.isArray(fees[i]) ? fees[i][0] : fees[i];
    return { name: opName(op), amount: String(top?.amount ?? 0), assetId: String(top?.asset_id ?? '1.3.0') };
  });
  const ids = new Set(lines.map((l) => l.assetId));
  const total = lines.reduce((sum, line) => line.assetId === '1.3.0' ? sum + BigInt(line.amount) : sum, 0n);
  return {
    total: total.toString(),
    assetId: '1.3.0',
    symbol: NETWORKS[n].coreSymbol,
    precision: 5,
    lines,
    mixed: ids.size > 1 || (ids.size === 1 && !ids.has('1.3.0')),
  };
}

/** Network fee of one liquidity_pool_exchange (flat fee schedule entry), in BTS satoshis. */
async function estimateSwapFee(account: string): Promise<{ amount: string; asset_id: string; symbol: string; precision: number }> {
  const fee = await estimateSwapRouteFee(account, 1);
  return { amount: fee.amount, asset_id: fee.asset_id, symbol: fee.symbol, precision: fee.precision };
}

const swapFeeCache = new Map<string, { at: number; amount: bigint }>();
function feeSatoshis(entry: any): bigint {
  const top = Array.isArray(entry) ? entry[0] : entry;
  return BigInt(String(top?.amount ?? 0));
}

/** Sum of `hops` liquidity_pool_exchange fees (1 or 2). Cached per network for a minute. */
async function estimateSwapRouteFee(account: string, hops: number): Promise<SwapRouteFee> {
  if (hops !== 1 && hops !== 2) throw new Error('兑换跳数无效');
  const meta = await store.getMeta();
  const n = meta.network;
  const key = `${n}:${hops}`;
  const hit = swapFeeCache.get(key);
  let total: bigint;
  if (hit && Date.now() - hit.at < 60_000) total = hit.amount;
  else {
    const id = /^1\.2\.\d+$/.test(account) ? account : '1.2.0';
    const one = [EXCHANGE_OP, { fee: { amount: 0, asset_id: '1.3.0' }, account: id, pool: '1.19.0', amount_to_sell: { amount: 1, asset_id: '1.3.0' }, min_to_receive: { amount: 1, asset_id: '1.3.1' }, extensions: [] }];
    const fees = await client(n).getRequiredFees(Array.from({ length: hops }, () => one), '1.3.0');
    total = 0n;
    for (const fee of fees ?? []) total += feeSatoshis(fee);
    swapFeeCache.set(key, { at: Date.now(), amount: total });
  }
  return { amount: total.toString(), asset_id: '1.3.0', symbol: NETWORKS[n].coreSymbol, precision: 5, hops };
}

const ROUTE_POOL_TTL_MS = 45_000;
interface RouteUniverse { at: number; pools: PoolObject[]; assets: Record<string, SwapAsset>; truncated: boolean }
const routeUniverseCache = new Map<NetworkId, RouteUniverse>();

function bundledSafeIds(n: NetworkId): Set<string> {
  const ids = new Set<string>(['1.3.0']);
  for (const e of BUNDLED_WHITELIST) if (e.network === n) ids.add(e.id);
  return ids;
}

/** Every funded pool on the network, plus the asset options needed to quote. Cached ~45 s. */
async function loadRouteUniverse(n: NetworkId, force = false): Promise<RouteUniverse> {
  const hit = routeUniverseCache.get(n);
  if (!force && hit && Date.now() - hit.at < ROUTE_POOL_TTL_MS) return hit;
  const raw: any[] = [];
  let start: string | null = null;
  let truncated = false;
  for (let guard = 0; guard < 30; guard++) {
    const page: any[] = await client(n).call<any[]>('database', 'list_liquidity_pools', [101, start, false]);
    raw.push(...(start ? page.filter((p) => p?.id !== start) : page));
    if (page.length < 101) break;
    start = page[page.length - 1]?.id ?? null;
    if (!start) break;
    if (guard === 29) truncated = true;
  }
  const pools = raw.filter((p) => p && BigInt(p.balance_a) > 0n && BigInt(p.balance_b) > 0n).map(poolView);
  const ids = [...new Set(pools.flatMap((p) => [p.asset_a, p.asset_b]))];
  const assets: Record<string, SwapAsset> = {};
  for (let i = 0; i < ids.length; i += 100) Object.assign(assets, await swapAssets(n, ids.slice(i, i + 100)));
  const entry: RouteUniverse = { at: Date.now(), pools, assets, truncated };
  routeUniverseCache.set(n, entry);
  return entry;
}

function hopView(h: RouteHop): SwapHopView {
  const p = h.pool;
  return {
    poolId: p.id, sellAsset: h.sellAsset, receiveAsset: h.receiveAsset,
    amountToSell: h.amountToSell.toString(), expected: h.expected.toString(), minReceive: h.minReceive.toString(),
    poolTakerFee: h.quote.poolTakerFee.toString(), makerMarketFee: h.quote.makerMarketFee.toString(), takerMarketFee: h.quote.takerMarketFee.toString(),
    takerFeePercent: p.taker_fee_percent, withdrawalFeePercent: p.withdrawal_fee_percent,
    assetA: p.asset_a, assetB: p.asset_b, balanceA: String(p.balance_a), balanceB: String(p.balance_b), shareAsset: p.share_asset,
  };
}

function routeView(r: SwapRoute): SwapRouteView {
  return {
    id: r.id, poolIds: r.hops.map((h) => h.pool.id), hops: r.hops.map(hopView),
    fromAsset: r.fromAsset, toAsset: r.toAsset, ...(r.intermediate ? { intermediate: r.intermediate } : {}),
    unverified: r.unverified, amountIn: r.amountIn.toString(), expectedOut: r.expectedOut.toString(), minOut: r.minOut.toString(),
    priceImpactBps: r.priceImpactBps, hop1ToleranceBps: r.hop1ToleranceBps, remainingSlippageBps: r.remainingSlippageBps,
    intermediateDust: r.intermediateDust.toString(),
  };
}

async function swapRoutes(req: Extract<UiRequest, { type: 'swapRoutes' }>): Promise<SwapRoutesView> {
  const n = (await store.getMeta()).network;
  if (!/^1\.3\.\d+$/.test(req.from)) throw new Error('资产 id 格式不正确');
  const to = req.to ? req.to : null;
  if (to && !/^1\.3\.\d+$/.test(to)) throw new Error('资产 id 格式不正确');
  const universe = await loadRouteUniverse(n);
  const safe = bundledSafeIds(n);
  const reachable = reachableAssets(universe.pools, req.from, universe.assets);
  let amount: bigint | null = null;
  if (req.amount != null && req.amount !== '') {
    if (!/^\d{1,19}$/.test(req.amount)) throw new Error('数量格式不正确');
    amount = BigInt(req.amount);
    if (amount <= 0n) throw new Error('卖出数量必须大于 0');
  }
  const slip = req.slippageBps == null ? 50 : req.slippageBps;
  if (!Number.isInteger(slip) || slip < 0 || slip > 5000) throw new Error('滑点范围 0%–50%');
  let routes: SwapRoute[] = [];
  let error: string | undefined;
  if (to && amount && to !== req.from) {
    const found = findRoutes(universe.pools, req.from, to, amount, slip, universe.assets, safe);
    routes = found.routes;
    error = found.error;
  }
  const indicative = to && to !== req.from ? indicativeRate(universe.pools, req.from, to, universe.assets, safe) : null;
  const ids = new Set<string>([req.from, ...(to ? [to] : [])]);
  for (const r of routes) for (const h of r.hops) { ids.add(h.sellAsset); ids.add(h.receiveAsset); ids.add(h.pool.share_asset); }
  const missing = [...ids].filter((id) => !universe.assets[id]);
  if (missing.length) Object.assign(universe.assets, await swapAssets(n, missing));
  const assets: Record<string, SwapAsset> = {};
  for (const id of ids) if (universe.assets[id]) assets[id] = universe.assets[id]!;
  return {
    from: req.from, to, amount: amount?.toString() ?? null, slippageBps: to && amount ? slip : null,
    reachable, assets, routes: routes.map(routeView), indicative, truncated: universe.truncated,
    ...(error ? { error } : {}),
  };
}

type RouteOrder = Extract<UiRequest, { type: 'executeSwapRoute' } | { type: 'previewSwapRoute' }>;

function parseRouteOrder(req: RouteOrder): { amount: bigint; userMin: bigint } {
  if (!/^1\.3\.\d+$/.test(req.fromAsset) || !/^1\.3\.\d+$/.test(req.toAsset) || req.fromAsset === req.toAsset) throw new Error('兑换路径无效');
  if (!/^\d{1,19}$/.test(req.amount) || !/^\d{1,19}$/.test(req.minToReceive)) throw new Error('数量格式不正确');
  const amount = BigInt(req.amount), userMin = BigInt(req.minToReceive);
  if (amount <= 0n || userMin <= 0n) throw new Error('数量必须大于 0');
  if (!Number.isInteger(req.slippageBps) || req.slippageBps < 0 || req.slippageBps > 5000) throw new Error('滑点范围 0%–50%');
  if (!Array.isArray(req.pools) || req.pools.length < 1 || req.pools.length > 2 || req.pools.some((id) => !/^1\.19\.\d+$/.test(id))) throw new Error('兑换路径无效');
  if (new Set(req.pools).size !== req.pools.length) throw new Error('兑换路径的流动池重复');
  return { amount, userMin };
}

/** Re-read the chosen pools and re-quote. The final on-chain minimum is never below the one the user confirmed. */
async function requoteChosen(n: NetworkId, req: RouteOrder): Promise<{ route: SwapRoute; assets: Record<string, SwapAsset>; onChainMin: bigint }> {
  const { amount, userMin } = parseRouteOrder(req);
  const raw = await client(n).call<any[]>('database', 'get_liquidity_pools', [req.pools, false, false]);
  const byId = new Map(raw.filter(Boolean).map((p) => [String(p.id), poolView(p)]));
  const pools = req.pools.map((id) => byId.get(id));
  if (pools.some((p) => !p)) throw new Error('流动池不存在');
  const list = pools as PoolObject[];
  const assets = await swapAssets(n, [...new Set(list.flatMap((p) => [p.asset_a, p.asset_b]))]);
  const safe = bundledSafeIds(n);
  const route = quoteRoute(list, req.fromAsset, req.toAsset, amount, req.slippageBps, assets, safe);
  if (route.unverified && req.type === 'executeSwapRoute') {
    if (!req.allowUnverified) throw new Error('未验证中间资产需要确认');
    const universe = await loadRouteUniverse(n, true);
    const offered = findRoutes(universe.pools, req.fromAsset, req.toAsset, amount, req.slippageBps, universe.assets, safe);
    if (offered.routes.some((r) => !r.unverified)) throw new Error('存在不经过未验证资产的路径,请重新选择');
  }
  if (route.expectedOut < userMin) throw new Error(`价格已变动:当前只能得到 ${route.expectedOut},低于最低接收 ${userMin},请刷新报价`);
  const onChainMin = route.minOut > userMin ? route.minOut : userMin;
  const legs = route.hops.map((h, i) => ({
    poolId: h.pool.id, sellAsset: h.sellAsset, receiveAsset: h.receiveAsset, amountToSell: h.amountToSell,
    minReceive: i === route.hops.length - 1 ? onChainMin : h.minReceive,
  }));
  const problem = routeChainError(legs, req.fromAsset, req.toAsset, userMin);
  if (problem) throw new Error(problem);
  return { route, assets, onChainMin };
}

function routeOperations(accountId: string, route: SwapRoute, onChainMin: bigint): Operation[] {
  return normalizeOperations(route.hops.map((h, i) => ['liquidity_pool_exchange', {
    fee: { amount: 0, asset_id: '1.3.0' }, account: accountId, pool: h.pool.id,
    amount_to_sell: { amount: h.amountToSell.toString(), asset_id: h.sellAsset },
    min_to_receive: { amount: (i === route.hops.length - 1 ? onChainMin : h.minReceive).toString(), asset_id: h.receiveAsset },
    extensions: [],
  }]));
}

async function previewSwapRoute(req: Extract<UiRequest, { type: 'previewSwapRoute' }>) {
  const meta = await store.getMeta();
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === req.account && a.network === n);
  if (!acct) throw new Error('账户不存在');
  const { route, assets, onChainMin } = await requoteChosen(n, req);
  const ops = routeOperations(acct.id, route, onChainMin);
  const { tx } = await buildTransaction(n, ops);
  const assetMap: Record<string, { symbol: string; precision: number }> = {};
  for (const [id, a] of Object.entries(assets)) assetMap[id] = { symbol: a.symbol, precision: a.precision };
  const resolved = await resolveAssets(n, ['1.3.0', ...route.hops.flatMap((h) => [h.sellAsset, h.receiveAsset])]);
  for (const [id, a] of Object.entries(resolved)) assetMap[id] = { symbol: a.symbol, precision: a.precision };
  const poolQuotes = route.hops.map((h, i) => ({ poolId: h.pool.id, receiveAsset: h.receiveAsset, expected: h.expected, opIndex: i }));
  return buildSimulation(n, tx.operations, { [acct.id]: acct.name }, assetMap, [acct.id], [{ accountId: acct.id }], {}, poolQuotes);
}

async function executeSwapRoute(req: Extract<UiRequest, { type: 'executeSwapRoute' }>): Promise<{ txid: string }> {
  const meta = await store.getMeta();
  const n = meta.network;
  if (req.account !== activeAccountId(meta, n)) throw new Error('账户不是当前账户');
  const acct = meta.accounts.find((a) => a.id === req.account && a.network === n);
  if (!acct || acct.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const { route, assets, onChainMin } = await requoteChosen(n, req);
  assertSwapRouteConfirm({
    priceImpactBps: route.priceImpactBps,
    ackHighImpact: req.ackHighImpact,
    unverified: route.unverified,
    allowUnverified: req.allowUnverified,
  });
  const preview = await previewSwapRoute({
    type: 'previewSwapRoute', account: req.account, fromAsset: req.fromAsset, toAsset: req.toAsset,
    amount: req.amount, slippageBps: req.slippageBps, pools: req.pools, minToReceive: req.minToReceive,
  });
  const high = transactionIsHighRisk({
    simHighRisk: preview.highRisk,
    simRisk: preview.risk,
    ops: routeOperations(acct.id, route, onChainMin),
  });
  if (high) {
    assertHighRiskConfirm({
      high: true,
      requiresOwner: false,
      confirmName: req.confirmName,
      expectedName: preview.confirmName || acct.name,
    });
  }
  const ops = routeOperations(acct.id, route, onChainMin);
  const { bytes } = await buildTransaction(n, ops);
  const { signed, txid } = await signBytes(n, bytes);
  const decoded = deserializeTransaction(bytes, NETWORKS[n].prefix);
  let brief = '兑换';
  try {
    if (route.hops.length === 2 && route.intermediate) {
      const sym = (id: string) => assets[id]?.symbol ?? id;
      brief = `${sym(route.fromAsset)} → ${sym(route.intermediate)} → ${sym(route.toAsset)}`;
    } else {
      brief = compactOpLine(decoded.operations[0]!, { accounts: { [acct.id]: acct.name }, assets, myAccounts: [acct.id] }, acct.id);
    }
  } catch { /* keep */ }
  await broadcastAndTrack(n, acct.id, brief, signed, txid);
  return { txid };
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
  let poolQuotes: { poolId: string; receiveAsset: string; expected: bigint; opIndex?: number }[] = [];
  try {
    const q = quoteExchange(pool, req.sellAsset, BigInt(req.amountToSell), assets);
    if (q.receiveAsset === receiveAsset) poolQuotes = [{ poolId: pool.id, receiveAsset, expected: q.receive, opIndex: 0 }];
  } catch { /* the preview still states the minimum */ }
  return buildSimulation(n, tx.operations, accounts, assetMap, [acct.id], [{ accountId: acct.id }], {}, poolQuotes);
}

// ---------------- UI message router ----------------

// ---------------- account security (owner / active / memo) ----------------
const chainTimeMs = (s: string) => Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z');

async function chainParams(n: NetworkId): Promise<any> {
  const gp = await client(n).call<any>('database', 'get_global_properties', []);
  return gp?.parameters ?? {};
}

/** Pubs held anywhere in this wallet for the network, and the (non-watch) accounts it controls. */
function walletControlSets(accounts: AccountMeta[], n: NetworkId) {
  const mine = accounts.filter((a) => a.network === n && !a.watchOnly);
  return { pubs: new Set(mine.flatMap((a) => a.pubs.map((p) => p.pub))), accounts: new Set(mine.map((a) => a.id)) };
}

async function getAccountSecurity(accountId: string, target?: string): Promise<AccountSecurityView> {
  const meta = await store.getMeta();
  await syncDerivedPubs(meta);
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
  if (!acct) throw new Error('账户不在本钱包中');
  let acc: any;
  const raw = String(target ?? '').trim().toLowerCase();
  if (!raw) acc = (await client(n).getObjects([acct.id]))[0];
  else if (/^1\.2\.\d+$/.test(raw)) acc = (await client(n).getObjects([raw]))[0];
  else acc = await client(n).getAccountByName(raw);
  if (!acc) throw new Error('链上找不到该账户');
  const params = await chainParams(n);
  const ids = [...(acc.owner?.account_auths ?? []), ...(acc.active?.account_auths ?? [])].map(([id]: [string]) => id);
  const names = await resolveAccounts(n, [...new Set([...ids, acc.id])]);
  const tgt = meta.accounts.find((a) => a.id === acc.id && a.network === n);
  const walletPubs = meta.accounts.filter((a) => a.network === n && !a.watchOnly).flatMap((a) => a.pubs.filter((p) => p.role !== 'owner' || a.hasOwnerKey));
  const ownerChain = await loadChainAuthTree(n, [acc.id]);
  const held = new Set(walletPubs.map((p) => p.pub));
  return {
    accountId: acc.id,
    name: acc.name,
    prefix: NETWORKS[n].prefix,
    owner: cloneAuthority(acc.owner),
    active: cloneAuthority(acc.active),
    memoKey: String(acc.options?.memo_key ?? ''),
    names,
    walletPubs,
    hasOwnerKey: !!tgt?.hasOwnerKey,
    canControlOwner: ownerAuthorityCovered(acc.id, held, ownerChain),
    maxMembership: Number(params.maximum_authority_membership ?? DEFAULT_MAX_MEMBERSHIP),
  };
}

async function generateAccountKey(accountId: string, role: 'owner' | 'active' | 'memo', walletPassword?: string): Promise<{ pub: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  if (!['owner', 'active', 'memo'].includes(role)) throw new Error('密钥角色无效');
  const meta = await store.getMeta();
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
  if (!acct || acct.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  if (role === 'owner') {
    // owner keys go to the separately encrypted owner vault: the wallet password is required
    if (!walletPassword) throw new Error('生成 owner 密钥需要输入钱包密码');
    await verifyWalletPassword(walletPassword);
  }
  const priv = randomPrivateKey();
  try {
    const pub = publicKeyToString(publicKeyFromPrivate(priv), NETWORKS[n].prefix);
    await addAccountToWallet(n, { id: acct.id, name: acct.name }, [{ role, priv }], false, role === 'owner' ? walletPassword : undefined);
    return { pub };
  } finally {
    wipe(priv);
  }
}

async function buildSecurityUpdate(req: SecurityUpdateRequest) {
  const meta = await store.getMeta();
  await syncDerivedPubs(meta);
  const n = meta.network;
  const prefix = NETWORKS[n].prefix;
  const acct = meta.accounts.find((a) => a.id === req.accountId && a.network === n);
  if (!acct || acct.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  const [acc] = await client(n).getObjects([acct.id]);
  if (!acc?.owner || !acc?.active || !acc?.options) throw new Error('无法读取链上账户权限');
  const params = await chainParams(n);
  const maxMembership = Number(params.maximum_authority_membership ?? DEFAULT_MAX_MEMBERSHIP);
  const ownerBefore = cloneAuthority(acc.owner);
  const activeBefore = cloneAuthority(acc.active);
  let ownerAfter = ownerBefore, activeAfter = activeBefore;
  const d: Record<string, unknown> = { fee: { amount: 0, asset_id: '1.3.0' }, account: acct.id, extensions: [] };
  if (req.owner) {
    const a = cloneAuthority(req.owner);
    validateAuthority(a, { prefix, label: 'owner', selfId: acct.id, maxMembership });
    if (!sameAuthority(a, ownerBefore)) { d.owner = canonicalAuthority(a); ownerAfter = a; }
  }
  if (req.active) {
    const a = cloneAuthority(req.active);
    validateAuthority(a, { prefix, label: 'active', selfId: acct.id, maxMembership });
    if (!sameAuthority(a, activeBefore)) { d.active = canonicalAuthority(a); activeAfter = a; }
  }
  let memo: { from: string; to: string } | undefined;
  const newMemo = String(req.memoKey ?? '').trim();
  if (newMemo && newMemo !== acc.options.memo_key) {
    let p: { prefix: string };
    try { p = parsePublicKeyAllowNull(newMemo); } catch { throw new Error('备注公钥格式无效'); }
    if (p.prefix !== prefix) throw new Error(`备注公钥前缀应为 ${prefix}`);
    const opts = buildVotingOptions(acc.options, { votingAccount: acc.options.voting_account, votes: [...(acc.options.votes ?? [])] });
    d.new_options = { ...opts, memo_key: newMemo };
    memo = { from: acc.options.memo_key, to: newMemo };
  }
  if (!d.owner && !d.active && !d.new_options) throw new Error('没有任何修改');
  const refIds = [...new Set([...ownerAfter.account_auths, ...activeAfter.account_auths].map(([id]) => id))];
  if (refIds.length) {
    const objs = await client(n).getObjects(refIds);
    refIds.forEach((id, i) => { if (!objs[i]) throw new Error(`链上不存在账户 ${id}`); });
  }
  const ctl = walletControlSets(meta.accounts, n);
  ctl.accounts.delete(acct.id);
  // "lose control": the wallet meets the threshold today and would not after the change
  const loseOwner = !!d.owner && walletControls(ownerBefore, ctl.pubs, ctl.accounts) && !walletControls(ownerAfter, ctl.pubs, ctl.accounts);
  const loseActive = !!d.active && walletControls(activeBefore, ctl.pubs, ctl.accounts) && !walletControls(activeAfter, ctl.pubs, ctl.accounts);
  const warnings: { zh: string; en: string }[] = [];
  if (d.owner) warnings.push({ zh: '修改 owner 权限需要 owner 私钥签名。owner 是账户的最高权限,设置错误可能永久失去账户。', en: 'Changing the owner authority needs the owner key. Owner is the highest authority; a mistake can lose the account permanently.' });
  if (loseOwner) warnings.push({ zh: '修改后本钱包将不再满足 owner 阈值,无法再修改账户权限。', en: 'After this change the wallet no longer meets the owner threshold and cannot change permissions again.' });
  if (loseActive) warnings.push({ zh: '修改后本钱包将不再满足 active 阈值,无法再转账或交易。', en: 'After this change the wallet no longer meets the active threshold and cannot transfer or trade.' });
  const addedAccounts = [...diffAuthority(ownerBefore, ownerAfter), ...diffAuthority(activeBefore, activeAfter)].filter((l) => l.kind === 'add' && /^1\.2\.\d+$/.test(l.what));
  if (addedAccounts.length) warnings.push({ zh: '新加入权限的账户可以按权重参与控制你的账户。', en: 'Accounts added to an authority can take part in controlling your account by weight.' });
  if ((d.active && activeAfter.weight_threshold > 1) || (d.owner && ownerAfter.weight_threshold > 1)) warnings.push({ zh: '阈值大于 1:之后的交易可能需要多个签名(可用提案收集批准)。', en: 'Threshold above 1: later transactions may need several signatures (collect them with a proposal).' });
  if (memo && !ctl.pubs.has(memo.to)) warnings.push({ zh: '新备注公钥的私钥不在本钱包中,之后收到的备注将无法在本钱包解密。', en: 'The new memo key is not held by this wallet; memos you receive later cannot be decrypted here.' });
  const ops = normalizeOperations([['account_update', d]]);
  const { tx, bytes } = await buildTransaction(n, ops);
  const names = await resolveAccounts(n, [...new Set([...refIds, ...[...ownerBefore.account_auths, ...activeBefore.account_auths].map(([id]) => id)])]);
  return {
    meta, n, acct, tx, bytes, ops: tx.operations, names, memo, warnings, loseOwner, loseActive,
    ownerDiff: diffAuthority(ownerBefore, ownerAfter), activeDiff: diffAuthority(activeBefore, activeAfter), walletPubs: [...ctl.pubs],
  };
}

async function previewSecurityUpdate(req: SecurityUpdateRequest): Promise<SecurityPreview> {
  const b = await buildSecurityUpdate(req);
  const view = await viewForSign(b.n, 'internal:wallet', b.tx, b.bytes, true);
  const fee = sumOpFees(b.ops);
  const feeMeta = (view.assets ?? {})[fee.asset_id] ?? (await resolveAssets(b.n, [fee.asset_id]))[fee.asset_id];
  const relevant = new Set([...b.ownerDiff, ...b.activeDiff].map((l) => l.what));
  if (b.memo) relevant.add(b.memo.to);
  return {
    simulation: view.simulation!,
    requiresOwner: !!view.requiresOwner,
    ownerAccounts: view.ownerAccounts,
    confirmName: b.acct.name,
    txError: view.txError,
    authNote: view.authNote,
    fee: fee.amount,
    feeAsset: fee.asset_id,
    feeSymbol: feeMeta?.symbol ?? NETWORKS[b.n].coreSymbol,
    feePrecision: feeMeta?.precision ?? 5,
    ownerDiff: b.ownerDiff,
    activeDiff: b.activeDiff,
    memo: b.memo,
    names: b.names,
    walletPubs: b.walletPubs.filter((p) => relevant.has(p)),
    warnings: b.warnings,
    loseOwner: b.loseOwner,
    loseActive: b.loseActive,
    losePhrase: LOSE_CONTROL_PHRASE,
  };
}

async function executeSecurityUpdate(req: Extract<UiRequest, { type: 'executeSecurityUpdate' }>): Promise<{ txid: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const b = await buildSecurityUpdate(req);
  // account-security changes ALWAYS require typing the account name
  if (!req.confirmName || req.confirmName.trim().toLowerCase() !== b.acct.name.trim().toLowerCase()) throw new Error('请输入账户名以确认修改权限');
  if ((b.loseOwner || b.loseActive) && String(req.losePhrase ?? '').trim() !== LOSE_CONTROL_PHRASE) {
    throw new Error(`修改后本钱包将失去对账户的控制。请输入 ${LOSE_CONTROL_PHRASE} 确认`);
  }
  const decoded = deserializeTransaction(b.bytes, NETWORKS[b.n].prefix);
  const auth = txAuthorities(decoded.operations);
  const assessed = await signingAssessment(b.n, b.meta, auth);
  if (assessed.refuseBroadcast && !assessed.needsOwner) throw biError(assessed.noteZh || assessed.refuseBroadcast, assessed.noteEn || assessed.refuseBroadcast);
  const needOwner = assessed.needsOwner;
  if (needOwner && !req.ownerPassword) throw new Error('请输入钱包密码以使用 owner 私钥');
  const { signed, txid } = await signBytes(b.n, b.bytes, needOwner ? req.ownerPassword : undefined);
  await broadcastAndTrack(b.n, b.acct.id, '修改账户权限', signed, txid);
  return { txid };
}

// ---------------- destroy / abandon / transfer / rekey ----------------
type ControlPreview = SecurityPreview;

function extraControlWarnings(kind: AccountControlKind, holder?: { id: string; name: string }): { zh: string; en: string }[] {
  if (kind === 'destroy') {
    return [
      { zh: '销毁后 owner 和 active 交给 null-account (1.2.3)。该账户阈值无法被任何人满足,账户将被永久锁死。', en: 'After destruction, owner and active go to null-account (1.2.3). Nobody can meet that authority, so the account is locked permanently.' },
      { zh: '备注公钥也会改成 null-account 的备注公钥。账户内剩余资产、挂单和仓位将无法再转出。', en: 'The memo key also becomes null-account\'s memo key. Remaining balances, orders and positions can no longer be moved.' },
    ];
  }
  if (kind === 'abandon') {
    return [
      { zh: '放弃后 owner 和 active 交给 temp-account (1.2.4)。temp-account 的权限阈值是 0,任何人都可以再利用这个账户。', en: 'After abandonment, owner and active go to temp-account (1.2.4). temp-account has threshold 0, so anyone can take the account over.' },
      { zh: '备注公钥也会改成 temp-account 的备注公钥。接手的人可以转走账户内剩余资产。请先转出需要保留的资金。', en: 'The memo key also becomes temp-account\'s memo key. Whoever takes over can move remaining funds. Transfer out anything you want to keep first.' },
    ];
  }
  if (kind === 'transfer') {
    const who = holder ? `${holder.name} (${holder.id})` : '';
    return [
      { zh: `转移后 owner 和 active 交给账户 ${who}。对方将能完全控制这个账户和其中的资产。`, en: `After the transfer, owner and active go to ${who}. That account will fully control this account and its funds.` },
      { zh: '备注公钥也会改成目标账户当前的备注公钥。本钱包若不能控制目标账户,将无法再操作这个账户。', en: 'The memo key also becomes the target account\'s current memo key. If this wallet cannot control the target, it can no longer operate this account.' },
    ];
  }
  return [
    { zh: '更新后 owner、active 和备注公钥都会换成新助记词或新私钥对应的密钥。旧密钥和旧备份短语将无法再控制这个账户。', en: 'After the update, owner, active and the memo key all become the keys from the new phrase or private key. Old keys and the old backup phrase will no longer control this account.' },
    { zh: '请先确认已抄写下新助记词或私钥。丢失后无法恢复。钱包会在交易成功后改存新密钥。', en: 'Confirm you have written down the new phrase or private key. It cannot be recovered if lost. The wallet stores the new keys after the transaction succeeds.' },
  ];
}

async function resolveHolderAccount(n: NetworkId, kind: 'destroy' | 'abandon' | 'transfer', accountId: string, target?: string) {
  if (kind === 'destroy' || kind === 'abandon') {
    const want = holderForKind(kind);
    const [acc] = await client(n).getObjects([want.id]);
    assertSpecialAccount(acc, want.id, want.name);
    const memoKey = String(acc.options?.memo_key ?? '');
    if (!memoKey) throw new Error('目标账户缺少备注公钥');
    return { id: want.id, name: want.name, memoKey, options: acc.options };
  }
  const raw = String(target ?? '').trim();
  if (!raw) throw new Error('请选择要接收权限的账户');
  let acc: any;
  if (/^1\.2\.\d+$/.test(raw)) acc = (await client(n).getObjects([raw]))[0];
  else acc = await client(n).getAccountByName(raw.toLowerCase());
  if (!acc?.id) throw new Error('链上不存在该账户');
  if (String(acc.id) === accountId) throw new Error('不能把账户权限转给自己');
  const memoKey = String(acc.options?.memo_key ?? '');
  if (!memoKey) throw new Error('目标账户缺少备注公钥');
  return { id: String(acc.id), name: String(acc.name), memoKey, options: acc.options };
}

async function loadControlAccount(accountId: string) {
  const meta = await store.getMeta();
  await syncDerivedPubs(meta);
  const n = meta.network;
  const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
  if (!acct || acct.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  if (isGenesisAccountId(acct.id)) throw new Error('不能修改创世特殊账户的权限');
  const [acc] = await client(n).getObjects([acct.id]);
  if (!acc?.owner || !acc?.active || !acc?.options) throw new Error('无法读取链上账户权限');
  return { meta, n, acct, acc };
}

async function ownerTreeAccountNames(n: NetworkId, chain: ChainAuthMap): Promise<string[]> {
  const ids = [...chain.keys()];
  if (!ids.length) return [];
  const names = await resolveAccounts(n, ids);
  return ids.map((id) => names[id]).filter((x): x is string => !!x);
}

async function loadTempOwnerSecret(n: NetworkId, accountId: string, secret: string | undefined, chain: ChainAuthMap): Promise<{ keys: OwnerSecretKey[]; material: VaultKeyMaterial[] }> {
  const raw = String(secret ?? '').trim();
  if (!raw) return { keys: [], material: [] };
  const keys = await deriveOwnerSecretKeys({
    secret: raw,
    prefix: NETWORKS[n].prefix,
    accountNames: await ownerTreeAccountNames(n, chain),
  });
  return { keys, material: ownerSecretMaterial(keys, accountId) };
}

function wipeTempOwnerSecret(keys: OwnerSecretKey[], material: VaultKeyMaterial[]) {
  wipeOwnerSecretKeys(keys);
  for (const k of material) k.privHex = '';
}

async function assessControlOwner(n: NetworkId, meta: Meta, accountId: string, tempMaterial: VaultKeyMaterial[] = []) {
  await syncDerivedPubs(meta);
  const chain = await loadChainAuthTree(n, [accountId]);
  const sets = heldPubSets(meta, n);
  const tempPubs = tempMaterial.length ? resolveKeyMaterial(tempMaterial, NETWORKS[n].prefix).map((k) => k.derivedPub) : [];
  const main = new Set([...sets.mainPubs, ...tempPubs]);
  const withOwner = new Set([...main, ...sets.ownerPubs]);
  const coveredNow = ownerAuthorityCovered(accountId, main, chain);
  const coveredWithOwner = ownerAuthorityCovered(accountId, withOwner, chain);
  return { chain, coveredNow, coveredWithOwner, needsOwner: !coveredNow && coveredWithOwner, tempPubs };
}

async function previewFromSecurity(req: SecurityUpdateRequest, extra: {
  kind: AccountControlKind;
  holder?: { id: string; name: string };
  newPubs?: { owner: string; active: string; memo: string };
  forceLose?: boolean;
  ownerSecret?: string;
}): Promise<ControlPreview> {
  const preview = await previewSecurityUpdate(req);
  const meta = await store.getMeta();
  const n = meta.network;
  const chain = await loadChainAuthTree(n, [req.accountId]);
  const temp = await loadTempOwnerSecret(n, req.accountId, extra.ownerSecret, chain);
  try {
    const assessed = await assessControlOwner(n, meta, req.accountId, temp.material);
    if (temp.keys.length && !assessed.coveredWithOwner) throw new Error('临时输入的密钥无法满足该账户的 owner 权限');
    const missing = !assessed.coveredWithOwner;
    const noteZh = missing
      ? '本钱包没有能满足该账户 owner 权限的密钥。可在本页临时输入 owner 私钥或助记词。'
      : assessed.needsOwner
        ? '链上 owner 权限可由本钱包持有的密钥满足(含嵌套账户成员)。确认时请输入钱包密码以使用 owner 私钥。'
        : '链上 owner 权限可由本钱包当前密钥满足(含嵌套账户成员)。将用对应私钥签名。';
    const noteEn = missing
      ? 'This wallet has no key that can satisfy the account owner authority. You can enter an owner private key or phrase on this page for this operation.'
      : assessed.needsOwner
        ? 'The on-chain owner authority can be satisfied by keys in this wallet, including nested account members. Enter the wallet password to use the owner key.'
        : 'The on-chain owner authority can be satisfied by keys this wallet already holds, including nested account members. The matching private keys will sign.';
    const warnings = [...extraControlWarnings(extra.kind, extra.holder), ...preview.warnings];
    const authBlocked = !!preview.txError && (
      preview.txError.includes('不会代替那些账户签名')
      || preview.txError.includes('不会广播')
      || preview.txError.includes('没有账户')
    );
    return {
      ...preview,
      warnings,
      loseOwner: extra.forceLose ? true : preview.loseOwner,
      loseActive: extra.forceLose ? true : preview.loseActive,
      action: extra.kind,
      holder: extra.holder,
      newPubs: extra.newPubs,
      requiresOwner: true,
      txError: missing
        ? noteZh
        : (authBlocked ? undefined : preview.txError),
      authNote: { zh: noteZh, en: noteEn },
    };
  } finally {
    wipeTempOwnerSecret(temp.keys, temp.material);
  }
}

async function previewAccountControl(req: Extract<UiRequest, { type: 'previewAccountControl' }>): Promise<ControlPreview> {
  const { n, acct, acc } = await loadControlAccount(req.accountId);
  const holder = await resolveHolderAccount(n, req.kind, acct.id, req.target);
  const built = buildHolderAccountUpdate({ accountId: acct.id, holderId: holder.id, memoKey: holder.memoKey, currentOptions: acc.options });
  return previewFromSecurity({
    accountId: acct.id,
    owner: built.owner as SecurityUpdateRequest['owner'],
    active: built.active as SecurityUpdateRequest['active'],
    memoKey: holder.memoKey,
  }, { kind: req.kind, holder: { id: holder.id, name: holder.name }, forceLose: true, ownerSecret: req.ownerSecret });
}

async function persistSavedOwnerSecret(n: NetworkId, chain: ChainAuthMap, keys: OwnerSecretKey[], walletPassword: string) {
  if (!keys.length) return;
  const matches = matchOwnerControlSaveKeys(chain, pubsOfOwnerSecret(keys));
  if (!matches.length) throw new Error('临时输入的密钥无法满足该账户的 owner 权限');
  const byId = new Map<string, { role: KeyRole; priv: Uint8Array }[]>();
  for (const match of matches) {
    const key = keys.find((k) => k.pub === match.pub);
    if (!key) continue;
    const list = byId.get(match.id) ?? [];
    if (!list.some((k) => k.role === match.role)) list.push({ role: match.role, priv: Uint8Array.from(key.priv) });
    byId.set(match.id, list);
  }
  try {
    for (const [id, privs] of byId) {
      const [acc] = await client(n).getObjects([id]);
      if (!acc?.id) continue;
      await addAccountToWallet(n, acc, privs, false, walletPassword);
    }
  } finally {
    for (const privs of byId.values()) for (const k of privs) wipe(k.priv);
  }
}

async function signControlBytes(
  n: NetworkId,
  bytes: Uint8Array,
  accountId: string,
  ownerPassword: string,
  tempMaterial: VaultKeyMaterial[],
): Promise<{ signed: Transaction; txid: string }> {
  const net = NETWORKS[n];
  const decoded = deserializeTransaction(bytes, net.prefix);
  assertSignable(decoded.operations);
  await assertTxGuards(n, decoded);
  const req = txAuthorities(decoded.operations);
  const chain = await loadChainAuthTree(n, [...req.owner, ...req.active, accountId]);
  return withVault(async (data) => {
    const main = vaultMaterial(data, net.chainId, 'main');
    const rec = await store.getOwnerVault();
    const unlocked = rec ? vaultMaterial((await unlockOwnerRecord(ownerPassword, rec)).data, net.chainId, 'owner') : [];
    if (!rec) await verifyWalletPassword(ownerPassword);
    const keys = [...main, ...unlocked, ...tempMaterial];
    const ownerIds = req.owner.length ? req.owner : [accountId];
    const privs: { privHex: string; derivedPub: string }[] = [];
    const seen = new Set<string>();
    for (const id of ownerIds) {
      if (id === TEMP_ACCOUNT) continue;
      const picked = selectOwnerControlPrivs(id, keys, net.prefix, chain);
      if (!picked.length && !ownerAuthorityCovered(id, new Set(), chain)) {
        throw new Error('本钱包没有能满足该账户 owner 权限的密钥。可在本页临时输入 owner 私钥或助记词。');
      }
      for (const k of picked) {
        if (seen.has(k.derivedPub)) continue;
        seen.add(k.derivedPub);
        privs.push(k);
      }
    }
    if (!privs.length) throw new Error('没有可用于签名的密钥');
    const privBytes: Uint8Array[] = [];
    try {
      for (const k of privs) privBytes.push(hexToBytes(k.privHex));
      const signatures = signTransactionBytes(net.chainId, bytes, privBytes);
      return { signed: { ...decoded, signatures }, txid: transactionId(bytes) };
    } finally {
      wipeAll(privBytes);
    }
  });
}

async function executeSignedSecurity(
  req: { accountId: string; confirmName?: string; ownerPassword?: string; losePhrase?: string; ownerSecret?: string; saveOwnerSecret?: boolean },
  update: SecurityUpdateRequest,
  brief: string,
): Promise<{ txid: string; n: NetworkId; acct: AccountMeta }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  const b = await buildSecurityUpdate(update);
  if (!req.confirmName || req.confirmName.trim().toLowerCase() !== b.acct.name.trim().toLowerCase()) throw new Error('请输入账户名以确认修改权限');
  // These operations always change owner, so the lose-control phrase is required.
  if (String(req.losePhrase ?? '').trim() !== LOSE_CONTROL_PHRASE) {
    throw new Error(`修改后本钱包将失去对账户的控制。请输入 ${LOSE_CONTROL_PHRASE} 确认`);
  }
  if (!req.ownerPassword) throw new Error('请输入钱包密码以使用 owner 私钥');
  await verifyWalletPassword(req.ownerPassword);
  const chain = await loadChainAuthTree(b.n, [b.acct.id]);
  const temp = await loadTempOwnerSecret(b.n, b.acct.id, req.ownerSecret, chain);
  try {
    const assessed = await assessControlOwner(b.n, b.meta, b.acct.id, temp.material);
    if (!assessed.coveredWithOwner) {
      throw new Error(temp.keys.length
        ? '临时输入的密钥无法满足该账户的 owner 权限'
        : '本钱包没有能满足该账户 owner 权限的密钥。可在本页临时输入 owner 私钥或助记词。');
    }
    if (req.saveOwnerSecret && temp.keys.length) await persistSavedOwnerSecret(b.n, chain, temp.keys, req.ownerPassword);
    const { signed, txid } = await signControlBytes(b.n, b.bytes, b.acct.id, req.ownerPassword, temp.material);
    await broadcastAndTrack(b.n, b.acct.id, brief, signed, txid);
    return { txid, n: b.n, acct: b.acct };
  } finally {
    wipeTempOwnerSecret(temp.keys, temp.material);
  }
}

async function executeAccountControl(req: Extract<UiRequest, { type: 'executeAccountControl' }>): Promise<{ txid: string }> {
  const { n, acct, acc } = await loadControlAccount(req.accountId);
  const holder = await resolveHolderAccount(n, req.kind, acct.id, req.target);
  const built = buildHolderAccountUpdate({ accountId: acct.id, holderId: holder.id, memoKey: holder.memoKey, currentOptions: acc.options });
  const r = await executeSignedSecurity(req, {
    accountId: acct.id,
    owner: built.owner as SecurityUpdateRequest['owner'],
    active: built.active as SecurityUpdateRequest['active'],
    memoKey: holder.memoKey,
  }, controlBroadcastBrief(req.kind));
  return { txid: r.txid };
}

async function previewAccountRekey(req: Extract<UiRequest, { type: 'previewAccountRekey' }>): Promise<ControlPreview> {
  const { n, acct, acc } = await loadControlAccount(req.accountId);
  const keys = await deriveReplacementKeys({ mode: req.mode, secret: req.secret, accountName: acct.name, prefix: NETWORKS[n].prefix });
  try {
    const pubs = replacementPubs(keys);
    const built = buildRekeyAccountUpdate({ accountId: acct.id, ownerPub: pubs.owner, activePub: pubs.active, memoPub: pubs.memo, currentOptions: acc.options });
    return previewFromSecurity({
      accountId: acct.id,
      owner: built.owner as SecurityUpdateRequest['owner'],
      active: built.active as SecurityUpdateRequest['active'],
      memoKey: pubs.memo,
    }, { kind: 'rekey', newPubs: pubs, forceLose: true, ownerSecret: req.ownerSecret });
  } finally {
    wipeReplacementKeys(keys);
  }
}

async function storeReplacementKeys(accountId: string, keys: ReplacementKeys, walletPassword: string, n: NetworkId) {
  await store.withStorageWriteLock(async () => {
    const meta = await store.getMeta();
    const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
    if (!acct) throw new Error('账户不在本钱包中');
    const net = NETWORKS[n];
    await persistOwnerKeysHeld(walletPassword, {
      accounts: [{
        id: acct.id, name: acct.name, chainId: net.chainId,
        keys: [{ role: 'owner', priv: bytesToHex(keys.owner.priv), pub: keys.owner.pub }],
      }],
    });
    await withVaultHeld(async (data) => {
      let acc = data.accounts.find((a) => a.id === acct.id && a.chainId === net.chainId);
      if (!acc) {
        acc = { id: acct.id, name: acct.name, chainId: net.chainId, keys: [] };
        data.accounts.push(acc);
      }
      for (const k of [keys.active, keys.memo]) {
        if (!acc.keys.some((x) => x.pub === k.pub && x.role === k.role)) {
          acc.keys.push({ role: k.role, priv: bytesToHex(k.priv), pub: k.pub });
        }
      }
      await saveVault(data);
    });
    // Keep the old pubs until the chain confirms the update. Add the new ones so signing can use them.
    const meta2 = await store.getMeta();
    const entry = meta2.accounts.find((a) => a.id === accountId && a.network === n);
    if (entry) {
      for (const p of [
        { role: 'owner' as const, pub: keys.owner.pub },
        { role: 'active' as const, pub: keys.active.pub },
        { role: 'memo' as const, pub: keys.memo.pub },
      ]) {
        if (!entry.pubs.some((x) => x.role === p.role && x.pub === p.pub)) entry.pubs.push(p);
      }
      await store.setMeta(meta2);
    }
  });
}

async function pruneAccountKeys(accountId: string, keep: { owner: string; active: string; memo: string }, walletPassword: string | null, n: NetworkId) {
  await store.withStorageWriteLock(async () => {
    const meta = await store.getMeta();
    const net = NETWORKS[n];
    const rec = await store.getOwnerVault();
    if (rec && walletPassword) {
      const od = await unlockOwnerRecord(walletPassword, rec);
      const accounts = od.data.accounts.map((a) => {
        if (a.id !== accountId || a.chainId !== net.chainId) return a;
        return { ...a, keys: a.keys.filter((k) => k.role === 'owner' && k.pub === keep.owner) };
      }).filter((a) => a.keys.length > 0);
      const next = await writeOwnerRecord(walletPassword, rec, { accounts });
      await store.setOwnerVault(next.index.length ? next : null);
    }
    if (await isUnlocked()) {
      await withVaultHeld(async (data) => {
        const acc = data.accounts.find((a) => a.id === accountId && a.chainId === net.chainId);
        if (acc) acc.keys = acc.keys.filter((k) => (k.role === 'active' && k.pub === keep.active) || (k.role === 'memo' && k.pub === keep.memo));
        await saveVault(data);
      });
    }
    const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
    if (acct) {
      acct.pubs = [
        { role: 'owner', pub: keep.owner },
        { role: 'active', pub: keep.active },
        { role: 'memo', pub: keep.memo },
      ];
      await store.setMeta(meta);
    }
    await syncHasOwnerKeyHeld();
  });
}

async function rememberPendingRekey(job: store.PendingRekey) {
  const list = (await store.getPendingRekeys()).filter((x) => !(x.accountId === job.accountId && x.network === job.network));
  list.unshift(job);
  await store.setPendingRekeys(list.slice(0, 20));
}

async function ownerKeysPruned(accountId: string, chainId: string): Promise<boolean> {
  const rec = await store.getOwnerVault();
  if (!rec?.index.some((x) => x.id === accountId && x.chainId === chainId)) return true;
  // The public index cannot show whether superseded owner keys are still in the blob.
  // Leave the job until a password check rewrites the owner vault.
  return false;
}

/**
 * Delete superseded keys only after the chain account holds the new owner, active and memo keys.
 * A failed or expired broadcast leaves the old keys in place.
 */
async function finishPendingRekeys(walletPassword?: string) {
  const jobs = await store.getPendingRekeys();
  if (!jobs.length) return;
  const kept: store.PendingRekey[] = [];
  for (const job of jobs) {
    try {
      const [acc] = await client(job.network).getObjects([job.accountId]);
      if (!rekeyAppliedOnChain(acc, job.keep)) {
        kept.push(job);
        continue;
      }
      await pruneAccountKeys(job.accountId, job.keep, walletPassword ?? null, job.network);
      if (walletPassword) {
        let phrase: string | null = null;
        if (job.phraseRecord) {
          const data = await unlockPhraseRecord(walletPassword, job.phraseRecord);
          phrase = data.phrases[0]?.phrase ?? null;
        }
        if (phrase || job.dropOldPhrase) {
          await updateBackupPhraseAfterRekey({ id: job.accountId, name: job.accountName }, NETWORKS[job.network].chainId, walletPassword, phrase);
        }
      }
      const ownerDone = walletPassword ? true : await ownerKeysPruned(job.accountId, NETWORKS[job.network].chainId);
      const phraseDone = !walletPassword && (job.phraseRecord || job.dropOldPhrase) ? false : true;
      if (!ownerDone || !phraseDone || !(await isUnlocked())) kept.push(job);
    } catch {
      kept.push(job);
    }
  }
  await store.setPendingRekeys(kept);
}

async function updateBackupPhraseAfterRekey(account: { id: string; name: string }, chainId: string, walletPassword: string, phrase: string | null) {
  if (phrase) {
    await persistBackupPhrase(walletPassword, account, chainId, phrase, true);
    return;
  }
  await store.withStorageWriteLock(async () => {
    const { rec, data } = await readPhraseData(walletPassword);
    if (!rec || !hasPhraseIn(rec.index, account.id, chainId)) return;
    const next = removePhraseFromData(data, account.id, chainId);
    await store.setPhraseVault(await writePhraseRecord(walletPassword, rec, next));
    await syncHasBackupPhraseHeld();
  });
}

async function executeAccountRekey(req: Extract<UiRequest, { type: 'executeAccountRekey' }>): Promise<{ txid: string }> {
  if (!(await isUnlocked())) throw new Error('请先解锁');
  if (!req.ownerPassword) throw new Error('请输入钱包密码以使用 owner 私钥');
  await verifyWalletPassword(req.ownerPassword);
  const { n, acct, acc } = await loadControlAccount(req.accountId);
  if (!req.confirmName || req.confirmName.trim().toLowerCase() !== acct.name.trim().toLowerCase()) throw new Error('请输入账户名以确认修改权限');
  if (String(req.losePhrase ?? '').trim() !== LOSE_CONTROL_PHRASE) {
    throw new Error(`修改后本钱包将失去对账户的控制。请输入 ${LOSE_CONTROL_PHRASE} 确认`);
  }
  const keys = await deriveReplacementKeys({ mode: req.mode, secret: req.secret, accountName: acct.name, prefix: NETWORKS[n].prefix });
  try {
    const pubs = replacementPubs(keys);
    const built = buildRekeyAccountUpdate({ accountId: acct.id, ownerPub: pubs.owner, activePub: pubs.active, memoPub: pubs.memo, currentOptions: acc.options });
    // Store the new keys before broadcast so a successful chain update cannot leave the wallet without them.
    await storeReplacementKeys(acct.id, keys, req.ownerPassword, n);
    const r = await executeSignedSecurity(req, {
      accountId: acct.id,
      owner: built.owner as SecurityUpdateRequest['owner'],
      active: built.active as SecurityUpdateRequest['active'],
      memoKey: pubs.memo,
    }, controlBroadcastBrief('rekey'));
    // Broadcast acceptance is not inclusion. Keep the old keys until the chain shows the new authorities.
    await rememberPendingRekey({
      txid: r.txid,
      network: n,
      accountId: acct.id,
      accountName: acct.name,
      keep: pubs,
      phraseRecord: keys.backupPhrase
        ? await createPhraseRecord(req.ownerPassword, { phrases: [{ id: acct.id, name: acct.name, chainId: NETWORKS[n].chainId, phrase: keys.backupPhrase }] })
        : null,
      dropOldPhrase: !keys.backupPhrase,
      createdAt: Date.now(),
    });
    schedulePendingWatch();
    void finishPendingRekeys(req.ownerPassword);
    return { txid: r.txid };
  } finally {
    wipeReplacementKeys(keys);
  }
}

// ---------------- proposals ----------------
async function getProposalParams(): Promise<ProposalParams> {
  const meta = await store.getMeta();
  const n = meta.network;
  const [params, dgp] = await Promise.all([chainParams(n), client(n).getDynamicGlobalProperties()]);
  return {
    maxLifetime: Number(params.maximum_proposal_lifetime ?? 28 * 86400),
    committeeReview: Number(params.committee_proposal_review_period ?? 3600),
    headTime: String(dgp?.time ?? ''),
  };
}

/** Extra chain-side checks for proposal ops built in the wallet (shape is checked in assertWalletDefiOps). */
async function checkProposalOps(n: NetworkId, acct: AccountMeta, ops: Operation[]): Promise<void> {
  const props = ops.filter((o) => ['proposal_create', 'proposal_update', 'proposal_delete'].includes(opName(o)));
  if (!props.length) return;
  const c = client(n);
  const [params, dgp] = await Promise.all([chainParams(n), c.getDynamicGlobalProperties()]);
  const head = chainTimeMs(String(dgp?.time ?? ''));
  const prefix = NETWORKS[n].prefix;
  for (const o of props) {
    const d = o[1] as any;
    if (opName(o) === 'proposal_create') {
      const life = Math.floor((chainTimeMs(String(d.expiration_time)) - head) / 1000);
      if (!(life > 0)) throw new Error('提案过期时间必须晚于当前链上时间');
      const maxLife = Number(params.maximum_proposal_lifetime ?? 28 * 86400);
      if (life > maxLife) throw new Error(`提案有效期不能超过 ${Math.floor(maxLife / 86400)} 天`);
      const inner: Operation[] = (d.proposed_ops ?? []).map((w: any) => w.op);
      const need = mergeAuthorities(inner.map((x) => requiredAuthorities(x)));
      const needsCommittee = need.active.includes('1.2.0') || need.owner.includes('1.2.0');
      checkReviewPeriod({ reviewSeconds: d.review_period_seconds == null ? null : Number(d.review_period_seconds), lifetimeSeconds: life, needsCommittee, committeeMin: Number(params.committee_proposal_review_period ?? 3600) });
      for (const x of inner) {
        if (opName(x) !== 'account_update') continue;
        const u = x[1] as any;
        for (const role of ['owner', 'active'] as const) {
          if (!u[role]) continue;
          const a = cloneAuthority(u[role]);
          validateAuthority(a, { prefix, label: role, selfId: String(u.account), maxMembership: Number(params.maximum_authority_membership ?? DEFAULT_MAX_MEMBERSHIP) });
          const ids = a.account_auths.map(([id]) => id);
          if (ids.length) {
            const objs = await c.getObjects(ids);
            ids.forEach((id, i) => { if (!objs[i]) throw new Error(`链上不存在账户 ${id}`); });
          }
        }
      }
    } else {
      const [p] = await c.getObjects([String(d.proposal)]);
      if (!p) throw new Error('链上找不到该提案(可能已执行或过期)');
      if (opName(o) === 'proposal_update') {
        const keys: string[] = [...(d.key_approvals_to_add ?? []), ...(d.key_approvals_to_remove ?? [])];
        const mine = new Set(acct.pubs.filter((x) => x.role === 'active').map((x) => x.pub));
        if (keys.some((k) => !mine.has(k))) throw new Error('只能用当前账户的 active 公钥批准');
        if ((d.owner_approvals_to_add ?? []).length || (d.owner_approvals_to_remove ?? []).length) {
          if (!acct.hasOwnerKey) throw new Error('本钱包没有该账户的 owner 私钥,无法以 owner 批准');
        }
        if (p.review_period_time && head >= chainTimeMs(String(p.review_period_time)) && ((d.active_approvals_to_add ?? []).length || (d.owner_approvals_to_add ?? []).length)) {
          throw new Error('提案已进入审核期,不能再添加批准');
        }
      } else {
        const req: string[] = (d.using_owner_authority ? p.required_owner_approvals : p.required_active_approvals) ?? [];
        if (!req.includes(acct.id)) throw new Error('只有提案所需批准中的账户才能删除该提案');
      }
    }
  }
}

async function getProposals(accountId: string): Promise<{ items: ProposalView[]; error?: string }> {
  const meta = await store.getMeta();
  await syncDerivedPubs(meta);
  const n = meta.network;
  const c = client(n);
  const acct = meta.accounts.find((a) => a.id === accountId && a.network === n);
  if (!acct) throw new Error('账户不在本钱包中');
  const related = new Set<string>([acct.id]);
  try { for (const id of await c.call<string[]>('database', 'get_account_references', [acct.id])) related.add(String(id)); } catch { /* optional */ }
  const myActivePubs = acct.pubs.filter((p) => p.role !== 'memo').map((p) => p.pub);
  if (myActivePubs.length) {
    try { for (const row of await c.call<string[][]>('database', 'get_key_references', [myActivePubs])) for (const id of row ?? []) related.add(String(id)); } catch { /* optional */ }
  }
  const byId = new Map<string, any>();
  let error: string | undefined;
  for (const id of [...related].slice(0, 20)) {
    try {
      for (const p of await c.call<any[]>('database', 'get_proposed_transactions', [id])) if (p?.id) byId.set(p.id, p);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const props = [...byId.values()].sort((a, b) => Number(String(b.id).split('.')[2]) - Number(String(a.id).split('.')[2]));
  if (!props.length) return { items: [], error: related.size && error ? error : undefined };
  const dgp = await c.getDynamicGlobalProperties();
  const head = chainTimeMs(String(dgp?.time ?? ''));
  const reqIds = [...new Set(props.flatMap((p) => [...(p.required_active_approvals ?? []), ...(p.required_owner_approvals ?? [])]))];
  const reqObjs = reqIds.length ? await c.getObjects(reqIds) : [];
  const reqMap = new Map(reqIds.map((id, i) => [id, reqObjs[i]]));
  const ids = collectIds({ operations: props.flatMap((p) => p.proposed_transaction?.operations ?? []) });
  const accIds = [...new Set([...ids.accounts, ...props.flatMap((p) => [p.proposer, ...(p.required_active_approvals ?? []), ...(p.required_owner_approvals ?? []), ...(p.available_active_approvals ?? []), ...(p.available_owner_approvals ?? [])]), ...reqObjs.flatMap((o: any) => [...(o?.active?.account_auths ?? []), ...(o?.owner?.account_auths ?? [])].map(([id]: [string]) => id))])].filter(Boolean);
  const accounts = await resolveAccounts(n, accIds);
  const assets = await resolveAssets(n, ids.assets);
  const myAccounts = meta.accounts.filter((a) => a.network === n).map((a) => a.id);
  const activePubsMine = new Set(acct.pubs.filter((p) => p.role === 'active').map((p) => p.pub));
  const items: ProposalView[] = props.map((p) => {
    const rA: string[] = p.required_active_approvals ?? [];
    const rO: string[] = p.required_owner_approvals ?? [];
    const aA: string[] = p.available_active_approvals ?? [];
    const aO: string[] = p.available_owner_approvals ?? [];
    const aK: string[] = p.available_key_approvals ?? [];
    const opsRaw: Operation[] = p.proposed_transaction?.operations ?? [];
    const ops = opsRaw.map((o, i) => {
      const name = OPS_BY_ID.get(o[0])?.name ?? `op_${o[0]}`;
      let summaryZh = '', summaryEn = '', label = name, labelEn = name, risk = 'normal';
      try {
        const zh = describeOperation(o, i, { accounts, assets, myAccounts, lang: 'zh' });
        summaryZh = zh.summary; label = zh.label; risk = zh.risk;
      } catch { /* keep */ }
      try {
        const en = describeOperation(o, i, { accounts, assets, myAccounts, lang: 'en' });
        summaryEn = en.summary; labelEn = en.label;
      } catch { summaryEn = summaryZh; }
      return { name, label, labelEn, summaryZh, summaryEn: summaryEn || summaryZh, risk };
    });
    const memberOf = (R: string, role: 'active' | 'owner') => (reqMap.get(R)?.[role]?.account_auths ?? []).some(([id]: [string]) => id === acct.id);
    const keyIn = (R: string, role: 'active' | 'owner') => (reqMap.get(R)?.[role]?.key_auths ?? []).map(([k]: [string]) => k).filter((k: string) => activePubsMine.has(k));
    const member = rA.some((R) => memberOf(R, 'active')) || rO.some((R) => memberOf(R, 'owner'));
    const directActive = rA.includes(acct.id);
    const directOwner = rO.includes(acct.id);
    const approvable = [...new Set([...rA.flatMap((R) => keyIn(R, 'active')), ...rO.flatMap((R) => keyIn(R, 'owner'))])];
    const satisfied = (R: string, role: 'active' | 'owner') => {
      if (aO.includes(R) || (role === 'active' && aA.includes(R))) return true;
      const au = reqMap.get(R)?.[role];
      if (!au) return false;
      let w = 0;
      for (const [k, wt] of au.key_auths ?? []) if (aK.includes(k)) w += Number(wt);
      for (const [id, wt] of au.account_auths ?? []) if (aA.includes(id) || aO.includes(id)) w += Number(wt);
      return w >= Number(au.weight_threshold ?? 1);
    };
    const reviewMs = p.review_period_time ? chainTimeMs(String(p.review_period_time)) : null;
    return {
      id: p.id,
      proposer: p.proposer ?? '',
      expiration: String(p.expiration_time ?? ''),
      reviewPeriodTime: p.review_period_time ? String(p.review_period_time) : undefined,
      inReview: reviewMs != null && head >= reviewMs,
      ops,
      requiredActive: rA,
      requiredOwner: rO,
      availableActive: aA,
      availableOwner: aO,
      availableKeys: aK,
      names: accounts,
      relation: directActive || directOwner ? 'required' : member ? 'member' : p.proposer === acct.id ? 'proposer' : approvable.length ? 'member' : 'other',
      canApproveActive: !acct.watchOnly && (directActive || member),
      approvedActive: aA.includes(acct.id),
      canApproveOwner: !acct.watchOnly && directOwner && !!acct.hasOwnerKey,
      approvedOwner: aO.includes(acct.id),
      approvableKeys: acct.watchOnly ? [] : approvable.filter((k) => !aK.includes(k)),
      approvedKeys: approvable.filter((k) => aK.includes(k)),
      ownerKeyMissing: directOwner && !acct.hasOwnerKey,
      canDelete: !acct.watchOnly && directActive,
      needsApproval: walletCanStillApprove({
        inReview: reviewMs != null && head >= reviewMs,
        requiredActive: rA,
        requiredOwner: rO,
        availableActive: aA,
        availableOwner: aO,
        availableKeys: aK,
        authorities: Object.fromEntries([...reqMap.entries()].map(([id, obj]) => [id, {
          active: obj?.active ? { weight_threshold: Number(obj.active.weight_threshold ?? 1), account_auths: (obj.active.account_auths ?? []).map(([k, w]: [string, number]) => [String(k), Number(w)] as [string, number]), key_auths: (obj.active.key_auths ?? []).map(([k, w]: [string, number]) => [String(k), Number(w)] as [string, number]) } : undefined,
          owner: obj?.owner ? { weight_threshold: Number(obj.owner.weight_threshold ?? 1), account_auths: (obj.owner.account_auths ?? []).map(([k, w]: [string, number]) => [String(k), Number(w)] as [string, number]), key_auths: (obj.owner.key_auths ?? []).map(([k, w]: [string, number]) => [String(k), Number(w)] as [string, number]) } : undefined,
        }])),
      }, { id: acct.id, watchOnly: acct.watchOnly, hasOwnerKey: !!acct.hasOwnerKey, activePubs: [...activePubsMine] }) != null,
      status: [...rA.map((R) => ({ accountId: R, role: 'active' as const, satisfied: satisfied(R, 'active') })), ...rO.map((R) => ({ accountId: R, role: 'owner' as const, satisfied: satisfied(R, 'owner') }))],
    };
  });
  return { items, error };
}

function isExtensionPage(sender: chrome.runtime.MessageSender) {
  return sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
}

function isWalletUiSender(sender: chrome.runtime.MessageSender) {
  if (!isExtensionPage(sender) || typeof sender.url !== 'string') return false;
  try {
    const path = new URL(sender.url).pathname;
    return path.endsWith('/popup.html') || path.endsWith('/home.html') || path.endsWith('/approval.html');
  } catch {
    return false;
  }
}

function isManagePageSender(sender: chrome.runtime.MessageSender) {
  return isExtensionPage(sender) && isManagePageUrl(sender.url);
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
  if (__SMOKE__ && (req as any).type === 'debugStoreBackupPhrase') {
    // SMOKE-TEST BUILD ONLY: save a backup phrase for an account already in the wallet
    // (no authority check), so the reveal screen can be exercised without registering an account.
    const r = req as any;
    const meta = await store.getMeta();
    const a = meta.accounts.find((x) => x.name === r.name && x.network === meta.network);
    if (!a) throw new Error('account not in wallet');
    const phrase = normalizeBackupPhrase(r.phrase);
    if (!phrase) throw new Error('not a 12-word phrase');
    await persistBackupPhrase(r.walletPassword, a, NETWORKS[meta.network].chainId, phrase);
    return getState();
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
        await store.mutateMeta((meta) => { meta.autoLockMinutes = m; });
        await armAutoLock();
      }
      const s = await ensureSettings();
      if (Object.keys(rest).length) {
        const next = applyPreferenceUpdate(s.preferences, rest);
        await saveSettings({ ...s, preferences: next });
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
    case 'openAccountManage':
      await openAccountManageTab();
      return true;
    case 'ping':
      return 'pong';
    case 'getState':
      return getState();
    case 'createWallet': {
      validatePassword(req.password);
      await store.withStorageWriteLock(async () => {
        if (await store.getVaultBlob()) throw new Error('钱包已存在');
        const { blob, key } = await createVault(req.password, { accounts: [] });
        await store.setVaultBlob(blob);
        await store.setSessionKey(key, store.lockDeadlineFor((await store.getMeta()).autoLockMinutes));
        wipe(key);
      });
      await armAutoLock();
      return getState();
    }
    case 'unlock': {
      await unlockWithMigration(req.password);
      await armAutoLock();
      void finishPendingRekeys(req.password);
      void checkHdAccounts(req.password).catch(() => {});
      broadcastToDapps({ event: 'unlock' });
      void runAlertScan();
      return getState();
    }
    case 'lock':
      await lock();
      return getState();
    case 'setNetwork': {
      if (!NETWORKS[req.network]) throw new Error('unknown network');
      await store.mutateMeta((meta) => { meta.network = req.network; });
      broadcastToDapps({ event: 'chainChanged', data: { chainId: NETWORKS[req.network].chainId, network: req.network } });
      void pokeDapps(); // permissions are per network, so the visible accounts change too
      void runAlertScan();
      return getState();
    }
    case 'setAutoLock': {
      const m = Math.floor(req.minutes);
      if (!(m >= 1 && m <= 240)) throw new Error('自动锁定时间需在 1~240 分钟');
      await store.mutateMeta((meta) => { meta.autoLockMinutes = m; });
      await armAutoLock();
      return getState();
    }
    case 'selectAccount': {
      const meta = await store.mutateMeta((m) => {
        if (!m.accounts.some((a) => a.id === req.id && a.network === m.network)) throw new Error('账户不存在');
        m.selected[m.network] = req.id;
      });
      // remember the new account as "last used" for every site it is granted to; sites that were not
      // granted it keep what they had
      const perms0 = await store.getPermissions();
      const perms1 = promoteAccount(perms0, meta.network, req.id);
      if (perms1 !== perms0) await store.setPermissions(perms1);
      void pokeDapps(); // sites granted this account now see it first
      void runAlertScan();
      return getState();
    }
    case 'importAccountPassword':
      return importAccountPassword(req.name, req.password, req.walletPassword, !!req.requireOwnerKey);
    case 'importWif':
      return importWif(req.wif, req.walletPassword);
    case 'lookupBrainKey':
      return lookupBrainKey(req.phrase);
    case 'importBrainKey':
      return importBrainKey(req.phrase, req.accountId, req.walletPassword);
    case 'addWatchOnly':
      return addWatchOnly(req.name);
    case 'removeAccount':
      await removeAccount(req.id, req.password);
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
    case 'revealAccountKey':
      return revealAccountKey(req.accountId, req.role, req.password);
    case 'revealBackupPhrase':
      return revealBackupPhrase(req.accountId, req.password);
    case 'verifyPassword': {
      const ok = await verifyWalletPassword(req.password);
      void finishPendingRekeys(req.password);
      return ok;
    }
    case 'removeOwnerKey':
      return removeOwnerKey(req.accountId, req.password);
    case 'resolveAccount':
      return resolveAccountExact(req.name);
    case 'getAssetDetails':
      return getAssetDetails(req.assetId, req.accountId);
    case 'getAssetSettleState':
      return loadAssetSettleState(client((await store.getMeta()).network), req.accountId, req.assetId);
    case 'checkAccountName':
      return checkAccountName(req.name);
    case 'previewKeys': {
      const meta = await store.getMeta();
      return previewKeys(req.name, req.phrase, NETWORKS[meta.network].prefix);
    }
    case 'registerAccount':
      return registerAccount(req.name, req.phrase, req.walletPassword);
    case 'listSeeds':
      return listSeeds();
    case 'prepareWalletSeed':
      return prepareWalletSeed(req.password, req.wordCount ?? 12);
    case 'previewHdKeys':
      return previewHdKeys(req.seedId, req.accountIndex, req.password);
    case 'registerHdAccount':
      return registerHdAccount(req.name, req.seedId, req.accountIndex, req.walletPassword);
    case 'importHdAccount':
      return importHdAccount(req.name, req.seedId, req.accountIndex, req.walletPassword);
    case 'importSeedMnemonic':
      return importSeedMnemonic(req.mnemonic, req.password);
    case 'discoverSeedAccounts':
      return discoverSeedAccounts(req.seedId, req.password, req.startIndex ?? 0);
    case 'importDiscoveredHdAccounts':
      return importDiscoveredHdAccounts(req.seedId, req.password, req.accounts);
    case 'createNextHdAccount':
      return createNextHdAccount(req.name, req.seedId, req.walletPassword);
    case 'hideHdAccount':
      return hideHdAccount(req.id, req.password);
    case 'restoreHdAccount':
      return restoreHdAccount(req.seedId, req.accountIndex, req.password);
    case 'listHiddenHdAccounts':
      return listHiddenHdAccounts();
    case 'revealSeedMnemonic':
      return revealSeedMnemonic(req.seedId, req.password);
    case 'checkHdAccounts':
      return checkHdAccounts(req.password);
    case 'prepareTransfer':
      return prepareTransfer(req);
    case 'previewTransfer':
      return previewTransfer(req);
    case 'executeTransfer':
      return executeTransfer(req);
    case 'searchAssets':
      return searchAssets(req.query);
    case 'lookupAssetSymbol':
      return lookupAssetSymbol(req.symbol);
    case 'getWhitelist':
      return getWhitelist(!!req.force);
    case 'searchAssetsRanked':
      return searchAssetsRanked(req.query);
    case 'getCustomAssets':
      return getCustomAssets();
    case 'setCustomAsset':
      return setCustomAsset(req.id, req.add);
    case 'getMarketMid':
      return getMarketMid(req.sell, req.receive);
    case 'getMarketCandles':
      return getMarketCandles(req.sell, req.receive);
    case 'swapPools':
      return swapPools(req.asset);
    case 'swapRoutes':
      return swapRoutes(req);
    case 'prepareSwap':
      return prepareSwap(req);
    case 'executeSwap':
      return executeSwap(req);
    case 'previewSwap':
      return previewSwap(req);
    case 'previewSwapRoute':
      return previewSwapRoute(req);
    case 'executeSwapRoute':
      return executeSwapRoute(req);
    case 'lookupAccounts':
      return lookupAccountsUi(req.prefix, req.limit);
    case 'estimateTransferFee':
      return estimateTransferFee(req);
    case 'getPrices':
      return getPrices(req.assetIds);
    case 'getAccountFiatTotals':
      return getAccountFiatTotals(req.accountIds, req.currency);
    case 'getAccountSecurity':
      return getAccountSecurity(req.accountId, req.target);
    case 'generateAccountKey':
      return generateAccountKey(req.accountId, req.role, req.walletPassword);
    case 'previewSecurityUpdate':
      return previewSecurityUpdate(req);
    case 'executeSecurityUpdate':
      return executeSecurityUpdate(req);
    case 'previewAccountControl':
      return previewAccountControl(req);
    case 'executeAccountControl':
      return executeAccountControl(req);
    case 'previewAccountRekey':
      return previewAccountRekey(req);
    case 'executeAccountRekey':
      return executeAccountRekey(req);
    case 'getProposals':
      return getProposals(req.accountId);
    case 'getProposalParams':
      return getProposalParams();
    case 'getHomeAlerts':
      return getHomeAlertsPreferCache((await store.getMeta()).network);
    case 'getHomeDefi': {
      const n = (await store.getMeta()).network;
      const bals = await getBalances(req.accountId, BALANCE_REUSE_MS).catch(() => undefined);
      return loadHomeDefi(client(n), req.accountId, bals);
    }
    case 'getIssuerAsset':
      return getIssuerAsset(req.assetId, req.accountId);
    case 'estimateSwapFee':
      return estimateSwapFee(req.account);
    case 'estimateSwapRouteFee':
      return estimateSwapRouteFee(req.account, req.hops);
    case 'previewWalletOps':
      return previewWalletOps(req);
    case 'executeWalletOps':
      return executeWalletOps(req);
    case 'aggregatorAssets':
      return aggregatorAssets();
    case 'aggregatorQuote':
      return aggregatorQuote(req);
    case 'aggregatorBuildTx':
      return aggregatorBuildTx(req);
    case 'previewAggregatorSwap':
      return previewAggregatorSwap(req);
    case 'executeAggregatorSwap':
      return executeAggregatorSwap(req);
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
    case 'getCreditOffers':
      return loadCreditOffers(client((await store.getMeta()).network), { assetId: req.assetId, ownerId: req.ownerId });
    case 'getCreditDeals':
      return loadCreditDeals(client((await store.getMeta()).network), req.accountId, req.role);
    case 'getCreditUnpaid':
      return loadUnpaidOnOffer(client((await store.getMeta()).network), req.offerId, req.accountId);
    case 'getVestingBalances':
      return loadVestingBalances(client((await store.getMeta()).network), req.accountId);
    case 'getHtlcs':
      return loadHtlcs(client((await store.getMeta()).network), req.accountId);
    case 'getPoolChoices':
      return loadPoolChoices(client((await store.getMeta()).network), req.accountId, req.assetId);
    case 'getPoolCreateContext':
      return loadPoolCreateContext(client((await store.getMeta()).network), req.accountId);
    case 'inspectPoolShare':
      return loadPoolShare(client((await store.getMeta()).network), req.accountId, req.query, req.assetA, req.assetB);
    case 'estimatePoolCreateFee':
      return estimatePoolCreateFee(req.accountId, req.operations);
    case 'findCreatedPool':
      return loadCreatedPool(client((await store.getMeta()).network), req.shareAssetId, req.symbol);
    case 'getAccountTickets':
      return loadAccountTickets(client((await store.getMeta()).network), req.accountId);
    case 'listSametFunds':
      return loadSametFunds(client((await store.getMeta()).network), req.assetId);
    case 'getWorkers': {
      const c = client((await store.getMeta()).network);
      const head = await c.getDynamicGlobalProperties().catch(() => null);
      const nowSec = parseChainTime(String(head?.time ?? ''));
      return loadWorkers(c, Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000));
    }
    case 'getWitnessAccount':
      return loadWitnessAccount(client((await store.getMeta()).network), req.accountId);
    case 'lookupVoteCandidates':
      return lookupWitnessOrCommittee(client((await store.getMeta()).network), req.kind, req.prefix);
    case 'getPendingTxs':
      return store.getPendingTxs();
    case 'getApproval': {
      const p = pending.get(req.id);
      if (!p) throw new Error('请求不存在或已过期。若钱包刚锁定或后台被回收,请在 dApp 中重新发起请求。');
      // refresh memo decryption after an unlock that happened inside the approval window
      if (p.view.kind === 'sign' && !p.view.loading && !p.view.loadError && p.bytes && Object.keys(p.view.memos ?? {}).length === 0 && (await isUnlocked())) {
        const refreshed = await viewForSign(p.view.network, p.view.origin, deserializeTransaction(p.bytes, p.view.prefix), p.bytes, !!p.view.broadcast, p.dappSign);
        p.view = { ...refreshed, id: p.view.id, createdAt: p.view.createdAt, loading: false };
      }
      if (p.view.kind === 'connect') {
        const meta = await store.getMeta();
        p.view.candidates = connectCandidates(meta.accounts.filter((a) => a.network === p.view.network).map((a) => ({ id: a.id, name: a.name, watchOnly: a.watchOnly })), activeAccountId(meta, p.view.network));
      }
      if (p.view.kind === 'message' && p.view.message && (await isUnlocked())) {
        try {
          p.view.message.blockReason = (await messageBlock(p)) ?? undefined;
        } catch (e) {
          p.view.message.blockReason = blockFromChainError(e);
        }
      }
      const queue = approvalQueueMeta([...pending.keys()], req.id);
      return { ...p.view, pendingCount: queue.pendingCount, pendingIndex: queue.pendingIndex };
    }
    case 'resolveApproval':
      return resolveApproval(req.id, req.approved, req.accountIds, req.ownerPassword, req.confirmName);
    case 'listPermissions':
      return store.getPermissions();
    case 'revokePermission': {
      const perms = await store.getPermissions();
      delete perms[req.origin];
      await store.setPermissions(perms);
      void pokeDapps();
      return perms;
    }
    case 'setSiteAccount': {
      // grant / revoke ONE account for an origin from the wallet UI (MetaMask: "Connect account" / "Disconnect")
      const meta = await store.getMeta();
      if (!meta.accounts.some((a) => a.id === req.accountId && a.network === meta.network)) throw new Error('账户不存在');
      if (!allowedOrigin(req.origin)) throw new Error('站点来源无效');
      const perms = await store.getPermissions();
      let next: Permissions;
      if (req.connected) {
        // only add to a site that is already connected on this network: first-time connections go through the site's own request
        if (!(perms[req.origin]?.[meta.network]?.length)) throw new Error('该站点尚未连接,请在网页里点击连接');
        next = promoteAccount(grantAccount(perms, req.origin, meta.network, req.accountId), meta.network, activeAccountId(meta, meta.network) ?? '');
      } else {
        next = revokeAccount(perms, req.origin, meta.network, req.accountId);
      }
      await store.setPermissions(next);
      void pokeDapps();
      return next;
    }
    default:
      throw new Error(`unknown request: ${(req as { type?: string }).type}`);
  }
}

chrome.runtime.onMessage.addListener((req: UiRequest, sender, sendResponse: (r: UiResponse) => void) => {
  // Read-only language/theme for content scripts. Does not renew the auto-lock timer.
  if (req && (req as { type?: string }).type === CONTENT_SETTINGS_TYPE) {
    if (sender.id !== chrome.runtime.id) {
      sendResponse({ ok: false, error: 'forbidden' });
      return false;
    }
    void ensureSettings().then((s) => {
      sendResponse({ ok: true, result: contentSettingsView(s.preferences) });
    }, () => {
      sendResponse({ ok: true, result: contentSettingsView(undefined) });
    });
    return true;
  }
  if (!isExtensionPage(sender)) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  const incoming: unknown = req;
  if (isManageRpcRequest(incoming)) {
    if (!isManagePageSender(sender) || !isManageRpcMethod(incoming.method)) {
      sendResponse({ ok: false, error: 'forbidden' });
      return false;
    }
    if (dappMethodTouchesAutoLock(incoming.method)) void touch();
    ensureSettings().then(() => handleDapp(MANAGE_ORIGIN, incoming.method, incoming.params)).then(
      (result) => sendResponse({ ok: true, result }),
      (e) => {
        const err = e as { message?: string; en?: string };
        const zh = err.message || String(e);
        const en = err.en || errorEnOf(zh);
        void dappLanguage().then((lang) => {
          sendResponse({ ok: false, error: lang === 'en' && en ? en : zh });
        }, () => {
          sendResponse({ ok: false, error: zh });
        });
      },
    );
    return true;
  }
  if (!isWalletUiSender(sender)) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  // passive background polls (the popup's 15 s state refresh, the approval window's keep-alive ping)
  // must not count as activity, or an open popup would keep the wallet unlocked forever
  if (!(req.type === 'ping' || (req.type === 'getState' && req.passive))) void touch();
  handleUi(req).then(
    (result) => sendResponse({ ok: true, result }),
    (e) => {
      const err = e as { message?: string; en?: string };
      const parts = presentError(err.message || String(e), err.en);
      sendResponse(parts.en ? { ok: false, error: parts.zh, errorEn: parts.en } : { ok: false, error: parts.zh });
    },
  );
  return true;
});

// ---------------- dApp provider (content-script ports) ----------------
const dappPorts = new Set<chrome.runtime.Port>();

function notifyManagePages(msg: { event: string; data?: unknown }) {
  try {
    const pending = chrome.runtime.sendMessage({ type: MANAGE_EVENT_TYPE, event: msg.event, data: msg.data });
    if (pending && typeof (pending as Promise<unknown>).catch === 'function') (pending as Promise<unknown>).catch(() => { /* no manage page listening */ });
  } catch {
    /* ignore */
  }
}

function broadcastToDapps(msg: { event: string; data?: unknown }) {
  for (const p of dappPorts) {
    try {
      p.postMessage({ type: 'event', ...msg });
    } catch {
      /* ignore */
    }
  }
  notifyManagePages(msg);
}

function allowedOrigin(origin: string | undefined): origin is string {
  if (!origin) return false;
  return /^https:\/\/[^/]+$/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

async function walletNetworkAccounts(n: NetworkId): Promise<{ id: string; name: string }[]> {
  const meta = await store.getMeta();
  const ids = meta.accounts.filter((a) => a.network === n).map((a) => a.id);
  return orderedPermitted(meta.accounts, ids, n, activeAccountId(meta, n));
}

async function permittedAccounts(origin: string, n: NetworkId): Promise<{ id: string; name: string }[]> {
  if (isManageOrigin(origin)) return walletNetworkAccounts(n);
  const perms = await store.getPermissions();
  const meta = await store.getMeta();
  return orderedPermitted(meta.accounts, perms[origin]?.[n], n, activeAccountId(meta, n));
}

/** The wallet's current account on a network (same rule as the UI's selectedAccountId). */
function activeAccountId(meta: Awaited<ReturnType<typeof store.getMeta>>, n: NetworkId): string | null {
  return meta.selected[n] ?? meta.accounts.find((a) => a.network === n)?.id ?? null;
}

/**
 * Tell every open page that the accounts it sees may have changed (active account switched, account
 * removed, site connected / disconnected from the wallet). Pages are reached through their content
 * script (tabs.sendMessage), not only through live ports, so this still works after the service
 * worker was recycled. The content script re-reads `bts_accounts` and the provider only fires
 * `accountsChanged` when that list differs from what the page last saw.
 */
async function pokeDapps() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const t of tabs) {
      if (t.id == null) continue;
      chrome.tabs.sendMessage(t.id, { type: 'bts-wallet:poke' }, { frameId: 0 }).catch(() => { /* no content script in that tab */ });
    }
  } catch { /* ignore */ }
  notifyManagePages({ event: 'accountsChanged' });
}

const KNOWN_CHAIN_IDS = [NETWORKS.mainnet.chainId, NETWORKS.testnet.chainId];

async function readChainMemo(n: NetworkId, accountId: string): Promise<{ memoPub: string; activePubs: string[]; ownerPubs: string[] }> {
  let obj: any;
  try {
    [obj] = await client(n).getObjects([accountId]);
  } catch {
    throw new Error(NODE_MEMO_BLOCK.zh);
  }
  if (!obj) throw new Error(MSG_ERR.chainAccount);
  const memoPub = typeof obj.options?.memo_key === 'string' ? obj.options.memo_key : '';
  if (!memoPub) throw new Error(MSG_ERR.chainMemo);
  return { memoPub, activePubs: keyAuthPubs(obj.active?.key_auths), ownerPubs: keyAuthPubs(obj.owner?.key_auths) };
}

async function vaultHasMemoKey(n: NetworkId, accountId: string, memoPub: string): Promise<boolean> {
  return withVault((data) => {
    const acc = data.accounts.find((a) => a.id === accountId && a.chainId === NETWORKS[n].chainId);
    const priv = findMemoPrivateKey((acc?.keys ?? []).map((k) => ({ role: k.role, privHex: k.priv })), memoPub, NETWORKS[n].prefix);
    if (!priv) return false;
    wipe(priv);
    return true;
  });
}

function blockFromChainError(e: unknown): { zh: string; en: string } {
  const zh = (e as Error).message || NODE_MEMO_BLOCK.zh;
  if (zh === NODE_MEMO_BLOCK.zh) return NODE_MEMO_BLOCK;
  if (zh === MSG_ERR.chainAccount) return { zh, en: 'This account does not exist on chain' };
  if (zh === MSG_ERR.chainMemo) return { zh, en: 'This account has no memo public key on chain, so a message cannot be signed' };
  return { zh, en: 'Could not check the memo key. Start the request again.' };
}

/** Why a message confirm must stay disabled, or null when the memo key can sign. */
async function messageBlock(p: Pending): Promise<{ zh: string; en: string } | null> {
  const msg = p.view.message;
  if (!msg) return { zh: '无法显示这条消息', en: 'This message cannot be shown' };
  const meta = await store.getMeta();
  const acct = meta.accounts.find((a) => a.id === msg.accountId && a.network === p.view.network);
  const permitted = await permittedAccounts(p.view.origin, p.view.network);
  let chain: { memoPub: string; activePubs: string[]; ownerPubs: string[] };
  try {
    chain = await readChainMemo(p.view.network, msg.accountId);
  } catch (e) {
    return blockFromChainError(e);
  }
  msg.alsoAuthority = memoKeyAlsoAuthority(chain.memoPub, chain.activePubs, chain.ownerPubs);
  const has = acct && !acct.watchOnly ? await vaultHasMemoKey(p.view.network, msg.accountId, chain.memoPub) : false;
  const check: MessageKeyCheck = {
    unlocked: true,
    stillPermitted: permitted.some((a) => a.id === msg.accountId),
    accountId: msg.accountId,
    accountName: msg.accountName,
    missingWalletAccount: !acct,
    watchOnly: !!acct?.watchOnly,
    chainAccountFound: true,
    chainMemoPub: chain.memoPub,
    expectedPub: msg.pubkey,
    hasMemoPrivateKey: has,
  };
  return messageSignBlock(check);
}

async function signStoredMessage(p: Pending): Promise<SignedMessage> {
  const v = p.view;
  const msg = v.message;
  const messageBytes = p.messageBytes;
  if (v.kind !== 'message' || !msg || !messageBytes) throw new Error('internal: message missing');
  if (bytesToHex(messageBytes) !== msg.hex) throw new Error('internal: message mismatch');
  const lang = await dappLanguage();
  if (looksLikeTransactionPreimage(messageBytes, KNOWN_CHAIN_IDS)) throw new Error(dappText(lang, MSG.looksLikeTx));
  const block = await messageBlock(p);
  if (block) throw new Error(dappText(lang, block));
  const chain = await readChainMemo(v.network, msg.accountId);
  if (chain.memoPub !== msg.pubkey) throw new Error(dappText(lang, MSG.memoChanged));
  return withVault((data) => {
    const acc = data.accounts.find((a) => a.id === msg.accountId && a.chainId === NETWORKS[v.network].chainId);
    const priv = findMemoPrivateKey((acc?.keys ?? []).map((k) => ({ role: k.role, privHex: k.priv })), chain.memoPub, v.prefix);
    if (!priv) throw new Error(dappText(lang, missingMemoPhrase(msg.accountName)));
    try {
      const derived = publicKeyToString(publicKeyFromPrivate(priv), v.prefix);
      if (derived !== chain.memoPub) throw new Error(dappText(lang, MSG.memoChanged));
      return {
        account: { id: msg.accountId, name: msg.accountName },
        role: 'memo' as const,
        pubkey: derived,
        encoding: msg.encoding,
        message: msg.raw,
        bytes: msg.hex,
        signature: signMessageBytes(messageBytes, priv),
      };
    } finally {
      wipe(priv);
    }
  });
}

async function openMessageApproval(origin: string, n: NetworkId, meta: Awaited<ReturnType<typeof store.getMeta>>, params: unknown): Promise<unknown> {
  const lang = await dappLanguage();
  const prepared = beginSignMessageRequest({
    params,
    permitted: await permittedAccounts(origin, n),
    walletAccounts: meta.accounts.filter((a) => a.network === n).map((a) => ({ id: a.id, name: a.name, watchOnly: a.watchOnly })),
    chainIds: KNOWN_CHAIN_IDS,
    lang,
  });
  let chain: { memoPub: string; activePubs: string[]; ownerPubs: string[] };
  try {
    chain = await readChainMemo(n, prepared.account.id);
  } catch (e) {
    throw new Error(dappText(lang, blockFromChainError(e)));
  }
  if (await isUnlocked()) {
    const has = await vaultHasMemoKey(n, prepared.account.id, chain.memoPub);
    if (!has) throw new Error(dappText(lang, missingMemoPhrase(prepared.account.name)));
  }
  const net = NETWORKS[n];
  const view: ApprovalView = {
    id: crypto.randomUUID(),
    kind: 'message',
    origin,
    network: n,
    chainId: net.chainId,
    prefix: net.prefix,
    createdAt: Date.now(),
    message: {
      accountId: prepared.account.id,
      accountName: prepared.account.name,
      role: 'memo',
      pubkey: chain.memoPub,
      encoding: prepared.encoding,
      raw: prepared.raw,
      hex: bytesToHex(prepared.bytes),
      byteLength: prepared.bytes.length,
      text: prepared.text,
      showHex: prepared.showHex,
      binary: prepared.binary,
      alsoAuthority: memoKeyAlsoAuthority(chain.memoPub, chain.activePubs, chain.ownerPubs),
    },
  };
  return openApproval(view, (row) => { row.messageBytes = prepared.bytes; });
}

async function openMemoApproval(origin: string, n: NetworkId, params: unknown): Promise<unknown> {
  const prepared = parseMemoRequest(params, await permittedAccounts(origin, n));
  const net = NETWORKS[n];
  const view: ApprovalView = {
    id: crypto.randomUUID(),
    kind: 'memo',
    origin,
    network: n,
    chainId: net.chainId,
    prefix: net.prefix,
    createdAt: Date.now(),
    memo: {
      action: prepared.action,
      accountId: prepared.accountId,
      accountName: prepared.accountName,
      peer: prepared.peer,
      purpose: prepared.purpose,
      preview: prepared.text ? prepared.text.slice(0, 180) : undefined,
    },
  };
  return openApproval(view, (row) => { row.memoJob = prepared; });
}

async function runMemoJob(p: Pending): Promise<unknown> {
  const job = p.memoJob;
  const view = p.view;
  if (view.kind !== 'memo' || !job || !view.memo) throw new Error('internal: memo missing');
  const mine = await readChainMemo(view.network, job.accountId);
  const otherPub = job.action === 'encrypt' || job.action === 'sealChatKey' ? (await readChainMemo(view.network, job.peer)).memoPub : job.peer;
  return withVault(async (data) => {
    const acc = data.accounts.find((a) => a.id === job.accountId && a.chainId === NETWORKS[view.network].chainId);
    const priv = findMemoPrivateKey((acc?.keys ?? []).map((k) => ({ role: k.role, privHex: k.priv })), mine.memoPub, view.prefix);
    if (!priv) throw new Error(`本钱包没有账户 ${view.memo!.accountName} 当前的备注私钥`);
    try {
      if (job.action === 'encrypt' && job.text) {
        const nonce = randomNonce();
        const ct = await encryptMemo(priv, parsePublicKey(otherPub).bytes, nonce, job.text);
        return { from: mine.memoPub, to: otherPub, nonce, cipher: bytesToB64(ct) };
      }
      if (job.action === 'decrypt' && job.nonce && job.cipher) {
        const text = await decryptMemo(priv, parsePublicKey(otherPub).bytes, job.nonce, b64ToBytes(job.cipher));
        return { text };
      }
      if (job.action === 'sealChatKey') {
        const chatKey = crypto.getRandomValues(new Uint8Array(32));
        try {
          const nonce = randomNonce();
          const ct = await encryptMemo(priv, parsePublicKey(otherPub).bytes, nonce, bytesToHex(chatKey));
          return { from_key: mine.memoPub, to_key: otherPub, nonce, cipher: bytesToB64(ct), chatKey: bytesToHex(chatKey) };
        } finally {
          wipe(chatKey);
        }
      }
      if (job.action === 'openChatKey' && job.nonce && job.cipher) {
        const text = await decryptMemo(priv, parsePublicKey(otherPub).bytes, job.nonce, b64ToBytes(job.cipher));
        if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error('解开的不是订单聊天密钥');
        return { chatKey: text.toLowerCase() };
      }
      throw new Error('备注请求不完整');
    } finally {
      wipe(priv);
    }
  });
}

function bytesToB64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function b64ToBytes(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function handleDapp(origin: string, method: string, params: any): Promise<unknown> {
  const meta = await store.getMeta();
  const n = meta.network;
  switch (method) {
    case 'bts_chainId': {
      const settings = await ensureSettings();
      const node = walletRpcNodeUrl(clients[n]?.connectedUrl ?? null, settings.networks[n]);
      return node ? { chainId: NETWORKS[n].chainId, network: n, node } : { chainId: NETWORKS[n].chainId, network: n };
    }
    case 'bts_accounts':
      return (await isUnlocked()) ? permittedAccounts(origin, n) : [];
    case 'bts_requestAccounts': {
      if (isManageOrigin(origin)) {
        if (!(await isUnlocked())) throw new Error('钱包已锁定');
        const own = await permittedAccounts(origin, n);
        if (!own.length) throw new Error('钱包中没有当前网络的账户');
        return own;
      }
      const existing = await permittedAccounts(origin, n);
      if (existing.length && (await isUnlocked())) return existing;
      const view: ApprovalView = {
        id: crypto.randomUUID(), kind: 'connect', origin, network: n, chainId: NETWORKS[n].chainId, prefix: NETWORKS[n].prefix, createdAt: Date.now(),
      };
      return openApproval(view);
    }
    case 'bts_signTransaction':
    case 'bts_signActiveTransaction':
    case 'bts_signAndBroadcast': {
      const allowed = await permittedAccounts(origin, n);
      if (!allowed.length) throw new Error('未授权:请先调用 bts_requestAccounts');
      await syncDerivedPubs(meta);
      const incoming = hasIncomingTransaction(params);
      const requestedSigners = parseRequestedSigners(params?.signers);
      const activeOnly = method === 'bts_signActiveTransaction';
      const broadcast = method === 'bts_signAndBroadcast';
      let operations: Operation[];
      let tx: Transaction;
      let bytes: Uint8Array;
      let existingSignatures: string[] = [];
      if (incoming) {
        const parsed = parseIncomingTransaction(params.transaction, NETWORKS[n].prefix);
        operations = parsed.tx.operations;
        tx = parsed.tx;
        bytes = parsed.bytes;
        existingSignatures = parsed.signatures;
        if (plaintextMemoSenders(operations).size) throw new Error('传入的交易含明文备注,不能改写原交易字节');
      } else {
        operations = normalizeOperations(params?.operations);
      }
      const req = txAuthorities(operations!);
      if (activeOnly) {
        const localIds = [
          ...meta.accounts.filter((a) => a.network === n).map((a) => a.id),
          ...allowed.map((a) => a.id),
        ];
        if (activeOnlyOwnerBlocked(req.owner, localIds)) throw new Error(ACTIVE_ONLY_ZH);
      }
      for (const s of plaintextMemoSenders(operations!)) {
        if (!allowed.some((a) => a.id === s)) throw new Error(`账户 ${s} 未授权给此站点`);
        const m = meta.accounts.find((a) => a.id === s && a.network === n);
        if (!m || m.watchOnly) throw new Error(`账户 ${s} 在钱包中没有私钥`);
      }
      const allowedPubs = new Set(meta.accounts.filter((a) => a.network === n && allowed.some((x) => x.id === a.id)).flatMap((a) => a.pubs.map((p) => p.pub)));
      for (const k of req.keys) if (!allowedPubs.has(k)) throw new Error(`公钥 ${k} 不属于已授权给此站点的账户`);
      for (const au of req.authorities) {
        if (!(au?.key_auths ?? []).some(([k]: [string]) => allowedPubs.has(k))) throw new Error('盲输入所需的密钥不属于已授权给此站点的账户(钱包不支持盲转账一次性密钥)');
      }
      const dappSign: DappSignJob = { mode: incoming ? 'transaction' : 'legacy', existingSignatures, requestedSigners, activeOnly };
      const stub: ApprovalView = {
        id: crypto.randomUUID(),
        kind: 'sign',
        origin,
        network: n,
        chainId: NETWORKS[n].chainId,
        prefix: NETWORKS[n].prefix,
        createdAt: Date.now(),
        loading: true,
        broadcast,
        activeOnly,
      };
      const cache = newSignRpcCache();
      return openApproval(stub, (p) => {
        p.dappSign = dappSign;
        if (incoming) p.bytes = bytes;
        void (async () => {
          try {
            const permitted = dappAccountRefs(meta, n, new Set(allowed.map((a) => a.id)));
            const signers = resolveDappSigners(permitted, requestedSigners);
            const chain = await loadChainAuthTree(n, [...req.owner, ...req.active], cache);
            const localIds = [
              ...meta.accounts.filter((a) => a.network === n).map((a) => a.id),
              ...permitted.map((a) => a.id),
              ...signers.map((s) => s.id),
            ];
            if (activeOnly && activeOnlyOwnerBlocked(req.owner, localIds, chain)) throw new Error(ACTIVE_ONLY_ZH);
            assertDappAuthoritiesAllowed({
              requiredActive: req.active, requiredOwner: req.owner, permitted, signers, chain,
              allowForeignOwner: activeOnly, localAccountIds: localIds,
            });
            if (incoming) {
              await assertTxGuards(n, tx!, cache);
            } else {
              await encryptPlainMemos(n, operations!);
              ({ tx, bytes } = await buildTransaction(n, operations!, cache));
            }
            if (!pending.get(stub.id)) return;
            const view = await viewForSign(n, origin, tx!, bytes!, broadcast, dappSign, [], cache);
            const current = pending.get(stub.id);
            if (!current) return;
            current.bytes = bytes!;
            current.view = { ...view, id: stub.id, createdAt: stub.createdAt, loading: false };
          } catch (e) {
            const current = pending.get(stub.id);
            if (!current) return;
            current.view = { ...current.view, loading: false, loadError: (e as Error).message || '无法加载交易详情' };
          }
        })();
      });
    }
    case 'bts_signMessage':
      return openMessageApproval(origin, n, meta, params);
    case 'bts_memoCrypt':
      return openMemoApproval(origin, n, params);
    case 'bts_openAccountRekey': {
      // Opens the in-wallet rekey screen. The page never receives a phrase or private key.
      const allowed = await permittedAccounts(origin, n);
      if (!allowed.length) throw new Error('未授权:请先调用 bts_requestAccounts');
      if (!(await isUnlocked())) throw new Error('钱包已锁定');
      const want = typeof params?.account === 'string' ? params.account.trim() : '';
      const hit = want ? allowed.find((a) => a.id === want || a.name === want) : allowed[0];
      if (!hit) throw new Error('账户未授权给此站点');
      const current = await store.getMeta();
      if (current.selected[n] !== hit.id) {
        await store.mutateMeta((meta) => { meta.selected[n] = hit.id; });
        void pokeDapps();
      }
      await openHomeTab('#/settings/rekey');
      return { opened: true };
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
    if (dappMethodTouchesAutoLock(msg.method)) void touch();
    ensureSettings().then(() => handleDapp(origin, msg.method, msg.params)).then(
      (result) => port.postMessage({ type: 'response', id: msg.id, result }),
      (e) => {
        const err = e as { message?: string; en?: string };
        const zh = err.message || String(e);
        const en = err.en || errorEnOf(zh);
        void dappLanguage().then((lang) => {
          port.postMessage({ type: 'response', id: msg.id, error: lang === 'en' && en ? en : zh });
        }, () => {
          port.postMessage({ type: 'response', id: msg.id, error: zh });
        });
      },
    );
  });
});
