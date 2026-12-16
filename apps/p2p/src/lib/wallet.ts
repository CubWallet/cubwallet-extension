/**
 * CubWallet 扩展（window.bitshares）。页面只请求连接和签名，不接触私钥。
 * 用户确认后，页面把构造好的操作交给钱包签名。页面不保存私钥。
 */
export const MAINNET_CHAIN_ID = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';

export interface Provider {
  isBtsWallet?: boolean;
  isCubWallet?: boolean;
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on(event: string, fn: (d: unknown) => void): void;
  removeListener(event: string, fn: (d: unknown) => void): void;
}
export interface Account { id: string; name: string }
export type Operation = [string, Record<string, unknown>];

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

export async function chainInfo(provider: Provider): Promise<{ chainId: string; network: string; mainnet: boolean }> {
  const result = await provider.request({ method: 'bts_chainId' }) as { chainId: string; network: string };
  return { chainId: result.chainId, network: result.network, mainnet: result.chainId === MAINNET_CHAIN_ID };
}

export const connectedAccounts = (provider: Provider): Promise<Account[]> => provider.request({ method: 'bts_accounts' }) as Promise<Account[]>;
export const requestAccounts = (provider: Provider): Promise<Account[]> => provider.request({ method: 'bts_requestAccounts' }) as Promise<Account[]>;

export async function signAndBroadcast(provider: Provider, operations: Operation[]): Promise<{ txid: string; broadcasted: boolean }> {
  return provider.request({ method: 'bts_signAndBroadcast', params: { operations } }) as Promise<{ txid: string; broadcasted: boolean }>;
}

export interface MemoCryptResult {
  from?: string;
  to?: string;
  from_key?: string;
  to_key?: string;
  nonce?: string;
  cipher?: string;
  text?: string;
  chatKey?: string;
}

/** 旧钱包没有这个方法时抛出带「不支持的方法」的错误。私钥不会出现在返回值里。 */
export async function memoCrypt(provider: Provider, params: { action: 'encrypt' | 'decrypt' | 'sealChatKey' | 'openChatKey'; account?: string; peer: string; purpose: string; text?: string; nonce?: string; cipher?: string }): Promise<MemoCryptResult> {
  return provider.request({ method: 'bts_memoCrypt', params }) as Promise<MemoCryptResult>;
}
