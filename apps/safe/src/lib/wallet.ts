/**
 * 通过页面注入的 window.bitshares 调用小熊钱包。页面不接触私钥。
 */
export const MAINNET_CHAIN_ID = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';

export interface Provider {
  isCubWallet?: boolean;
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on(event: string, fn: (d: unknown) => void): void;
  removeListener(event: string, fn: (d: unknown) => void): void;
}

export interface Account { id: string; name: string }

export interface SignedTx {
  ref_block_num: number;
  ref_block_prefix: number;
  expiration: string;
  operations: unknown[];
  extensions: unknown[];
  signatures: string[];
}

export interface CosignResult {
  signed?: SignedTx;
  signed_transaction: SignedTx;
  txid: string;
  addedSignatures?: string[];
  weightSatisfied?: boolean;
  broadcasted: boolean;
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

export function walletMissingMessage(): string {
  return '未检测到小熊钱包。请安装 CubWallet v0.42.0 或更新版本，刷新本页后再补签。页面不会要求你粘贴私钥。';
}

export function walletUnauthorizedMessage(): string {
  return '小熊钱包尚未授权本页。请先点击「连接钱包」，并在扩展确认窗口中同意。';
}

export async function requestAccounts(provider: Provider): Promise<Account[]> {
  return provider.request({ method: 'bts_requestAccounts' }) as Promise<Account[]>;
}

export async function connectedAccounts(provider: Provider): Promise<Account[]> {
  return provider.request({ method: 'bts_accounts' }) as Promise<Account[]>;
}

export async function chainInfo(provider: Provider): Promise<{ chainId: string; network: string; mainnet: boolean }> {
  const result = await provider.request({ method: 'bts_chainId' }) as { chainId: string; network: string };
  return { chainId: result.chainId, network: result.network, mainnet: result.chainId === MAINNET_CHAIN_ID };
}

export async function encryptMemo(provider: Provider, from: string, to: string, text: string): Promise<{ from: string; to: string; nonce: string; cipher: string }> {
  const result = await provider.request({
    method: 'bts_memoCrypt',
    params: { action: 'encrypt', account: from, peer: to, purpose: '多签转账备注', text },
  }) as { from?: string; to?: string; nonce?: string; cipher?: string };
  if (!result.from || !result.to || !result.nonce || !result.cipher) throw new Error('钱包没有返回完整的加密备注');
  return { from: result.from, to: result.to, nonce: result.nonce, cipher: result.cipher };
}

export async function cosignTransaction(provider: Provider, transaction: SignedTx, signers?: string[]): Promise<CosignResult> {
  const params: { transaction: SignedTx; signers?: string[] } = { transaction };
  if (signers?.length) params.signers = signers;
  const result = await provider.request({ method: 'bts_signTransaction', params }) as CosignResult;
  const signed = result.signed ?? result.signed_transaction;
  if (!signed) throw new Error('钱包没有返回已签名交易。请确认已安装 CubWallet v0.42.0，该版本支持按原交易补签。');
  return { ...result, signed, signed_transaction: result.signed_transaction ?? signed };
}

export function b64ToHex(b64: string): string {
  const raw = atob(b64);
  let hex = '';
  for (let i = 0; i < raw.length; i++) hex += raw.charCodeAt(i).toString(16).padStart(2, '0');
  return hex;
}
