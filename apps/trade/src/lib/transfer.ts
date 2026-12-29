/**
 * Transfer (转账) helpers for the portfolio page: pure validation + operation builder.
 * The page never signs: the op goes to the wallet via bts_signAndBroadcast, which fills the fee,
 * encrypts a plaintext memo with the sender's memo key in its service worker, and shows its own
 * confirmation screen. Amounts are integer satoshis (bigint) throughout.
 */
import { accountNameError } from '../../../../src/lib/account-name';
import { opFeeParams } from './fees';
import type { Operation } from './wallet';

export const CORE_ASSET = '1.3.0';
export const MAX_MEMO = 2048;

export type TransferError =
  | 'recipient_empty' | 'recipient_invalid' | 'recipient_missing' | 'recipient_self' | 'recipient_pending'
  | 'asset_missing'
  | 'amount_empty' | 'amount_format' | 'amount_precision' | 'amount_zero' | 'amount_too_large'
  | 'insufficient' | 'insufficient_fee' | 'memo_too_long';

export const TRANSFER_ERRORS: Record<TransferError, [string, string]> = {
  recipient_empty: ['请输入收款账户', 'Enter a recipient account'],
  recipient_invalid: ['账户名格式不正确', 'That account name is not valid'],
  recipient_missing: ['找不到这个收款账户', 'That recipient account was not found'],
  recipient_self: ['不能转账给自己', 'You cannot transfer to yourself'],
  recipient_pending: ['正在查询收款账户…', 'Looking up the recipient…'],
  asset_missing: ['请选择资产', 'Select an asset'],
  amount_empty: ['请输入金额', 'Enter an amount'],
  amount_format: ['金额格式不正确', 'That amount is not valid'],
  amount_precision: ['小数位数超过该资产允许的精度', 'Too many decimal places for this asset'],
  amount_zero: ['金额必须大于 0', 'Amount must be greater than 0'],
  amount_too_large: ['金额过大', 'That amount is too large'],
  insufficient: ['余额不足', 'Insufficient balance'],
  insufficient_fee: ['BTS 余额不足以支付网络手续费', 'Not enough BTS for the network fee'],
  memo_too_long: ['备注太长', 'That memo is too long'],
};

/** Account names are case-insensitive for input; the chain stores lowercase. */
export const normalizeAccountName = (s: string) => s.trim().toLowerCase();

export type AmountParse = { ok: true; value: bigint } | { ok: false; error: Extract<TransferError, `amount_${string}`> };

/** Parse a typed decimal (thousands commas allowed) into satoshis, with a specific reason on failure. */
export function parseTransferAmount(input: string, precision: number): AmountParse {
  const s = input.trim().replace(/,/g, '');
  if (!s) return { ok: false, error: 'amount_empty' };
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\d+\.$/.test(s) && !/^\.\d+$/.test(s)) return { ok: false, error: 'amount_format' };
  const [i = '', f = ''] = s.split('.');
  if (f.length > precision) return { ok: false, error: 'amount_precision' };
  const v = BigInt((i || '0') + f.padEnd(precision, '0'));
  if (v <= 0n) return { ok: false, error: 'amount_zero' };
  if (v >= 2n ** 63n) return { ok: false, error: 'amount_too_large' };
  return { ok: true, value: v };
}

/** Plain-text display of satoshis for an input box (no thousands separators, trailing zeros trimmed). */
export function toInputAmount(raw: bigint, precision: number): string {
  if (raw <= 0n) return '0';
  const s = raw.toString().padStart(precision + 1, '0');
  const int = s.slice(0, s.length - precision) || '0';
  const frac = precision > 0 ? s.slice(s.length - precision).replace(/0+$/, '') : '';
  return frac ? `${int}.${frac}` : int;
}

export interface FeeParams { fee: bigint; pricePerKbyte: bigint }

/** Transfer fee parameters (op 0) from get_global_properties, with the fee-schedule scale applied. */
export function transferFeeParams(globalProps: any): FeeParams | null {
  return opFeeParams(globalProps, 0);
}

/**
 * Estimated core-asset fee: basic fee + data fee on the packed memo size
 * (from 33 + to 33 + nonce 8 + varint length + AES-CBC ciphertext of 4-byte checksum + text).
 */
export function estimateTransferFee(p: FeeParams, memo?: string): bigint {
  const text = memo ?? '';
  if (!text.length) return p.fee;
  const bytes = new TextEncoder().encode(text).length;
  const cipher = Math.floor((bytes + 4) / 16 + 1) * 16;
  const varint = cipher < 128 ? 1 : cipher < 16384 ? 2 : 3;
  const size = BigInt(33 + 33 + 8 + varint + cipher);
  return p.fee + (size * p.pricePerKbyte) / 1024n;
}

/** Largest sendable amount: the whole balance, minus the fee when sending BTS itself. */
export function maxSendable(assetId: string, balance: bigint, fee: bigint): bigint {
  if (assetId !== CORE_ASSET) return balance > 0n ? balance : 0n;
  const m = balance - fee;
  return m > 0n ? m : 0n;
}

export function transferOp(from: string, to: string, amount: { amount: bigint; asset_id: string }, memo?: string): Operation {
  const d: Record<string, unknown> = { from, to, amount: { amount: amount.amount.toString(), asset_id: amount.asset_id }, extensions: [] };
  // Plaintext string: the wallet's service worker encrypts it with the sender's memo key.
  if (memo != null && memo.trim().length) d.memo = memo;
  return ['transfer', d];
}

export interface TransferInput {
  from: { id: string; name: string };
  recipientInput: string;
  /** Chain lookup of the normalized recipient name: account, 'missing', or undefined while pending. */
  recipient: { id: string; name: string } | 'missing' | undefined;
  asset: { id: string; precision: number } | null;
  amountInput: string;
  memo: string;
  balance: bigint;
  coreBalance: bigint;
  /** Estimated fee in BTS satoshis; null when unknown (fee check skipped, the wallet still validates). */
  fee: bigint | null;
}

export type TransferCheck =
  | { ok: true; op: Operation; amount: bigint; to: { id: string; name: string } }
  | { ok: false; errors: Partial<Record<'recipient' | 'asset' | 'amount' | 'memo', TransferError>> };

export function validateTransfer(x: TransferInput): TransferCheck {
  const errors: Partial<Record<'recipient' | 'asset' | 'amount' | 'memo', TransferError>> = {};
  const name = normalizeAccountName(x.recipientInput);
  if (!name) errors.recipient = 'recipient_empty';
  else if (accountNameError(name)) errors.recipient = 'recipient_invalid';
  else if (name === x.from.name) errors.recipient = 'recipient_self';
  else if (x.recipient === undefined) errors.recipient = 'recipient_pending';
  else if (x.recipient === 'missing') errors.recipient = 'recipient_missing';
  else if (x.recipient.id === x.from.id) errors.recipient = 'recipient_self';

  let amount = 0n;
  if (!x.asset) errors.asset = 'asset_missing';
  else {
    const p = parseTransferAmount(x.amountInput, x.asset.precision);
    if (!p.ok) errors.amount = p.error;
    else {
      amount = p.value;
      const fee = x.fee ?? 0n;
      if (amount > x.balance) errors.amount = 'insufficient';
      else if (x.asset.id === CORE_ASSET ? amount + fee > x.balance : fee > x.coreBalance) errors.amount = 'insufficient_fee';
    }
  }
  if (x.memo.length > MAX_MEMO) errors.memo = 'memo_too_long';

  if (Object.keys(errors).length || !x.asset || !x.recipient || x.recipient === 'missing') return { ok: false, errors };
  const to = x.recipient;
  return { ok: true, amount, to, op: transferOp(x.from.id, to.id, { amount, asset_id: x.asset.id }, x.memo) };
}
