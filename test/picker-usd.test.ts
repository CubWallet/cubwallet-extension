import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatPickerUsd } from '../src/lib/picker-usd';
import { pickerBalanceView } from '../apps/trade/src/lib/swap-picker';
import { fmtUsd } from '../apps/trade/src/lib/market';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('picker USD formatting', () => {
  it('caps sub-dollar amounts at 4 decimal places and strips trailing zeros', () => {
    expect(formatPickerUsd(0.00000123)).toBe('<$0.0001');
    expect(formatPickerUsd(0.000123)).toBe('$0.0001');
    expect(formatPickerUsd(0.012345)).toBe('$0.0123');
    expect(formatPickerUsd(0.5)).toBe('$0.5');
    expect(formatPickerUsd(0.0001)).toBe('$0.0001');
    expect(formatPickerUsd(0.00015)).toBe('$0.0002');
    expect(formatPickerUsd(0.0123)).toBe('$0.0123');
  });

  it('keeps thousands separators and two decimals for amounts of at least 1', () => {
    expect(formatPickerUsd(1234.567)).toBe('$1,234.57');
    expect(formatPickerUsd(1)).toBe('$1.00');
    expect(formatPickerUsd(1.2)).toBe('$1.20');
  });

  it('keeps the previous display for zero and missing prices', () => {
    expect(formatPickerUsd(0)).toBe('$0.00');
    expect(formatPickerUsd(null)).toBe('—');
    expect(formatPickerUsd(undefined)).toBe('—');
    expect(formatPickerUsd(Number.NaN)).toBe('—');
  });

  it('is used by the trade token picker and the wallet asset picker, without changing the header BTS price', () => {
    expect(pickerBalanceView(true, 100000n, 5, 0.00000123)).toEqual({ usdText: '<$0.0001', amountText: '1' });
    expect(pickerBalanceView(true, 100000n, 5, 0.012345)).toEqual({ usdText: '$0.0123', amountText: '1' });
    expect(pickerBalanceView(true, 100000n, 5, null)).toEqual({ usdText: '—', amountText: '1' });
    expect(pickerBalanceView(true, 100000n, 5, 0)).toEqual({ usdText: '$0.00', amountText: '1' });
    const picker = read('apps/trade/src/lib/swap-picker.ts');
    const wallet = read('src/ui/asset-picker.tsx');
    const header = read('apps/trade/src/components/Header.tsx');
    expect(picker).toContain('formatPickerUsd');
    expect(picker).not.toContain('fmtUsd');
    expect(wallet).toContain('formatPickerUsd');
    expect(wallet).toContain('pickerFiatLine');
    expect(header).toContain('fmtUsd(m.btsUsd)');
    expect(fmtUsd(0.0003125)).toBe('$0.0003125');
  });
});
