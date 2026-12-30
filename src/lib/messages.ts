import { biError } from './amount';
import { presentError } from './error-en';
import type { NetworkId } from './networks';
import type { ShareAssetSnapshot } from './pool-create';

export interface AccountMeta {
  id: string;
  name: string;
  network: NetworkId;
  watchOnly: boolean;
  /**
   * Local display label, per account per network. Defaults to "Account N".
   * Never returned to dApps and never written on chain.
   */
  label?: string;
  /** public keys derived from private keys held for this account (stored pub text is not trusted) */
  pubs: { role: 'owner' | 'active' | 'memo'; pub: string }[];
  /** owner private key is stored in the separate owner vault (not decrypted on unlock) */
  hasOwnerKey?: boolean;
  /** the 12-word backup phrase is saved in the separate phrase vault (not decrypted on unlock) */
  hasBackupPhrase?: boolean;
  /**
   * How this local account was added. Missing on wallets created before seed support;
   * the UI infers a display group from watchOnly / hasBackupPhrase in that case.
   * Never returned to dApps.
   */
  origin?: AccountOrigin;
}

export type HdAccountStatus = 'ok' | 'rotated' | 'active-changed' | 'uncontrolled';

export type AccountOrigin =
  | {
    kind: 'hd';
    seedId: string;
    accountIndex: number;
    keyIndex: { owner: number; active: number; memo: number };
    fingerprint: string;
    status?: HdAccountStatus;
  }
  | { kind: 'phrase' }
  | { kind: 'brain' }
  | { kind: 'wif' }
  | { kind: 'watch' };

/** Public info returned by lookupBrainKey (no private keys). */
export interface BrainKeyHit {
  id: string;
  name: string;
  roles: Array<'owner' | 'active' | 'memo'>;
}

export interface WalletState {
  initialized: boolean;
  unlocked: boolean;
  network: NetworkId;
  accounts: AccountMeta[];
  selectedAccountId: string | null;
  autoLockMinutes: number;
  node: string | null;
}

export interface BalanceView {
  asset_id: string;
  symbol: string;
  precision: number;
  amount: string;
}

export interface AssetDetails {
  id: string;
  symbol: string;
  precision: number;
  issuer: string;
  issuerName?: string;
  description: string;
  shortName?: string;
  currentSupply: string;
  maxSupply: string;
  marketFeePercent: number;
  maxMarketFee: string;
  flags: number;
  issuerPermissions: number;
  flagSummaryZh: string;
  flagSummaryEn: string;
  permissionSummaryZh: string;
  permissionSummaryEn: string;
  balance?: string;
  /** True when the asset has bitasset data (smartcoin / MPA). UIAs and BTS are false. */
  isBitasset?: boolean;
}


/** What the message-sign confirm window shows. Bytes live on the pending record, not here. */
export interface ApprovalMessage {
  accountId: string;
  accountName: string;
  role: 'memo';
  pubkey: string;
  encoding: 'utf8' | 'hex';
  /** Original message string from the dApp. */
  raw: string;
  /** Lowercase hex of the bytes that will be hashed. */
  hex: string;
  byteLength: number;
  /** Printable UTF-8, or null when the UI must show hex. */
  text: string | null;
  showHex: boolean;
  binary: boolean;
  /** Memo public key is also in the active or owner authority. */
  alsoAuthority: boolean;
  /** Set when the request can be shown but must not be approved. */
  blockReason?: { zh: string; en: string };
}

export interface ApprovalView {
  id: string;
  kind: 'connect' | 'sign' | 'message' | 'memo';
  origin: string;
  network: NetworkId;
  chainId: string;
  prefix: string;
  createdAt: number;
  /** dApp 签名确认窗已打开，交易详情仍在从交易字节计算。 */
  loading?: boolean;
  /** 确认窗已打开，但详情加载失败。此时不能确认。 */
  loadError?: string;
  // sign
  txHex?: string;
  broadcast?: boolean;
  /** dApp asked to sign with active authority only. */
  activeOnly?: boolean;
  accounts?: Record<string, string>;
  assets?: Record<string, { symbol: string; precision: number; issuer?: string }>;
  memos?: Record<string, string>;
  signers?: { accountId: string; role: string; enoughWeight: boolean }[];
  keys?: { pub: string; have: boolean }[];
  proposals?: Record<string, { operations: [number, Record<string, unknown>][]; expiration_time?: string } | null>;
  myAccounts?: string[];
  /** liquidity_pool_exchange ops: current on-chain pool state and the expected result vs min_to_receive */
  swaps?: SwapCheck[];
  /** plain-language balance-change preview + high-risk flags */
  simulation?: import('./simulate').SimulationView;
  /** signing needs the separately-protected owner key */
  requiresOwner?: boolean;
  ownerAccounts?: string[];
  /** pre-sign chain_id / expiration / authority rejection, if any */
  txError?: string;
  /** on-chain authority vs keys this wallet can actually sign with */
  authNote?: { zh: string; en: string };
  /** dApp is adding a member signature for a multisig account */
  multisig?: {
    members: { signerId: string; signerName: string; requiredId: string; requiredName: string; role: string }[];
    accounts: { accountId: string; role: string; threshold: number; have: number; enough: boolean }[];
    weightSatisfied: boolean;
    partialNote?: { zh: string; en: string };
  };
  // connect
  candidates?: { id: string; name: string; watchOnly: boolean }[];
  // message (bts_signMessage) — not a transaction
  message?: ApprovalMessage;
  /** bts_memoCrypt。确认页只放用途和摘要，不放备注私钥。 */
  memo?: {
    action: 'encrypt' | 'decrypt' | 'sealChatKey' | 'openChatKey';
    accountId: string;
    accountName: string;
    peer: string;
    purpose: string;
    preview?: string;
  };
  /** 当前待处理确认请求总数（含本窗）。仅在读取时填入。 */
  pendingCount?: number;
  /** 本窗在待处理队列中的序号，从 1 开始。 */
  pendingIndex?: number;
}

/** UI -> background request (extension pages only). */
export type UiRequest =
  | { type: 'getState'; passive?: boolean }
  | { type: 'openOnboarding' }
  | { type: 'getSettings' }
  | { type: 'updatePreferences'; prefs: Record<string, unknown> }
  | { type: 'editNodes'; network: NetworkId; edit: import('./settings').NodeEdit }
  | { type: 'testNode'; network: NetworkId; url: string }
  | { type: 'testEs'; url: string }
  | { type: 'getHistory'; accountId: string; before?: number | null; limit?: number }
  | { type: 'openFullPage' }
  | { type: 'openAccountManage' }
  | { type: 'createWallet'; password: string }
  | { type: 'unlock'; password: string }
  | { type: 'lock' }
  | { type: 'setNetwork'; network: NetworkId }
  | { type: 'setAutoLock'; minutes: number }
  | { type: 'selectAccount'; id: string }
  | { type: 'importAccountPassword'; name: string; password: string; walletPassword?: string; requireOwnerKey?: boolean }
  | { type: 'importWif'; wif: string; walletPassword?: string }
  | { type: 'lookupBrainKey'; phrase: string }
  | { type: 'importBrainKey'; phrase: string; accountId: string; walletPassword?: string }
  | { type: 'addWatchOnly'; name: string }
  | { type: 'removeAccount'; id: string; password?: string }
  | { type: 'getBalances'; accountId: string }
  | { type: 'prepareTransfer'; from: string; to: string; assetId: string; amount: string; memo?: string }
  | { type: 'previewTransfer'; from: string; to: string; assetId: string; amount: string; memo?: string }
  | { type: 'executeTransfer'; from: string; to: string; assetId: string; amount: string; memo?: string; ownerPassword?: string; confirmName?: string }
  | { type: 'getApproval'; id: string }
  | { type: 'resolveApproval'; id: string; approved: boolean; accountIds?: string[]; ownerPassword?: string; confirmName?: string }
  | { type: 'listPermissions' }
  | { type: 'revokePermission'; origin: string }
  | { type: 'setSiteAccount'; origin: string; accountId: string; connected: boolean }
  | { type: 'ping' }
  | { type: 'renameAccount'; id: string; label: string }
  | { type: 'listContacts' }
  | { type: 'listRecentRecipients' }
  | { type: 'saveContact'; contact: Contact; original?: string }
  | { type: 'deleteContact'; name: string }
  | { type: 'changePassword'; oldPassword: string; newPassword: string }
  | { type: 'revealKeys'; accountId: string; password: string }
  | { type: 'revealBackupPhrase'; accountId: string; password: string }
  | { type: 'checkAccountName'; name: string }
  | { type: 'registerAccount'; name: string; phrase: string; walletPassword?: string }
  | { type: 'previewKeys'; name: string; phrase: string }
  | { type: 'listSeeds' }
  | { type: 'prepareWalletSeed'; password: string; wordCount?: 12 | 24 }
  | { type: 'previewHdKeys'; seedId: string; accountIndex: number; password: string }
  | { type: 'registerHdAccount'; name: string; seedId: string; accountIndex: number; walletPassword: string }
  | { type: 'importHdAccount'; name: string; seedId: string; accountIndex: number; walletPassword: string }
  | { type: 'importSeedMnemonic'; mnemonic: string; password: string }
  | { type: 'discoverSeedAccounts'; seedId: string; password: string; startIndex?: number }
  | { type: 'importDiscoveredHdAccounts'; seedId: string; password: string; accounts: { name: string; accountIndex: number }[] }
  | { type: 'createNextHdAccount'; name: string; seedId: string; walletPassword: string }
  | { type: 'hideHdAccount'; id: string; password: string }
  | { type: 'restoreHdAccount'; seedId: string; accountIndex: number; password: string }
  | { type: 'listHiddenHdAccounts' }
  | { type: 'revealSeedMnemonic'; seedId: string; password: string }
  | { type: 'checkHdAccounts'; password: string }
  | { type: 'searchAssets'; query: string }
  | { type: 'lookupAssetSymbol'; symbol: string }
  | { type: 'getWhitelist'; force?: boolean }
  | { type: 'searchAssetsRanked'; query: string }
  | { type: 'getCustomAssets' }
  | { type: 'setCustomAsset'; id: string; add: boolean }
  | { type: 'getMarketMid'; sell: string; receive: string }
  | { type: 'getMarketCandles'; sell: string; receive: string }
  | { type: 'swapPools'; asset: string }
  | { type: 'swapRoutes'; from: string; to?: string; amount?: string; slippageBps?: number }
  | { type: 'prepareSwap'; account: string; pool: string; sellAsset: string; amountToSell: string; minToReceive: string }
  | { type: 'executeSwap'; account: string; pool: string; sellAsset: string; amountToSell: string; minToReceive: string }
  | { type: 'previewSwap'; account: string; pool: string; sellAsset: string; amountToSell: string; minToReceive: string }
  | { type: 'previewSwapRoute'; account: string; fromAsset: string; toAsset: string; amount: string; slippageBps: number; pools: string[]; minToReceive: string }
  | { type: 'executeSwapRoute'; account: string; fromAsset: string; toAsset: string; amount: string; slippageBps: number; pools: string[]; minToReceive: string; allowUnverified?: boolean; ackHighImpact?: boolean; confirmName?: string }
  | { type: 'lookupAccounts'; prefix: string; limit?: number }
  | { type: 'estimateTransferFee'; from: string; to?: string; assetId: string; memo?: string }
  | { type: 'getPrices'; assetIds: string[] }
  | { type: 'getAccountFiatTotals'; accountIds: string[]; currency?: import('./settings').Currency }
  | { type: 'revealAccountKey'; accountId: string; role: 'owner' | 'active' | 'memo'; password: string }
  | { type: 'previewWalletOps'; accountId: string; operations: unknown[] }
  | { type: 'executeWalletOps'; accountId: string; operations: unknown[]; ownerPassword?: string; confirmName?: string }
  | { type: 'aggregatorAssets' }
  | { type: 'aggregatorQuote'; params: import('./aggregator').AggregatorQuoteParams }
  | { type: 'aggregatorBuildTx'; params: import('./aggregator').AggregatorQuoteParams & { account_id: string } }
  | { type: 'previewAggregatorSwap'; accountId: string; operations: unknown[]; assetIn: string; assetOut: string; serviceFeeAmount: string; serviceFeeAsset: string; serviceFeeTo?: string; legs?: import('./aggregator').AggregatorLeg[]; quote?: import('./aggregator').AggregatorQuote }
  | { type: 'executeAggregatorSwap'; accountId: string; operations: unknown[]; assetIn: string; assetOut: string; serviceFeeAmount: string; serviceFeeAsset: string; serviceFeeTo?: string; ownerPassword?: string; confirmName?: string }
  | { type: 'getLifetimeStatus'; accountId: string }
  | { type: 'getChainObject'; id: string }
  | { type: 'getSmartcoinState'; accountId: string; assetId?: string }
  | { type: 'searchBitassets'; query: string }
  | { type: 'getPoolLiquidity'; poolId: string; accountId: string }
  | { type: 'getOpenOrders'; accountId: string }
  | { type: 'getVotingInfo'; accountId: string }
  | { type: 'getCreditOffers'; assetId?: string; ownerId?: string }
  | { type: 'getCreditDeals'; accountId: string; role: 'borrower' | 'lender' }
  | { type: 'getCreditUnpaid'; offerId: string; accountId: string }
  | { type: 'getVestingBalances'; accountId: string }
  | { type: 'getHtlcs'; accountId: string }
  | { type: 'getPoolChoices'; accountId: string; assetId?: string }
  | { type: 'getPoolCreateContext'; accountId: string }
  | { type: 'inspectPoolShare'; accountId: string; query: string; assetA?: string; assetB?: string }
  | { type: 'estimatePoolCreateFee'; accountId: string; operations: unknown[] }
  | { type: 'findCreatedPool'; shareAssetId?: string; symbol?: string }
  | { type: 'getAccountTickets'; accountId: string }
  | { type: 'listSametFunds'; assetId?: string }
  | { type: 'getWorkers' }
  | { type: 'getWitnessAccount'; accountId: string }
  | { type: 'lookupVoteCandidates'; kind: 'witness' | 'committee'; prefix: string }
  | { type: 'getPendingTxs' }
  | { type: 'verifyPassword'; password: string }
  | { type: 'resolveAccount'; name: string }
  | { type: 'getAssetDetails'; assetId: string; accountId?: string }
  | { type: 'getAssetSettleState'; assetId: string; accountId: string }
  | { type: 'removeOwnerKey'; accountId: string; password: string }
  | { type: 'getAccountSecurity'; accountId: string; target?: string }
  | { type: 'generateAccountKey'; accountId: string; role: 'owner' | 'active' | 'memo'; walletPassword?: string }
  | ({ type: 'previewSecurityUpdate' } & SecurityUpdateRequest)
  | ({ type: 'executeSecurityUpdate'; confirmName?: string; ownerPassword?: string; losePhrase?: string } & SecurityUpdateRequest)
  | { type: 'previewAccountControl'; accountId: string; kind: 'destroy' | 'abandon' | 'transfer'; target?: string; ownerSecret?: string }
  | { type: 'executeAccountControl'; accountId: string; kind: 'destroy' | 'abandon' | 'transfer'; target?: string; confirmName?: string; ownerPassword?: string; losePhrase?: string; ownerSecret?: string; saveOwnerSecret?: boolean }
  | { type: 'previewAccountRekey'; accountId: string; mode: 'password' | 'brain' | 'wif'; secret: string; ownerSecret?: string }
  | { type: 'executeAccountRekey'; accountId: string; mode: 'password' | 'brain' | 'wif'; secret: string; confirmName?: string; ownerPassword?: string; losePhrase?: string; ownerSecret?: string; saveOwnerSecret?: boolean }
  | { type: 'getProposals'; accountId: string }
  | { type: 'getProposalParams' }
  | { type: 'getHomeAlerts' }
  | { type: 'getHomeDefi'; accountId: string }
  | { type: 'getIssuerAsset'; assetId: string; accountId?: string }
  | { type: 'estimateSwapFee'; account: string }
  | { type: 'estimateSwapRouteFee'; account: string; hops: number };

export interface AccountSecurityView {
  accountId: string;
  name: string;
  prefix: string;
  owner: import('./authority').Authority;
  active: import('./authority').Authority;
  memoKey: string;
  /** account id -> name for every account referenced in owner/active */
  names: Record<string, string>;
  /** public keys this wallet holds for the account (owner keys stay in the separate owner vault) */
  walletPubs: { role: 'owner' | 'active' | 'memo'; pub: string }[];
  hasOwnerKey: boolean;
  /** Wallet keys can satisfy the on-chain owner authority, including nested account_auths. */
  canControlOwner: boolean;
  maxMembership: number;
}

export interface SecurityUpdateRequest {
  accountId: string;
  owner?: import('./authority').Authority;
  active?: import('./authority').Authority;
  memoKey?: string;
}

export interface SecurityPreview extends WalletOpsPreview {
  ownerDiff: import('./authority').AuthorityDiffLine[];
  activeDiff: import('./authority').AuthorityDiffLine[];
  memo?: { from: string; to: string };
  names: Record<string, string>;
  /** keys in the diff that this wallet holds */
  walletPubs: string[];
  warnings: { zh: string; en: string }[];
  loseOwner: boolean;
  loseActive: boolean;
  losePhrase: string;
  /** Present on destroy / abandon / transfer / rekey previews. */
  action?: 'destroy' | 'abandon' | 'transfer' | 'rekey';
  holder?: { id: string; name: string };
  newPubs?: { owner: string; active: string; memo: string };
}

export interface ProposalOpView { name: string; label: string; labelEn?: string; summaryZh: string; summaryEn: string; risk: string }

export interface ProposalView {
  id: string;
  proposer: string;
  expiration: string;
  reviewPeriodTime?: string;
  inReview: boolean;
  ops: ProposalOpView[];
  requiredActive: string[];
  requiredOwner: string[];
  availableActive: string[];
  availableOwner: string[];
  availableKeys: string[];
  names: Record<string, string>;
  /** how the current account relates to it */
  relation: 'required' | 'member' | 'proposer' | 'other';
  canApproveActive: boolean;
  approvedActive: boolean;
  canApproveOwner: boolean;
  approvedOwner: boolean;
  /** current account's keys that appear directly in a required authority */
  approvableKeys: string[];
  approvedKeys: string[];
  ownerKeyMissing: boolean;
  /** chain rule: fee payer must be in required_active_approvals */
  canDelete: boolean;
  /** required authorities with the approvals already given, per required account */
  status: { accountId: string; role: 'active' | 'owner'; satisfied: boolean }[];
  /** This wallet can still add an approval (direct, via account_auths, or by key). */
  needsApproval: boolean;
}

export interface ProposalParams { maxLifetime: number; committeeReview: number; headTime: string }

/** pool + asset parameters needed for an exact quote (UI computes, background re-checks) */
export interface SwapPoolsView {
  asset: string;
  pools: import('./swap').PoolObject[];
  assets: Record<string, import('./swap').SwapAsset>;
  truncated: boolean;
}
export interface SwapCheck {
  path: string;
  pool: import('./swap').PoolObject | null;
  expectedReceive?: string;
  minToReceive: string;
  enough?: boolean;
  priceImpactBps?: number;
  error?: string;
}

/** One hop of a wallet swap route. Amounts are integer strings in asset precision. */
export interface SwapHopView {
  poolId: string;
  sellAsset: string;
  receiveAsset: string;
  amountToSell: string;
  expected: string;
  minReceive: string;
  poolTakerFee: string;
  makerMarketFee: string;
  takerMarketFee: string;
  takerFeePercent: number;
  withdrawalFeePercent: number;
  assetA: string;
  assetB: string;
  balanceA: string;
  balanceB: string;
  shareAsset: string;
}

export interface SwapRouteView {
  id: string;
  poolIds: string[];
  hops: SwapHopView[];
  fromAsset: string;
  toAsset: string;
  intermediate?: string;
  unverified: boolean;
  amountIn: string;
  expectedOut: string;
  minOut: string;
  priceImpactBps: number;
  hop1ToleranceBps: number;
  remainingSlippageBps: number;
  intermediateDust: string;
}

export interface SwapRoutesView {
  from: string;
  to: string | null;
  /** Echo of the amount that was quoted, or null when only reachability was requested. */
  amount: string | null;
  slippageBps: number | null;
  reachable: string[];
  assets: Record<string, import('./swap').SwapAsset>;
  routes: SwapRouteView[];
  /** Human units of `to` per 1 unit of `from` before an amount is typed. */
  indicative: number | null;
  /** First quote/restriction error when nothing could be priced. */
  error?: string;
  truncated: boolean;
}

export interface SwapRouteFee {
  amount: string;
  asset_id: string;
  symbol: string;
  precision: number;
  hops: number;
}



export interface WalletOpsPreview {
  simulation: import('./simulate').SimulationView;
  requiresOwner: boolean;
  ownerAccounts?: string[];
  confirmName: string;
  txError?: string;
  /** on-chain authority vs keys this wallet can actually sign with */
  authNote?: { zh: string; en: string };
  fee: string;
  feeAsset: string;
  feeSymbol: string;
  feePrecision: number;
  /** Account id → name, including ids nested inside a proposal. */
  accounts?: Record<string, string>;
  /** Asset id → symbol and precision, including ids nested inside a proposal. */
  assets?: Record<string, { symbol: string; precision: number; issuer?: string }>;
}

export interface LifetimeStatus {
  isLifetime: boolean;
  accountId: string;
  fee: string;
  feeAsset: string;
  feeSymbol: string;
  feePrecision: number;
}

export interface TransferPreview {
  to: { name: string; id: string };
  from: { name: string; id: string };
  amount: string;
  assetId: string;
  symbol: string;
  precision: number;
  fee: string;
  feeAsset: string;
  feeSymbol: string;
  feePrecision: number;
  memo?: string;
  simulation: import('./simulate').SimulationView;
  requiresOwner: boolean;
  ownerAccounts?: string[];
  confirmName: string;
  txError?: string;
  /** on-chain authority vs keys this wallet can actually sign with */
  authNote?: { zh: string; en: string };
}

export interface RecentRecipient {
  name: string;
  id: string;
  lastUsed: number;
}

export interface Contact {
  /** on-chain account name */
  name: string;
  label?: string;
  note?: string;
}
export interface NameCheck {
  name: string;
  error: string | null;
  available: boolean | null;
  cheap: boolean;
  faucet: string;
}
export interface RevealedKey { role: string; pub: string; wif: string }

/** Public seed summary. Never includes the mnemonic. */
export interface SeedPublicInfo {
  seedId: string;
  fingerprint: string;
  wordCount: 12 | 24;
  createdAt: number;
  nextAccountIndex: number;
}

export interface HdPublicKeys {
  seedId: string;
  accountIndex: number;
  fingerprint: string;
  owner: string;
  active: string;
  memo: string;
}

export interface HdDiscoverHit {
  name: string;
  accountIndex: number;
  roles: Array<'owner' | 'active' | 'memo'>;
  keyIndex: { owner: number; active: number; memo: number };
}

export interface HdDiscoverResult {
  seedId: string;
  fingerprint: string;
  hits: HdDiscoverHit[];
  scannedTo: number;
  stopReason: 'gap' | 'cap';
  canContinue: boolean;
}

export interface HiddenHdAccount {
  seedId: string;
  fingerprint: string;
  accountIndex: number;
  name: string;
}

export type UiResponse<T = unknown> = { ok: true; result: T } | { ok: false; error: string; errorEn?: string };

export interface HistoryEntry {
  id: string;
  time?: string;
  block_num: number;
  trx_id?: string;
  opId: number;
  name: string;
  label: string;
  /** English operation name, for the English UI. */
  labelEn?: string;
  summary: string;
  /** English one-line summary. The detail view picks this when the UI is English. */
  summaryEn?: string;
  /** compact one-line activity text */
  brief: string;
  briefEn?: string;
  risk: string;
  /** for value transfers relative to the queried account */
  direction?: 'in' | 'out' | 'self';
  trx_in_block?: number;
  op_in_trx?: number;
  /** raw operation [type, data] and result, for the detail view */
  op?: [number, Record<string, unknown>];
  result?: unknown;
  /** Amounts with symbols, excluding the fee. */
  amountsText?: string;
  counterparty?: string;
  feeText?: string;
  feeAmount?: string;
  feeSymbol?: string;
  /** Plain quote-per-1-base ratio for fills. Empty when the operation has no price. */
  price?: string;
  legs?: { assetId: string; symbol: string; amount: string; side?: string }[];
  assetIds?: string[];
  group?: string;
  /**
   * Memo plaintext. Filled only while the wallet is unlocked, and only on this response.
   * Never written to storage.
   */
  memo?: string;
  /** local broadcast lifecycle (pending txs merged into activity) */
  status?: 'pending' | 'completed' | 'failed';
}
export interface HistoryResult {
  items: HistoryEntry[];
  next: number | null;
  source: 'es' | 'node';
  esError?: string;
}
export interface SettingsView {
  preferences: import('./settings').Preferences & { autoLockMinutes: number };
  networks: Record<NetworkId, import('./settings').NetworkSettings & { connected: string | null }>;
}

export async function send<T = any>(req: UiRequest): Promise<T> {
  const res = (await chrome.runtime.sendMessage(req)) as UiResponse<T> | undefined;
  if (!res) throw biError('后台无响应', 'The background service did not respond');
  if (!res.ok) {
    const parts = presentError(res.error, res.errorEn);
    throw parts.en ? biError(parts.zh, parts.en) : new Error(parts.zh);
  }
  return res.result;
}

export interface AssetRef { id: string; symbol: string; precision: number }

export interface CallPositionView {
  id: string;
  debtAsset: AssetRef;
  backingAsset: AssetRef;
  collateral: string;
  debt: string;
  crX1000: string | null;
  crText: string;
  mcr: number;
  mssr: number;
  feedText: string;
  callPriceText: string;
  targetRatio?: number;
  level: 'ok' | 'near' | 'danger' | 'nofeed';
  warningZh?: string;
  warningEn?: string;
}

export interface BitassetMarketView {
  asset: AssetRef;
  backing: AssetRef;
  bitassetId: string;
  mcr: number;
  mssr: number;
  feedText: string;
  feed?: { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } };
  feedTime?: string;
  feedExpired: boolean;
  globallySettled: boolean;
  individualSettled: boolean;
  settlementFund?: string;
}

export interface CollateralBidView {
  id?: string;
  bidder: string;
  bidderName?: string;
  additionalCollateral: string;
  debtCovered: string;
}

export interface SmartcoinState {
  accountId: string;
  balances: BalanceView[];
  positions: CallPositionView[];
  market?: BitassetMarketView;
  bids?: CollateralBidView[];
}

export interface PendingSettleView {
  id: string;
  amount: string;
  settlementDate: string;
}

export interface AssetSettleState {
  asset: AssetRef;
  backing: AssetRef;
  balance: string;
  currentSupply: string;
  isBitasset: boolean;
  flags: number;
  globallySettled: boolean;
  individuallySettled: boolean;
  predictionMarket: boolean;
  feedNull: boolean;
  feedText: string;
  feed?: { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } };
  settlementPrice?: { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } };
  settlementFund?: string;
  forceSettlementDelaySec: number;
  forceSettlementOffsetPercent: number;
  maximumForceSettlementVolume: number;
  forceSettleFeePercent?: number;
  pending: PendingSettleView[];
  blockReason?: { zh: string; en: string };
}

export interface PoolCreateContext {
  isLifetime: boolean;
  nextAssetId: string | null;
  nextPoolId: string | null;
  eligible: ShareAssetSnapshot[];
  issuerListFailed: boolean;
}

export interface PoolShareInspect {
  asset: ShareAssetSnapshot | null;
  problems: { zh: string; en: string }[];
}

export interface PoolCreateFeeEstimate {
  total: string;
  assetId: string;
  symbol: string;
  precision: number;
  lines: { name: string; amount: string; assetId: string }[];
  mixed: boolean;
}

export interface CreatedPoolLookup {
  shareAssetId: string | null;
  poolId: string | null;
}

export interface PoolLiquidityView {
  pool: import('./swap').PoolObject;
  assetA: AssetRef;
  assetB: AssetRef;
  share: AssetRef;
  shareSupply: string;
  maxSupply: string;
  userShares: string;
  balanceA: string;
  balanceB: string;
}

export interface OpenOrderView {
  id: string;
  sellAsset: AssetRef;
  receiveAsset: AssetRef;
  forSale: string;
  minReceive: string;
  priceText: string;
  /** On-chain sell_price.base.amount (sell asset). */
  priceBase: string;
  /** On-chain sell_price.quote.amount (receive asset). */
  priceQuote: string;
  expiration: string;
  takeProfit?: {
    fee_asset_id: string;
    spread_percent: number;
    size_percent: number;
    expiration_seconds: number;
    repeat: boolean;
    extensions: [];
  } | null;
}

export interface HomeAlerts {
  proposalCount: number;
  proposals: { id: string; accountId: string; accountName: string }[];
  positions: (CallPositionView & { accountId: string; accountName: string })[];
  dangerCount: number;
  nearCount: number;
  proposalAlerts: boolean;
  callOrderAlerts: boolean;
  /** Recent incoming transfers and order fills for this network. Newest first. */
  activity?: import('./activity-alerts').ActivityEvent[];
}

export interface IssuerAssetView {
  id: string;
  symbol: string;
  precision: number;
  issuer: string;
  issuerName?: string;
  description: string;
  shortName?: string;
  currentSupply: string;
  accumulatedFees: string;
  feePool: string;
  maxSupply: string;
  marketFeePercent: number;
  marketFeeRaw: number;
  maxMarketFee: string;
  flags: number;
  issuerPermissions: number;
  coreExchangeBase: string;
  coreExchangeQuote: string;
  coreExchangeBaseAsset: string;
  coreExchangeQuoteAsset: string;
  isBitasset: boolean;
  backingAsset?: string;
  feedLifetimeSec?: number;
  minimumFeeds?: number;
  forceSettlementDelaySec?: number;
  forceSettlementOffsetPercent?: number;
  maximumForceSettlementVolume?: number;
  maintenanceCollateralRatio?: number;
  maximumShortSqueezeRatio?: number;
  feedProducers: string[];
  feedProducerNames: Record<string, string>;
  youAreIssuer: boolean;
  youCanPublishFeed: boolean;
  /** Backing units per 1 debt unit, when a feed exists. Empty means the form must not invent a price. */
  currentFeedInput?: string;
}

export interface WitnessRecordView {
  id: string;
  accountId: string;
  url: string;
  signingKey: string;
}

export interface WitnessAccountView {
  accountId: string;
  isLifetime: boolean;
  witness: WitnessRecordView | null;
}

export interface VoteCandidate {
  id: string;
  accountId: string;
  name: string;
  voteId: string;
  totalVotes: string;
  url?: string;
  active: boolean;
}

export interface VotingInfo {
  accountId: string;
  options: {
    memo_key: string;
    voting_account: string;
    num_witness: number;
    num_committee: number;
    votes: string[];
    extensions?: unknown;
  };
  proxyName?: string;
  selfVoting: boolean;
  power: { balance: string; inOrders: string; tickets: string; total: string; vpActive: string | null };
  witnesses: VoteCandidate[];
  committee: VoteCandidate[];
  workers: WorkerVoteRow[];
  workerBudget: string;
  workersNote?: string;
}

export interface WorkerVoteRow {
  id: string;
  name: string;
  url: string;
  accountId: string;
  accountName?: string;
  dailyPay: string;
  begin: string;
  end: string;
  votesFor: string;
  votesAgainst: string;
  voteFor: string;
  voteAgainst: string;
  netVotes: string;
  phase: 'active' | 'upcoming' | 'ended';
  funded: boolean;
}

import type { WhitelistEntry } from './whitelist';
export interface WhitelistItem extends WhitelistEntry { logoUrl: string | null }
export interface WhitelistView { network: 'mainnet' | 'testnet'; source: 'bundled' | 'remote'; fetchedAt: number | null; error: string | null; assets: WhitelistItem[] }
export interface RankedAsset { id: string; symbol: string; precision: number; tvl_bts: number; pools: number; lookalike: string | null }
