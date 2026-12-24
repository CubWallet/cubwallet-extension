/** Shared constants and helpers for the in-extension manage page and the public website. */
import type { NetworkId } from './networks';

export const MANAGE_SITE = 'https://cubwallet.github.io/manage/';
export const MANAGE_PAGE_PATH = 'manage/index.html';
export const MANAGE_RPC_TYPE = 'bts-wallet:manage';
export const MANAGE_EVENT_TYPE = 'bts-wallet:manage-event';
/** Internal approval origin: shown as this wallet, never stored as a dApp permission. */
export const MANAGE_ORIGIN = 'internal:manage';

export const MANAGE_RPC_METHODS = [
  'bts_chainId',
  'bts_accounts',
  'bts_requestAccounts',
  'bts_signTransaction',
  'bts_signAndBroadcast',
  'bts_openAccountRekey',
] as const;

export type ManageRpcMethod = (typeof MANAGE_RPC_METHODS)[number];

export type ManageSection = 'overview' | 'stablecoin' | 'pools' | 'assets' | 'flash' | 'credit' | 'htlc' | 'proposals' | 'governance' | 'vesting' | 'permissions';

export interface ManageLinkOpts {
  account?: string;
  network: NetworkId | string;
  section?: ManageSection;
  asset?: string;
  pool?: string;
  mode?: string;
}

export interface ExtensionRuntimeLike {
  getURL?: (path: string) => string;
  sendMessage?: (message: unknown, callback?: (response: unknown) => void) => Promise<unknown> | void;
  lastError?: { message?: string };
  onMessage?: {
    addListener: (fn: (msg: unknown, sender: unknown, sendResponse: (r?: unknown) => void) => void) => void;
    removeListener: (fn: (msg: unknown, sender: unknown, sendResponse: (r?: unknown) => void) => void) => void;
  };
}

export function manageHashQuery(opts: ManageLinkOpts): string {
  const section = opts.section ?? 'overview';
  const account = (opts.account ?? '').trim();
  const path = account ? `#/${section}/${encodeURIComponent(account)}` : `#/${section}`;
  const q = new URLSearchParams();
  q.set('network', opts.network === 'testnet' ? 'testnet' : 'mainnet');
  if (opts.asset) q.set('asset', opts.asset);
  if (opts.pool) q.set('pool', opts.pool);
  if (opts.mode) q.set('mode', opts.mode);
  return `${path}?${q.toString()}`;
}

export function onlineManageUrl(opts: ManageLinkOpts): string {
  return `${MANAGE_SITE}${manageHashQuery(opts)}`;
}

export function readonlyShareUrl(hash: string, site = MANAGE_SITE): string {
  const raw = (hash || '#/overview').trim() || '#/overview';
  const normalized = raw.startsWith('#') ? raw : `#${raw.replace(/^\/*/, '/')}`;
  return `${site}${normalized}`;
}

export function extensionRuntime(scope: typeof globalThis = globalThis): ExtensionRuntimeLike | null {
  const g = scope as typeof globalThis & {
    browser?: { runtime?: ExtensionRuntimeLike };
    chrome?: { runtime?: ExtensionRuntimeLike };
  };
  return g.browser?.runtime ?? g.chrome?.runtime ?? null;
}

export function extensionTabsCreate(scope: typeof globalThis = globalThis): ((opts: { url: string }) => void) | null {
  const g = scope as typeof globalThis & {
    browser?: { tabs?: { create?: (o: { url: string }) => void } };
    chrome?: { tabs?: { create?: (o: { url: string }) => void } };
  };
  return g.chrome?.tabs?.create ?? g.browser?.tabs?.create ?? null;
}

/** chrome-extension://<id>/manage/index.html or moz-extension://<uuid>/manage/index.html */
export function localManagePageUrl(getURL: (path: string) => string): string {
  return getURL(MANAGE_PAGE_PATH);
}

export function localManageUrl(opts: ManageLinkOpts, getURL?: (path: string) => string): string | null {
  const resolve = getURL ?? extensionRuntime()?.getURL;
  if (typeof resolve !== 'function') return null;
  try {
    return `${localManagePageUrl(resolve)}${manageHashQuery(opts)}`;
  } catch {
    return null;
  }
}

export function manageEntryUrl(opts: ManageLinkOpts, getURL?: (path: string) => string): string {
  return localManageUrl(opts, getURL) ?? onlineManageUrl(opts);
}

export function isExtensionProtocol(protocol: string | undefined | null): boolean {
  return protocol === 'chrome-extension:' || protocol === 'moz-extension:';
}

export function isManagePageUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (!isExtensionProtocol(parsed.protocol)) return false;
    return /\/manage\/index\.html$/i.test(parsed.pathname) || /\/manage\/?$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isManageRpcMethod(method: string): method is ManageRpcMethod {
  return (MANAGE_RPC_METHODS as readonly string[]).includes(method);
}

export function isManageRpcRequest(msg: unknown): msg is { type: typeof MANAGE_RPC_TYPE; method: string; params?: unknown } {
  if (!msg || typeof msg !== 'object') return false;
  const m = msg as { type?: unknown; method?: unknown };
  return m.type === MANAGE_RPC_TYPE && typeof m.method === 'string';
}

export function isManageOrigin(origin: string | undefined | null): boolean {
  return origin === MANAGE_ORIGIN;
}

export function isExtensionManageContext(loc: { protocol?: string } | undefined, runtime: ExtensionRuntimeLike | null): boolean {
  return isExtensionProtocol(loc?.protocol) && typeof runtime?.sendMessage === 'function';
}
