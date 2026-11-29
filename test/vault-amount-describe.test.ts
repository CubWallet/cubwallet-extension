import { describe, it, expect } from 'vitest';
import { createVault, unlockVault, DEFAULT_ITERATIONS } from '../src/lib/vault';
import { formatAmount, parseAmount } from '../src/lib/amount';
import { describeTransaction } from '../src/lib/describe';
import { deserializeTransaction, normalizeOperations, serializeTransaction } from '../src/lib/ops';

describe('vault', () => {
  it('PBKDF2 600k + AES-GCM round trip, KDF params stored, wrong password fails', async () => {
    const data = { accounts: [{ id: '1.2.5', name: 'x', chainId: 'c', keys: [{ role: 'active' as const, priv: 'aa'.repeat(32), pub: 'BTSx' }] }] };
    const { blob } = await createVault('correct horse', data);
    expect(blob.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: DEFAULT_ITERATIONS });
    expect(DEFAULT_ITERATIONS).toBeGreaterThanOrEqual(600_000);
    expect(blob.cipher.name).toBe('AES-GCM');
    expect(JSON.stringify(blob)).not.toContain('aa'.repeat(32));
    const { data: back } = await unlockVault('correct horse', blob);
    expect(back).toEqual(data);
    await expect(unlockVault('wrong', blob)).rejects.toThrow('密码错误');
    // tampering is detected by GCM
    const tampered = { ...blob, ciphertext: blob.ciphertext.slice(0, -4) + (blob.ciphertext.endsWith('AAAA') ? 'BBBB' : 'AAAA') };
    await expect(unlockVault('correct horse', tampered)).rejects.toThrow();
  });
});

describe('amount', () => {
  it('formats without floating point', () => {
    expect(formatAmount('13628907401', 5)).toBe('136,289.07401');
    expect(formatAmount('1', 5)).toBe('0.00001');
    expect(formatAmount('-500', 2)).toBe('-5');
    expect(formatAmount('9223372036854775807', 8)).toBe('92,233,720,368.54775807');
  });
  it('parses exactly', () => {
    expect(parseAmount('0.00001', 5)).toBe(1n);
    expect(parseAmount('0.1', 8)).toBe(10000000n);
    expect(() => parseAmount('0.000001', 5)).toThrow();
    expect(() => parseAmount('1e5', 5)).toThrow();
    expect(() => parseAmount('0', 5)).toThrow();
  });
});

describe('describe / risk', () => {
  const fee = { amount: '100', asset_id: '1.3.0' };
  const r = { accounts: { '1.2.5': 'alice', '1.2.6': 'bob' }, assets: { '1.3.0': { symbol: 'BTS', precision: 5 } }, myAccounts: ['1.2.5'] };
  const decode = (ops: any) => deserializeTransaction(serializeTransaction({ ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: normalizeOperations(ops), extensions: [] }));
  it('transfer is normal and shows human amounts', () => {
    const d = describeTransaction(decode([['transfer', { fee, from: '1.2.5', to: '1.2.6', amount: { amount: '150000', asset_id: '1.3.0' }, extensions: [] }]]), r);
    expect(d.risk).toBe('normal');
    expect(d.ops[0]!.rows).toContainEqual(['金额 (amount)', '1.5 BTS [1.3.0]']);
  });
  it('account_update with owner is high risk', () => {
    const d = describeTransaction(decode([['account_update', { fee, account: '1.2.5', owner: { weight_threshold: 1, account_auths: [['1.2.6', 1]], key_auths: [], address_auths: [] }, extensions: [] }]]), r);
    expect(d.risk).toBe('high');
    expect(d.ops[0]!.warnings.join()).toContain('OWNER');
  });
  it('reducing collateral is high risk; reserve is high risk', () => {
    expect(describeTransaction(decode([['call_order_update', { fee, funding_account: '1.2.5', delta_collateral: { amount: '-1', asset_id: '1.3.0' }, delta_debt: { amount: '0', asset_id: '1.3.0' }, extensions: {} }]]), r).risk).toBe('high');
    expect(describeTransaction(decode([['asset_reserve', { fee, payer: '1.2.5', amount_to_reserve: { amount: '1', asset_id: '1.3.0' }, extensions: [] }]]), r).risk).toBe('high');
  });
  it('flags signer not in wallet and unresolved recipient', () => {
    const d = describeTransaction(decode([['transfer', { fee, from: '1.2.6', to: '1.2.999', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] }]]), r);
    expect(d.ops[0]!.warnings.join()).toContain('签名账户不在本钱包中');
    expect(d.ops[0]!.warnings.join()).toContain('无法解析');
  });
});
