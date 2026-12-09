import { describe, it, expect } from 'vitest';
import { esQuery, parseEsHit, fetchHistory, fetchNodeHistory } from '../src/lib/history';

const esHit = (num: number) => ({
  _source: {
    account_history: { sequence: num - 1000 }, operation_id_num: num,
    operation_history: { trx_in_block: 0, op_in_trx: 0, op: JSON.stringify([0, { from: '1.2.5', to: '1.2.0', amount: { amount: 1, asset_id: '1.3.0' } }]), operation_result: '[0,{}]' },
    block_data: { block_num: 100 + num, block_time: '2026-11-28T12:27:21', trx_id: 'ab' },
  },
});
const okRes = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

describe('history client', () => {
  it('builds a newest-first, cursor-paged ES query', () => {
    const q = esQuery({ accountId: '1.2.0', limit: 5, before: 123 });
    expect(q.size).toBe(5);
    expect(q.sort).toEqual([{ operation_id_num: 'desc' }]);
    expect(JSON.stringify(q.query)).toContain('"account_history.account.keyword":"1.2.0"');
    expect(JSON.stringify(q.query)).toContain('"lt":123');
    expect(esQuery({ accountId: '1.2.0', limit: 1000 }).size).toBe(100);
  });
  it('parses ES hits (op stored as JSON string)', () => {
    const it = parseEsHit(esHit(42));
    expect(it).toMatchObject({ id: '1.11.42', sequence: -958, block_num: 142, op: [0, { from: '1.2.5' }], result: [0, {}] });
    expect(() => parseEsHit({ _source: {} })).toThrow();
  });
  it('uses ES, sets next cursor, falls back to node on ES failure', async () => {
    const fetchFn = async () => okRes({ hits: { hits: [esHit(50), esHit(40)] } });
    const call = async () => { throw new Error('node should not be called'); };
    const p = await fetchHistory({ esUrl: 'https://es.example', call, fetchFn: fetchFn as any }, { accountId: '1.2.0', limit: 2 });
    expect(p.source).toBe('es');
    expect(p.items.map((x) => x.id)).toEqual(['1.11.50', '1.11.40']);
    expect(p.next).toBe(40);

    const denied = async () => ({ ok: false, status: 403, json: async () => ({}), text: async () => 'security_exception' });
    const nodeCall = async (api: string, m: string, params: any[]) => {
      if (m === 'get_account_history') {
        expect(params).toEqual(['1.2.0', '1.11.0', 2, '1.11.39']);
        return [{ id: '1.11.39', op: [0, {}], result: [0, {}], block_num: 7, trx_in_block: 0, op_in_trx: 0 }, { id: '1.11.30', op: [1, {}], block_num: 6 }];
      }
      if (m === 'get_block_header') return { timestamp: `2026-01-0${params[0]}T00:00:00` };
      throw new Error(m);
    };
    const f = await fetchHistory({ esUrl: 'https://es.example', call: nodeCall as any, fetchFn: denied as any }, { accountId: '1.2.0', limit: 2, before: 40 });
    expect(f.source).toBe('node');
    expect(f.esError).toMatch(/403/);
    expect(f.items.map((x) => [x.id, x.time])).toEqual([['1.11.39', '2026-01-07T00:00:00'], ['1.11.30', '2026-01-06T00:00:00']]);
    expect(f.next).toBe(30);
  });
  it('ES disabled -> node directly; validates account id', async () => {
    const call = async (_a: string, m: string) => (m === 'get_account_history' ? [] : null);
    const p = await fetchHistory({ esUrl: '', call: call as any }, { accountId: '1.2.0' });
    expect(p).toEqual({ items: [], next: null, source: 'node' });
    await expect(fetchNodeHistory(call as any, { accountId: 'bob' })).rejects.toThrow();
  });
  it('skips block headers when the caller does not need timestamps', async () => {
    const calls: string[] = [];
    const call = async (_a: string, m: string) => {
      calls.push(m);
      if (m === 'get_account_history') return [{ id: '1.11.3', op: [0, {}], block_num: 9, trx_in_block: 0, op_in_trx: 0 }];
      return { timestamp: 'unused' };
    };
    const p = await fetchNodeHistory(call as any, { accountId: '1.2.0' }, { timestamps: false });
    expect(calls).toEqual(['get_account_history']);
    expect(p.items[0]!.time).toBeUndefined();
    expect(p.items[0]!.id).toBe('1.11.3');
  });
});
