import type { PayMethod } from './format';

export type Role = 'user' | 'merchant' | 'arbiter' | 'platform';
export type AdSide = 'sell' | 'buy';
export type AdStatus = 'open' | 'closed';

export type OrderStatus =
  | 'pending_accept'
  | 'pending_pay'
  | 'paid'
  | 'releasing'
  | 'pending_chain'
  | 'pending_fiat'
  | 'pending_confirm'
  | 'disputed'
  | 'ruling'
  | 'completed'
  | 'refunded'
  | 'cancelled';

export interface AuthChallenge {
  challenge: string;
  expires_at: string;
  domain?: string;
}

export interface AuthSession {
  token: string;
  account: string;
  role: Role;
  expires_at?: string;
}

export interface PaymentMethodView {
  type: PayMethod | string;
  detail?: string;
  name?: string;
  account?: string;
}

export interface Ad {
  id: string;
  merchant: string;
  side: AdSide;
  asset: string;
  fiat: string;
  price: string;
  min: string;
  max: string;
  total: string;
  remaining: string;
  pay: PayMethod[];
  pay_secs: number;
  status: AdStatus;
  deposit_account: string;
  trade_account: string;
  arbiter?: string;
  updated_at: number;
  trades?: number;
  completion_rate?: number | null;
}

export interface OrderDeadlines {
  accept?: number;
  pay?: number;
  release?: number;
  fiat?: number;
  confirm?: number;
}

export interface OrderChain {
  incoming_txid?: string;
  incoming_block?: number;
  irreversible: boolean;
  irreversible_block?: number;
  release_txid?: string;
}

export interface UnsignedTx {
  ref_block_num: number;
  ref_block_prefix: number;
  expiration: string;
  operations: unknown[];
  extensions: unknown[];
  signatures: string[];
}

export interface Order {
  id: string;
  ad_id: string;
  side: AdSide;
  merchant: string;
  buyer: string;
  seller: string;
  user: string;
  amount: string;
  asset: string;
  price: string;
  fiat_amount: string;
  pay_method: PayMethod | string;
  status: OrderStatus;
  trade_account: string;
  deposit_account?: string;
  memo: string;
  payment?: PaymentMethodView[];
  deadlines?: OrderDeadlines;
  chain?: OrderChain;
  unsigned_tx?: UnsignedTx;
  dispute?: { reason?: string; opened_at?: number };
  halted?: boolean;
  created_at: number;
  updated_at: number;
}

export interface ChatMessage {
  id: string;
  order_id: string;
  from: string;
  text: string;
  created_at: number;
  kind?: 'chat' | 'evidence' | 'system';
}

export interface MerchantBalance {
  merchant: string;
  trade_account: string;
  deposit_account: string;
  asset: string;
  onchain_balance: string;
  available: string;
  frozen: string;
  pending_withdrawals: string;
  deposit_balance?: string;
  halted?: boolean;
  reconcile_ok?: boolean;
}

export interface DepositAddress {
  trade_account: string;
  trade_account_name?: string;
  deposit_account?: string;
  memo_hint?: string;
}

export interface WithdrawalDraft {
  id?: string;
  amount: string;
  asset: string;
  unsigned_transaction?: UnsignedTx;
  status?: string;
}

export type StreamEvent =
  | { type: 'order'; order: Order }
  | { type: 'message'; order_id: string; message: ChatMessage }
  | { type: 'balance'; balance: MerchantBalance }
  | { type: 'dispute'; order_id: string; status: OrderStatus; order?: Order }
  | { type: 'hello' | 'pong' };

export interface ActionProof {
  message: string;
  signature: string;
  pubkey: string;
  account: string;
}
