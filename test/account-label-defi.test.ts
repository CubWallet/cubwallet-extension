import { describe, expect, it } from 'vitest';
import {
  assignMissingAccountLabels, nextDefaultAccountLabel, resolveAccountLabel,
} from '../src/lib/account-label';
import {
  formatCreditDuration, lpUnderlyingAmounts, mapHomeDefi, positionFiat, sectionNote, tokenRowsExcludingLp,
  type PoolShareInput,
} from '../src/lib/home-defi';
import { orderedPermitted } from '../src/lib/dapp-accounts';
import { parseHash } from '../src/ui/route';
import { quoteWithdraw, type PoolObject } from '../src/lib/swap';
import type { CallPositionView } from '../src/lib/messages';

const acc = (id: string, network: string, label?: string, extra: Record<string, unknown> = {}) => ({
  id, name: id, network, ...(label !== undefined ? { label } : {}), watchOnly: false, ...extra,
});

describe('default account labels', () => {
  it('uses the lowest Account N that is not already a default label', () => {
    expect(nextDefaultAccountLabel([])).toBe('Account 1');
    expect(nextDefaultAccountLabel(['Account 1', 'Account 2'])).toBe('Account 3');
    expect(nextDefaultAccountLabel(['Account 1', 'Savings', 'Account 3'])).toBe('Account 2');
    expect(nextDefaultAccountLabel(['account 1', 'Account 0', 'Account 01'])).toBe('Account 2');
    expect(nextDefaultAccountLabel(['  Account 4  '])).toBe('Account 1');
  });

  it('numbers existing unlabeled accounts in stored order, per network, and keeps everything else', () => {
    const rows = [
      acc('1.2.10', 'mainnet', undefined, { pubs: [{ role: 'active' }] }),
      acc('1.2.11', 'testnet'),
      acc('1.2.12', 'mainnet', 'Savings'),
      acc('1.2.13', 'mainnet', 'Account 2'),
      acc('1.2.14', 'mainnet', '   '),
      acc('1.2.15', 'testnet', 'Account 1'),
    ];
    const { accounts, changed } = assignMissingAccountLabels(rows);
    expect(changed).toBe(true);
    expect(accounts.map((a) => [a.id, a.network, a.label])).toEqual([
      ['1.2.10', 'mainnet', 'Account 1'],
      ['1.2.11', 'testnet', 'Account 2'],
      ['1.2.12', 'mainnet', 'Savings'],
      ['1.2.13', 'mainnet', 'Account 2'],
      ['1.2.14', 'mainnet', 'Account 3'],
      ['1.2.15', 'testnet', 'Account 1'],
    ]);
    expect(accounts[0]).toMatchObject({ watchOnly: false, pubs: [{ role: 'active' }] });
    expect(rows[0]!.label).toBeUndefined();
    const again = assignMissingAccountLabels(accounts);
    expect(again.changed).toBe(false);
    expect(again.accounts).toEqual(accounts);
  });

  it('trims an existing default label without renumbering later accounts', () => {
    const rows = [acc('1.2.1', 'mainnet', '  Account 1  '), acc('1.2.2', 'mainnet')];
    const { accounts } = assignMissingAccountLabels(rows);
    expect(accounts.map((a) => a.label)).toEqual(['Account 1', 'Account 2']);
  });

  it('falls back to a default on an empty rename and keeps a custom name', () => {
    const others = ['Account 1', 'Account 3'];
    expect(resolveAccountLabel('   ', others)).toBe('Account 2');
    expect(resolveAccountLabel('', ['Account 1'])).toBe('Account 2');
    expect(resolveAccountLabel('  委员会  ', others)).toBe('委员会');
    expect(resolveAccountLabel('Account 1', others)).toBe('Account 1');
    expect(() => resolveAccountLabel('x'.repeat(41), others)).toThrow('名称最多 40 个字符');
  });
});

describe('dApp account names stay on-chain', () => {
  it('returns the chain name and id, never the local label', () => {
    const wallet = [{ id: '1.2.5', name: 'clone', network: 'mainnet', label: 'Account 1' }];
    expect(orderedPermitted(wallet, ['1.2.5'], 'mainnet', '1.2.5')).toEqual([{ id: '1.2.5', name: 'clone' }]);
  });
});

const pool: PoolObject = {
  id: '1.19.60', asset_a: '1.3.0', asset_b: '1.3.113',
  balance_a: '100000', balance_b: '200000', share_asset: '1.3.5937',
  taker_fee_percent: 20, withdrawal_fee_percent: 10, virtual_value: '20000000000',
};

describe('LP underlying amounts', () => {
  it('is the floor share of pool reserves, and is not the withdraw quote', () => {
    expect(lpUnderlyingAmounts(10000n, 100000n, 200000n, 50000n)).toEqual({ amountA: 20000n, amountB: 40000n });
    const withdrawn = quoteWithdraw(pool, 10000n, 50000n);
    expect(withdrawn.receiveA).toBe(19980n);
    expect(withdrawn.receiveB).toBe(39960n);
    expect(lpUnderlyingAmounts(50000n, 100000n, 200000n, 50000n)).toEqual({ amountA: 100000n, amountB: 200000n });
    expect(lpUnderlyingAmounts(1n, 10n, 10n, 3n)).toEqual({ amountA: 3n, amountB: 3n });
  });

  it('returns zero for an empty pool or zero shares, and caps a share above supply', () => {
    expect(lpUnderlyingAmounts(10n, 100n, 100n, 0n)).toEqual({ amountA: 0n, amountB: 0n });
    expect(lpUnderlyingAmounts(0n, 100n, 100n, 50n)).toEqual({ amountA: 0n, amountB: 0n });
    expect(lpUnderlyingAmounts(100n, 1000n, 400n, 50n)).toEqual({ amountA: 1000n, amountB: 400n });
    expect(() => lpUnderlyingAmounts(1n, -1n, 1n, 1n)).toThrow('池余额无效');
  });
});

const bts = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const cny = { id: '1.3.113', symbol: 'CNY', precision: 4 };
const share = { id: '1.3.5937', symbol: 'LPBTS', precision: 5 };

function poolInput(over: Partial<PoolShareInput> = {}): PoolShareInput {
  return {
    poolId: '1.19.60', assetA: bts, assetB: cny, share,
    balanceA: '100000', balanceB: '200000', shareSupply: '50000', userShares: '10000',
    ...over,
  };
}

const call = (id: string): CallPositionView => ({
  id, debtAsset: cny, backingAsset: bts, collateral: '300000', debt: '10000',
  crX1000: '3000', crText: '300%', mcr: 1750, mssr: 1500, feedText: '1', callPriceText: '1 CNY ≈ 0.2 BTS', level: 'ok',
});

describe('home DeFi position mapping', () => {
  it('maps pool, credit, and margin rows and lists share assets to move off Tokens', () => {
    const view = mapHomeDefi({
      accountId: '1.2.5',
      pools: [
        poolInput(),
        poolInput({ poolId: '1.19.61', userShares: '0' }),
        poolInput(),
        poolInput({ poolId: 'nope' }),
      ],
      offers: [
        { id: '1.21.7', owner: '1.2.5', assetId: '1.3.0', symbol: 'BTS', precision: 5, balance: '100000', currentBalance: '40000', feeRate: 10000, maxDurationSeconds: 86400, enabled: true },
        { id: '1.21.8', owner: '1.2.9', assetId: '1.3.0', symbol: 'BTS', precision: 5, balance: '1', currentBalance: '1', feeRate: 0, maxDurationSeconds: 0, enabled: true },
      ],
      borrowDeals: [
        { id: '1.22.3', borrower: '1.2.5', offerOwner: '1.2.9', offerOwnerName: 'lender', debtAsset: '1.3.0', debtSymbol: 'BTS', debtPrecision: 5, debtAmount: '5000', collateralAsset: '1.3.113', collateralSymbol: 'CNY', collateralPrecision: 4, collateralAmount: '9000', latestRepayTime: '2026-12-01T00:00:00' },
        { id: '1.22.3', borrower: '1.2.5', offerOwner: '1.2.9', debtAsset: '1.3.0', debtPrecision: 5, debtAmount: '5000', collateralAsset: '1.3.113', collateralPrecision: 4, collateralAmount: '9000', latestRepayTime: '' },
        { id: '1.22.4', borrower: '1.2.8', offerOwner: '1.2.5', debtAsset: '1.3.0', debtPrecision: 5, debtAmount: '1', collateralAsset: '1.3.0', collateralPrecision: 5, collateralAmount: '1', latestRepayTime: '' },
      ],
      lendDeals: [
        { id: '1.22.4', borrower: '1.2.8', borrowerName: 'bob', offerOwner: '1.2.5', debtAsset: '1.3.113', debtSymbol: 'CNY', debtPrecision: 4, debtAmount: '20000', collateralAsset: '1.3.0', collateralSymbol: 'BTS', collateralPrecision: 5, collateralAmount: '80000', latestRepayTime: '2026-06-01T00:00:00' },
      ],
      calls: [call('1.8.3'), call('nope')],
    });
    expect(view.pools).toHaveLength(1);
    expect(view.pools[0]).toMatchObject({
      poolId: '1.19.60', shareAmount: '10000', amountA: '20000', amountB: '40000', shareSymbol: 'LPBTS',
    });
    expect(view.lpShareAssetIds).toEqual(['1.3.5937']);
    expect(view.offers).toEqual([expect.objectContaining({ id: '1.21.7', available: '40000', total: '100000', feeRate: 10000, maxDurationSeconds: 86400 })]);
    expect(view.borrows).toEqual([expect.objectContaining({ id: '1.22.3', role: 'borrower', debtAmount: '5000', collateralAmount: '9000', counterpartyName: 'lender' })]);
    expect(view.lends).toEqual([expect.objectContaining({ id: '1.22.4', role: 'lender', counterpartyName: 'bob', debtSymbol: 'CNY' })]);
    expect(view.calls.map((c) => c.id)).toEqual(['1.8.3']);
    expect(view.calls[0]!.callPriceText).toBe('1 CNY ≈ 0.2 BTS');
    expect(tokenRowsExcludingLp(
      [{ asset_id: '1.3.0' }, { asset_id: '1.3.5937' }, { asset_id: '1.3.113' }],
      view.lpShareAssetIds,
    ).map((r) => r.asset_id)).toEqual(['1.3.0', '1.3.113']);
  });

  it('prices a position only when every positive leg has a quote', () => {
    const parts = [
      { assetId: '1.3.0', amount: '20000', precision: 5 },
      { assetId: '1.3.113', amount: '40000', precision: 4 },
    ];
    const prices = { '1.3.0': { CNY: 1, USD: 0.14, bts: 1 }, '1.3.113': { CNY: 1, USD: null, bts: 7 } };
    expect(positionFiat(parts, prices, 'CNY')).toBeCloseTo(0.2 * 1 + 4 * 1);
    expect(positionFiat(parts, prices, 'USD')).toBeNull();
    expect(positionFiat(parts, prices, 'BTS')).toBeCloseTo(0.2 * 1 + 4 * 7);
    expect(positionFiat([{ assetId: '1.3.0', amount: '0', precision: 5 }, { assetId: '1.3.113', amount: '10000', precision: 4 }], {}, 'CNY')).toBeNull();
    expect(positionFiat([{ assetId: '1.3.0', amount: '100000', precision: 5 }, { assetId: '1.3.113', amount: '0', precision: 4 }], { '1.3.0': { bts: 1 } }, 'BTS')).toBeCloseTo(1);
    expect(positionFiat(parts, prices, 'none')).toBeNull();
  });

  it('describes a missing API in both languages', () => {
    expect(sectionNote('pools', true)).toEqual({ zh: '当前节点不支持流动池查询', en: 'This node does not support liquidity pool queries' });
    expect(sectionNote('credit', false, 'connection closed')?.zh).toBe('connection closed');
    expect(sectionNote('calls', false)).toBeUndefined();
    expect(formatCreditDuration(86400, true)).toBe('1 天');
    expect(formatCreditDuration(7200, false)).toBe('2 hours');
  });
});

describe('pool deep link', () => {
  it('keeps a liquidity pool id on the DeFi pool page', () => {
    expect(parseHash('#/defi/pool/1.19.60')).toEqual([{ name: 'defi', arg: 'pool/1.19.60' }]);
    expect(parseHash('#/defi/pool/nope')).toEqual([{ name: 'defi' }]);
  });
});
