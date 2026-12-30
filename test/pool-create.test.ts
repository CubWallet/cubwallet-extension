import { describe, expect, it } from 'vitest';
import { OPS_BY_NAME } from '../src/lib/ops';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { NEW_ASSET_PLACEHOLDER } from '../src/lib/asset-ops';
import { errorEnOf } from '../src/lib/error-en';
import { parseHash } from '../src/ui/route';
import {
  DEFAULT_WITHDRAWAL_FEE_TEXT, PoolInputError, assertPoolCreateBundle, assertPoolCreateShape, compilePoolCreate,
  defaultShareSupplyWhole, formatPoolFeePercent, orderPoolAssets, parsePoolFeePercent,
  shareAssetIssues, suggestShareSymbol, type PoolCreateDraft, type ShareAssetSnapshot,
} from '../src/lib/pool-create';

const acct = '1.2.100';
const bts = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const cny = { id: '1.3.113', symbol: 'CNY', precision: 4 };

function share(over: Partial<ShareAssetSnapshot> = {}): ShareAssetSnapshot {
  return {
    id: '1.3.5000',
    symbol: 'BTS.CNY',
    precision: 8,
    issuer: acct,
    currentSupply: '0',
    maxSupply: '1000000000000000',
    marketIssued: false,
    predictionMarket: false,
    boundPoolId: null,
    flags: 0,
    ...over,
  };
}

function draft(over: Partial<PoolCreateDraft> = {}): PoolCreateDraft {
  return {
    accountId: acct,
    assetA: cny,
    assetB: bts,
    takerFeeText: '0.2',
    withdrawalFeeText: '0.1',
    shareMode: 'existing',
    newSymbol: '',
    newPrecision: 8,
    newMaxSupplyWhole: defaultShareSupplyWhole(8),
    newDescription: '',
    nextAssetId: '1.3.9000',
    existing: share(),
    isLifetime: true,
    nextPoolId: '1.19.400',
    deposit: false,
    depositAText: '',
    depositBText: '',
    ...over,
  };
}

function names(ops: { 0: number }[]) {
  return ops.map((op) => [...OPS_BY_NAME.values()].find((d) => d.id === op[0])!.name);
}

describe('pool fee percent', () => {
  it('defaults the withdrawal fee to 0', () => {
    expect(DEFAULT_WITHDRAWAL_FEE_TEXT).toBe('0');
    expect(parsePoolFeePercent(DEFAULT_WITHDRAWAL_FEE_TEXT, 'withdrawal')).toBe(0);
  });
  it('stores hundredths of a percent and rejects values outside 0–100%', () => {
    expect(parsePoolFeePercent('0.2', 'taker')).toBe(20);
    expect(parsePoolFeePercent('0.1', 'withdrawal')).toBe(10);
    expect(parsePoolFeePercent('0', 'taker')).toBe(0);
    expect(parsePoolFeePercent('100', 'withdrawal')).toBe(10_000);
    expect(parsePoolFeePercent('1.25', 'taker')).toBe(125);
    expect(formatPoolFeePercent(20)).toBe('0.2%');
    expect(formatPoolFeePercent(1)).toBe('0.01%');
    expect(formatPoolFeePercent(10000)).toBe('100%');
    expect(() => parsePoolFeePercent('0.001', 'taker')).toThrow(PoolInputError);
    expect(() => parsePoolFeePercent('100.01', 'withdrawal')).toThrow(/提取手续费/);
    expect(() => parsePoolFeePercent('-1', 'taker')).toThrow(/兑换手续费/);
  });
});

describe('asset order and share symbol', () => {
  it('puts the smaller asset id first, including 1.3.9 before 1.3.10', () => {
    expect(orderPoolAssets(cny, bts).map((a) => a.id)).toEqual(['1.3.0', '1.3.113']);
    expect(orderPoolAssets({ id: '1.3.10', symbol: 'A', precision: 0 }, { id: '1.3.9', symbol: 'B', precision: 0 }).map((a) => a.id)).toEqual(['1.3.9', '1.3.10']);
    expect(() => orderPoolAssets(bts, bts)).toThrow(/不能相同/);
  });

  it('suggests a symbol long enough to avoid the short-symbol fee', () => {
    expect(suggestShareSymbol('bts', 'cny')).toBe('BTS.CNY');
    expect(suggestShareSymbol('B', 'T').length).toBeGreaterThanOrEqual(5);
    const long = suggestShareSymbol('ABCDEFGHIJK', 'LMNOPQRST');
    expect(long.length).toBeLessThanOrEqual(16);
    expect(long.startsWith('A')).toBe(true);
  });

  it('defaults max supply to the chain integer limit', () => {
    expect(defaultShareSupplyWhole(8)).toBe('10000000');
    expect(defaultShareSupplyWhole(0)).toBe('1000000000000000');
    expect(BigInt(defaultShareSupplyWhole(8)) * 10n ** 8n).toBe(10n ** 15n);
  });
});

describe('share asset eligibility', () => {
  const pair = ['1.3.0', '1.3.113'] as const;
  it('accepts a zero-supply user asset issued by this account', () => {
    expect(shareAssetIssues(share(), acct, pair[0], pair[1])).toEqual([]);
  });
  it('rejects smartcoins, prediction markets, supply, other issuers, bound pools, flags, and pool assets', () => {
    expect(shareAssetIssues(share({ marketIssued: true }), acct, ...pair).map((i) => i.zh).join()).toMatch(/智能资产/);
    expect(shareAssetIssues(share({ predictionMarket: true }), acct, ...pair).some((i) => /预测市场/.test(i.zh))).toBe(true);
    expect(shareAssetIssues(share({ currentSupply: '1' }), acct, ...pair).some((i) => /供应量为 0|供应量必须为 0/.test(i.zh))).toBe(true);
    expect(shareAssetIssues(share({ issuer: '1.2.9' }), acct, ...pair).some((i) => /当前账户/.test(i.zh))).toBe(true);
    expect(shareAssetIssues(share({ boundPoolId: '1.19.3' }), acct, ...pair).some((i) => /1\.19\.3/.test(i.zh))).toBe(true);
    expect(shareAssetIssues(share({ flags: 0x400 }), acct, ...pair).some((i) => /增发/.test(i.zh))).toBe(true);
    expect(shareAssetIssues(share({ flags: 0x02 }), acct, ...pair).some((i) => /白名单/.test(i.zh))).toBe(true);
    expect(shareAssetIssues(share({ id: '1.3.0' }), acct, ...pair).some((i) => /不能与池中/.test(i.zh))).toBe(true);
    expect(shareAssetIssues(share({ currentSupply: '' }), acct, ...pair).some((i) => i.en.length > 0)).toBe(true);
  });
});

describe('compile pool creation', () => {
  it('sorts assets and builds one create operation for an existing share asset', () => {
    const built = compilePoolCreate(draft(), true)!;
    expect(names(built.operations)).toEqual(['liquidity_pool_create']);
    const data = built.operations[0]![1] as Record<string, unknown>;
    expect(data.asset_a).toBe('1.3.0');
    expect(data.asset_b).toBe('1.3.113');
    expect(data.share_asset).toBe('1.3.5000');
    expect(data.taker_fee_percent).toBe(20);
    expect(data.withdrawal_fee_percent).toBe(10);
    expect(built.poolId).toBeNull();
    expect(built.deposit).toBeNull();
    expect(() => assertWalletDefiOps(built.operations, acct)).not.toThrow();
  });

  it('puts asset_create, pool create, and the first deposit in one transaction', () => {
    const built = compilePoolCreate(draft({
      shareMode: 'new',
      existing: null,
      newSymbol: 'bts.cny',
      newDescription: 'pool share',
      deposit: true,
      depositAText: '1',
      depositBText: '2',
      balanceA: '100000',
      balanceB: '20000',
    }), true)!;
    expect(names(built.operations)).toEqual(['asset_create', 'liquidity_pool_create', 'liquidity_pool_deposit']);
    const asset = built.operations[0]![1] as any;
    expect(asset.symbol).toBe('BTS.CNY');
    expect(asset.precision).toBe(8);
    expect(asset.bitasset_opts).toBeNull();
    expect(asset.is_prediction_market).toBe(false);
    expect(asset.common_options.flags).toBe(0);
    expect(asset.common_options.max_supply).toBe((10n ** 15n).toString());
    expect(asset.common_options.core_exchange_rate.base.asset_id).toBe(NEW_ASSET_PLACEHOLDER);
    expect(asset.issuer).toBe(acct);
    const pool = built.operations[1]![1] as any;
    expect(pool.share_asset).toBe('1.3.9000');
    expect(pool.asset_a).toBe('1.3.0');
    const dep = built.operations[2]![1] as any;
    expect(dep.pool).toBe('1.19.400');
    expect(dep.amount_a).toEqual({ amount: '100000', asset_id: '1.3.0' });
    expect(dep.amount_b).toEqual({ amount: '20000', asset_id: '1.3.113' });
    // chain mints max(amount_a, amount_b) on the first deposit: 100000 > 20000
    expect(built.deposit?.shares).toBe(100000n);
    expect(() => assertWalletDefiOps(built.operations, acct)).not.toThrow();
    expect(built.steps.map((s) => s.en).join(' ')).toMatch(/Create share asset/);
    expect(built.steps.map((s) => s.en).join(' ')).toMatch(/Initial deposit/);
  });

  it('leaves an incomplete form empty until submit, then asks for the missing fields', () => {
    expect(compilePoolCreate(draft({ assetA: null, assetB: null }), false)).toBeNull();
    expect(() => compilePoolCreate(draft({ assetA: null }), true)).toThrow(/请选择资产/);
    expect(compilePoolCreate(draft({ shareMode: 'new', existing: null, newSymbol: '', isLifetime: false }), false)).toBeNull();
    expect(() => compilePoolCreate(draft({ shareMode: 'new', existing: null, newSymbol: 'POOL.SHARE', isLifetime: false }), true)).toThrow(/终身会员/);
  });

  it('rejects an ineligible share asset, a missing pool id, and a deposit over max supply', () => {
    expect(() => compilePoolCreate(draft({ existing: share({ marketIssued: true }) }), true)).toThrow(/智能资产/);
    expect(() => compilePoolCreate(draft({ deposit: true, depositAText: '1', depositBText: '1', nextPoolId: null }), true)).toThrow(/流动池的编号/);
    expect(() => compilePoolCreate(draft({
      deposit: true,
      depositAText: '1',
      depositBText: '1',
      existing: share({ maxSupply: '1' }),
    }), true)).toThrow(/最大供给/);
    expect(() => compilePoolCreate(draft({ deposit: true, depositAText: '1', depositBText: '1', balanceA: '1' }), true)).toThrow(/余额不足/);
  });

  it('does not broadcast: the built operations carry a zero placeholder fee', () => {
    const built = compilePoolCreate(draft({ deposit: true, depositAText: '0.1', depositBText: '0.2' }), true)!;
    for (const op of built.operations) {
      expect((op[1] as { fee: { amount: number } }).fee.amount).toBe(0);
    }
  });
});

describe('wallet gate', () => {
  const fee = { amount: 0, asset_id: '1.3.0' };
  const pool = (over: Record<string, unknown> = {}) => [OPS_BY_NAME.get('liquidity_pool_create')!.id, {
    fee, account: acct, asset_a: '1.3.0', asset_b: '1.3.113', share_asset: '1.3.5000',
    taker_fee_percent: 20, withdrawal_fee_percent: 10, extensions: [], ...over,
  }] as const;

  it('rejects unsorted assets, a share asset that matches the pool, and fees above 100%', () => {
    expect(() => assertPoolCreateShape({ ...pool()[1], asset_a: '1.3.113', asset_b: '1.3.0' })).toThrow(/编号必须小于/);
    expect(() => assertPoolCreateShape({ ...pool()[1], share_asset: '1.3.0' })).toThrow(/不能与池中/);
    expect(() => assertPoolCreateShape({ ...pool()[1], taker_fee_percent: 10001 })).toThrow(/兑换手续费/);
    expect(() => assertWalletDefiOps([pool({ asset_a: '1.3.121', asset_b: '1.3.113' }) as any], acct)).toThrow(/编号必须小于/);
    for (const zh of ['兑换手续费须在 0–100% 之间', '资产 A 的编号必须小于资产 B', '份额资产不能是智能资产']) {
      expect(errorEnOf(zh), zh).toBeTruthy();
      expect(errorEnOf(zh)).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('rejects a smartcoin created in the same transaction and a deposit placed first', () => {
    const asset = [OPS_BY_NAME.get('asset_create')!.id, { issuer: acct, symbol: 'POOLSHARE', precision: 5, bitasset_opts: { short_backing_asset: '1.3.0' }, is_prediction_market: false }] as any;
    expect(() => assertPoolCreateBundle([asset, pool() as any])).toThrow(/智能资产/);
    const dep = [OPS_BY_NAME.get('liquidity_pool_deposit')!.id, {
      fee, account: acct, pool: '1.19.1',
      amount_a: { amount: '1', asset_id: '1.3.0' },
      amount_b: { amount: '1', asset_id: '1.3.113' },
    }] as any;
    expect(() => assertPoolCreateBundle([dep, pool() as any])).toThrow(/注资必须排在/);
    expect(() => assertPoolCreateBundle([pool() as any, dep, dep])).toThrow(/只能附带一笔/);
    const wrong = [OPS_BY_NAME.get('liquidity_pool_deposit')!.id, {
      fee, account: acct, pool: '1.19.1',
      amount_a: { amount: '1', asset_id: '1.3.121' },
      amount_b: { amount: '1', asset_id: '1.3.113' },
    }] as any;
    expect(() => assertPoolCreateBundle([pool() as any, wrong])).toThrow(/两种资产一致/);
  });
});

describe('create-pool route', () => {
  it('sends old pool-create hashes home now that pool tools live on the web', () => {
    expect(parseHash('#/defi/pool-create')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi/pool/1.19.60')).toEqual([{ name: 'home' }]);
  });
});
