import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HistoryItem } from '../src/lib/history';
import { FILTER_OPS } from '../apps/trade/src/lib/activity';
import { CANCELS_PER_TX, planCancels, sendCancelPlan, type OpenOrderLike } from '../apps/trade/src/lib/cancel-batch';
import { FILL_FIRST_PAGES, FILL_SCAN_PAGES, fmtFillTime, loadMarketFills, MARKET_FILL_OPS, parseMarketFill, poolFeeOf, quotePerToken } from '../apps/trade/src/lib/fills';

const META: Record<string, { symbol: string; precision: number }> = {
  '1.3.0': { symbol: 'BTS', precision: 5 },
  '1.3.113': { symbol: 'CNY', precision: 4 },
  '1.3.121': { symbol: 'USD', precision: 4 },
  '1.3.5925': { symbol: 'DEFI', precision: 4 },
};
const look = (id: string) => META[id];

const order = (id: string, sell: string, sellAmt: string | number, buy: string, buyAmt: string | number, forSale: string | number = sellAmt): OpenOrderLike => ({
  id,
  for_sale: forSale,
  sell_price: { base: { amount: sellAmt, asset_id: sell }, quote: { amount: buyAmt, asset_id: buy } },
});

const hist = (id: string, op: [number, Record<string, unknown>], extra: Partial<HistoryItem> = {}): HistoryItem => ({
  id, block_num: 10, trx_in_block: 0, op_in_trx: 0, time: '2026-12-09T06:32:01', trx_id: 'aa', op, ...extra,
});

describe('bulk cancel ops', () => {
  it('builds one limit_order_cancel per order, with no fee, and sums what comes back', () => {
    const plan = planCancels('1.2.20', [
      order('1.7.2', '1.3.0', 80000, '1.3.5925', 100000, 65000),
      order('1.7.9', '1.3.5925', 15000, '1.3.0', 12000, 15000),
      order('1.7.9', '1.3.5925', 1, '1.3.0', 1, 999),
    ], look);
    expect(plan.orderIds).toEqual(['1.7.2', '1.7.9']);
    expect(plan.ops).toEqual([
      ['limit_order_cancel', { fee_paying_account: '1.2.20', order: '1.7.2', extensions: [] }],
      ['limit_order_cancel', { fee_paying_account: '1.2.20', order: '1.7.9', extensions: [] }],
    ]);
    expect(plan.ops.every((op) => !('fee' in op[1]))).toBe(true);
    expect(plan.batches).toEqual([plan.ops]);
    expect(plan.returned).toEqual([
      { assetId: '1.3.0', raw: 65000n },
      { assetId: '1.3.5925', raw: 15000n },
    ]);
    expect(plan.markets).toEqual([{ token: '1.3.5925', quote: '1.3.0', count: 2 }]);
  });

  it('splits above the per-transaction cap and keeps each batch one sign call', async () => {
    expect(CANCELS_PER_TX).toBe(50);
    const orders = Array.from({ length: 51 }, (_, i) => order(`1.7.${i + 1}`, '1.3.113', 10, '1.3.0', 10, 10));
    const plan = planCancels('1.2.1', orders, look);
    expect(plan.batches.map((b) => b.length)).toEqual([50, 1]);
    expect(plan.returned).toEqual([{ assetId: '1.3.113', raw: 510n }]);
    expect(plan.markets).toEqual([{ token: '1.3.0', quote: '1.3.113', count: 51 }]);
    const signed: unknown[] = [];
    const calls = vi.fn(async (ops: unknown[]) => { signed.push(ops); return { txid: `tx-${signed.length}` }; });
    const r = await sendCancelPlan(plan.batches, calls);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(signed[0]).toHaveLength(50);
    expect(signed[1]).toHaveLength(1);
    expect(r).toEqual({ txids: ['tx-1', 'tx-2'], cancelled: 51, failed: 0 });
  });

  it('stops after a partial failure and does not call the signer again', async () => {
    const plan = planCancels('1.2.1', [
      order('1.7.1', '1.3.0', 1, '1.3.121', 1),
      order('1.7.2', '1.3.0', 1, '1.3.121', 1),
      order('1.7.3', '1.3.0', 1, '1.3.121', 1),
    ], look, 2);
    expect(plan.batches.map((b) => b.length)).toEqual([2, 1]);
    let n = 0;
    const calls = vi.fn(async () => {
      n += 1;
      if (n === 2) throw new Error('rejected');
      return { txid: 'ok-1' };
    });
    const r = await sendCancelPlan(plan.batches, calls);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(r).toEqual({ txids: ['ok-1'], cancelled: 2, failed: 1, error: 'rejected' });
    const none = await sendCancelPlan([], calls);
    expect(none).toEqual({ txids: [], cancelled: 0, failed: 0 });
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('rejects bad ids before any signing', () => {
    expect(() => planCancels('alice', [order('1.7.1', '1.3.0', 1, '1.3.113', 1)], look)).toThrow('bad account');
    expect(() => planCancels('1.2.1', [order('1.11.1', '1.3.0', 1, '1.3.113', 1)], look)).toThrow('bad order');
    expect(() => planCancels('1.2.1', [], look)).toThrow('no orders');
    expect(() => planCancels('1.2.1', [order('1.7.1', '1.3.0', '1.5', '1.3.113', 1)], look)).toThrow('bad amount');
  });

  it('never opens a socket or calls fetch while planning or sending through a stub', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
    const Orig = globalThis.WebSocket;
    let sockets = 0;
    globalThis.WebSocket = class { constructor() { sockets += 1; } } as unknown as typeof WebSocket;
    try {
      const plan = planCancels('1.2.1', [order('1.7.4', '1.3.0', '100', '1.3.113', '1', '100')], look);
      const r = await sendCancelPlan(plan.batches, async () => ({ txid: 'local-only' }));
      expect(r.txids).toEqual(['local-only']);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(sockets).toBe(0);
    } finally {
      fetchSpy.mockRestore();
      globalThis.WebSocket = Orig;
    }
  });
});

describe('my fills parsing', () => {
  const DEFI = '1.3.5925';
  const BTS = '1.3.0';
  it('reads an order fill: side, fill price, amounts, fee and maker or taker', () => {
    const sell = parseMarketFill(hist('1.11.8', [4, {
      fee: { amount: 100, asset_id: BTS },
      order_id: '1.7.5',
      account_id: '1.2.20',
      pays: { amount: 15000, asset_id: DEFI },
      receives: { amount: 11000, asset_id: BTS },
      fill_price: { base: { amount: 10000, asset_id: DEFI }, quote: { amount: 8000, asset_id: BTS } },
      is_maker: true,
    }]), DEFI, BTS, look)!;
    expect(sell.kind).toBe('fill');
    expect(sell.side).toBe('sell');
    expect(sell.role).toBe('maker');
    expect(sell.price).toBeCloseTo(0.08);
    expect(sell.amount).toMatchObject({ raw: 15000n, id: DEFI, v: 1.5 });
    expect(sell.total).toMatchObject({ raw: 11000n, id: BTS });
    expect(sell.fee).toMatchObject({ raw: 100n, v: 0.001 });
    expect(sell.orderId).toBe('1.7.5');
    expect(sell.time).toBe(Date.parse('2026-12-09T06:32:01Z'));

    const buy = parseMarketFill(hist('1.11.9', [4, {
      fee: { amount: 0, asset_id: BTS },
      order_id: '1.7.6',
      pays: { amount: 12000, asset_id: BTS },
      receives: { amount: 15000, asset_id: DEFI },
      is_maker: 0,
    }]), DEFI, BTS, look)!;
    expect([buy.side, buy.role, buy.fee]).toEqual(['buy', 'taker', undefined]);
    expect(buy.price).toBeCloseTo(0.12 / 1.5);

    expect(parseMarketFill(hist('1.11.10', [4, {
      pays: { amount: 1, asset_id: '1.3.113' }, receives: { amount: 1, asset_id: BTS }, is_maker: false,
    }]), DEFI, BTS, look)).toBeNull();
    expect(parseMarketFill(hist('1.11.11', [4, {
      pays: { amount: 15000, asset_id: DEFI }, receives: { amount: 1, asset_id: BTS },
    }]), DEFI, BTS, () => undefined)).toBeNull();
    expect(parseMarketFill(hist('1.11.12', [0, { amount: { amount: 1, asset_id: BTS } }]), DEFI, BTS, look)).toBeNull();
  });

  it('uses the chain fill price only when it is this pair', () => {
    expect(quotePerToken(
      { base: { amount: 100000, asset_id: BTS }, quote: { amount: 8000, asset_id: DEFI } },
      DEFI, BTS, look,
    )).toBeCloseTo(1.25);
    expect(quotePerToken(
      { base: { amount: 1, asset_id: '1.3.113' }, quote: { amount: 1, asset_id: BTS } },
      DEFI, BTS, look,
    )).toBeUndefined();
  });

  it('includes this account pool swap in the pair and labels it as a swap', () => {
    const row = parseMarketFill(hist('1.11.20', [63, {
      fee: { amount: 100000, asset_id: BTS },
      account: '1.2.20',
      pool: '1.19.60',
      amount_to_sell: { amount: 10000, asset_id: DEFI },
      min_to_receive: { amount: 5000, asset_id: BTS },
    }], {
      result: [4, {
        paid: [{ amount: 10000, asset_id: DEFI }],
        received: [{ amount: 8000, asset_id: BTS }],
        fees: [{ amount: 0, asset_id: DEFI }, { amount: 0, asset_id: BTS }, { amount: 15647, asset_id: BTS }],
      }],
    }), DEFI, BTS, look)!;
    expect(row.kind).toBe('swap');
    expect(row.side).toBe('sell');
    expect(row.role).toBeUndefined();
    expect(row.amount.raw).toBe(10000n);
    expect(row.total).toMatchObject({ raw: 8000n, v: 0.08 });
    expect(row.price).toBeCloseTo(0.08 / 1);
    expect(row.fee).toBeUndefined();
    expect(row.poolFee).toMatchObject({ raw: 15647n, id: BTS, v: 0.15647 });
    expect(row.networkFee).toMatchObject({ raw: 100000n, id: BTS, v: 1 });
    expect(poolFeeOf(hist('1.11.20', [63, {}]).result, look)).toBeUndefined();

    const quoted = parseMarketFill(hist('1.11.21', [63, {
      fee: { amount: 0, asset_id: BTS },
      amount_to_sell: { amount: 100000, asset_id: BTS },
      min_to_receive: { amount: 1, asset_id: DEFI },
    }]), DEFI, BTS, look)!;
    expect(quoted.side).toBe('buy');
    expect(quoted.fee).toBeUndefined();
    expect(parseMarketFill(hist('1.11.22', [63, {
      amount_to_sell: { amount: 1, asset_id: '1.3.113' },
      min_to_receive: { amount: 1, asset_id: BTS },
    }]), DEFI, BTS, look)).toBeNull();
  });

  it('pages until it has enough rows in this market and resumes from the last included op', async () => {
    const pages: HistoryItem[][] = [
      [
        hist('1.11.100', [4, { pays: { amount: 1, asset_id: '1.3.113' }, receives: { amount: 1, asset_id: BTS }, is_maker: false }]),
        hist('1.11.90', [4, { pays: { amount: 10000, asset_id: DEFI }, receives: { amount: 8000, asset_id: BTS }, is_maker: false }]),
        hist('1.11.80', [4, { pays: { amount: 20000, asset_id: DEFI }, receives: { amount: 8000, asset_id: BTS }, is_maker: true }]),
      ],
      [
        hist('1.11.70', [63, { fee: { amount: 1, asset_id: BTS }, amount_to_sell: { amount: 10000, asset_id: DEFI }, min_to_receive: { amount: 1, asset_id: BTS } }]),
      ],
    ];
    const cursors: Array<number | null> = [];
    const first = await loadMarketFills({
      tokenId: DEFI, quoteId: BTS, look, before: null, want: 1, maxPages: 4,
      fetchPage: async (before, limit) => {
        cursors.push(before);
        expect(limit).toBe(100);
        return { items: pages[0]!, next: 80, source: 'es' };
      },
    });
    expect(first.rows.map((r) => r.id)).toEqual(['1.11.90']);
    expect(first.next).toBe(90);
    expect(cursors).toEqual([null]);

    const second = await loadMarketFills({
      tokenId: DEFI, quoteId: BTS, look, before: first.next, want: 5, maxPages: 4,
      fetchPage: async (before) => {
        expect(before).toBe(90);
        return { items: pages[1]!, next: null, source: 'node' };
      },
    });
    expect(second.rows.map((r) => r.kind)).toEqual(['swap']);
    expect(second.next).toBeNull();
  });

  it('asks for asset precision before parsing, and stops after maxPages', async () => {
    const meta = new Map<string, { symbol: string; precision: number }>();
    const row = await loadMarketFills({
      tokenId: DEFI, quoteId: BTS, before: null, want: 5,
      look: (id) => meta.get(id),
      prepare: async (items) => {
        expect(items).toHaveLength(1);
        meta.set(BTS, META[BTS]!);
        meta.set(DEFI, META[DEFI]!);
      },
      fetchPage: async () => ({
        items: [hist('1.11.3', [4, { pays: { amount: 10000, asset_id: DEFI }, receives: { amount: 8000, asset_id: BTS }, is_maker: 1 }])],
        next: null, source: 'es',
      }),
    });
    expect(row.rows[0]).toMatchObject({ side: 'sell', role: 'maker', price: 0.08 });

    let n = 0;
    const empty = await loadMarketFills({
      tokenId: DEFI, quoteId: BTS, look, before: null, want: 3, maxPages: 3,
      fetchPage: async () => {
        n += 1;
        return { items: [hist(`1.11.${1000 - n}`, [0, {}])], next: 1000 - n, source: 'node' };
      },
    });
    expect(n).toBe(3);
    expect(empty.rows).toEqual([]);
    expect(empty.next).toBe(997);
    expect(empty.capped).toBe(true);
    expect(empty.pages).toBe(3);
    expect([...MARKET_FILL_OPS]).toEqual([4, 63]);
    expect(FILL_FIRST_PAGES).toBe(20);
    expect(FILL_SCAN_PAGES).toBe(80);
  });

  it('keeps scanning older pages until it finds a fill in this market', async () => {
    const seen: Array<number | null> = [];
    const page = await loadMarketFills({
      tokenId: DEFI, quoteId: BTS, look, before: null, want: 1, maxPages: 6,
      onProgress: ({ pages, found }) => { if (pages === 1) expect(found).toBe(0); },
      fetchPage: async (before) => {
        seen.push(before);
        const i = seen.length;
        const match = i === 4;
        return {
          items: [hist(`1.11.${100 - i}`, match
            ? [4, { pays: { amount: 10000, asset_id: DEFI }, receives: { amount: 8000, asset_id: BTS }, is_maker: false }]
            : [4, { pays: { amount: 1, asset_id: '1.3.113' }, receives: { amount: 1, asset_id: BTS }, is_maker: false }])],
          next: 100 - i,
          source: 'es',
        };
      },
    });
    expect(seen).toEqual([null, 99, 98, 97]);
    expect(page.rows.map((r) => r.id)).toEqual(['1.11.96']);
    expect(page.capped).toBe(false);
    expect(page.pages).toBe(4);
  });

  it('prints the time with a numeric zone offset', () => {
    const ms = Date.parse('2026-12-09T06:32:01.000Z');
    const now = Date.parse('2026-08-01T00:00:00.000Z');
    expect(fmtFillTime(ms, 'Asia/Shanghai', 'full', now).replace(/\s+/g, ' ')).toMatch(/^2026-12-09 14:32:01 (GMT|UTC)/);
    expect(fmtFillTime(ms, 'UTC', 'full', now).replace(/\s+/g, ' ')).toMatch(/^2026-12-09 06:32:01 (GMT|UTC)/);
    expect(fmtFillTime(ms, 'Asia/Shanghai', 'compact', now).replace(/\s+/g, ' ')).toMatch(/^12-09 14:32 (GMT|UTC)/);
    expect(fmtFillTime(ms, 'UTC', 'compact', now).replace(/\s+/g, ' ')).toMatch(/^12-09 06:32 (GMT|UTC)/);
    const older = Date.parse('2023-05-30T08:12:00.000Z');
    expect(fmtFillTime(older, 'Asia/Shanghai', 'compact', now).replace(/\s+/g, ' ')).toMatch(/^2023-05-30 16:12 (GMT|UTC)/);
    expect(fmtFillTime(Number.NaN, 'UTC')).toBe('—');
  });

  it('stops between pages when asked, without calling that the page cap', async () => {
    let n = 0;
    const page = await loadMarketFills({
      tokenId: DEFI, quoteId: BTS, look, before: null, want: 25, maxPages: 10,
      shouldStop: () => n >= 3,
      fetchPage: async () => {
        n += 1;
        return { items: [hist(`1.11.${100 - n}`, [0, {}])], next: 100 - n, source: 'es' };
      },
    });
    expect(n).toBe(3);
    expect(page.stopped).toBe(true);
    expect(page.capped).toBe(false);
    expect(page.pages).toBe(3);
    expect(page.next).toBe(97);
  });

  it('reports how many history pages a search has read', async () => {
    const progress: number[] = [];
    const page = await loadMarketFills({
      tokenId: DEFI, quoteId: BTS, look, before: null, want: 5, maxPages: 3,
      onProgress: ({ pages, found }) => progress.push(pages + found),
      fetchPage: async () => ({ items: [hist('1.11.4', [0, {}])], next: 4, source: 'node' }),
    });
    expect(progress).toEqual([1, 2, 3]);
    expect(page.capped).toBe(true);
    expect(page.pages).toBe(3);
  });
});

describe('portfolio fill filter', () => {
  it('keeps fills apart from order placement and cancellation', () => {
    expect(FILTER_OPS.fills).toEqual([4]);
    expect(FILTER_OPS.orders).toEqual([1, 2]);
    expect(FILTER_OPS.swaps).toEqual([63]);
    expect(FILTER_OPS.transfers).toEqual([0]);
    const ui = readFileSync(join(__dirname, '../apps/trade/src/components/Activity.tsx'), 'utf8');
    expect(ui).toContain("{ id: 'fills', label: t('成交', 'Fills') }");
    expect(ui).toContain("{ id: 'orders', label: t('挂单/撤单', 'Orders') }");
  });

  it('batch copy says submitted, and the cancel dialog keeps its button on screen', () => {
    const dialog = readFileSync(join(__dirname, '../apps/trade/src/components/CancelOrdersDialog.tsx'), 'utf8');
    expect(dialog).toContain('submitted ${totalOk} orders');
    expect(dialog).not.toContain('Cancelled ');
    expect(dialog).toContain('部分撤单未完成');
    expect(dialog).not.toContain("kind: 'err'");
    expect(dialog).toContain('cancel-actions');
    const css = readFileSync(join(__dirname, '../apps/trade/src/styles.css'), 'utf8');
    expect(css).toContain('.cancel-actions');
    expect(css).toContain('.cancel-scroll');
    expect(css).toContain('max-height: calc(100dvh - 32px)');
    expect(css).toContain('body:has(.modal-veil) .toasts { top:');
    expect(css).toContain('.fill-top { display: flex; flex-wrap: wrap;');
    expect(css).toContain('.fill-time-full { white-space: nowrap;');
    expect(css).not.toMatch(/\.fill-time-full \{[^}]*ellipsis/);
    expect(css).toContain('.fill-time-short { display: inline; white-space: nowrap;');
    expect(css).toContain('.fill-fee-row dt, .fill-fee-row dd { white-space: nowrap; }');
    const fills = readFileSync(join(__dirname, '../apps/trade/src/components/MyFills.tsx'), 'utf8');
    expect(fills).toContain("t('正在查找更早的记录…', 'Searching earlier history…')");
    expect(fills).toContain('Searched ${searched} pages');
    expect(css).toContain('.fill-phrase { white-space: nowrap;');
    expect(css).toContain('.fill-note p { margin: 0; white-space: nowrap;');
    expect(fills).toContain("t('停止', 'Stop')");
    expect(fills).toContain('data-testid="fills-stop"');
    expect(fills).toContain("t('已停止查找。', 'Search stopped.')");
    expect(fills).toContain('Searched ${stoppedPages} pages.');
    expect(fills).toContain("t('可以继续查找。', 'You can continue.')");
    expect(css).toContain('.fills-stop { min-height: 36px; padding: 0 16px;');
    expect(css).toContain('.fills-stop { min-height: 40px; padding: 0 18px;');
    expect(fills).toContain('maxPages: reset ? FILL_FIRST_PAGES : FILL_SCAN_PAGES');
    expect(fills).toContain("t('流动池手续费', 'Pool fee')");
    expect(fills).toContain("t('网络手续费', 'Network fee')");
    expect(fills).not.toContain('fill-fees');
  });

  it('english strings in the new trade UI contain no Chinese', () => {
    const files = [
      'apps/trade/src/components/CancelOrdersDialog.tsx',
      'apps/trade/src/components/MyFills.tsx',
      'apps/trade/src/pages/Portfolio.tsx',
      'apps/trade/src/pages/Token.tsx',
      'apps/trade/src/components/Activity.tsx',
    ];
    const call = /t\(\s*(?:`(?:\\`|[^`])*`|'(?:\\'|[^'])*'|"(?:\\"|[^"])*")\s*,\s*(`(?:\\`|[^`])*`|'(?:\\'|[^'])*'|"(?:\\"|[^"])*")/g;
    for (const file of files) {
      const src = readFileSync(join(__dirname, '..', file), 'utf8');
      const english = [...src.matchAll(call)].map((m) => m[1] ?? '');
      expect(english.length, file).toBeGreaterThan(0);
      for (const text of english) expect(text, `${file}: ${text}`).not.toMatch(/\p{Script=Han}/u);
    }
  });
});
