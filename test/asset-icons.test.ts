import { describe, expect, it } from 'vitest';
import { assetIconPath } from '../src/lib/asset-icons';

describe('assetIconPath', () => {
  it('maps well-known ids and symbols', () => {
    expect(assetIconPath('BTS', '1.3.0')).toBe('asset-icons/bts.png');
    expect(assetIconPath('CNY', '1.3.113')).toBe('asset-icons/cny.png');
    expect(assetIconPath('USD')).toBe('asset-icons/usd.png');
    expect(assetIconPath('bitCNY')).toBe('asset-icons/cny.png');
    expect(assetIconPath('BTC', '1.3.103')).toBe('asset-icons/btc.png');
    expect(assetIconPath('JPY', '1.3.119')).toBe('asset-icons/jpy.png');
    expect(assetIconPath('bitJPY')).toBe('asset-icons/jpy.png');
    expect(assetIconPath('GOLD', '1.3.106')).toBe('asset-icons/gold.png');
    expect(assetIconPath('SILVER', '1.3.105')).toBe('asset-icons/silver.png');
    expect(assetIconPath('EUR', '1.3.120')).toBe('asset-icons/eur.png');
  });

  it('falls back HONEST.*, XBTSX.*, GDEX.*, IOB.* to a base or prefixed logo', () => {
    expect(assetIconPath('HONEST.USD')).toBe('asset-icons/usd.png');
    expect(assetIconPath('HONEST.CNY')).toBe('asset-icons/cny.png');
    expect(assetIconPath('XBTSX.USDT')).toBe('asset-icons/usdt.png');
    expect(assetIconPath('XBTSX.BTC')).toBe('asset-icons/xbtsx.btc.png');
    expect(assetIconPath('GDEX.BTC')).toBe('asset-icons/gdex.btc.png');
    expect(assetIconPath('GDEX.USDT')).toBe('asset-icons/usdt.png');
    expect(assetIconPath('IOB.ETH')).toBe('asset-icons/eth.png');
  });

  it('returns null for unknown assets (identicon fallback)', () => {
    expect(assetIconPath('NOTAREALASSET', '1.3.999999')).toBeNull();
  });
});
