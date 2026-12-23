import { describe, it, expect } from 'vitest';
import { tradeUrl, tradeAvailable, TRADE_SITE } from '../src/lib/trade-link';
import { priceDecimals, amountDecimals, fmtFixed, fmtTradeTime, pickDenser } from '../apps/trade/src/lib/market';
import { orient, toRow, assetIds, FILTER_OPS } from '../apps/trade/src/lib/activity';
import { esQuery, fetchNodeHistory } from '../src/lib/history';
import { DEFAULT_NODE, LOCAL_NODE, NODES, tradeNodeList } from '../apps/trade/src/lib/chain';
import { DEFAULT_NODE as WALLET_DEFAULT_NODE } from '../src/lib/settings';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const META: Record<string, { symbol: string; precision: number }> = {
  '1.3.0': { symbol: 'BTS', precision: 5 }, '1.3.113': { symbol: 'CNY', precision: 4 }, '1.3.119': { symbol: 'JRC', precision: 5 }, '1.3.5925': { symbol: 'DEFI', precision: 4 },
};
const look = (id: string) => META[id];

describe('v0.16 trade links', () => {
  it('home + token deep links, mainnet only', () => {
    expect(tradeUrl()).toBe('https://cubwallet.github.io/trade/');
    expect(tradeUrl('DEFI')).toBe(`${TRADE_SITE}#/token/DEFI`);
    expect(tradeUrl('XBTSX.USDT')).toBe(`${TRADE_SITE}#/token/XBTSX.USDT`);
    expect(tradeAvailable('mainnet')).toBe(true);
    expect(tradeAvailable('testnet')).toBe(false);
  });
});

describe('v0.16 defaults', () => {
  it('api.bitshares.dev is the default node (trade site + wallet)', () => {
    expect(DEFAULT_NODE).toBe('wss://api.bitshares.dev');
    expect(NODES[0]).toBe('wss://api.bitshares.dev');
    expect(NODES.at(-1)).toBe(LOCAL_NODE);
    expect(LOCAL_NODE).toBe('ws://127.0.0.1:8090');
    expect(WALLET_DEFAULT_NODE.mainnet).toBe('wss://api.bitshares.dev');
    expect(tradeNodeList()[0]).toBe('wss://api.bitshares.dev');
    expect(tradeNodeList('ws://127.0.0.1:8090')[0]).toBe('ws://127.0.0.1:8090');
    expect(tradeNodeList('http://localhost:8090')[0]).toBe('http://localhost:8090');
    expect(tradeNodeList('ws://localhost:8090')).toContain('wss://api.bitshares.dev');
    expect(NODES).not.toContain('wss://node.xbts.io/ws');
    expect(tradeNodeList('wss://node.xbts.io/ws')).toEqual(NODES);
    expect(tradeNodeList('wss://node.xbts.io/ws')[0]).toBe('wss://api.bitshares.dev');
  });
  it('default slippage 0.5% (trade site + wallet)', () => {
    const tp = readFileSync(join(__dirname, '../apps/trade/src/components/TradePanel.tsx'), 'utf8');
    const ws = readFileSync(join(__dirname, '../src/ui/swap.tsx'), 'utf8');
    expect(tp).toMatch(/const \[slip, setSlip\] = useState\(50\)/);
    expect(ws).toMatch(/const \[slip, setSlip\] = useState\(50\)/);
  });
});

describe('v0.16 aligned order book columns', () => {
  it('one decimals count per column', () => {
    expect(priceDecimals([0.0031234, 0.0030111, 0.0029])).toBe(7); // ~5 significant digits on the smallest
    expect(priceDecimals([312.5, 298.1])).toBe(2);
    expect(priceDecimals([])).toBe(2);
    expect(amountDecimals([12.5, 1234567], 5)).toBe(0);
    expect(amountDecimals([12.5, 345.2], 5)).toBe(2);
    expect(amountDecimals([0.5], 4)).toBe(4);
    expect(fmtFixed(0.00312, 7)).toBe('0.0031200');
    expect(fmtFixed(1234.5, 2)).toBe('1,234.50');
    expect(fmtFixed(0.3, 0)).toBe('<1');
    expect(fmtFixed(0, 2)).toBe('0.00');
    // same length for the same magnitude -> columns line up with tabular numerals
    expect(fmtFixed(0.0031, 7).length).toBe(fmtFixed(0.0029999, 7).length);
  });
  it('trade time shows the date for trades older than today', () => {
    const now = new Date(2026, 11, 1, 10, 0, 0).getTime();
    expect(fmtTradeTime(new Date(2026, 11, 1, 9, 5, 7).getTime(), now)).toBe('09:05:07');
    expect(fmtTradeTime(new Date(2026, 10, 28, 23, 1, 0).getTime(), now)).toBe('11-28 23:01');
    expect(fmtTradeTime(new Date(2025, 4, 30, 8, 0, 0).getTime(), now)).toBe('2025-05-30');
  });
  it('chart source = whichever has more points, no merging', () => {
    const c = (n: number) => Array.from({ length: n }, (_, i) => ({ t: i, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
    expect(pickDenser(c(4), c(30)).source).toBe('pool');
    expect(pickDenser(c(30), c(4)).source).toBe('book');
    expect(pickDenser(c(5), c(5)).source).toBe('book');
    expect(pickDenser(c(4), c(30)).candles.length).toBe(30);
  });
});

describe('v0.16 portfolio activity', () => {
  const A = '1.2.12376';
  it('orients pairs toward the quote-like asset', () => {
    expect(orient('1.3.0', '1.3.113', look)).toEqual({ token: '1.3.0', quote: '1.3.113' });
    expect(orient('1.3.5925', '1.3.0', look)).toEqual({ token: '1.3.5925', quote: '1.3.0' });
  });
  it('pool swap uses the actual paid/received from the result', () => {
    const it0 = { id: '1.11.1', block_num: 1, time: '2023-12-30T21:59:57', trx_id: 'ab', trx_in_block: 0, op_in_trx: 0,
      op: [63, { fee: { amount: 100000, asset_id: '1.3.0' }, account: A, pool: '1.19.60', amount_to_sell: { amount: 880000, asset_id: '1.3.113' }, min_to_receive: { amount: 196000000, asset_id: '1.3.0' } }] as [number, any],
      result: [4, { paid: [{ amount: 880000, asset_id: '1.3.113' }], received: [{ amount: 201129204, asset_id: '1.3.0' }] }] };
    const r = toRow(it0, A, look)!;
    expect(r.kind).toBe('swap');
    expect(r.side).toBe('buy'); // paid CNY, got BTS
    expect(r.amount).toEqual({ v: 2011.29204, id: '1.3.0' });
    expect(r.total).toEqual({ v: 88, id: '1.3.113' });
    expect(r.price).toBeCloseTo(88 / 2011.29204, 10);
    expect(r.fee).toEqual({ v: 1, id: '1.3.0' });
    expect(r.time).toBe(Date.parse('2023-12-30T21:59:57Z'));
    expect(assetIds(it0).sort()).toEqual(['1.3.0', '1.3.113']);
  });
  it('fills, orders, cancels, transfers', () => {
    const fill = toRow({ id: '1.11.2', block_num: 2, trx_in_block: 0, op_in_trx: 0, op: [4, { fee: { amount: 0, asset_id: '1.3.0' }, order_id: '1.7.5', account_id: A, pays: { amount: 46129, asset_id: '1.3.119' }, receives: { amount: 306831324, asset_id: '1.3.0' }, is_maker: false }] }, A, look)!;
    expect([fill.kind, fill.side, fill.status, fill.orderId]).toEqual(['fill', 'sell', 'taker', '1.7.5']);
    const create = { id: '1.11.3', block_num: 3, trx_in_block: 0, op_in_trx: 0, op: [1, { fee: { amount: 48260, asset_id: '1.3.0' }, seller: A, amount_to_sell: { amount: 46129, asset_id: '1.3.119' }, min_to_receive: { amount: 306800000, asset_id: '1.3.0' }, fill_or_kill: false }] as [number, any], result: [1, '1.7.9'] };
    expect(toRow(create, A, look, new Set(['1.7.9']))!.status).toBe('open');
    expect(toRow(create, A, look)!.status).toBe('closed');
    const cancel = toRow({ id: '1.11.4', block_num: 4, trx_in_block: 0, op_in_trx: 0, op: [2, { fee: { amount: 482, asset_id: '1.3.0' }, fee_paying_account: A, order: '1.7.8' }], result: [2, { amount: 10000, asset_id: '1.3.5925' }] }, A, look)!;
    expect([cancel.kind, cancel.status, cancel.orderId, cancel.amount?.v]).toEqual(['cancel', 'cancelled', '1.7.8', 1]);
    const tin = toRow({ id: '1.11.5', block_num: 5, trx_in_block: 0, op_in_trx: 0, op: [0, { fee: { amount: 86869, asset_id: '1.3.0' }, from: '1.2.9', to: A, amount: { amount: 100000, asset_id: '1.3.0' } }] }, A, look)!;
    expect([tin.kind, tin.direction, tin.counterparty, tin.fee]).toEqual(['transfer', 'in', '1.2.9', undefined]);
    expect(toRow({ id: '1.11.6', block_num: 6, trx_in_block: 0, op_in_trx: 0, op: [5, {}] }, A, look)).toBeNull();
  });
  it('ES query filters by operation_type; node fallback filters but keeps the raw cursor', async () => {
    const q = esQuery({ accountId: A, limit: 25, opTypes: FILTER_OPS.orders }) as any;
    expect(q.query.bool.filter).toContainEqual({ terms: { operation_type: [1, 2] } });
    expect((esQuery({ accountId: A }) as any).query.bool.filter).toHaveLength(1);
    const raw = [{ id: '1.11.50', block_num: 1, op: [0, {}] }, { id: '1.11.49', block_num: 1, op: [63, {}] }];
    const call = async (_a: string, m: string) => (m === 'get_account_history' ? raw : { timestamp: '2026-01-01T00:00:00' });
    const p = await fetchNodeHistory(call as any, { accountId: A, limit: 2, opTypes: [63] });
    expect(p.items.map((x) => x.id)).toEqual(['1.11.49']);
    expect(p.next).toBe(49);
    const p2 = await fetchNodeHistory(call as any, { accountId: A, limit: 2, opTypes: [4] });
    expect(p2.items).toEqual([]);
    expect(p2.next).toBe(49); // more pages behind an empty filtered page
  });
});
