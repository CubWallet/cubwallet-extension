import { describe, expect, it } from 'vitest';
import { classifyOpSigners, opSignerLabel } from '../src/lib/op-signers';
import type { Operation } from '../src/lib/ops';

const transfer: Operation = [0, {
  fee: { amount: 1, asset_id: '1.3.0' },
  from: '1.2.17',
  to: '1.2.18',
  amount: { amount: 1, asset_id: '1.3.0' },
  extensions: [],
}];

const updateIssuer: Operation = [48, {
  fee: { amount: 1, asset_id: '1.3.0' },
  issuer: '1.2.99',
  asset_to_update: '1.3.9000',
  new_issuer: '1.2.17',
  extensions: [],
}];

describe('operation signer labels', () => {
  it('marks a local transfer as signed by this wallet', () => {
    expect(classifyOpSigners(transfer, ['1.2.17'])).toBe('wallet');
    expect(opSignerLabel('wallet')).toBe('本钱包签名');
  });

  it('marks a third-party owner operation as needing another account', () => {
    expect(classifyOpSigners(updateIssuer, ['1.2.17'])).toBe('other');
    expect(opSignerLabel('both')).toBe('本钱包签名，另需其他账户签名');
    expect(opSignerLabel('other', 'en')).toBe('Signed by another account');
  });

  it('marks an operation signed only by another account', () => {
    const foreign: Operation = [0, {
      fee: { amount: 1, asset_id: '1.3.0' },
      from: '1.2.99',
      to: '1.2.18',
      amount: { amount: 1, asset_id: '1.3.0' },
      extensions: [],
    }];
    expect(classifyOpSigners(foreign, ['1.2.17'])).toBe('other');
    expect(opSignerLabel('other')).toBe('其他账户签名');
  });

  it('marks an operation that needs both this wallet and another account', () => {
    const mixed: Operation = [35, {
      fee: { amount: 1, asset_id: '1.3.0' },
      payer: '1.2.17',
      required_auths: ['1.2.99'],
      id: 1,
      data: '',
    }];
    expect(classifyOpSigners(mixed, ['1.2.17'])).toBe('both');
  });
});
