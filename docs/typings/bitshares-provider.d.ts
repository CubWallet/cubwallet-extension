/**
 * CubWallet (小熊钱包) dApp provider typings.
 *
 * The wallet injects a frozen `window.bitshares` object into https pages
 * and http://localhost / http://127.0.0.1 (top-level frame only).
 *
 * Copy this file into your project, or add it to `compilerOptions.typeRoots`.
 *
 * These typings describe only methods, events and return values that the
 * extension actually implements. They are not a wish-list.
 */

export type CubNetworkId = 'mainnet' | 'testnet';

export interface CubChainIdResult {
  chainId: string;
  network: CubNetworkId;
  /** Current wallet node (`ws://` or `wss://`) when the extension has a legal URL. */
  node?: string;
}

export interface CubAccount {
  /** BitShares account id, e.g. "1.2.0" */
  id: string;
  /** On-chain account name */
  name: string;
}

/** A BitShares operation: [typeName or typeId, payload]. */
export type CubOperation = [string | number, Record<string, unknown>];

export interface CubUnsignedTransaction {
  ref_block_num: number;
  ref_block_prefix: number;
  /** UTC timestamp without a zone suffix, `YYYY-MM-DDTHH:MM:SS` */
  expiration: string;
  operations: CubOperation[] | unknown[];
  extensions?: unknown[];
  signatures?: string[];
}

export interface CubSignParams {
  /**
   * 1–50 operations. The wallet fills missing/zero fees, the reference block
   * and the transaction expiration (about 10 minutes after the current head).
   * Nested `proposal_create.proposed_ops` counts toward the same limits
   * (max 50 ops per level, max 3 levels of nesting).
   * Omit this when `transaction` is set.
   */
  operations?: CubOperation[];
  /**
   * Complete transaction to sign as-is. Reference block, expiration, fees and
   * extensions are not rewritten. Existing `signatures` are kept and merged
   * with the signatures this wallet adds.
   */
  transaction?: CubUnsignedTransaction;
  /**
   * Optional authorized non-watch accounts to sign with. When omitted, the
   * wallet matches every authorized non-watch account that can add weight,
   * including members of a multisig authority.
   */
  signers?: string[];
}

export interface CubSignedTransaction {
  ref_block_num: number;
  ref_block_prefix: number;
  /** UTC timestamp without a zone suffix, `YYYY-MM-DDTHH:MM:SS` */
  expiration: string;
  operations: unknown[];
  extensions: unknown[];
  signatures: string[];
}

export interface CubSignResult {
  txid: string;
  /** true only after `bts_signAndBroadcast` is approved and the node accepted the tx */
  broadcasted: boolean;
  signed_transaction: CubSignedTransaction;
  /** Present when the request included `transaction`. Same object as `signed_transaction`. */
  signed?: CubSignedTransaction;
  /** Signatures this wallet added. Present when the request included `transaction`. */
  addedSignatures?: string[];
  /** Whether recovered signatures meet the on-chain weight threshold. Present when the request included `transaction`. */
  weightSatisfied?: boolean;
}

export interface CubSignMessageParams {
  /**
   * UTF-8 text, or (when `encoding` is `"hex"`) an even-length hex string
   * with no `0x` prefix. At most 8192 bytes after encoding. Bytes that start
   * with a BitShares chain id are rejected.
   */
  message: string;
  /** Default `"utf8"`. `"hex"` hashes the decoded bytes, not the hex characters. */
  encoding?: 'utf8' | 'hex';
  /**
   * Account id (`1.2.x`) already authorized for this origin.
   * When omitted, the wallet uses the account `bts_accounts` would return first.
   */
  account?: string;
}

export interface CubSignMessageResult {
  account: CubAccount;
  /** Always the memo key. This method does not sign with active or owner. */
  role: 'memo';
  /** Memo public key that produced `signature` (`BTS…` or `TEST…`). */
  pubkey: string;
  encoding: 'utf8' | 'hex';
  /** The `message` argument, unchanged. */
  message: string;
  /** Lowercase hex of the bytes that were hashed. No `0x` prefix. */
  bytes: string;
  /** 130 hex chars, graphene compact signature. No `0x` prefix. Not a transaction. */
  signature: string;
}

export interface CubChainChangedData {
  chainId: string;
  network: CubNetworkId;
}

export interface CubMemoCryptParams {
  action: 'encrypt' | 'decrypt' | 'sealChatKey' | 'openChatKey';
  /** Authorized account. Defaults to the first connected account. */
  account?: string;
  /** Account id when encrypting or sealing. Memo public key when decrypting or opening. */
  peer: string;
  /** Shown on the confirmation window. At most 120 characters. */
  purpose: string;
  /** Plaintext for `encrypt`. */
  text?: string;
  nonce?: string;
  /** Base64 ciphertext for `decrypt` and `openChatKey`. */
  cipher?: string;
}

export interface CubWalletProvider {
  readonly isCubWallet: true;
  /** Compatibility flag for dApps written against BTS Wallet ≤ 0.16 */
  readonly isBtsWallet: true;

  request(args: { method: 'bts_chainId'; params?: unknown }): Promise<CubChainIdResult>;
  request(args: { method: 'bts_accounts'; params?: unknown }): Promise<CubAccount[]>;
  request(args: { method: 'bts_requestAccounts'; params?: unknown }): Promise<CubAccount[]>;
  request(args: { method: 'bts_signTransaction'; params: CubSignParams }): Promise<CubSignResult>;
  /**
   * Sign without broadcasting, using active authority only.
   * Rejects if the transaction needs owner authority. `broadcasted` is always false.
   */
  request(args: { method: 'bts_signActiveTransaction'; params: CubSignParams }): Promise<CubSignResult>;
  request(args: { method: 'bts_signAndBroadcast'; params: CubSignParams }): Promise<CubSignResult>;
  request(args: { method: 'bts_signMessage'; params: CubSignMessageParams }): Promise<CubSignMessageResult>;
  /**
   * ECDH with the account's memo private key. The key never leaves the wallet.
   * Every call opens a confirmation window. `sealChatKey` also returns the new
   * symmetric chat key to the site after approval; that is not the memo key.
   */
  request(args: { method: 'bts_memoCrypt'; params: CubMemoCryptParams }): Promise<{
    from?: string; to?: string; from_key?: string; to_key?: string; nonce?: string; cipher?: string; text?: string; chatKey?: string;
  }>;
  /**
   * Opens the in-wallet screen for updating a phrase or private key.
   * The page cannot send or receive secrets. `{ opened: true }` only means the screen opened.
   */
  request(args: { method: 'bts_openAccountRekey'; params?: { account?: string } }): Promise<{ opened: true }>;
  request(args: { method: string; params?: unknown }): Promise<unknown>;

  /** `lock` and `unlock` are fired with no payload. */
  on(event: 'lock' | 'unlock', fn: (data: undefined) => void): void;
  on(event: 'chainChanged', fn: (data: CubChainChangedData) => void): void;
  /**
   * The accounts this site can see changed (active account switched, connected / disconnected in the
   * wallet, account removed, network switched). Same shape and order as `bts_accounts`: the wallet's
   * current account is first when it is authorized for this site. Not fired when the wallet switches to
   * an account that is not authorized for the site.
   */
  on(event: 'accountsChanged', fn: (data: CubAccount[]) => void): void;
  on(event: string, fn: (data: unknown) => void): void;
  removeListener(event: string, fn: (data: unknown) => void): void;
}

declare global {
  interface Window {
    bitshares?: CubWalletProvider;
  }
  interface WindowEventMap {
    /** Dispatched on `window` after `window.bitshares` is installed. */
    'bitshares#initialized': Event;
  }
}

export {};
