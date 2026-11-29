import { describe, it, expect } from 'vitest';
import { flagNames, formatFlagSummary, parseAssetDescription, marketFeePercent } from '../src/lib/asset-info';

describe('asset info', () => {
  it('decodes flag bits and JSON descriptions', () => {
    expect(flagNames(0x01 | 0x08).map((f) => f.en)).toEqual(['Charge market fee', 'Transfer restricted']);
    expect(formatFlagSummary(0, 'zh')).toBe('无');
    expect(parseAssetDescription('{"main":"BitShares","short_name":"BTS"}')).toMatchObject({ main: 'BitShares', shortName: 'BTS' });
    expect(parseAssetDescription('plain text').main).toBe('plain text');
    expect(marketFeePercent(100)).toBe(1);
  });
});
