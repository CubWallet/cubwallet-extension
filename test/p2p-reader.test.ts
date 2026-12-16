import { describe, expect, it } from 'vitest';
import { CATALOG } from '../apps/p2p/src/lib/protocol';
import { apiWebSocketUrl, applyOps, loadSnapshot, monthIndexes, type FetchLike } from '../apps/p2p/src/lib/reader';
import { encodeEventData, encodeStorageRecord } from '../apps/p2p/src/lib/storage';
import { p2pConfig, type P2pConfig } from '../apps/p2p/src/lib/config';
import { MERCHANT, sampleAd } from './p2p-fixture';

const ad = sampleAd();

describe('数据读取', () => {
  it('ES 重放存储记录，下架之后的广告不再列出', () => {
    const hex = encodeStorageRecord(CATALOG.ad, 'a1', ad);
    const delist = encodeEventData({ p: 'cwp2p', v: 1, t: 'delist_all', merchant: MERCHANT, deposit_account: ad.deposit_account, ts: 50 });
    const shown = applyOps([
      raw(hex, 10),
      raw(delist, 5),
    ]);
    expect(shown.ads).toHaveLength(1);
    const hidden = applyOps([
      raw(hex, 10),
      raw(delist, 20),
    ]);
    expect(hidden.ads).toHaveLength(0);
    expect(monthIndexes(new Date('2026-12-16T00:00:00Z'), 2)).toEqual(['bitshares-2026-12', 'bitshares-2026-11']);
    expect(apiWebSocketUrl('https://api.bts.mobi')).toBe('wss://api.bts.mobi/ws');
    expect(apiWebSocketUrl('wss://api.bts.mobi/ws')).toBe('wss://api.bts.mobi/ws');
  });

  it('ES 失败时改读公共节点的存储', async () => {
    const config: P2pConfig = { ...p2pConfig, esLookbackMonths: 1, apiUrls: ['https://api.bts.mobi'] };
    const fetchFn: FetchLike = async (url, init) => {
      const body = JSON.parse(init?.body ?? '{}') as { params?: [string, string, unknown[]] };
      if (String(url).includes('es.bitshares.dev')) return { ok: false, status: 500, json: async () => ({}), text: async () => 'down' };
      const method = body.params?.[1];
      const params = body.params?.[2] ?? [];
      if (method === 'get_dynamic_global_properties') return json({ time: '2026-12-16T00:00:00' });
      if (method === 'get_storage_info' && params[1] === CATALOG.ad) {
        return json([{ id: '7.0.9', account: MERCHANT, catalog: CATALOG.ad, key: 'a1', value: ad }]);
      }
      return json([]);
    };
    const snap = await loadSnapshot(config, fetchFn, new Date('2026-12-16T00:00:00Z'));
    expect(snap.source).toBe('node');
    expect(snap.esError).toContain('ES');
    expect(snap.ads.map((row) => row.ref)).toEqual([`${MERCHANT}/a1`]);
    expect(snap.headTime).toBe(Date.parse('2026-12-16T00:00:00Z') / 1000);
  });
});

function raw(dataHex: string, blockTime: number) {
  return { payer: MERCHANT, requiredAuths: [], dataHex, blockTime, blockNum: blockTime, trxInBlock: 0, opInTrx: 0 };
}

function json(result: unknown) {
  return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }), text: async () => '' };
}
