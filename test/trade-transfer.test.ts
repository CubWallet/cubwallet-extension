import { describe, it, expect } from 'vitest';
import {
  transferOp, validateTransfer, parseTransferAmount, toInputAmount, transferFeeParams, estimateTransferFee, maxSendable,
  normalizeAccountName, type TransferInput,
} from '../apps/trade/src/lib/transfer';

const me = { id: '1.2.100', name: 'alice' };
const bob = { id: '1.2.200', name: 'bob-1' };
const base = (o: Partial<TransferInput> = {}): TransferInput => ({
  from: me, recipientInput: 'bob-1', recipient: bob, asset: { id: '1.3.5589', precision: 6 },
  amountInput: '1.5', memo: '', balance: 2_000_000n, coreBalance: 100_000n, fee: 20_000n, ...o,
});
const errs = (o: Partial<TransferInput>) => { const r = validateTransfer(base(o)); return r.ok ? {} : r.errors; };

describe('trade transfer: operation builder', () => {
  it('builds a plain transfer op without fee (wallet fills it) and without memo when empty', () => {
    expect(transferOp('1.2.100', '1.2.200', { amount: 1500000n, asset_id: '1.3.5589' })).toEqual([
      'transfer', { from: '1.2.100', to: '1.2.200', amount: { amount: '1500000', asset_id: '1.3.5589' }, extensions: [] },
    ]);
    expect(transferOp('1.2.100', '1.2.200', { amount: 1n, asset_id: '1.3.0' }, '   ')[1]).not.toHaveProperty('memo');
  });
  it('passes a memo as a plaintext string (encrypted by the wallet service worker)', () => {
    const [, d] = transferOp('1.2.100', '1.2.200', { amount: 1n, asset_id: '1.3.0' }, 'hi 你好');
    expect(d.memo).toBe('hi 你好');
    expect(d).not.toHaveProperty('fee');
  });
  it('valid input yields the op', () => {
    const r = validateTransfer(base({ memo: 'invoice 42', recipientInput: '  Bob-1 ' }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.amount).toBe(1_500_000n);
      expect(r.op).toEqual(['transfer', { from: '1.2.100', to: '1.2.200', amount: { amount: '1500000', asset_id: '1.3.5589' }, extensions: [], memo: 'invoice 42' }]);
    }
  });
});

describe('trade transfer: validation', () => {
  it('recipient: empty, invalid, pending lookup, missing on chain, self', () => {
    expect(errs({ recipientInput: '' }).recipient).toBe('recipient_empty');
    expect(errs({ recipientInput: '1bad', recipient: undefined }).recipient).toBe('recipient_invalid');
    expect(errs({ recipient: undefined }).recipient).toBe('recipient_pending');
    expect(errs({ recipient: 'missing' }).recipient).toBe('recipient_missing');
    expect(errs({ recipientInput: 'Alice', recipient: me }).recipient).toBe('recipient_self');
    expect(normalizeAccountName('  Foo.Bar ')).toBe('foo.bar');
  });
  it('amount: format, precision, zero, empty', () => {
    expect(errs({ amountInput: '' }).amount).toBe('amount_empty');
    expect(errs({ amountInput: '1.2.3' }).amount).toBe('amount_format');
    expect(errs({ amountInput: '-1' }).amount).toBe('amount_format');
    expect(errs({ amountInput: '0.0000001' }).amount).toBe('amount_precision');
    expect(errs({ amountInput: '0' }).amount).toBe('amount_zero');
    expect(errs({ amountInput: '1,000' , balance: 10n ** 12n }).amount).toBeUndefined();
    expect(errs({ asset: { id: '1.3.1', precision: 0 }, amountInput: '1.5' }).amount).toBe('amount_precision');
    expect(errs({ asset: null }).asset).toBe('asset_missing');
  });
  it('insufficient balance and fee', () => {
    expect(errs({ amountInput: '2.000001' }).amount).toBe('insufficient');
    expect(errs({ amountInput: '2' }).amount).toBeUndefined();
    // non-BTS asset, not enough BTS for the fee
    expect(errs({ amountInput: '1', coreBalance: 19_999n }).amount).toBe('insufficient_fee');
    // BTS: amount + fee must fit the balance
    const bts = { asset: { id: '1.3.0', precision: 5 }, balance: 1_000_000n, coreBalance: 1_000_000n };
    expect(errs({ ...bts, amountInput: '10' }).amount).toBe('insufficient_fee');
    expect(errs({ ...bts, amountInput: '9.8' }).amount).toBeUndefined();
    // unknown fee: only the balance check applies
    expect(errs({ ...bts, amountInput: '10', fee: null }).amount).toBeUndefined();
  });
  it('memo length', () => {
    expect(errs({ memo: 'x'.repeat(2049) }).memo).toBe('memo_too_long');
  });
});

describe('trade transfer: amounts and fees', () => {
  it('parses amounts to satoshis', () => {
    expect(parseTransferAmount('1.5', 5)).toEqual({ ok: true, value: 150000n });
    expect(parseTransferAmount('.5', 2)).toEqual({ ok: true, value: 50n });
    expect(parseTransferAmount('1,234.56', 2)).toEqual({ ok: true, value: 123456n });
    expect(parseTransferAmount('9223372036854775808', 0)).toEqual({ ok: false, error: 'amount_too_large' });
  });
  it('formats max back into the input box', () => {
    expect(toInputAmount(150000n, 5)).toBe('1.5');
    expect(toInputAmount(123n, 0)).toBe('123');
    expect(toInputAmount(1n, 8)).toBe('0.00000001');
    expect(toInputAmount(0n, 5)).toBe('0');
  });
  it('reads transfer fee params from global properties with scale', () => {
    const gp = { parameters: { current_fees: { scale: 10000, parameters: [[0, { fee: 86869, price_per_kbyte: 38608 }], [1, { fee: 1 }]] } } };
    expect(transferFeeParams(gp)).toEqual({ fee: 86869n, pricePerKbyte: 38608n });
    expect(transferFeeParams({ parameters: { current_fees: { scale: 20000, parameters: [[0, { fee: 100, price_per_kbyte: 10 }]] } } })).toEqual({ fee: 200n, pricePerKbyte: 20n });
    expect(transferFeeParams({})).toBeNull();
  });
  it('estimates memo data fee and max sendable', () => {
    const p = { fee: 1000n, pricePerKbyte: 1024n };
    expect(estimateTransferFee(p)).toBe(1000n);
    // 'hi' -> 4+2=6 bytes -> 16 cipher; 33+33+8+1+16 = 91 bytes
    expect(estimateTransferFee(p, 'hi')).toBe(1091n);
    expect(maxSendable('1.3.0', 5000n, 1091n)).toBe(3909n);
    expect(maxSendable('1.3.0', 500n, 1091n)).toBe(0n);
    expect(maxSendable('1.3.5589', 5000n, 1091n)).toBe(5000n);
  });
});
