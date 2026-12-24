/**
 * CubWallet provider. On the public website this is window.bitshares.
 * On the bundled extension page there is no content script, so the same API
 * talks to the background over the internal runtime channel.
 * The page only asks the extension to connect and to sign-and-broadcast operations.
 * Private keys never touch this page.
 */
import { NETWORKS, type NetworkId } from '../../../../src/lib/networks';
import { OPS_BY_ID, type Operation as ChainOp } from '../../../../src/lib/ops';
import {
  MANAGE_EVENT_TYPE,
  MANAGE_RPC_TYPE,
  extensionRuntime,
  isExtensionManageContext,
  type ExtensionRuntimeLike,
} from '../../../../src/lib/manage-bridge';

export interface Provider {
  isCubWallet?: boolean;
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on(event: string, fn: (d: unknown) => void): void;
  removeListener(event: string, fn: (d: unknown) => void): void;
}
export interface Account { id: string; name: string }
export type NamedOp = [string, Record<string, unknown>];

let extensionProvider: Provider | null = null;

export function isExtensionManagePage(
  loc: { protocol?: string } | undefined = typeof location === 'undefined' ? undefined : location,
  runtime: ExtensionRuntimeLike | null = extensionRuntime(),
): boolean {
  return isExtensionManageContext(loc, runtime);
}

function sendRuntimeMessage(runtime: ExtensionRuntimeLike, message: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    try {
      const maybe = runtime.sendMessage!(message, (response) => {
        const err = runtime.lastError?.message;
        if (err) reject(new Error(err));
        else resolve(response);
      });
      if (maybe && typeof (maybe as Promise<unknown>).then === 'function') {
        (maybe as Promise<unknown>).then(resolve, reject);
      }
    } catch (e) {
      reject(e as Error);
    }
  });
}

export function createExtensionManageProvider(runtime: ExtensionRuntimeLike): Provider {
  const listeners = new Map<string, Set<(d: unknown) => void>>();
  const emit = (event: string, data: unknown) => {
    for (const fn of listeners.get(event) ?? []) {
      try { fn(data); } catch { /* ignore */ }
    }
  };

  const request = async (args: { method: string; params?: unknown }): Promise<unknown> => {
    if (!args || typeof args.method !== 'string') throw new Error('method required');
    const raw = await sendRuntimeMessage(runtime, { type: MANAGE_RPC_TYPE, method: args.method, params: args.params });
    const res = raw as { ok?: boolean; result?: unknown; error?: string } | undefined;
    if (!res) throw new Error('扩展后台无响应');
    if (!res.ok) throw new Error(res.error || '扩展请求失败');
    return res.result;
  };

  const refreshAccounts = () => {
    void request({ method: 'bts_accounts' }).then((accs) => emit('accountsChanged', accs), () => emit('accountsChanged', []));
  };

  runtime.onMessage?.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;
    const m = msg as { type?: string; event?: string; data?: unknown };
    if (m.type !== MANAGE_EVENT_TYPE || typeof m.event !== 'string') return;
    if (m.event === 'accountsChanged' || m.event === 'lock' || m.event === 'unlock') {
      if (m.event === 'lock') emit('lock', m.data);
      if (m.event === 'unlock') emit('unlock', m.data);
      if (m.event === 'accountsChanged' && Array.isArray(m.data)) emit('accountsChanged', m.data);
      else refreshAccounts();
      return;
    }
    emit(m.event, m.data);
  });

  return {
    isCubWallet: true,
    request,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeListener(event, fn) {
      listeners.get(event)?.delete(fn);
    },
  };
}

function injectedProvider(): Provider | null {
  return (window as unknown as { bitshares?: Provider }).bitshares ?? null;
}

export function getProvider(): Provider | null {
  if (isExtensionManagePage()) {
    const runtime = extensionRuntime();
    if (!runtime?.sendMessage) return null;
    if (!extensionProvider) extensionProvider = createExtensionManageProvider(runtime);
    return extensionProvider;
  }
  return injectedProvider();
}

export function waitForProvider(ms = 1500): Promise<Provider | null> {
  const found = getProvider();
  if (found) return Promise.resolve(found);
  if (isExtensionManagePage()) return Promise.resolve(getProvider());
  return new Promise((resolve) => {
    const done = () => { window.removeEventListener('bitshares#initialized', done); clearTimeout(timer); resolve(getProvider()); };
    const timer = setTimeout(done, ms);
    window.addEventListener('bitshares#initialized', done);
  });
}

export async function chainInfo(p: Provider): Promise<{ chainId: string; network: NetworkId; mainnet: boolean; node?: string }> {
  const r = await p.request({ method: 'bts_chainId' }) as { chainId: string; network: string; node?: string; url?: string };
  const network: NetworkId = r.chainId === NETWORKS.testnet.chainId || r.network === 'testnet' ? 'testnet' : 'mainnet';
  const node = typeof r.node === 'string' && r.node ? r.node : (typeof r.url === 'string' && r.url ? r.url : undefined);
  return { chainId: r.chainId, network, mainnet: network === 'mainnet', ...(node ? { node } : {}) };
}

export const connectedAccounts = (p: Provider): Promise<Account[]> => p.request({ method: 'bts_accounts' }) as Promise<Account[]>;
export const requestAccounts = (p: Provider): Promise<Account[]> => p.request({ method: 'bts_requestAccounts' }) as Promise<Account[]>;

export function namedOp(op: ChainOp | NamedOp | readonly [number, Record<string, unknown>]): NamedOp {
  const head = op[0];
  const data = { ...(op[1] as Record<string, unknown>) };
  if (typeof head === 'string') return [head, data];
  const name = OPS_BY_ID.get(head)?.name;
  if (!name) throw new Error(`未知操作 ${head}`);
  return [name, data];
}

export async function signAndBroadcast(p: Provider, operations: Array<ChainOp | NamedOp | readonly [number, Record<string, unknown>]>): Promise<{ txid: string; broadcasted: boolean }> {
  return p.request({ method: 'bts_signAndBroadcast', params: { operations: operations.map(namedOp) } }) as Promise<{ txid: string; broadcasted: boolean }>;
}

export const FEE = { amount: 0, asset_id: '1.3.0' };

/** Test helper: drop the cached extension provider between cases. */
export function resetExtensionManageProvider() {
  extensionProvider = null;
}
