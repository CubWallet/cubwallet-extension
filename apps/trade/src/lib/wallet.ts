/**
 * CubWallet extension provider (window.bitshares). The page only asks the extension to connect and to
 * sign-and-broadcast operations; private keys never touch this page. Fees are left empty so the wallet
 * fills them, and the wallet shows its own confirmation screen for every transaction.
 */
import { MAINNET_CHAIN_ID } from './chain';
import { buildLimitOrderUpdate, humanPrice, previewLimitOrderUpdate, type LimitOrderUpdatePreview } from '../../../../src/lib/order-update';
import { buildLimitOrderCreate } from '../../../../src/lib/limit-order';

export interface Provider {
  isBtsWallet?: boolean;
  isCubWallet?: boolean;
  request(args: { method: string; params?: unknown }): Promise<any>;
  on(event: string, fn: (d: unknown) => void): void;
  removeListener(event: string, fn: (d: unknown) => void): void;
}
export interface Account { id: string; name: string }
export type Operation = [string, Record<string, unknown>];

export function getProvider(): Provider | null {
  return ((window as any).bitshares as Provider | undefined) ?? null;
}

/** Wait briefly for the content script to inject the provider. */
export function waitForProvider(ms = 1500): Promise<Provider | null> {
  const p = getProvider();
  if (p) return Promise.resolve(p);
  return new Promise((resolve) => {
    const done = () => { window.removeEventListener('bitshares#initialized', done); clearTimeout(t); resolve(getProvider()); };
    const t = setTimeout(done, ms);
    window.addEventListener('bitshares#initialized', done);
  });
}

export async function chainInfo(p: Provider): Promise<{ chainId: string; network: string; mainnet: boolean }> {
  const r = await p.request({ method: 'bts_chainId' });
  return { chainId: r.chainId, network: r.network, mainnet: r.chainId === MAINNET_CHAIN_ID };
}

export const connectedAccounts = (p: Provider): Promise<Account[]> => p.request({ method: 'bts_accounts' });
export const requestAccounts = (p: Provider): Promise<Account[]> => p.request({ method: 'bts_requestAccounts' });

export async function signAndBroadcast(p: Provider, operations: Operation[]): Promise<{ txid: string; broadcasted: boolean }> {
  return p.request({ method: 'bts_signAndBroadcast', params: { operations } });
}

export interface ActiveSignResult {
  txid: string;
  broadcasted: boolean;
  signed_transaction?: Record<string, unknown>;
  signed?: Record<string, unknown>;
  addedSignatures?: string[];
  weightSatisfied?: boolean;
}

/** Sign a prepared transaction with active authority only. The wallet does not broadcast. */
export async function signActiveTransaction(p: Provider, transaction: unknown, signers?: string[]): Promise<ActiveSignResult> {
  return p.request({ method: 'bts_signActiveTransaction', params: { transaction, ...(signers?.length ? { signers } : {}) } });
}

export const swapOp = (account: string, pool: string, sell: { amount: bigint; asset_id: string }, minReceive: { amount: bigint; asset_id: string }): Operation => [
  'liquidity_pool_exchange',
  { account, pool, amount_to_sell: { amount: sell.amount.toString(), asset_id: sell.asset_id }, min_to_receive: { amount: minReceive.amount.toString(), asset_id: minReceive.asset_id }, extensions: [] },
];

export const limitOrderOp = (
  seller: string,
  sell: { amount: bigint; asset_id: string },
  receive: { amount: bigint; asset_id: string },
  expiration: string,
  takeProfit?: { mode: 'once' | 'loop'; spreadPercent: number; sizePercent: number; expirationSeconds: number } | null,
  fillOrKill = false,
): Operation => {
  const [, data] = buildLimitOrderCreate({
    seller,
    sellAmount: sell.amount.toString(),
    sellAssetId: sell.asset_id,
    receiveAmount: receive.amount.toString(),
    receiveAssetId: receive.asset_id,
    expiration,
    fillOrKill,
    takeProfit: takeProfit ?? null,
  });
  const { fee: _fee, ...rest } = data;
  return ['limit_order_create', rest];
};

export const cancelOrderOp = (account: string, order: string): Operation => ['limit_order_cancel', { fee_paying_account: account, order, extensions: [] }];

export function updateOrderOp(input: {
  seller: string;
  orderId: string;
  sellAssetId: string;
  receiveAssetId: string;
  sellPrecision: number;
  receivePrecision: number;
  forSale: bigint;
  priceBase: bigint;
  priceQuote: bigint;
  nextForSale: bigint;
  nextPrice: string | null;
}): Operation {
  const [name, data] = buildLimitOrderUpdate({ ...input });
  return [name, data];
}

export { humanPrice, previewLimitOrderUpdate };
export type { LimitOrderUpdatePreview };
