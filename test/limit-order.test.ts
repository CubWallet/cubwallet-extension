import { describe, expect, it } from 'vitest';
import {
  LIMIT_ORDER_EXPIRATION_MAX, TAKE_PROFIT_EXPIRATION_MAX_SEC, buildLimitOrderCreate, buildTakeProfitAction,
  assetWithExactSymbol, formatGraphenePercent, isPermanentExpiration, limitOrderExpiration, parseGraphenePercent,
  takeProfitExpirationSeconds, takeProfitFromOnFill, takeProfitSummary,
} from '../src/lib/limit-order';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { describeOperation, type Resolved } from '../src/lib/describe';
import { normalizeOperations, serializeTransaction, deserializeTransaction, OPS_BY_NAME, type Operation } from '../src/lib/ops';
import { expirationIn } from '../apps/trade/src/lib/market';
import { limitOrderOp } from '../apps/trade/src/lib/wallet';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const acct = '1.2.100';
const fee = { amount: 0, asset_id: '1.3.0' };

function op(name: string, data: Record<string, unknown>): Operation {
  return [OPS_BY_NAME.get(name)!.id, data];
}

const r: Resolved = {
  accounts: { [acct]: 'alice' },
  assets: { '1.3.0': { symbol: 'BTS', precision: 5 }, '1.3.113': { symbol: 'CNY', precision: 4 } },
  myAccounts: [acct],
};

describe('limit order expiration and take profit', () => {
  it('picks the asset whose symbol is exactly USD, not a prefix neighbour', () => {
    const mainnet = [
      { id: '1.3.121', symbol: 'USD', precision: 4 },
      { id: '1.3.5794', symbol: 'USD1', precision: 4 },
    ];
    const testnet = [
      { id: '1.3.15', symbol: 'USD', precision: 4 },
      { id: '1.3.121', symbol: 'TESTIN', precision: 4 },
      { id: '1.3.1593', symbol: 'USD1', precision: 4 },
    ];
    expect(assetWithExactSymbol(mainnet, 'USD')?.id).toBe('1.3.121');
    expect(assetWithExactSymbol(testnet, 'usd')?.id).toBe('1.3.15');
    expect(assetWithExactSymbol(testnet, 'USD')?.symbol).toBe('USD');
    expect(assetWithExactSymbol([{ id: '1.3.121', symbol: 'TESTIN', precision: 4 }], 'USD')).toBeNull();
    expect(assetWithExactSymbol([{ id: '1.3.5794', symbol: 'USD1', precision: 4 }], 'USD')).toBeNull();
  });

  it('uses the chain maximum timestamp for a permanent order', () => {
    expect(LIMIT_ORDER_EXPIRATION_MAX).toBe('2106-02-07T06:28:15');
    expect(limitOrderExpiration('forever')).toBe(LIMIT_ORDER_EXPIRATION_MAX);
    expect(isPermanentExpiration('2106-02-07T06:28:15')).toBe(true);
    expect(isPermanentExpiration('2106-02-07T06:28:15Z')).toBe(true);
    expect(isPermanentExpiration('2030-01-01T00:00:00')).toBe(false);
    expect(limitOrderExpiration(28, Date.UTC(2026, 0, 1))).toBe('2026-01-29T00:00:00');
    expect(expirationIn('forever')).toBe(LIMIT_ORDER_EXPIRATION_MAX);
  });

  it('converts human percents to Graphene hundredths', () => {
    expect(parseGraphenePercent('1', '价差')).toBe(100);
    expect(parseGraphenePercent('1.5', '价差')).toBe(150);
    expect(parseGraphenePercent('0.01', '价差')).toBe(1);
    expect(parseGraphenePercent('100', '数量')).toBe(10000);
    expect(formatGraphenePercent(100)).toBe('1');
    expect(() => parseGraphenePercent('0', '价差')).toThrow(/大于 0/);
    expect(() => parseGraphenePercent('101', '数量')).toThrow(/不能超过/);
  });

  it('builds on_fill with repeat false for one-time and true for looping take profit', () => {
    const once = buildLimitOrderCreate({
      seller: acct, sellAmount: '100000', sellAssetId: '1.3.0', receiveAmount: '7000', receiveAssetId: '1.3.113',
      expiration: '2030-01-01T00:00:00', fillOrKill: false,
      takeProfit: { mode: 'once', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 86400 },
    });
    expect(once[1]).toMatchObject({
      expiration: '2030-01-01T00:00:00',
      extensions: { on_fill: [[0, { fee_asset_id: '1.3.0', spread_percent: 100, size_percent: 10000, expiration_seconds: 86400, repeat: false, extensions: [] }]] },
    });
    const loop = buildLimitOrderCreate({
      seller: acct, sellAmount: '100000', sellAssetId: '1.3.0', receiveAmount: '7000', receiveAssetId: '1.3.113',
      expiration: LIMIT_ORDER_EXPIRATION_MAX, fillOrKill: false,
      takeProfit: { mode: 'loop', spreadPercent: 200, sizePercent: 5000, expirationSeconds: TAKE_PROFIT_EXPIRATION_MAX_SEC },
    });
    expect((loop[1] as any).expiration).toBe(LIMIT_ORDER_EXPIRATION_MAX);
    expect((loop[1] as any).extensions.on_fill[0][1].repeat).toBe(true);
    expect(takeProfitSummary(buildTakeProfitAction({ mode: 'once', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 28 * 86400 }))).toContain('一次性止盈');
    expect(takeProfitSummary(buildTakeProfitAction({ mode: 'loop', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 28 * 86400 }))).toContain('循环止盈');
    expect(takeProfitExpirationSeconds('forever')).toBe(TAKE_PROFIT_EXPIRATION_MAX_SEC);
  });

  it('omits on_fill when take profit is not set', () => {
    const plain = buildLimitOrderCreate({
      seller: acct, sellAmount: '1', sellAssetId: '1.3.0', receiveAmount: '1', receiveAssetId: '1.3.113',
      expiration: '2030-01-01T00:00:00', fillOrKill: true,
    });
    expect(plain[1]).toMatchObject({ fill_or_kill: true, extensions: [] });
  });

  it('round-trips a take-profit order through the serializer', () => {
    const created = buildLimitOrderCreate({
      seller: acct, sellAmount: '100000', sellAssetId: '1.3.0', receiveAmount: '5', receiveAssetId: '1.3.113',
      expiration: LIMIT_ORDER_EXPIRATION_MAX, fillOrKill: false,
      takeProfit: { mode: 'loop', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 86400 },
    });
    const ops = normalizeOperations([[created[0], { ...created[1], fee }]]);
    const tx = { ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: ops, extensions: [] };
    const decoded = deserializeTransaction(serializeTransaction(tx));
    const data = decoded.operations[0]![1] as any;
    expect(data.expiration).toBe(LIMIT_ORDER_EXPIRATION_MAX);
    expect(data.extensions.on_fill[0][0]).toBe(0);
    expect(data.extensions.on_fill[0][1]).toMatchObject({ spread_percent: 100, size_percent: 10000, expiration_seconds: 86400, repeat: true });
  });

  it('lets the wallet accept a permanent take-profit order and rejects a bad spread', () => {
    const good = buildLimitOrderCreate({
      seller: acct, sellAmount: '1', sellAssetId: '1.3.0', receiveAmount: '1', receiveAssetId: '1.3.113',
      expiration: LIMIT_ORDER_EXPIRATION_MAX, fillOrKill: false,
      takeProfit: { mode: 'once', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 86400 },
    });
    expect(() => assertWalletDefiOps([op('limit_order_create', { fee, ...good[1] })], acct)).not.toThrow();
    expect(() => assertWalletDefiOps([op('limit_order_create', {
      fee, seller: acct, amount_to_sell: { amount: '1', asset_id: '1.3.0' }, min_to_receive: { amount: '1', asset_id: '1.3.113' },
      expiration: '2027-01-01T00:00:00', fill_or_kill: false,
      extensions: { on_fill: [[0, { fee_asset_id: '1.3.0', spread_percent: 0, size_percent: 10000, expiration_seconds: 86400, repeat: false, extensions: [] }]] },
    })], acct)).toThrow(/价差/);
  });

  it('describes one-time and looping take profit on the confirmation summary', () => {
    const once = describeOperation(normalizeOperations([buildLimitOrderCreate({
      seller: acct, sellAmount: '100000', sellAssetId: '1.3.0', receiveAmount: '5', receiveAssetId: '1.3.113',
      expiration: LIMIT_ORDER_EXPIRATION_MAX, fillOrKill: false,
      takeProfit: { mode: 'once', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 86400 },
    })])[0]!, 0, r);
    expect(once.summary).toContain('一次性止盈');
    expect(once.summary).toContain('永久有效');
    const loop = describeOperation(normalizeOperations([buildLimitOrderCreate({
      seller: acct, sellAmount: '100000', sellAssetId: '1.3.0', receiveAmount: '5', receiveAssetId: '1.3.113',
      expiration: '2030-01-01T00:00:00', fillOrKill: false,
      takeProfit: { mode: 'loop', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 86400 },
    })])[0]!, 0, { ...r, lang: 'en' });
    expect(loop.summary).toContain('repeating take profit');
    expect(takeProfitFromOnFill([[0, { fee_asset_id: '1.3.0', spread_percent: 100, size_percent: 10000, expiration_seconds: 86400, repeat: true }]])?.repeat).toBe(true);
  });

  it('builds the same take-profit payload from the trade page helper', () => {
    const lo = limitOrderOp('1.2.1', { amount: 5n, asset_id: '1.3.0' }, { amount: 7n, asset_id: '1.3.5925' }, LIMIT_ORDER_EXPIRATION_MAX, {
      mode: 'once', spreadPercent: 100, sizePercent: 10000, expirationSeconds: 86400,
    });
    expect(lo[1]).toMatchObject({
      seller: '1.2.1', expiration: LIMIT_ORDER_EXPIRATION_MAX, fill_or_kill: false,
      extensions: { on_fill: [[0, { repeat: false, spread_percent: 100 }]] },
    });
    expect('fee' in lo[1]).toBe(false);
  });

  it('keeps swap orders creatable and removes the DeFi create entry', () => {
    const root = join(__dirname, '..');
    const orders = readFileSync(join(root, 'src/ui/orders.tsx'), 'utf8');
    const swap = readFileSync(join(root, 'src/ui/swap.tsx'), 'utf8');
    const popup = readFileSync(join(root, 'src/ui/popup.tsx'), 'utf8');
    expect(popup).not.toContain('DefiScreen');
    expect(swap).toContain('swap-tab-orders');
    expect(swap).not.toContain('swap-tab-pool');
    expect(swap).not.toContain('PoolLpScreen');
    expect(swap).toContain('focusOrderId');
    expect(orders).toContain('order-tp-once');
    expect(orders).toContain('order-tp-loop');
    expect(orders).toContain('order-days-forever');
    expect(orders).toContain("useState('forever')");
    const shared = readFileSync(join(root, 'src/lib/limit-order-form.ts'), 'utf8');
    expect(shared).toContain("DEFAULT_LIMIT_RECV_SYMBOL = 'USD'");
    expect(shared).toContain("DEFAULT_LIMIT_SELL_SYMBOL = 'BTS'");
    expect(orders).toContain('DEFAULT_LIMIT_RECV_SYMBOL');
    expect(orders).toContain('DEFAULT_LIMIT_SELL_SYMBOL');
    expect(orders).toContain("lookupAssetSymbol");
    expect(orders).toContain('resolveDefaultReceive');
    expect(orders).not.toContain("DEFAULT_LIMIT_RECV_ID");
    expect(orders).not.toContain("'1.3.121'");
    expect(orders).toContain('order-cancel-all');
    expect(orders).toContain("t('全撤', 'Cancel all')");
    expect(orders).not.toContain("useState('CNY')");
    expect(orders).not.toContain("useState('28')");
    expect(swap).toContain("useState<string | null>(() => (initialAsset && initialAsset !== '1.3.0' ? '1.3.0' : null))");
    expect(orders).toContain('order-pct-market');
    expect(orders).toContain('order-pct-${p}');
    expect(orders).toContain("t('市价', 'Market')");
    expect(orders).toContain('PCT_CHIPS');
    expect(orders).toContain('markupLimitPrice');
    expect(orders).toContain('+{p}%');
    expect(orders).toContain('allowCreate');
    expect(orders).toContain("t('限价', 'Limit price')");
    expect(orders).toContain("t('当 1', 'When 1')");
    expect(orders).toContain("t('价值', 'is worth')");
    expect(orders).toContain('order-price-label');
    expect(orders).toContain('AssetPicker');
    expect(orders).toContain('order-sell-asset');
    expect(orders).toContain('order-recv-asset');
    expect(orders).not.toContain('function AssetInput');
    expect(orders).not.toContain('order-side-sell');
    expect(orders).not.toContain('order-side-buy');
    const picker = readFileSync(join(root, 'src/ui/asset-picker.tsx'), 'utf8');
    expect(picker).toContain('export function AssetPicker');
    expect(swap).toContain("from './asset-picker'");
    expect(orders).toContain('order-chart-panel');
    expect(orders).toContain('PriceChart');
    expect(orders).toContain('compact');
    const chart = readFileSync(join(root, 'src/ui/price-chart.tsx'), 'utf8');
    expect(chart).toContain('chart-ohlc');
    expect(chart).toContain("compact || w < 420 ? [0.02, 0.5, 0.98]");
    expect(orders).toContain('priceInv && mid.mid ? 1 / mid.mid');
    const swapLimit = readFileSync(join(root, 'apps/trade/src/components/SwapLimitForm.tsx'), 'utf8');
    expect(swapLimit).toContain("t('当 1', 'When 1')");
    expect(swapLimit).toContain("t('价值', 'is worth')");
    expect(swapLimit).toContain('order-pct-market');
    expect(swapLimit).toContain("t('市价', 'Market')");
    expect(swapLimit).toContain('order-tp-once');
    expect(swapLimit).toContain('order-tp-loop');
    expect(swapLimit).toContain('order-days-forever');
    expect(swapLimit).toContain("t('至少买入', 'Min receive')");
    expect(swapLimit).toContain('order-cancel-all');
    const trade = readFileSync(join(root, 'apps/trade/src/components/TradePanel.tsx'), 'utf8');
    expect(trade).toContain('limit-pct-market');
    expect(trade).toContain('limit-pct-${p}');
    expect(trade).toContain("t('中间价', 'Mid')");
    expect(trade).not.toContain("t('市价', 'Market')");
    expect(trade).toContain('markupLimitPrice');
    expect(trade).toContain("t('限价', 'Limit price')");
    expect(trade).toContain('useState(true)');
    expect(trade).toContain('limit-forever');
    expect(trade).toContain('limit-tp-forever');
    const token = readFileSync(join(root, 'apps/trade/src/pages/Token.tsx'), 'utf8');
    expect(token).toContain('data-testid="cancel-all"');
    expect(token).toContain("t('全撤', 'Cancel all')");
    expect(token).toContain('resolveTradeQuote');
    expect(token).toContain('tradeQuoteChoices');
    expect(readFileSync(join(root, 'apps/trade/src/lib/quote.ts'), 'utf8')).toContain("['BTS', 'CNY', 'USD', 'EUR']");
    const portfolio = readFileSync(join(root, 'apps/trade/src/pages/Portfolio.tsx'), 'utf8');
    expect(portfolio).toContain("t('全撤', 'Cancel all')");
  });

  it('converts market buckets into receive-per-sold candles and inverts them', async () => {
    const { bucketToPairCandle, invertCandle } = await import('../src/lib/market-candles');
    const bucket = {
      key: { base: '1.3.113', quote: '1.3.0', seconds: 3600, open: '2026-01-01T00:00:00' },
      open_base: '10000', open_quote: '280000', close_base: '10000', close_quote: '290000',
      high_base: '10000', high_quote: '300000', low_base: '10000', low_quote: '270000',
      base_volume: '10000', quote_volume: '280000',
    };
    const c = bucketToPairCandle(bucket, '1.3.0', '1.3.113', { '1.3.0': 5, '1.3.113': 4 });
    expect(c?.close).toBeCloseTo(1 / 2.9, 8);
    const inv = invertCandle(c!);
    expect(inv.close).toBeCloseTo(1 / c!.close, 8);
    expect(inv.high).toBeCloseTo(1 / c!.low, 8);
    expect(inv.low).toBeCloseTo(1 / c!.high, 8);
  });
});
