import { describe, expect, it } from 'vitest';
import { CATALOG, orderIdFromLoc } from '../apps/p2p/src/lib/protocol';
import { analyze } from '../apps/p2p/src/lib/machine';
import { PROTOCOL_HEX, apiWebSocketUrl, applyOps, chainOpFromRaw, customOpsFromNodeHistory, esCustomOpQuery, loadSnapshot, monthIndexes, parseEsHit, type FetchLike } from '../apps/p2p/src/lib/reader';
import { encodeEventData, encodeStorageRecord } from '../apps/p2p/src/lib/storage';
import { p2pConfig, type P2pConfig } from '../apps/p2p/src/lib/config';
import { MERCHANT, USER, ctx, sampleAd, sampleOrder } from './p2p-fixture';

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

  it('ES 全局扫描查 text 字段 operation_history.op，避开 keyword 的 256 字符上限', () => {
    const query = esCustomOpQuery();
    const encoded = JSON.stringify(query);
    expect(encoded).toContain('"operation_history.op"');
    expect(encoded).not.toContain('operation_history.op.keyword');
    expect(encoded).toContain(`*${PROTOCOL_HEX}*`);
    expect(query.search_after).toBeUndefined();
    expect(esCustomOpQuery([42]).search_after).toEqual([42]);
  });

  it('超过 256 字符的 ES op 仍能解析成长记录', () => {
    const order = sampleOrder();
    const hit = esHit(encodeEventData(order), { payer: USER, blockNum: 116971501, trxInBlock: 4, trxId: '2ca3dcdf1948897dd4bbff9715b14e1af4ab4a4b' });
    expect(hit.operation_history.op.length).toBeGreaterThan(256);
    const raw = parseEsHit(hit);
    expect(raw?.dataHex).toBe(encodeEventData(order));
    expect(raw?.payer).toBe(USER);
  });

  it('loadSnapshot 发出的 ES 查询使用 operation_history.op', async () => {
    const bodies: string[] = [];
    const config: P2pConfig = { ...p2pConfig, esLookbackMonths: 1, apiUrls: ['https://api.bts.mobi'] };
    const fetchFn: FetchLike = async (url, init) => {
      if (String(url).includes('es.bitshares.dev')) {
        bodies.push(init?.body ?? '');
        return { ok: true, status: 200, json: async () => ({ hits: { hits: [] } }), text: async () => '' };
      }
      return nodeResponse(init?.body, { ads: [], params: [] });
    };
    const snap = await loadSnapshot(config, fetchFn, new Date('2026-12-16T00:00:00Z'));
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body).toContain('"operation_history.op"');
      expect(body).not.toContain('operation_history.op.keyword');
      expect(body).toContain(`*${PROTOCOL_HEX}*`);
    }
    expect(snap.customOps).toEqual([]);
  });

  it('ES 返回超过 256 字符的订单记录时写入 customOps', async () => {
    const order = sampleOrder();
    const dataHex = encodeEventData(order);
    const hit = esHit(dataHex, { payer: USER, blockNum: 116971501, trxInBlock: 4, trxId: '2ca3dcdf1948897dd4bbff9715b14e1af4ab4a4b' });
    expect(hit.operation_history.op.length).toBeGreaterThan(256);
    const config: P2pConfig = { ...p2pConfig, esLookbackMonths: 1, apiUrls: ['https://api.bts.mobi'] };
    const fetchFn: FetchLike = async (url, init) => {
      if (String(url).includes('es.bitshares.dev')) {
        return { ok: true, status: 200, json: async () => ({ hits: { hits: [{ _source: hit }] } }), text: async () => '' };
      }
      return nodeResponse(init?.body, { ads: [], params: [] });
    };
    const snap = await loadSnapshot(config, fetchFn, new Date('2026-12-16T00:00:00Z'));
    expect(snap.source).toBe('es');
    expect(snap.customOps).toHaveLength(1);
    expect(snap.customOps[0]?.trxId).toBe('2ca3dcdf1948897dd4bbff9715b14e1af4ab4a4b');
    expect(snap.customOps[0]?.op).toMatchObject({ type: 'custom', payer: USER, data: order });
  });

  it('ES 命中的交易 ID 成为订单号', () => {
    const trxId = '2ca3dcdf1948897dd4bbff9715b14e1af4ab4a4b';
    const order = sampleOrder();
    const hit = esHit(encodeEventData(order), { trxId, blockNum: 116971501, trxInBlock: 4, payer: USER });
    const raw = parseEsHit(hit);
    expect(raw?.trxId).toBe(trxId);
    expect(raw && orderIdFromLoc(raw)).toBe(trxId);
    const result = analyze([chainOpFromRaw(raw!)], ctx(sampleAd(), 2_000));
    expect(result.orders[0]?.id).toBe(trxId);
  });

  it('ES 文档没有交易 ID 时才退回区块号加序号', () => {
    const hit = esHit(encodeEventData(sampleOrder()), { blockNum: 116, trxInBlock: 3, payer: USER });
    const raw = parseEsHit(hit);
    expect(raw?.trxId).toBeUndefined();
    expect(raw?.trxMissing).toBe('absent');
    expect(raw && orderIdFromLoc(raw)).toBe('b116.3');
  });

  it('超过回看窗口的广告仍以节点当前存储为准', async () => {
    const oldAd = sampleAd();
    const kept = encodeStorageRecord(CATALOG.ad, 'a1', oldAd);
    const removed = encodeStorageRecord(CATALOG.ad, 'gone', sampleAd());
    const config: P2pConfig = { ...p2pConfig, esLookbackMonths: 1, apiUrls: ['https://api.bts.mobi'] };
    const fetchFn: FetchLike = async (url, init) => {
      if (String(url).includes('es.bitshares.dev')) {
        return {
          ok: true, status: 200,
          json: async () => ({ hits: { hits: [
            { _source: esHit(kept, { payer: MERCHANT, blockNum: 10, trxInBlock: 0, blockTime: '1970-01-01T03:25:45', trxId: 'cd'.repeat(20) }) },
            { _source: esHit(removed, { payer: MERCHANT, blockNum: 11, trxInBlock: 0, blockTime: '1970-01-01T03:25:46', trxId: 'ef'.repeat(20) }) },
          ] } }),
          text: async () => '',
        };
      }
      return nodeResponse(init?.body, {
        ads: [{ id: '7.0.4', account: MERCHANT, catalog: CATALOG.ad, key: 'a1', value: oldAd }],
        params: [{ id: '7.0.5', account: '1.2.600', catalog: CATALOG.params, key: 'current', value: paramsRecord() }],
      });
    };
    const snap = await loadSnapshot(config, fetchFn, new Date('2026-12-16T00:00:00Z'));
    expect(snap.source).toBe('es');
    expect(snap.ads.map((row) => row.ref)).toEqual([`${MERCHANT}/a1`]);
    expect(snap.ads[0]?.updated).toBe(12345);
    expect(snap.published.params.map((row) => row.payer)).toEqual(['1.2.600']);
  });

  it('存储接口失败时不把截断的 ES 重放当成完整列表', async () => {
    const config: P2pConfig = { ...p2pConfig, esLookbackMonths: 1, apiUrls: ['https://api.bts.mobi'] };
    const fetchFn: FetchLike = async (url, init) => {
      if (String(url).includes('es.bitshares.dev')) return { ok: true, status: 200, json: async () => ({ hits: { hits: [] } }), text: async () => '' };
      const method = methodOf(init?.body);
      if (method === 'get_dynamic_global_properties') return json({ time: '2026-12-16T00:00:00' });
      throw new Error('storage down');
    };
    await expect(loadSnapshot(config, fetchFn, new Date('2026-12-16T00:00:00Z'))).rejects.toThrow(/存储/);
  });

  it('节点历史没有 trx_id，用交易内容算出与 ES 相同的 ID', async () => {
    const ops = await customOpsFromNodeHistory([{
      block_num: 116679941,
      trx_in_block: 0,
      op_in_trx: 0,
      block_time: '2026-12-04T15:31:18',
      is_virtual: false,
      virtual_op: 0,
      op: [35, { payer: '1.2.1700686', required_auths: [], data: '00010873657474696e677301046e6f746500' }],
    }], async (api, method) => {
      if (api === 'database' && method === 'get_transaction') return NODE_TX;
      throw new Error('unexpected');
    });
    expect(ops[0]?.trxId).toBe('9ea4a42fd50ee43a31cace3e4d8e2ad30045ce02');
    expect(ops[0] && orderIdFromLoc(ops[0])).toBe('9ea4a42fd50ee43a31cace3e4d8e2ad30045ce02');
  });

  it('虚拟操作取不到触发交易时没有用户交易 ID', async () => {
    const ops = await customOpsFromNodeHistory([{
      block_num: 50,
      trx_in_block: 1,
      op_in_trx: 0,
      is_virtual: true,
      virtual_op: 1,
      op: [35, { payer: USER, required_auths: [], data: encodeEventData(sampleOrder()) }],
    }], async () => { throw new Error('no user transaction'); });
    expect(ops[0]?.trxId).toBeUndefined();
    expect(ops[0]?.trxMissing).toBe('virtual');
    expect(orderIdFromLoc({ trxId: ops[0]?.trxId, blockNum: 50, trxInBlock: 1 })).toBe('b50.1');
  });
});

function raw(dataHex: string, blockTime: number) {
  return { payer: MERCHANT, requiredAuths: [], dataHex, blockTime, blockNum: blockTime, trxInBlock: 0, opInTrx: 0 };
}

function json(result: unknown) {
  return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }), text: async () => '' };
}

function esHit(dataHex: string, opts: { payer: string; blockNum: number; trxInBlock: number; trxId?: string; blockTime?: string }) {
  return {
    operation_history: {
      op: JSON.stringify([35, { payer: opts.payer, required_auths: [], id: 0, data: dataHex }]),
      trx_in_block: opts.trxInBlock,
      op_in_trx: 0,
    },
    block_data: {
      block_num: opts.blockNum,
      block_time: opts.blockTime ?? '1970-01-01T00:00:10',
      ...(opts.trxId ? { trx_id: opts.trxId } : {}),
    },
  };
}

function methodOf(body?: string) {
  const parsed = JSON.parse(body ?? '{}') as { params?: [string, string, unknown[]] };
  return parsed.params?.[1];
}

function nodeResponse(body: string | undefined, data: { ads: unknown[]; params: unknown[] }) {
  const parsed = JSON.parse(body ?? '{}') as { params?: [string, string, unknown[]] };
  const method = parsed.params?.[1];
  const params = parsed.params?.[2] ?? [];
  if (method === 'get_dynamic_global_properties') return json({ time: '2026-12-16T00:00:00' });
  if (method === 'get_storage_info' && params[1] === CATALOG.ad) return json(data.ads);
  if (method === 'get_storage_info' && params[1] === CATALOG.params) return json(data.params);
  return json([]);
}

function paramsRecord() {
  return {
    p: 'cwp2p', v: 1, t: 'params', accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800,
    settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: '50000000', bond_asset: '1.3.0',
    display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200,
    max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY', asset: '1.3.121', pay: ['alipay', 'wechat', 'bank'], ts: 10,
  };
}

/** 主网区块 116679941 的第 0 笔交易。ES 上的 trx_id 是 9ea4a42fd50ee43a31cace3e4d8e2ad30045ce02。 */
const NODE_TX = {
  ref_block_num: 25856,
  ref_block_prefix: 4066490892,
  expiration: '2026-12-04T15:34:05',
  operations: [[35, { fee: { amount: 49862, asset_id: '1.3.0' }, payer: '1.2.1700686', required_auths: [], id: 0, data: '00010873657474696e677301046e6f746500' }]],
  extensions: [],
  signatures: ['1f5aa50a9102042aac69326a1091d4347801b1ad9856554a5e2162f2335be44da474d20faa0d58b2a63f2533212a784465c295bc2e418033144dc296115a075baa'],
  operation_results: [],
};
