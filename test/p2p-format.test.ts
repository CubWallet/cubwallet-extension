import { describe, expect, it } from 'vitest';
import { decodeRecord, encodeRecord, fiatCents, formatFiat, orderIdFromLoc, prefixedHash, sha256Hex } from '../apps/p2p/src/lib/protocol';
import { decodeCustomData, encodeEventData, encodeStorageData, encodeStorageRecord } from '../apps/p2p/src/lib/storage';
import { CATALOG } from '../apps/p2p/src/lib/protocol';
import { resolveConfig, p2pConfig, type P2pConfig } from '../apps/p2p/src/lib/config';
import { FOUNDATION, PLATFORM, REGISTRAR, RULES, RULES_SHA, sampleAd, sampleOrder } from './p2p-fixture';

const unsetConfig: P2pConfig = {
  ...p2pConfig,
  platformAccount: null,
  foundationAccount: null,
  registrarAccount: null,
  archiveAccount: null,
  arbiterIds: [],
  ratingPublisher: null,
};

describe('法币 P2P 记录格式', () => {
  it('规范 JSON 往返，键序不影响哈希', () => {
    const ad = sampleAd();
    const encoded = encodeRecord(ad);
    const decoded = decodeRecord(encoded);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.record).toEqual(ad);
    const shuffled = JSON.parse(encoded) as Record<string, unknown>;
    const keys = Object.keys(shuffled).reverse();
    const reversed = Object.fromEntries(keys.map((key) => [key, shuffled[key]]));
    expect(encodeRecord(decodeRecord(reversed).ok ? (decodeRecord(reversed) as { ok: true; record: typeof ad }).record : ad)).toBe(encoded);
  });

  it('金额必须是最小单位整数字符串，账户必须是 ID', () => {
    const ad = sampleAd();
    expect(decodeRecord({ ...ad, min: '10.5' }).ok).toBe(false);
    expect(decodeRecord({ ...ad, min: '01' }).ok).toBe(false);
    expect(decodeRecord({ ...ad, foundation: 'merchant' }).ok).toBe(false);
    expect(decodeRecord({ ...ad, asset: '1.3.0' }).ok).toBe(false);
    expect(decodeRecord({ ...ad, v: 2 }).ok).toBe(false);
    expect(decodeRecord({ ...ad, t: 'future' }).ok).toBe(false);
    expect(decodeRecord({ ...ad, p: 'other' }).ok).toBe(false);
  });

  it('法币金额向上取整到分，以下单字段为准', () => {
    expect(formatFiat(fiatCents(1_000_000n, '7.20')!)).toBe('720.00');
    expect(formatFiat(fiatCents(1n, '7.20')!)).toBe('0.01');
    expect(formatFiat(fiatCents(10_000n, '7.201')!)).toBe('7.21');
    const order = sampleOrder();
    expect(decodeRecord(order).ok).toBe(true);
    expect(decodeRecord({ ...order, fiat_amount: '720.01' }).ok).toBe(false);
    // 草案示例里的 100000000 与 720.00 对不上，按公式应拒绝。
    expect(decodeRecord({ ...order, amount: { amount: '100000000', asset_id: '1.3.121' }, fiat_amount: '720.00' }).ok).toBe(false);
  });

  it('订单号用交易 ID，没有交易 ID 时用区块号加序号', () => {
    expect(orderIdFromLoc({ trxId: 'AB'.repeat(20), blockNum: 5, trxInBlock: 1 })).toBe('ab'.repeat(20));
    expect(orderIdFromLoc({ blockNum: 116, trxInBlock: 0 })).toBe('b116.0');
    const order = sampleOrder();
    expect(decodeRecord({ ...order, ad: '1.2.100/a1' }).ok).toBe(true);
    expect(decodeRecord({ ...sampleOrder(), o: 'not-an-id' }).ok).toBe(true);
  });

  it('存储打包与主网样本一致，事件则是原始 JSON', () => {
    expect(encodeStorageData('settings', { note: null }, true)).toBe('00010873657474696e677301046e6f746500');
    const packed = decodeCustomData('00010873657474696e677301046e6f746500');
    expect(packed.kind).toBe('storage');
    if (packed.kind !== 'storage') return;
    expect(packed.map.remove).toBe(true);
    expect(packed.map.catalog).toBe('settings');
    expect(packed.map.entries).toEqual([{ key: 'note', value: null }]);

    const ad = sampleAd();
    const hex = encodeStorageRecord(CATALOG.ad, 'a1', ad);
    const again = decodeCustomData(hex);
    expect(again.kind).toBe('storage');
    const event = decodeCustomData(encodeEventData(sampleOrder(ad)));
    expect(event.kind).toBe('json');
  });

  it('仲裁规则哈希必须等于正文，委员会账户固定', () => {
    const rules = { p: 'cwp2p', v: 1, t: 'arb_rules', ver: 1, sha256: RULES_SHA, text: RULES, ts: 10 };
    expect(decodeRecord(rules).ok).toBe(true);
    expect(decodeRecord({ ...rules, sha256: 'ab'.repeat(32) }).ok).toBe(false);
    const deposit = {
      p: 'cwp2p', v: 1, t: 'deposit', merchant: '1.2.100', platform: PLATFORM, committee: '1.2.0',
      deposit_account: '1.2.700', arb_rules_ver: 1, amount: '1000000000', asset: '1.3.0', tx: 'cd'.repeat(20), ts: 10,
    };
    expect(decodeRecord(deposit).ok).toBe(true);
    expect(decodeRecord({ ...deposit, committee: '1.2.9' }).ok).toBe(false);
  });

  it('参数、协商、争议和取消记录能编码', () => {
    const params = {
      p: 'cwp2p', v: 1, t: 'params', accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800,
      settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: '50000000', bond_asset: '1.3.0',
      display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200,
      max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY', asset: '1.3.121', pay: ['alipay', 'wechat', 'bank'], ts: 10,
      foundation: FOUNDATION,
    };
    expect(decodeRecord(encodeRecord(decodeRecord(params).ok ? (decodeRecord(params) as { ok: true; record: never }).record : params as never)).ok).toBe(true);
    expect(decodeRecord({ ...params, accept_secs: 3600, transfer_secs: 3600, pay_secs: 3600, release_secs: 3600 }).ok).toBe(true);
    const offer = {
      p: 'cwp2p', v: 1, t: 'settle_offer', o: 'ab'.repeat(20), proposal: '1.10.12',
      split: [{ to: 'buyer', amount: '50000000', asset: '1.3.0', kind: 'bond_return' }],
      fee_payer: 'buyer', reason: 'mutual_cancel', ts: 20,
    };
    expect(decodeRecord(offer).ok).toBe(true);
    expect(decodeRecord({ p: 'cwp2p', v: 1, t: 'cancel', o: 'b10.1', by: 'user', reason: 'user_cancel', ts: 3 }).ok).toBe(true);
    expect(decodeRecord({ p: 'cwp2p', v: 1, t: 'paid', o: 'b10.1', ref: '2026121500001234', ts: 4 }).ok).toBe(true);
    expect(prefixedHash('x').startsWith('sha256:')).toBe(true);
  });

  it('默认配置写入主网角色账户，基金会和评级发布账户仍为空', () => {
    expect(p2pConfig.platformAccount).toBe('1.2.1865296');
    expect(p2pConfig.registrarAccount).toBe('1.2.1865297');
    expect(p2pConfig.archiveAccount).toBe('1.2.1865298');
    expect(p2pConfig.arbiterIds).toEqual(['1.2.1865299', '1.2.1865300']);
    expect(p2pConfig.foundationAccount).toBeNull();
    expect(p2pConfig.ratingPublisher).toBeNull();
    expect(p2pConfig.esUrl).toBe('https://es.bitshares.dev');
    expect(p2pConfig.apiUrls).toEqual(['https://api.bts.mobi']);
    expect(p2pConfig.esLookbackMonths).toBe(6);
    const resolved = resolveConfig(p2pConfig, { params: [], arbiters: [], rules: [] });
    expect(resolved.unconfigured).toBe(false);
    expect(resolved.platform).toBe('1.2.1865296');
    expect(resolved.registrar).toBe('1.2.1865297');
    expect(resolved.archive).toBe('1.2.1865298');
    expect(resolved.archiveConflict).toBe(false);
    expect(resolved.arbiters).toEqual(['1.2.1865299', '1.2.1865300']);
    expect(resolved.foundation).toBeNull();
    expect(resolved.ratingPublisher).toBeNull();
    const fromLivePlatform = resolveConfig(p2pConfig, {
      params: [{ payer: '1.2.1865296', record: paramsRecord({ foundation: FOUNDATION, rating_publisher: '1.2.611', archive: '1.2.1865298', registrar: REGISTRAR }), at: 2 }],
      arbiters: [{ payer: '1.2.1865296', ids: ['1.2.9'], at: 2 }],
      rules: [],
    });
    expect(fromLivePlatform.unconfigured).toBe(false);
    expect(fromLivePlatform.foundation).toBe(FOUNDATION);
    expect(fromLivePlatform.ratingPublisher).toBe('1.2.611');
    expect(fromLivePlatform.registrar).toBe('1.2.1865297');
    expect(fromLivePlatform.archive).toBe('1.2.1865298');
    expect(fromLivePlatform.arbiters).toEqual(['1.2.9']);
  });

  it('平台账户为空时不采用链上参数', () => {
    const resolved = resolveConfig(unsetConfig, {
      params: [{ payer: '1.2.1', record: { p: 'cwp2p', v: 1, t: 'params' } as never, at: 1 }],
      arbiters: [{ payer: '1.2.1', ids: ['1.2.9'], at: 1 }],
      rules: [],
    });
    expect(resolved.unconfigured).toBe(true);
    expect(resolved.platform).toBeNull();
    expect(resolved.arbiters).toEqual([]);
    expect(resolved.limits.bond).toBe('50000000');
    expect(resolved.limits.acceptSecs).toBe(3600);
    expect(resolved.limits.transferSecs).toBe(3600);
    expect(resolved.limits.paySecs).toBe(3600);
    expect(resolved.limits.releaseSecs).toBe(3600);
    expect(resolved.limits.settleSecs).toBe(7200);
    expect(resolved.registrar).toBeNull();
    expect(resolved.ratingPublisher).toBeNull();
    const withFoundation = resolveConfig(unsetConfig, {
      params: [{ payer: '1.2.9', record: paramsRecord({ foundation: FOUNDATION }), at: 4 }],
      arbiters: [],
      rules: [],
    });
    expect(withFoundation.unconfigured).toBe(true);
    expect(withFoundation.foundation).toBeNull();
    expect(withFoundation.limits.bond).toBe('50000000');
    expect(withFoundation.arbiters).toEqual([]);
    const codedWhileUnset = resolveConfig({ ...unsetConfig, registrarAccount: REGISTRAR, archiveAccount: '1.2.640', arbiterIds: ['1.2.300'] }, {
      params: [{ payer: '1.2.9', record: paramsRecord({ registrar: '1.2.614', archive: '1.2.641', foundation: FOUNDATION }), at: 4 }],
      arbiters: [{ payer: '1.2.9', ids: ['1.2.9'], at: 4 }],
      rules: [],
    });
    expect(codedWhileUnset.unconfigured).toBe(true);
    expect(codedWhileUnset.registrar).toBe(REGISTRAR);
    expect(codedWhileUnset.archive).toBe('1.2.640');
    expect(codedWhileUnset.arbiters).toEqual(['1.2.300']);
    expect(codedWhileUnset.foundation).toBeNull();
  });

  it('登记账户和评级发布账户优先用代码，否则用平台账户最新的 params', () => {
    const chain = paramsRecord({ registrar: REGISTRAR, rating_publisher: '1.2.611', foundation: FOUNDATION });
    const older = paramsRecord({ registrar: '1.2.612', rating_publisher: '1.2.613', accept_secs: 1 });
    const stranger = paramsRecord({ registrar: '1.2.614', rating_publisher: '1.2.615' });
    const published = {
      params: [
        { payer: PLATFORM, record: older, at: 1 },
        { payer: '1.2.9', record: stranger, at: 9 },
        { payer: PLATFORM, record: chain, at: 2 },
      ],
      arbiters: [],
      rules: [],
    };
    const fromChain = resolveConfig({ ...unsetConfig, platformAccount: PLATFORM }, published);
    expect(fromChain.registrar).toBe(REGISTRAR);
    expect(fromChain.ratingPublisher).toBe('1.2.611');
    expect(fromChain.foundation).toBe(FOUNDATION);
    expect(fromChain.limits.acceptSecs).toBe(900);
    const coded = resolveConfig({ ...unsetConfig, platformAccount: PLATFORM, registrarAccount: '1.2.620', ratingPublisher: '1.2.621', foundationAccount: '1.2.622' }, published);
    expect(coded.registrar).toBe('1.2.620');
    expect(coded.ratingPublisher).toBe('1.2.621');
    expect(coded.foundation).toBe('1.2.622');
    const live = resolveConfig(p2pConfig, published);
    expect(live.unconfigured).toBe(false);
    expect(live.registrar).toBe(p2pConfig.registrarAccount);
    expect(live.ratingPublisher).toBeNull();
    const closed = resolveConfig(unsetConfig, published);
    expect(closed.unconfigured).toBe(true);
    expect(closed.registrar).toBeNull();
    expect(closed.ratingPublisher).toBeNull();
    const codedWithoutPlatform = resolveConfig({ ...unsetConfig, registrarAccount: REGISTRAR, ratingPublisher: '1.2.621' }, published);
    expect(codedWithoutPlatform.unconfigured).toBe(true);
    expect(codedWithoutPlatform.registrar).toBe(REGISTRAR);
    expect(codedWithoutPlatform.ratingPublisher).toBe('1.2.621');
  });

  it('params 的 registrar 和 rating_publisher 能往返', () => {
    const record = paramsRecord({ registrar: REGISTRAR, rating_publisher: '1.2.611' });
    const decoded = decodeRecord(record);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok || decoded.record.t !== 'params') return;
    expect(decoded.record.registrar).toBe(REGISTRAR);
    expect(decoded.record.rating_publisher).toBe('1.2.611');
    const again = decodeRecord(encodeRecord(decoded.record));
    expect(again.ok).toBe(true);
    if (!again.ok || again.record.t !== 'params') return;
    expect(again.record.registrar).toBe(REGISTRAR);
    expect(again.record.rating_publisher).toBe('1.2.611');
    expect(decodeRecord({ ...record, registrar: 'not-an-account' }).ok).toBe(false);
    expect(decodeRecord({ ...record, rating_publisher: '1.2.no' }).ok).toBe(false);
  });
});

function paramsRecord(over: Record<string, unknown> = {}) {
  return {
    p: 'cwp2p' as const, v: 1 as const, t: 'params' as const, accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800,
    settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: '50000000', bond_asset: '1.3.0',
    display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200,
    max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY' as const, asset: '1.3.121', pay: ['alipay', 'wechat', 'bank'] as const, ts: 10,
    ...over,
  };
}
