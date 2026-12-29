export type NetworkId = 'mainnet' | 'testnet';

export interface Network {
  id: NetworkId;
  label: string;
  chainId: string;
  prefix: string;
  coreSymbol: string;
  nodes: string[];
  /** public registration faucet (bitshares-ui compatible POST /api/v1/accounts); '' = none known */
  faucet: string;
}

/** Whether the existing create-account flow can submit a new name on this network. */
export function canSubmitAccountCreate(id: NetworkId): boolean {
  return NETWORKS[id].faucet.length > 0;
}

/** Label shown in the wallet UI. `Network.label` stays the Chinese chain name used in stored data. */
export function networkTitle(id: NetworkId, lang: 'zh' | 'en'): string {
  if (lang === 'en') return id === 'testnet' ? 'BitShares Testnet' : 'BitShares Mainnet';
  return id === 'testnet' ? 'BitShares 测试网' : 'BitShares 主网';
}

/** Built-in loopback witness / API node used for local development. */
export const LOCAL_NODE_URL = 'ws://127.0.0.1:8090';

export const NETWORKS: Record<NetworkId, Network> = {
  mainnet: {
    id: 'mainnet',
    label: 'BitShares 主网',
    chainId: '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8',
    prefix: 'BTS',
    coreSymbol: 'BTS',
    nodes: [
      'wss://api.bitshares.dev',
      'wss://api.bts.mobi/ws',
      'wss://dex.iobanker.com/ws',
      'wss://api.dex.trading/',
      LOCAL_NODE_URL,
    ],
    faucet: 'http://34.182.28.26/api/v1/accounts',
  },
  testnet: {
    id: 'testnet',
    label: 'BitShares 测试网',
    chainId: '39f5e2ede1f8bc1a3a54a7914414e3779e33193f1f5693510e73cb7a87617447',
    prefix: 'TEST',
    coreSymbol: 'TEST',
    nodes: ['wss://testnet.dex.trading/', LOCAL_NODE_URL],
    faucet: '',
  },
};

export type PageLocationLike = { hostname?: string; protocol?: string };

function hostnameOf(value: string): string {
  return value.replace(/^\[|\]$/g, '').toLowerCase();
}

/** True for loopback websocket nodes such as `ws://127.0.0.1:8090`. */
export function isLoopbackNodeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = hostnameOf(parsed.hostname);
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return /^(?:wss?:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(String(url ?? ''));
  }
}

/**
 * Local preview, loopback hosts, and the extension manage page may probe a
 * local node. Public websites skip that automatic probe.
 */
export function isLocalManagePage(loc?: PageLocationLike | null): boolean {
  if (!loc) return true;
  const protocol = String(loc.protocol ?? '').toLowerCase();
  if (protocol === 'chrome-extension:' || protocol === 'moz-extension:') return true;
  const host = hostnameOf(String(loc.hostname ?? ''));
  if (!host) return true;
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export function shouldSkipLocalNodeProbe(loc?: PageLocationLike | null): boolean {
  return !isLocalManagePage(loc);
}

/** Drop automatic loopback probes on public sites; keep user-pinned URLs separately. */
export function nodesForAutoProbe(nodes: string[], loc?: PageLocationLike | null): string[] {
  if (!shouldSkipLocalNodeProbe(loc)) return [...nodes];
  return nodes.filter((url) => !isLoopbackNodeUrl(url));
}
