import type { AccountMeta, BalanceView, BrainKeyHit, Contact } from '../../../../src/lib/messages';
import type { NetworkId } from '../../../../src/lib/networks';
import type { Language } from '../../../../src/lib/settings';
import type { HistoryItem } from '../../../../src/lib/history';

export type { AccountMeta, BalanceView, BrainKeyHit, Contact, NetworkId, Language, HistoryItem };

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface MobileMeta {
  network: NetworkId;
  accounts: AccountMeta[];
  selected: Partial<Record<NetworkId, string>>;
  autoLockMinutes: number;
}

export type Permissions = Record<string, Partial<Record<NetworkId, string[]>>>;

export interface HistoryRow {
  id: string;
  time?: string;
  summary: string;
  brief: string;
  direction?: 'in' | 'out' | 'self';
  opId: number;
}

export interface ApprovalRequest {
  id: string;
  kind: 'connect' | 'sign' | 'message';
  origin: string;
  network: NetworkId;
  accountName?: string;
  accountId?: string;
  summaries?: string[];
  feeText?: string;
  messageText?: string | null;
  broadcast?: boolean;
  requiresOwner?: boolean;
}

export interface BrowserTab {
  id: string;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface WalletSnapshot {
  initialized: boolean;
  unlocked: boolean;
  network: NetworkId;
  accounts: AccountMeta[];
  selectedAccountId: string | null;
  autoLockMinutes: number;
  node: string | null;
  language: Language;
  biometricEnabled: boolean;
}

export interface ChainPort {
  connectedUrl: string | null;
  connect(preferred?: string | null): Promise<void>;
  close(): void;
  setNodes(nodes: string[]): void;
  getAccountByName(name: string): Promise<any | null>;
  getObjects(ids: string[]): Promise<any[]>;
  getAccountBalances(accountId: string): Promise<{ amount: string | number; asset_id: string }[]>;
  getKeyReferences(pubs: string[]): Promise<string[][]>;
  getDynamicGlobalProperties(): Promise<any>;
  getRequiredFees(ops: unknown[], assetId: string): Promise<any[]>;
  lookupAccounts(prefix: string, limit?: number): Promise<[string, string][]>;
  broadcastTransaction(signedTx: unknown): Promise<null>;
  call(api: 'database' | 'network_broadcast' | 'history', method: string, params?: unknown[]): Promise<any>;
}

export const DEFAULT_META: MobileMeta = {
  network: 'mainnet',
  accounts: [],
  selected: {},
  autoLockMinutes: 15,
};

export const SHORTCUTS = [
  { title: 'BitShares Tool', url: 'https://bitshares-tool.deed.page/' },
  { title: 'P2P', url: 'https://p2p.bitface.date/' },
  { title: 'BitShares Scan', url: 'https://bitsharescan.deed.page/' },
] as const;
