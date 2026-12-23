import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertWalletHolderOps, buildAssetSettle, buildBlackholeTransfer, canForceSettleFlag, canReserveAsset,
  estimateSettlePayout, isWalletHolderOps, settleBlockReason, symbolConfirmed,
} from '../src/lib/holder-ops';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { buildAssetReserve } from '../src/lib/asset-ops';
import { OPS_BY_NAME, type Operation } from '../src/lib/ops';
import { NULL_ACCOUNT_ID } from '../src/lib/account-control';

const acct = '1.2.100';
const CNY = '1.3.113';
const UIA = '1.3.50';
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const openMarket = {
  isBitasset: true,
  flags: 0,
  globallySettled: false,
  individuallySettled: false,
  predictionMarket: false,
  feedNull: false,
  offsetPercent: 0,
  maxVolumePercent: 2000,
};

describe('asset_settle builders and chain gates', () => {
  it('builds fee, account, amount and empty extensions', () => {
    const built = buildAssetSettle(acct, CNY, 12345n);
    expect(built[0]).toBe(OPS_BY_NAME.get('asset_settle')!.id);
    expect(built[1]).toEqual({
      fee: { amount: 0, asset_id: '1.3.0' },
      account: acct,
      amount: { amount: '12345', asset_id: CNY },
      extensions: [],
    });
  });

  it('rejects a user-issued asset and a disabled force-settle flag', () => {
    expect(settleBlockReason({ ...openMarket, isBitasset: false })?.zh).toMatch(/智能币/);
    expect(canForceSettleFlag(0x10)).toBe(false);
    expect(settleBlockReason({ ...openMarket, flags: 0x10 })?.zh).toMatch(/禁止强制清算/);
  });

  it('still allows settle after global settlement, including when force settle is disabled', () => {
    expect(settleBlockReason({ ...openMarket, globallySettled: true, flags: 0x10, feedNull: true })).toBeNull();
  });

  it('blocks a prediction market until it is globally settled, a missing feed, 100% offset, and zero volume', () => {
    expect(settleBlockReason({ ...openMarket, predictionMarket: true })?.zh).toMatch(/预测市场/);
    expect(settleBlockReason({ ...openMarket, predictionMarket: true, globallySettled: true })).toBeNull();
    expect(settleBlockReason({ ...openMarket, feedNull: true })?.zh).toMatch(/喂价/);
    expect(settleBlockReason({ ...openMarket, offsetPercent: 10000 })?.zh).toMatch(/100%/);
    expect(settleBlockReason({ ...openMarket, maxVolumePercent: 0 })?.zh).toMatch(/清算量/);
  });

  it('estimates collateral from the feed and applies the settlement offset', () => {
    const feed = { base: { amount: '10000', asset_id: CNY }, quote: { amount: '20000', asset_id: '1.3.0' } };
    expect(estimateSettlePayout({ amount: 10000n, debtAssetId: CNY, globallySettled: false, offsetPercent: 0, feed })).toBe(20000n);
    expect(estimateSettlePayout({ amount: 10000n, debtAssetId: CNY, globallySettled: false, offsetPercent: 100, feed })).toBe(19800n);
    expect(estimateSettlePayout({
      amount: 10000n, debtAssetId: CNY, globallySettled: true, offsetPercent: 100, feed,
      settlementPrice: feed,
    })).toBe(20000n);
  });
});

describe('burn and black-hole holder ops', () => {
  it('lets a holder reserve a UIA and refuses market-issued assets', () => {
    expect(canReserveAsset(false)).toBe(true);
    expect(canReserveAsset(true)).toBe(false);
    const burn = buildAssetReserve(acct, UIA, 10n);
    expect(burn[0]).toBe(OPS_BY_NAME.get('asset_reserve')!.id);
    expect(() => assertWalletHolderOps([burn], acct)).not.toThrow();
  });

  it('builds a transfer to null-account and rejects any other recipient on the holder path', () => {
    const xfer = buildBlackholeTransfer(acct, CNY, 50n);
    expect(xfer[1]).toMatchObject({ from: acct, to: NULL_ACCOUNT_ID, amount: { amount: '50', asset_id: CNY } });
    expect(isWalletHolderOps([xfer])).toBe(true);
    expect(() => assertWalletHolderOps([xfer], acct)).not.toThrow();
    const other: Operation = [OPS_BY_NAME.get('transfer')!.id, { fee: { amount: 0, asset_id: '1.3.0' }, from: acct, to: '1.2.9', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] }];
    expect(isWalletHolderOps([other])).toBe(false);
    expect(() => assertWalletDefiOps([other], acct)).toThrow(/不支持/);
  });

  it('requires the asset symbol, not a prefix', () => {
    expect(symbolConfirmed('cny', 'CNY')).toBe(true);
    expect(symbolConfirmed('CN', 'CNY')).toBe(false);
    expect(symbolConfirmed('', 'CNY')).toBe(false);
  });

  it('lets the wallet confirmation path sign settle, holder burn, and black-hole transfer', () => {
    const settle = buildAssetSettle(acct, CNY, 1n);
    expect(isWalletHolderOps([settle])).toBe(true);
    expect(() => assertWalletHolderOps([settle], acct)).not.toThrow();
    expect(() => assertWalletHolderOps([settle], '1.2.9')).toThrow(/当前钱包账户/);
    expect(() => assertWalletDefiOps([settle], acct)).toThrow(/不支持/);
  });
});

describe('holder entry points in the extension UI', () => {
  it('shows settle only for smartcoins, and keeps burn and black hole as separate lower actions', () => {
    const detail = read('src/ui/asset-detail.tsx');
    expect(detail).toContain('data-testid="asset-settle"');
    expect(detail).toContain('info.isBitasset');
    expect(detail).toContain('data-testid="asset-burn"');
    expect(detail).toContain('data-testid="asset-blackhole"');
    expect(detail).toContain('asset-secondary');
    expect(detail.indexOf('asset-actions')).toBeLessThan(detail.indexOf('asset-secondary'));
    const smart = read('src/ui/smartcoin.tsx');
    expect(smart).toContain('data-testid={`smartcoin-tab-${k}`}');
    expect(smart).toContain("['settle', t('清算', 'Settle')]");
    const holder = read('src/ui/asset-holder.tsx');
    expect(holder).toContain('confirmExpected={info.symbol}');
    expect(holder).toContain('对应的债务仍在链上');
    expect(read('src/ui/asset-issuer.tsx')).toContain("tab === 'burn'");
    expect(read('src/background/index.ts')).toContain('isWalletHolderOps(ops)');
  });
});
