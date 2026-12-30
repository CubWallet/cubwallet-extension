import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGGREGATOR_QUOTE_DEBOUNCE_MS, AGGREGATOR_QUOTE_REFRESH_MS, aggregatorFailure, aggregatorQuoteBody, amountExceedsBalance,
  aggregatorHopExpectedReceives, assertAggregatorOperations, classifyAggregatorFailure, fetchAggregatorBuild, fetchAggregatorQuote, formatAggregatorRoute, parseSlippageBps,
  preferSwapSource, reorderAggregatorFeeLast, serviceFeeText, swapQuoteWanted, type AggregatorQuote,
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
    expect(AGGREGATOR_QUOTE_REFRESH_MS).toBeGreaterThanOrEqual(10_000);
    expect(preferSwapSource('100', '120')).toBe('aggregator');
    expect(preferSwapSource('120', '100')).toBe('pool');
    expect(preferSwapSource('100', '100')).toBe('pool');
    expect(preferSwapSource(null, '5')).toBe('aggregator');
    expect(preferSwapSource('5', null)).toBe('pool');
    expect(swapQuoteWanted('10', '1.3.0', '1.3.113')).toBe(true);
    expect(swapQuoteWanted('10', '1.3.0', '1.3.0')).toBe(false);
    expect(swapQuoteWanted('', '1.3.0', '1.3.113')).toBe(false);
    expect(amountExceedsBalance(1_000_000n, '999999')).toBe(true);
    expect(amountExceedsBalance(1n, '1')).toBe(false);
    expect(amountExceedsBalance(null, '0')).toBe(false);
    expect(parseSlippageBps('', 50)).toBe(50);
    expect(parseSlippageBps('0.5', 50)).toBe(50);
    expect(parseSlippageBps('51', 50)).toBeNull();
    expect(serviceFeeText({ asset_in: { id: '1.3.0', symbol: 'BTS', precision: 5 }, asset_out: { id: '1.3.113', symbol: 'CNY', precision: 4 }, amount_in: '1', amount_out: '1', amount_out_human: '1', min_amount_out: '1', min_amount_out_human: '1', routes: [], service_fee: { bps: 10, amount: '1000', amount_human: '0.01' } }, '无')).toBe('0.01 BTS（0.1%）');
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
    expect(classifyAggregatorFailure(new Error('HTTP 429'), 429).zh).toBe('报价请求过于频繁，请稍后再试。');
    expect(classifyAggregatorFailure(new Error('HTTP 429'), 429).zh).not.toMatch(/原有兑换/);
    const limited = aggregatorFailure(new Error('HTTP 429'), 429);
    expect(shownError(limited, (zh, en) => en)).toMatch(/rate-limited/i);
    expect(shownError(limited, (zh) => zh)).toMatch(/过于频繁/);
    expect(errorEnOf('报价超时，请稍后重试。')).toMatch(/timed out/i);
    expect(errorEnOf('报价服务暂时不可用，请稍后重试。')).toMatch(/unavailable/i);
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

  it('moves the service-fee transfer to the last operation and keeps the other ops in order', () => {
    const fee = feeOp('1.2.99', '1000');
    const hop1 = poolOp('1.2.99', '1.19.305', '999000', '1.3.0', '1', '1.3.6301');
    const hop2 = poolOp('1.2.99', '1.19.107', '100', '1.3.6301', '6329', '1.3.113');
    const book = bookOp('1.2.99', '100000', '1.3.0', '50', '1.3.121');
    expect(reorderAggregatorFeeLast([fee, hop1, hop2]).map((op) => op[0])).toEqual([63, 63, 0]);
    expect(reorderAggregatorFeeLast([hop1, fee, hop2])).toEqual([hop1, hop2, fee]);
    expect(reorderAggregatorFeeLast([hop1, hop2, fee])).toEqual([hop1, hop2, fee]);
    expect(reorderAggregatorFeeLast([hop1, hop2])).toEqual([hop1, hop2]);
    const checked = assertAggregatorOperations([fee, hop1, hop2], check);
    expect(checked.map((op) => op[0])).toEqual([63, 63, 0]);
    expect(checked[0]).toEqual([63, hop1[1]]);
    expect(checked[1]).toEqual([63, hop2[1]]);
    expect(checked[2]?.[0]).toBe(0);
    const mixed = assertAggregatorOperations([fee, hop1, book], { ...check, assetOut: '1.3.121' });
    expect(mixed.map((op) => op[0])).toEqual([63, 1, 0]);
  });

  it('maps build-tx hop amount_out onto operations in order', () => {
    const operations = [
      bookOp('1.2.99', '999000', '1.3.121', '1200798000', '1.3.0'),
      poolOp('1.2.99', '1.19.60', '1706762216', '1.3.0', '5638959', '1.3.113'),
      feeOp('1.2.99', '10000'),
    ];
    const legs = [{
      hops: [
        { type: 'ob', pool: null, from: '1.3.121', to: '1.3.0', amount_in: '999000', amount_out: '1706762216', min_to_receive: '1200798000' },
        { type: 'lp', pool: '1.19.60', from: '1.3.0', to: '1.3.113', amount_in: '1706762216', amount_out: '5667296', min_to_receive: '5638959' },
      ],
    }];
    expect(aggregatorHopExpectedReceives(operations, { legs })).toEqual([
      { opIndex: 0, receiveAsset: '1.3.0', expected: 1_706_762_216n },
      { opIndex: 1, receiveAsset: '1.3.113', expected: 5_667_296n },
    ]);
    expect(aggregatorHopExpectedReceives(operations, { routes: [{ hops: legs[0]!.hops }] })).toEqual([
      { opIndex: 0, receiveAsset: '1.3.0', expected: 1_706_762_216n },
      { opIndex: 1, receiveAsset: '1.3.113', expected: 5_667_296n },
    ]);
  });

  it('reorders build-tx operations so the fee transfer is last', async () => {
    const fee = feeOp('1.2.99', '1000');
    const hop = poolOp('1.2.99', '1.19.60', '999000', '1.3.0', '1', '1.3.113');
    const built = await fetchAggregatorBuild(
      { asset_in: '1.3.0', asset_out: '1.3.113', amount_in: '10', slippage_bps: 50, max_hops: 3, splits: 10, account_id: '1.2.99' },
      async () => ({ ok: true, status: 200, json: async () => ({ operations: [fee, hop] }) }),
    );
    expect(built.operations.map((op) => (op as [number])[0])).toEqual([63, 0]);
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
    const form = read('apps/trade/src/components/SwapForm.tsx');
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
    expect(header).toContain("id: 'swap'");
    expect(header).toContain("label: 'Swap'");
    expect(header).not.toContain("t('聚合', 'Aggregator')");
    expect(header.indexOf("id: 'discover'")).toBeLessThan(header.indexOf("id: 'swap'"));
    expect(header.indexOf("id: 'swap'")).toBeLessThan(header.indexOf("id: 'tokens'"));
    expect(header).toContain('m-nav-');
    expect(app).toContain('SwapPage');
    expect(form).toContain('AGGREGATOR_QUOTE_DEBOUNCE_MS');
    expect(form).toContain('AGGREGATOR_QUOTE_REFRESH_MS');
    expect(form).toContain('assertAggregatorOperations');
    expect(form).not.toContain('服务费从支付资产中扣除');
    expect(form).not.toContain('The service fee is taken from the asset you pay');
    expect(form).toContain('agg-service-fee');
    expect(form).toContain('agg-routes-fold');
    expect(form).toContain('agg-insufficient');
    expect(form).not.toContain('agg-json');
    expect(form).not.toContain('查看/复制交易 JSON');
    expect(form).not.toContain('fetchAggregatorBuild({ ...buildBody(), account_id: w.account?.id ??');
    expect(swap).not.toContain('swap-tab-agg');
    expect(swap).toContain('swap-tab-orders');
    expect(swap).toContain('preferSwapSource');
    expect(swap).toContain('amountExceedsBalance');
    expect(swap).toContain('swapQuoteWanted');
    expect(swap).not.toContain('swap-source-agg');
    expect(swap).not.toContain('swap-source-pool');
    expect(swap).not.toContain('当前走聚合路由');
    expect(swap).not.toContain('当前走原有兑换');
    expect(swap).toContain('swap-agg-split');
    expect(swap).toContain('swap-submit-bar');
    expect(swap).toContain('plainAmount');
    expect(swap).toContain('if (a.id === toId) { setFromId(a.id); setToId(fromId); }');
    expect(ext).toContain('swap-agg-routes-fold');
    expect(ext).toContain('swap-agg-fee');
    expect(ext).toContain('swap-agg-netfee');
    expect(swap).toContain('swap-watch-only');
    expect(read('static/styles.css')).toContain('.swap-form-screen');
    expect(read('static/styles.css')).toContain('.swap-submit-bar');
    expect(swap).toContain('data-testid="swap-insufficient"');
    expect(swap).not.toContain('className="ack" data-testid="swap-agg-split"');
    expect(ext).toContain('previewAggregatorSwap');
    expect(ext).toContain('legs: built.legs');
    expect(ext).toContain('executeAggregatorSwap');
    expect(ext).toContain('AGGREGATOR_QUOTE_REFRESH_MS');
    expect(ext).toContain('setQuoting(wanted)');
    expect(form).toContain('setQuoting(wanted)');
    expect(form).toContain('formatTradeError');
    expect(form).not.toContain('shownError');
    expect(ext).toContain('shownError');
    expect(ext).toContain('agg-confirm-ops');
    expect(ext).toContain('agg-confirm-fee');
    expect(ext).toContain('确认兑换');
    expect(ext).toContain('AGGREGATOR_QUOTE_DEBOUNCE_MS');
    expect(html).toContain('https://swap.bitface.date');
    expect(manifest.host_permissions).toEqual(['http://34.182.28.26/*']);
    expect(String(manifest.content_security_policy.extension_pages)).toMatch(/connect-src[^;]*https:/);
    expect(read('src/ui/swap.tsx')).toContain("setInterval(() => { if (step !== 'confirm') void refreshRoutes(true); }, 1000)");
    expect(read('apps/trade/src/pages/Token.tsx')).toContain("href({ page: 'swap', pay: quote.symbol, recv: token.symbol })");
    expect(read('apps/trade/src/components/SwapForm.tsx')).toContain('<h1>Swap</h1>');
    expect(read('apps/trade/src/components/SwapForm.tsx')).toContain('agg-settings');
    expect(read('apps/trade/src/components/TokenPicker.tsx')).toContain('agg-asset-search');
    expect(read('apps/trade/src/styles.css')).not.toContain('.agg-json');
    expect(read('static/manifest.json')).toContain('"version": "0.101.0"');
  });
});
