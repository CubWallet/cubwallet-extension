import { describe, expect, it } from 'vitest';
import {
  esCacheKey, incrementalMinId, memoryCacheStore, mergeCachedOps, needsFullRefetch, pruneOpsBefore, readEsCache, writeEsCache,
} from '../apps/p2p/src/lib/escache';

const op = (id: number, hex = 'aa') => ({
  payer: '1.2.3', requiredAuths: [] as string[], dataHex: hex, blockTime: 1_700_000_000 + id, blockNum: id, trxInBlock: 0, opInTrx: 0, operationId: id,
});

describe('ES 本地缓存', () => {
  it('按 ES 地址和回看月数隔离，损坏内容当作没有缓存', () => {
    const store = memoryCacheStore();
    writeEsCache(store, {
      v: 1, esUrl: 'https://es.bitshares.dev/', lookbackMonths: 6, indexes: ['bitshares-2026-12'], lastId: 10, ops: [op(10)],
    });
    expect(readEsCache(store, 'https://es.bitshares.dev', 6, ['bitshares-2026-12'])?.lastId).toBe(10);
    expect(readEsCache(store, 'https://es.other.test', 6, ['bitshares-2026-12'])).toBeNull();
    expect(readEsCache(store, 'https://es.bitshares.dev', 3, ['bitshares-2026-12'])).toBeNull();
    store.setItem(esCacheKey('https://es.bitshares.dev', 6), '{bad');
    expect(readEsCache(store, 'https://es.bitshares.dev', 6, ['bitshares-2026-12'])).toBeNull();
  });

  it('回看窗口向更早月份扩展时要求全量重拉', () => {
    expect(needsFullRefetch(['bitshares-2026-12', 'bitshares-2026-11'], ['bitshares-2026-12', 'bitshares-2026-11', 'bitshares-2026-10'])).toBe(true);
    expect(needsFullRefetch(['bitshares-2026-12', 'bitshares-2026-07'], ['bitshares-2027-01', 'bitshares-2026-08'])).toBe(false);
  });

  it('增量合并按 operation_id_num 去重，并裁掉窗口之前的记录', () => {
    expect(incrementalMinId(1402800100)).toBe(1402790100);
    const merged = mergeCachedOps([op(10, 'old'), op(20, 'keep')], [op(20, 'new'), op(30, 'add')], 15);
    expect(merged.map((row) => row.dataHex)).toEqual(['old', 'new', 'add']);
    expect(pruneOpsBefore([
      { ...op(1), blockTime: 100 },
      { ...op(2), blockTime: 200 },
    ], 150).map((row) => row.operationId)).toEqual([2]);
    expect(pruneOpsBefore([{ ...op(3), blockTime: 0 }], 150)).toHaveLength(1);
  });
});
