import { wholeToSat, type Price } from '../../../../src/lib/asset-ops';

export function settlementPrice(assetId: string, assetPrecision: number, backingId: string, backingPrecision: number, backingPerAsset: string): Price {
  return {
    base: { amount: (10n ** BigInt(assetPrecision)).toString(), asset_id: assetId },
    quote: { amount: wholeToSat(backingPerAsset, backingPrecision).toString(), asset_id: backingId },
  };
}

/** Core exchange rate: 1 backing asset priced in BTS. */
export function coreExchangeFromBtsPer(backingId: string, backingPrecision: number, btsPerBacking: number): Price {
  if (!(btsPerBacking > 0) || !Number.isFinite(btsPerBacking)) throw new Error('背书资产相对 BTS 的价格无效');
  const quote = BigInt(Math.max(1, Math.round(btsPerBacking * 1e5)));
  return {
    base: { amount: (10n ** BigInt(backingPrecision)).toString(), asset_id: backingId },
    quote: { amount: quote.toString(), asset_id: '1.3.0' },
  };
}

export function coreOneToOne(): Price {
  return {
    base: { amount: '100000', asset_id: '1.3.0' },
    quote: { amount: '100000', asset_id: '1.3.0' },
  };
}

/** Fee rate entered as a percent, stored as millionths (1% = 10000). */
export function percentToMillionths(text: string): number {
  const n = Number(text.trim());
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('费率必须是 0 到 100 之间的百分比');
  const millionths = Math.round(n * 10_000);
  if (millionths < 0 || millionths > 1_000_000) throw new Error('费率超出范围');
  return millionths;
}

export function millionthsToPercent(millionths: number): string {
  if (!Number.isFinite(millionths)) return '';
  const pct = millionths / 10_000;
  return String(pct);
}
