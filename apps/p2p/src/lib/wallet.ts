/**
 * CubWallet 扩展（window.bitshares）。页面只请求连接和签名，不接触私钥。
 * 放币、提现和裁决走 bts_signTransaction 只签名不广播，并可在已有部分签名上补签。
 * 登录和关键动作存证走 bts_signMessage。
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

export interface SignedTx {
  ref_block_num: number;
  ref_block_prefix: number;
  expiration: string;
  operations: unknown[];
  extensions: unknown[];
  signatures: string[];
}

export interface SignResult {
  txid: string;
  broadcasted: boolean;
  signed_transaction: SignedTx;
  signed?: SignedTx;
  addedSignatures?: string[];
  weightSatisfied?: boolean;
}

export interface SignMessageResult {
  account: Account;
  role: 'memo';
  pubkey: string;
  encoding: 'utf8' | 'hex';
  message: string;
  bytes: string;
  signature: string;
}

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

export async function signAndBroadcast(provider: Provider, operations: Operation[]): Promise<SignResult> {
  return provider.request({ method: 'bts_signAndBroadcast', params: { operations } }) as Promise<SignResult>;
}

/** 只签名不广播。传入 operations 时由钱包补全费用和引用块；传入 transaction 时按原交易补签。 */
export async function signTransaction(provider: Provider, params: { operations?: Operation[]; transaction?: SignedTx; signers?: string[] }): Promise<SignResult> {
  const result = await provider.request({ method: 'bts_signTransaction', params }) as SignResult;
  const signed = result.signed ?? result.signed_transaction;
  if (!signed) throw new Error('钱包没有返回已签名交易。请确认已安装支持只签名不广播的小熊钱包。');
  return { ...result, signed, signed_transaction: result.signed_transaction ?? signed, broadcasted: false };
}

export async function signMessage(provider: Provider, message: string, account?: string): Promise<SignMessageResult> {
  const params: { message: string; encoding: 'utf8'; account?: string } = { message, encoding: 'utf8' };
  if (account) params.account = account;
  return provider.request({ method: 'bts_signMessage', params }) as Promise<SignMessageResult>;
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

export async function memoCrypt(provider: Provider, params: { action: 'encrypt' | 'decrypt' | 'sealChatKey' | 'openChatKey'; account?: string; peer: string; purpose: string; text?: string; nonce?: string; cipher?: string }): Promise<MemoCryptResult> {
  return provider.request({ method: 'bts_memoCrypt', params }) as Promise<MemoCryptResult>;
}
