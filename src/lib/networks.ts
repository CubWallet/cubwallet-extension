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
  /** block explorer base (hash routes #/txs/<id>, #/operations/<id>, #/accounts/<name>); '' = none */
  explorer: string;
}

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
      'wss://node.xbts.io/ws',
      'wss://api.dex.trading/',
      'wss://cloud.xbts.io/ws',
      'wss://public.xbts.io/ws',
      'wss://btsws.roelandp.nl/ws',
    ],
    faucet: 'https://faucet.xbts.io',
    explorer: 'https://blocksights.info',
  },
  testnet: {
    id: 'testnet',
    label: 'BitShares 测试网',
    chainId: '39f5e2ede1f8bc1a3a54a7914414e3779e33193f1f5693510e73cb7a87617447',
    prefix: 'TEST',
    coreSymbol: 'TEST',
    nodes: ['wss://testnet.dex.trading/', 'wss://testnet.xbts.io/ws'],
    faucet: '',
    explorer: '',
  },
};

export function explorerUrl(n: NetworkId, kind: 'txs' | 'operations' | 'accounts', id: string): string | null {
  const base = NETWORKS[n].explorer;
  return base ? `${base}/#/${kind}/${encodeURIComponent(id)}` : null;
}
