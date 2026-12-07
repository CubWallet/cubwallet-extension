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
}

export interface CubAccount {
  /** BitShares account id, e.g. "1.2.0" */
  id: string;
  /** On-chain account name */
  name: string;
}

/** A BitShares operation: [typeName or typeId, payload]. */
export type CubOperation = [string | number, Record<string, unknown>];

export interface CubSignParams {
  /**
   * 1–2100 operations. The wallet fills missing/zero fees, the reference block
   * and the transaction expiration (about 10 minutes after the current head).
   * Nested `proposal_create.proposed_ops` counts toward the same limits
   * (max 2100 ops per level, max 3 levels of nesting).
   */
  operations: CubOperation[];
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
}

export interface CubChainChangedData {
  chainId: string;
  network: CubNetworkId;
}

export interface CubWalletProvider {
  readonly isCubWallet: true;
  /** Compatibility flag for dApps written against BTS Wallet ≤ 0.16 */
  readonly isBtsWallet: true;

  request(args: { method: 'bts_chainId'; params?: unknown }): Promise<CubChainIdResult>;
  request(args: { method: 'bts_accounts'; params?: unknown }): Promise<CubAccount[]>;
  request(args: { method: 'bts_requestAccounts'; params?: unknown }): Promise<CubAccount[]>;
  request(args: { method: 'bts_signTransaction'; params: CubSignParams }): Promise<CubSignResult>;
  request(args: { method: 'bts_signAndBroadcast'; params: CubSignParams }): Promise<CubSignResult>;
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
