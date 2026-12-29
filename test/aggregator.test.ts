import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGGREGATOR_QUOTE_DEBOUNCE_MS, aggregatorFailure, aggregatorQuoteBody, assertAggregatorOperations,
  classifyAggregatorFailure, fetchAggregatorQuote, formatAggregatorRoute, preferSwapSource,
  type AggregatorQuote,
} from '../src/lib/aggregator';
import { shownError } from '../src/lib/amount';
import { confirmVisual } from '../src/lib/confirm-visual';
import { describeOperation, type Resolved } from '../src/lib/describe';
import { errorEnOf } from '../src/lib/error-en';
import { normalizeOperations } from '../src/lib/ops';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const feeOp = (from: string, amount: string, to = '1.2.1865296') => [0, {
  fee: { amount: 0, asset_id: '1.3.0' }, from, to, amount: { amount, asset_id: '1.3.0' }, extensions: [],
}];
const poolOp = (account: string, pool: string, sell: string, sellAsset: string, min: string, recv: string) => [63, {
  fee: { amount: 0, asset_id: '1.3.0' }, account, pool,
  amount_to_sell: { amount: sell, asset_id: sellAsset },
  min_to_receive: { amount: min, asset_id: recv },
  extensions: [],
}];
const bookOp = (seller: string, sell: string, sellAsset: string, min: string, recv: string, fok = true) => [1, {
  fee: { amount: 0, asset_id: '1.3.0' }, seller,
  amount_to_sell: { amount: sell, asset_id: sellAsset },
  min_to_receive: { amount: min, asset_id: recv },
  expiration: '2026-12-29T16:00:00', fill_or_kill: fok, extensions: [],
}];

const check = {
  accountId: '1.2.99',
  assetIn: '1.3.0',
  assetOut: '1.3.113',
  serviceFeeAmount: '1000',
  serviceFeeAsset: '1.3.0',
  serviceFeeTo: '1.2.1865296',
};

describe('aggregator quote params and routes', () => {
  it('builds the same quote body the public page sends', () => {
    expect(aggregatorQuoteBody({ assetIn: '1.3.0', assetOut: '1.3.113', amountIn: '10', slippageBps: 50, maxHops: 3, split: true })).toEqual({
      asset_in: '1.3.0', asset_out: '1.3.113', amount_in: '10', slippage_bps: 50, max_hops: 3, splits: 10,
    });
    expect(aggregatorQuoteBody({ assetIn: '1.3.0', assetOut: '1.3.113', amountIn: ' 1.5 ', slippageBps: 10, maxHops: 1, split: false }).splits).toBe(1);
    expect(() => aggregatorQuoteBody({ assetIn: '1.3.0', assetOut: '1.3.0', amountIn: '1', slippageBps: 50, maxHops: 3, split: true })).toThrow(/相同资产/);
    expect(() => aggregatorQuoteBody({ assetIn: '1.3.0', assetOut: '1.3.113', amountIn: '0', slippageBps: 50, maxHops: 3, split: true })).toThrow(/大于 0/);
    expect(AGGREGATOR_QUOTE_DEBOUNCE_MS).toBeGreaterThanOrEqual(400);
    expect(preferSwapSource('100', '120')).toBe('aggregator');
    expect(preferSwapSource('120', '100')).toBe('pool');
    expect(preferSwapSource('100', '100')).toBe('pool');
    expect(preferSwapSource(null, '5')).toBe('aggregator');
    expect(preferSwapSource('5', null)).toBe('pool');
  });

  it('formats pool and order-book hops in Chinese and English', () => {
    const route = {
      hops: [
        { type: 'lp', pool: '1.19.305', from: '1.3.0', to: '1.3.6301', from_symbol: 'BTS', to_symbol: 'HONEST.MONEY' },
        { type: 'ob', pool: null, from: '1.3.0', to: '1.3.121', from_symbol: 'BTS', to_symbol: 'USD' },
      ],
    };
    expect(formatAggregatorRoute(route, 'zh')).toBe('BTS → 池子 1.19.305 → HONEST.MONEY · BTS → 订单簿 → USD');
    expect(formatAggregatorRoute(route, 'en')).toBe('BTS → pool 1.19.305 → HONEST.MONEY · BTS → order book → USD');
  });

  it('posts quote params and surfaces rate-limit, timeout and outage messages', async () => {
    const seen: unknown[] = [];
    const quote = await fetchAggregatorQuote(
      { asset_in: '1.3.0', asset_out: '1.3.113', amount_in: '10', slippage_bps: 50, max_hops: 3, splits: 10 },
      async (url, init) => {
        seen.push({ url, method: init?.method, body: init?.body });
        return { ok: true, status: 200, json: async () => ({ amount_out_human: '0.6361', routes: [] } as unknown as AggregatorQuote) };
      },
    );
    expect(quote.amount_out_human).toBe('0.6361');
    expect(seen[0]).toMatchObject({ url: 'https://swap.bitface.date/api/quote', method: 'POST' });
    expect(JSON.parse(String((seen[0] as { body: string }).body))).toMatchObject({ asset_in: '1.3.0', splits: 10, max_hops: 3 });

    await expect(fetchAggregatorQuote(
      { asset_in: '1.3.0', asset_out: '1.3.113', amount_in: '10', slippage_bps: 50, max_hops: 3, splits: 10 },
      async () => ({ ok: false, status: 429, json: async () => ({ error: 'rate limited' }) }),
    )).rejects.toThrow(/过于频繁/);

    expect(classifyAggregatorFailure(new Error('The operation was aborted'), undefined).en).toMatch(/timed out/i);
    expect(classifyAggregatorFailure(new Error('Failed to fetch')).zh).toMatch(/不可用/);
    expect(classifyAggregatorFailure(new Error('HTTP 429'), 429).zh).toMatch(/原有兑换不受影响/);
    const limited = aggregatorFailure(new Error('HTTP 429'), 429);
    expect(shownError(limited, (zh, en) => en)).toMatch(/rate-limited/i);
    expect(shownError(limited, (zh) => zh)).toMatch(/过于频繁/);
    expect(errorEnOf('聚合服务超时，请稍后重试。原有兑换不受影响。')).toMatch(/timed out/i);
  });
});

describe('aggregator operation checks', () => {
  it('accepts a fee transfer, pool hops and a fill-or-kill order for the current account', () => {
    const ops = [
      feeOp('1.2.99', '1000'),
      poolOp('1.2.99', '1.19.305', '999000', '1.3.0', '1', '1.3.6301'),
      poolOp('1.2.99', '1.19.107', '100', '1.3.6301', '6329', '1.3.113'),
    ];
    expect(assertAggregatorOperations(ops, check)).toHaveLength(3);
    expect(assertAggregatorOperations([feeOp('1.2.99', '1000'), bookOp('1.2.99', '9990000', '1.3.0', '4994', '1.3.121')], { ...check, assetOut: '1.3.121', serviceFeeAmount: '1000' })).toHaveLength(2);
  });

  it('rejects foreign accounts, extra transfers, oversized fees, wrong first hop and non fill-or-kill orders', () => {
    expect(() => assertAggregatorOperations([feeOp('1.2.1', '1000'), poolOp('1.2.99', '1.19.60', '999000', '1.3.0', '1', '1.3.113')], check)).toThrow(/付款方/);
    expect(() => assertAggregatorOperations([feeOp('1.2.99', '1000'), feeOp('1.2.99', '1'), poolOp('1.2.99', '1.19.60', '999000', '1.3.0', '1', '1.3.113')], check)).toThrow(/一笔服务费/);
    expect(() => assertAggregatorOperations([feeOp('1.2.99', '1001'), poolOp('1.2.99', '1.19.60', '999000', '1.3.0', '1', '1.3.113')], check)).toThrow(/超过报价/);
    expect(() => assertAggregatorOperations([feeOp('1.2.99', '1000'), poolOp('1.2.99', '1.19.60', '999000', '1.3.113', '1', '1.3.0')], check)).toThrow(/第一跳/);
    expect(() => assertAggregatorOperations([feeOp('1.2.99', '1000'), poolOp('1.2.8', '1.19.60', '999000', '1.3.0', '1', '1.3.113')], check)).toThrow(/当前账户/);
    expect(() => assertAggregatorOperations([feeOp('1.2.99', '1000'), bookOp('1.2.99', '9990000', '1.3.0', '4994', '1.3.121', false)], { ...check, assetOut: '1.3.121' })).toThrow(/全部成交否则取消/);
    expect(() => assertAggregatorOperations([[2, { fee_paying_account: '1.2.99', order: '1.7.1' }], poolOp('1.2.99', '1.19.60', '1', '1.3.0', '1', '1.3.113')], check)).toThrow(/不允许的操作/);
    expect(() => assertAggregatorOperations([feeOp('1.2.99', '1000', '1.2.1'), poolOp('1.2.99', '1.19.60', '999000', '1.3.0', '1', '1.3.113')], check)).toThrow(/收款账户/);
  });
});

describe('aggregator confirm display and entry points', () => {
  const r: Resolved = {
    accounts: { '1.2.99': 'alice', '1.2.1865296': 'fee' },
    assets: { '1.3.0': { symbol: 'BTS', precision: 5 }, '1.3.121': { symbol: 'USD', precision: 4 } },
    myAccounts: ['1.2.99'],
  };

  it('shows fill-or-kill on the confirmation headline and details', () => {
    const op = normalizeOperations([bookOp('1.2.99', '100000', '1.3.0', '50', '1.3.121')])[0]!;
    const v = confirmVisual(op, r);
    expect(v.headlineZh).toContain('全部成交否则取消');
    expect(v.headlineEn).toMatch(/fill or kill/);
    const d = describeOperation(op, 0, r);
    expect(d.rows.some((row) => row[0].includes('全部成交否则取消') && /true|是|yes/i.test(row[1])) || d.summary.includes('全部成交否则取消')).toBe(true);
  });

  it('shows the service-fee transfer, pool swap and fill-or-kill order on confirmation', () => {
    const ops = normalizeOperations([
      feeOp('1.2.99', '1000'),
      poolOp('1.2.99', '1.19.305', '999000', '1.3.0', '1', '1.3.6301'),
      bookOp('1.2.99', '100000', '1.3.0', '50', '1.3.121'),
    ]);
    const resolved: Resolved = {
      ...r,
      assets: { ...r.assets, '1.3.6301': { symbol: 'HONEST.MONEY', precision: 8 } },
    };
    const lines = ops.map((op) => confirmVisual(op, resolved));
    expect(lines[0]!.headlineZh).toMatch(/转账/);
    expect(lines[0]!.headlineEn).toMatch(/Send .+ to /);
    expect(lines[1]!.headlineZh).toMatch(/换/);
    expect(lines[1]!.headlineEn).toMatch(/Swap/);
    expect(lines[2]!.headlineZh).toContain('全部成交否则取消');
    expect(lines[2]!.headlineEn).toMatch(/fill or kill/);
  });

  it('adds aggregator entries without changing host permissions, and keeps quote debounce', () => {
    const panel = read('apps/trade/src/components/TradePanel.tsx');
    const form = read('apps/trade/src/components/AggregatorForm.tsx');
    const header = read('apps/trade/src/components/Header.tsx');
    const app = read('apps/trade/src/App.tsx');
    const swap = read('src/ui/swap.tsx');
    const ext = read('src/ui/swap-aggregator.tsx');
    const html = read('apps/trade/index.html');
    const manifest = JSON.parse(read('static/manifest.json'));
    expect(panel).not.toContain("id: 'agg'");
    expect(panel).toContain("id: 'swap'");
    expect(panel).toContain("id: 'limit'");
    expect(panel).toContain('<SwapForm');
    expect(panel).toContain('<LimitForm');
    expect(header).toContain("id: 'aggregator'");
    expect(header.indexOf("id: 'discover'")).toBeLessThan(header.indexOf("id: 'aggregator'"));
    expect(header.indexOf("id: 'aggregator'")).toBeLessThan(header.indexOf("id: 'tokens'"));
    expect(header).toContain('m-nav-');
    expect(app).toContain('AggregatorPage');
    expect(form).toContain('AGGREGATOR_QUOTE_DEBOUNCE_MS');
    expect(form).toContain('assertAggregatorOperations');
    expect(form).toContain('agg-service-fee');
    expect(swap).not.toContain('swap-tab-agg');
    expect(swap).toContain('swap-tab-orders');
    expect(swap).toContain('preferSwapSource');
    expect(swap).toContain('swap-source-agg');
    expect(swap).toContain('swap-source-pool');
    expect(swap).toContain('swap-agg-split');
    expect(swap).not.toContain('className="ack" data-testid="swap-agg-split"');
    expect(ext).toContain('previewAggregatorSwap');
    expect(ext).toContain('executeAggregatorSwap');
    expect(form).toContain('shownError');
    expect(ext).toContain('shownError');
    expect(ext).toContain('agg-confirm-ops');
    expect(ext).toContain('AGGREGATOR_QUOTE_DEBOUNCE_MS');
    expect(html).toContain('https://swap.bitface.date');
    expect(manifest.host_permissions).toEqual(['http://34.182.28.26/*']);
    expect(String(manifest.content_security_policy.extension_pages)).toMatch(/connect-src[^;]*https:/);
    expect(read('src/ui/swap.tsx')).toContain("setInterval(() => { if (step !== 'confirm') void refreshRoutes(true); }, 1000)");
  });
});
