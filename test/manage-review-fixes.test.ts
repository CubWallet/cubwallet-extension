import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney, fiatQuoteSymbols, loadFiatPrices, resetTickerCache, ticketFiatFromLocked } from '../apps/manage/src/lib/valuation';
import {
  findPoolForPair, listPoolsForPair, parseLooseAmount, presetRangeCanonical, rangeFromPreset,
  reserveCoreFee, sliderWindow, v2OtherAmount, v3ApplyPercent,
} from '../apps/manage/src/lib/pool-add';
import { orderPriceEditError, orderUnitPrice, orderExpectedReceiveRaw, buildLimitOrderUpdate } from '../apps/manage/src/lib/orders-board';
import { isBatchHeader, memoRowsHint, parseBatchCsv, parseBatchText, validateBatchRows } from '../apps/manage/src/lib/batch-transfer';
import { shouldReloadDraft } from '../apps/manage/src/lib/draft-guard';
import { mergeActivityRefresh } from '../apps/manage/src/lib/activity';
import { loadGridConfigs } from '../apps/manage/src/lib/grid-chain';
import { chain } from '../apps/manage/src/lib/chain';
import type { PoolObject } from '../src/lib/swap';

vi.mock('../apps/manage/src/lib/chain', () => ({
  chain: {
    db: vi.fn(),
    call: vi.fn(),
  },
}));

const db = chain.db as unknown as ReturnType<typeof vi.fn>;
const call = chain.call as unknown as ReturnType<typeof vi.fn>;

const assets: Record<string, { id: string; symbol: string; precision: number }> = {
  BTS: { id: '1.3.0', symbol: 'BTS', precision: 5 },
  CNY: { id: '1.3.113', symbol: 'CNY', precision: 4 },
  'HONEST.CNY': { id: '1.3.900', symbol: 'HONEST.CNY', precision: 4 },
  USD: { id: '1.3.121', symbol: 'USD', precision: 4 },
  'HONEST.USD': { id: '1.3.901', symbol: 'HONEST.USD', precision: 4 },
};

afterEach(() => {
  resetTickerCache();
  db.mockReset();
  call.mockReset();
});

function stubMarket() {
  db.mockImplementation(async (method: string, ...params: unknown[]) => {
    if (method === 'lookup_asset_symbols') {
      const symbols = params[0] as string[];
      return symbols.map((s) => assets[s] ?? null);
    }
    if (method === 'get_ticker') {
      const base = String(params[0]);
      const quote = String(params[1]);
      if (quote === 'BTS' && (base === 'HONEST.CNY' || base === 'CNY' || base === 'HONEST.USD' || base === 'USD')) {
        return { latest: base.includes('CNY') ? '0.04' : '0.01' };
      }
      if (base === 'BTS') return { latest: '1' };
      return { latest: '1' };
    }
    return null;
  });
}

describe('overview valuation fixes', () => {
  it('puts the minus sign before the currency symbol', () => {
    expect(formatMoney(-0.01, 'USD')).toBe('-$0.01');
    expect(formatMoney(-0.01, 'CNY')).toBe('-¥0.01');
    expect(formatMoney(1.2, 'USD')).toBe('$1.20');
  });

  it('prefers HONEST.CNY and only prices the selected quote 1:1', async () => {
    expect(fiatQuoteSymbols('CNY')).toEqual(['HONEST.CNY', 'CNY']);
    stubMarket();
    const priced = await loadFiatPrices([
      { id: '1.3.113', symbol: 'CNY', precision: 4, amount: '10000' },
      { id: '1.3.900', symbol: 'HONEST.CNY', precision: 4, amount: '20000' },
    ], 'CNY');
    const honest = priced.rows.find((r) => r.symbol === 'HONEST.CNY');
    const old = priced.rows.find((r) => r.symbol === 'CNY');
    expect(honest?.fiat).toBe(2);
    expect(old?.fiat).not.toBe(1);
    expect(old?.fiat).toBeGreaterThan(0);
  });

  it('values locked tickets from the BTS fiat unit even when available BTS is zero', async () => {
    stubMarket();
    await expect(ticketFiatFromLocked('200000', 'USD')).resolves.toBeCloseTo(0.02);
  });

  it('reuses get_ticker within the short TTL', async () => {
    stubMarket();
    const rows = [{ id: '1.3.0', symbol: 'BTS', precision: 5, amount: '100000' }];
    await loadFiatPrices(rows, 'USD');
    const first = db.mock.calls.filter((c) => c[0] === 'get_ticker').length;
    await loadFiatPrices(rows, 'USD');
    const second = db.mock.calls.filter((c) => c[0] === 'get_ticker').length;
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(first);
  });
});

describe('pool wizard maths', () => {
  it('sorts same-pair V2 pools by human reserves of the selected asset A', () => {
    const pools = [
      { id: '1.19.1', assetA: { id: '1.3.0', precision: 5 }, assetB: { id: '1.3.121', precision: 8 }, balanceA: '100000', balanceB: '999999999999' },
      { id: '1.19.2', assetA: { id: '1.3.0', precision: 5 }, assetB: { id: '1.3.121', precision: 8 }, balanceA: '500000', balanceB: '1' },
    ];
    expect(findPoolForPair(pools, '1.3.0', '1.3.121')?.id).toBe('1.19.2');
    expect(listPoolsForPair(pools, '1.3.0', '1.3.121').map((p) => p.id)).toEqual(['1.19.2', '1.19.1']);
  });

  it('applies inverted presets on the displayed price', () => {
    const canonical = rangeFromPreset('0.04', 20);
    const inverted = presetRangeCanonical('0.04', 20, true);
    expect(canonical).toEqual({ min: '0.032', max: '0.048' });
    expect(Number(inverted.min)).toBeCloseTo(1 / (25 * 1.2), 8);
    expect(Number(inverted.max)).toBeCloseTo(1 / (25 * 0.8), 8);
  });

  it('accepts incomplete decimals without throwing', () => {
    expect(parseLooseAmount('1.', 5)).toBe(100000n);
    expect(parseLooseAmount('.5', 5)).toBe(50000n);
    const pool: PoolObject = {
      id: '1.19.0', asset_a: '1.3.0', asset_b: '1.3.113', balance_a: '100000000', balance_b: '4000000',
      share_asset: '1.3.999', taker_fee_percent: 20, withdrawal_fee_percent: 0, virtual_value: '0',
    };
    expect(v2OtherAmount({
      pool, userA: { id: '1.3.0', symbol: 'BTS', precision: 5 }, userB: { id: '1.3.113', symbol: 'CNY', precision: 4 },
      exactField: 'A', exactAmount: '1.',
    })).toBe('0.4');
  });

  it('keeps the other V3 amount when linking is off', () => {
    const next = v3ApplyPercent({
      minPrice: '0.032', maxPrice: '0.048', currentPrice: '0.04', gridN: 12,
      field: 'A', percent: 50, balanceA: '200000000', balanceB: '8000000',
      assetA: { id: '1.3.0', symbol: 'BTS', precision: 5 },
      assetB: { id: '1.3.113', symbol: 'CNY', precision: 4 },
      linked: false, amountA: '10', amountB: '7.5',
    });
    expect(next.amountA).toBe('1000');
    expect(next.amountB).toBe('7.5');
  });

  it('anchors the slider window on the current price and only expands when needed', () => {
    const first = sliderWindow('0.04', '0.032', '0.048');
    const dragged = sliderWindow('0.04', '0.03', '0.05', first);
    expect(dragged.min).toBe(first.min);
    expect(dragged.max).toBe(first.max);
    const expanded = sliderWindow('0.04', '0.01', '0.09', first);
    expect(expanded.min).toBeLessThan(first.min);
    expect(expanded.max).toBeGreaterThan(first.max);
  });

  it('reserves the estimated BTS fee from a 100% core balance', () => {
    expect(reserveCoreFee('100000', '2500')).toEqual({ spendable: '97500', reserved: true });
    expect(reserveCoreFee('1000', '2500')).toEqual({ spendable: '0', reserved: true });
  });
});

describe('orders and batch transfer', () => {
  it('leaves one-sided price edits as an error and computes unit price from sell_price', () => {
    expect(orderPriceEditError('1', '')).toBe('修改价格时需同时填写卖出量与接收量');
    expect(orderPriceEditError('', '1')).toBe('修改价格时需同时填写卖出量与接收量');
    expect(orderPriceEditError('', '')).toBeNull();
    expect(() => buildLimitOrderUpdate({
      seller: '1.2.9', order: '1.7.1', sellAsset: '1.3.0', sellPrecision: 5,
      receiveAsset: '1.3.121', receivePrecision: 4, newSell: '1', newReceive: '',
    })).toThrow(/同时填写/);
    const row = {
      forSale: '50000', priceBase: '100000', priceQuote: '1000', sellPrecision: 5, receivePrecision: 4,
    };
    expect(orderUnitPrice(row)).toBeCloseTo(0.1);
    expect(orderExpectedReceiveRaw(row)).toBe('500');
  });

  it('parses Chinese CSV headers, keeps pasted newlines, and warns about ignored memos', () => {
    expect(isBatchHeader('账户', '数量')).toBe(true);
    expect(parseBatchCsv('账户,数量,备注\nabit,1.5,hello\n')).toEqual([{ account: 'abit', amount: '1.5', memo: 'hello' }]);
    expect(parseBatchCsv('收款账户,金额\nbob,2\n')).toEqual([{ account: 'bob', amount: '2', memo: undefined }]);
    expect(parseBatchText('alice,1\nbob,2')).toHaveLength(2);
    expect(memoRowsHint([{ account: 'abit', amount: '1', memo: 'note' }])).toMatch(/备注已被忽略/);
    const over = validateBatchRows(
      [{ account: 'abit', amount: '9' }],
      { abit: { id: '1.2.9', name: 'abit' } },
      5,
      900000n,
      { assetId: '1.3.0', feeRaw: 1000n },
    );
    expect(over.problems).toContain('转出 BTS 总额加上预估手续费超过可用余额');
  });
});

describe('refresh guards and grid storage', () => {
  it('does not reload a dirty draft unless the account or asset changed', () => {
    expect(shouldReloadDraft({ dirty: true, accountChanged: false })).toBe(false);
    expect(shouldReloadDraft({ dirty: true, accountChanged: true })).toBe(true);
    expect(shouldReloadDraft({ dirty: true, accountChanged: false, force: true })).toBe(true);
    expect(shouldReloadDraft({ dirty: false, accountChanged: false })).toBe(true);
  });

  it('merges newly arrived activity rows without dropping loaded pages', () => {
    expect(mergeActivityRefresh([{ id: '1.11.2' }, { id: '1.11.1' }], [{ id: '1.11.3' }, { id: '1.11.2' }]).map((r) => r.id))
      .toEqual(['1.11.3', '1.11.2', '1.11.1']);
  });

  it('returns no live configs when storage is empty, and still scans history for seq recovery', async () => {
    call.mockImplementation(async (api: string, method: string) => {
      if (api === 'custom_operations' && method === 'get_storage_info') return [];
      if (api === 'history' && method === 'get_account_history') return [];
      throw new Error(`unexpected ${api}.${method}`);
    });
    await expect(loadGridConfigs('1.2.9')).resolves.toEqual([]);
    expect(call.mock.calls.some((c) => c[1] === 'get_account_history')).toBe(true);
  });
});
