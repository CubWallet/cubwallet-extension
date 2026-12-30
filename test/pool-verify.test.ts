import { describe, expect, it } from 'vitest';
import {
  LP_SHARE_PARENT_SYMBOL, isFactoryShareSymbol, verifyPool, type PoolVerifyAsset,
} from '../src/lib/pool-verify';
import {
  otherFeeTiers, unverifiedPoolsForPairFee, verifiedPoolsForPairFee,
} from '../apps/trade/src/lib/pool-exist';
import type { PoolView } from '../apps/trade/src/lib/pool-display';
import type { PoolObject } from '../src/lib/swap';
import { poolFeesUsd, poolVolumeUsd } from '../apps/trade/src/lib/pool-metrics';

const bts: PoolVerifyAsset = { id: '1.3.0', symbol: 'BTS', issuer: '1.2.3', options: { flags: 0, issuer_permissions: 0, market_fee_percent: 0 } };
const cny: PoolVerifyAsset = {
  id: '1.3.113', symbol: 'CNY', issuer: '1.2.0',
  options: { flags: 0x407, issuer_permissions: 511, market_fee_percent: 8, whitelist_authorities: [] },
};

function share( partial: Partial<PoolVerifyAsset> & { symbol: string }): PoolVerifyAsset {
  return {
    id: '1.3.9000',
    issuer: '1.2.3',
    options: { flags: 0, issuer_permissions: 0, market_fee_percent: 0, whitelist_authorities: [], blacklist_authorities: [] },
    ...partial,
  };
}

function pool(id: string, fee: number, assetA = '1.3.0', assetB = '1.3.113', withdrawal = 0): PoolObject {
  return {
    id, asset_a: assetA, asset_b: assetB, balance_a: '1000', balance_b: '2000',
    share_asset: '1.3.9000', taker_fee_percent: fee, withdrawal_fee_percent: withdrawal, virtual_value: '0',
  };
}

function view(id: string, fee: number, verified: boolean, assetA = bts, assetB = cny, withdrawal = 0): PoolView {
  return {
    pool: pool(id, fee, assetA.id, assetB.id, withdrawal),
    assetA: { id: assetA.id, symbol: assetA.symbol, precision: 5 },
    assetB: { id: assetB.id, symbol: assetB.symbol, precision: 4 },
    sharePrecision: 8,
    shareSupply: 100n,
    maxSupply: 1000n,
    verify: { verified, factoryShare: verified, risks: verified ? [] : [{ code: 'not-factory', zh: '不是工厂创建的流动池', en: 'This pool was not created by the factory' }], assetRisks: [] },
  };
}

describe('factory pool verification', () => {
  it('uses LPTOKEN as the configurable parent symbol', () => {
    expect(LP_SHARE_PARENT_SYMBOL).toBe('LPTOKEN');
    expect(isFactoryShareSymbol('LPTOKEN.1')).toBe(true);
    expect(isFactoryShareSymbol('LPTOKEN.12')).toBe(true);
    expect(isFactoryShareSymbol('LPTOKEN')).toBe(false);
    expect(isFactoryShareSymbol('LPTOKEN.A')).toBe(false);
    expect(isFactoryShareSymbol('LPTOKEN.0')).toBe(false);
    expect(isFactoryShareSymbol('LPTOKEN.01')).toBe(false);
    expect(isFactoryShareSymbol('CUBLP.1')).toBe(false);
    expect(isFactoryShareSymbol('HONEST.USD')).toBe(false);
  });

  it('does not verify LPTOKEN.0 or LPTOKEN.01 as factory shares', () => {
    const zero = verifyPool({ withdrawalFeePercent: 0, share: share({ symbol: 'LPTOKEN.0' }), assetA: bts, assetB: bts });
    const padded = verifyPool({ withdrawalFeePercent: 0, share: share({ symbol: 'LPTOKEN.01' }), assetA: bts, assetB: bts });
    expect(zero.verified).toBe(false);
    expect(zero.factoryShare).toBe(false);
    expect(padded.verified).toBe(false);
    expect(padded.factoryShare).toBe(false);
  });

  it('verifies a factory share with issuer 1.2.3 even when the withdrawal fee is not 0', () => {
    const ok = verifyPool({ withdrawalFeePercent: 0, share: share({ symbol: 'LPTOKEN.3' }), assetA: bts, assetB: bts });
    expect(ok.verified).toBe(true);
    expect(ok.factoryShare).toBe(true);
    expect(ok.risks).toEqual([]);
    const withFee = verifyPool({ withdrawalFeePercent: 50, share: share({ symbol: 'LPTOKEN.3' }), assetA: bts, assetB: bts });
    expect(withFee.verified).toBe(true);
    expect(withFee.risks).toEqual([]);
  });

  it('rejects a pool whose settings look safe but whose share is not a factory child', () => {
    const safeLooking = verifyPool({
      withdrawalFeePercent: 0,
      share: share({ symbol: 'SAFE.1', issuer: '1.2.3' }),
      assetA: bts,
      assetB: bts,
    });
    expect(safeLooking.verified).toBe(false);
    expect(safeLooking.risks.map((r) => r.zh)).toContain('不是工厂创建的流动池');
  });

  it('rejects a factory share whose issuer is not 1.2.3', () => {
    const result = verifyPool({
      withdrawalFeePercent: 0,
      share: share({ symbol: 'LPTOKEN.4', issuer: '1.2.99' }),
      assetA: bts,
      assetB: bts,
    });
    expect(result.verified).toBe(false);
    expect(result.risks.map((r) => r.zh)).toContain('创建者可修改费率');
  });

  it('keeps a factory share verified when the withdrawal fee is not 0', () => {
    const result = verifyPool({
      withdrawalFeePercent: 50,
      share: share({ symbol: 'LPTOKEN.5' }),
      assetA: bts,
      assetB: bts,
    });
    expect(result.verified).toBe(true);
    expect(result.risks).toEqual([]);
  });

  it('lists share setting risks on an unverified pool without showing the share symbol', () => {
    const result = verifyPool({
      withdrawalFeePercent: 30,
      share: share({
        symbol: 'POOLSHARE',
        issuer: '1.2.88',
        options: { flags: 0x0f, issuer_permissions: 0x0f, market_fee_percent: 10, whitelist_authorities: ['1.2.88'] },
      }),
      assetA: bts,
      assetB: bts,
    });
    const text = result.risks.map((r) => r.zh).join(' ');
    expect(result.verified).toBe(false);
    expect(text).toContain('创建者可修改费率');
    expect(text).toContain('撤资费 0.3%');
    expect(text).toContain('份额可被冻结');
    expect(text).toContain('份额启用白名单');
    expect(text).not.toMatch(/POOLSHARE|LPTOKEN|1\.3\.|1\.2\./);
  });

  it('reports underlying asset issuer powers without changing verified status', () => {
    const result = verifyPool({
      withdrawalFeePercent: 0,
      share: share({ symbol: 'LPTOKEN.8' }),
      assetA: bts,
      assetB: cny,
    });
    expect(result.verified).toBe(true);
    expect(result.assetRisks.map((r) => r.zh).join(' ')).toMatch(/CNY/);
    expect(result.assetRisks.some((r) => r.code.startsWith('asset-whitelist'))).toBe(true);
  });
});

describe('create-page duplicate check uses verified pools only', () => {
  const rows = [
    view('1.19.1', 20, true),
    view('1.19.2', 20, false),
    view('1.19.3', 10, false),
    view('1.19.4', 30, true, cny, bts),
  ];

  it('matches the same pair in either order and the same taker fee', () => {
    expect(verifiedPoolsForPairFee(rows, '1.3.113', '1.3.0', 20).map((r) => r.pool.id)).toEqual(['1.19.1']);
    expect(verifiedPoolsForPairFee(rows, '1.3.0', '1.3.113', 30).map((r) => r.pool.id)).toEqual(['1.19.4']);
  });

  it('does not treat an unverified pool as a duplicate', () => {
    expect(verifiedPoolsForPairFee(rows, '1.3.0', '1.3.113', 10)).toEqual([]);
    expect(unverifiedPoolsForPairFee(rows, '1.3.0', '1.3.113', 10).map((r) => r.pool.id)).toEqual(['1.19.3']);
    expect(unverifiedPoolsForPairFee(rows, '1.3.0', '1.3.113', 20).map((r) => r.pool.id)).toEqual(['1.19.2']);
  });

  it('marks other fee tiers as verified or unverified', () => {
    const tiers = otherFeeTiers(rows, '1.3.0', '1.3.113', 20);
    expect(tiers.map((t) => [t.label, t.verified])).toEqual([['0.1%', false], ['0.3%', true]]);
    expect(tiers.every((t) => !/1\.(2|3|19)\.|LPTOKEN/.test(t.href + t.label))).toBe(true);
  });

  it('treats the same pair and taker fee as a different pool when the withdrawal fee differs', () => {
    const mixed = [
      view('1.19.1', 20, true),
      view('1.19.8', 20, true, bts, cny, 50),
    ];
    expect(verifiedPoolsForPairFee(mixed, '1.3.0', '1.3.113', 20, 0).map((r) => r.pool.id)).toEqual(['1.19.1']);
    expect(verifiedPoolsForPairFee(mixed, '1.3.0', '1.3.113', 20, 50).map((r) => r.pool.id)).toEqual(['1.19.8']);
    expect(verifiedPoolsForPairFee(mixed, '1.3.0', '1.3.113', 20, 10)).toEqual([]);
  });
});

describe('pool fee display', () => {
  it('leaves 24h fees blank when the pool had no 24h volume', () => {
    const quiet: PoolObject = {
      ...pool('1.19.9', 20),
      statistics: {
        _24h_exchange_a2b_amount_a: 0,
        _24h_exchange_a2b_amount_b: 0,
        _24h_exchange_b2a_amount_a: 0,
        _24h_exchange_b2a_amount_b: 0,
        _24h_exchange_fee_a: 0,
        _24h_exchange_fee_b: 0,
      },
    };
    const a = { id: '1.3.0', symbol: 'BTS', precision: 5 };
    const b = { id: '1.3.113', symbol: 'CNY', precision: 4 };
    const volume = poolVolumeUsd(quiet, a, b, 0.01, 0.14);
    expect(volume).toBeNull();
    expect(poolFeesUsd(quiet, a, b, 0.01, 0.14, volume)).toBeNull();
  });
});
