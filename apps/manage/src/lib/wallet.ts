/**
 * CubWallet extension provider (window.bitshares). The page only asks the extension
 * to connect and to sign-and-broadcast operations. Private keys never touch this page.
 */
import { NETWORKS, type NetworkId } from '../../../../src/lib/networks';
import { OPS_BY_ID, type Operation as ChainOp } from '../../../../src/lib/ops';

export interface Provider {
  isCubWallet?: boolean;
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on(event: string, fn: (d: unknown) => void): void;
  removeListener(event: string, fn: (d: unknown) => void): void;
}
export interface Account { id: string; name: string }
export type NamedOp = [string, Record<string, unknown>];

export function getProvider(): Provider | null {
  return (window as unknown as { bitshares?: Provider }).bitshares ?? null;
}

export function waitForProvider(ms = 1500): Promise<Provider | null> {
  const found = getProvider();
  if (found) return Promise.resolve(found);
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
