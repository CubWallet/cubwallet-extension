import { describe, expect, it } from 'vitest';
import { classifyOrderEvent, globalSignerOk, type OrderLive } from '../apps/p2p/src/lib/events';
import { decodeRecord, sha256Hex } from '../apps/p2p/src/lib/protocol';
import { analyze } from '../apps/p2p/src/lib/machine';
import { ARBITER, BACKUP, ESCROW, FOUNDATION, MERCHANT, PLATFORM, REGISTRAR, TRX, USER, ctx, custom, resetSeq, sampleAd, sampleOrder, transfer } from './p2p-fixture';

function live(over: Partial<OrderLive> = {}): OrderLive {
  const ad = sampleAd();
  return {
    id: TRX, parties: { side: 'sell', merchant: MERCHANT, user: USER, coinSeller: MERCHANT, coinBuyer: USER, fiatPayer: USER },
    order: sampleOrder(ad), state: 'ordered', terminal: false, orderTime: 1000,
    acceptTime: null, lockTime: null, paidTime: null, disputeTime: null, resolvedTime: null, resolvedWinner: null, resolvedReason: null, usdTo: null, rulingArbiter: null, settleFeeFrom: null, settleFeeAmount: null, escalated: false,
    offerOpen: false, offerBy: null, settleStarted: null, statements: { buyer: false, seller: false },
    bond: 50_000_000n, paid: false, disputeOpen: false,
    acceptSecs: 900, transferSecs: 900, paySecs: 1800, settleSecs: 7200, statementSecs: 43_200, arbSecs: 86_400,
    offerProposal: null, blockNum: 1000, trxInBlock: 0, ...over,
  };
}

describe('链上事件校验', () => {
  it('只接受符合角色的签名账户，空的 required_auths 仍算 payer', () => {
    resetSeq();
    const order = live();
    const accept = decodeRecord({ p: 'cwp2p', v: 1, t: 'accept', o: TRX, escrow: ESCROW, ts: 1100 });
    expect(accept.ok).toBe(true);
    if (!accept.ok) return;
    const seen = new Set<string>();
    const ok = classifyOrderEvent(custom(1100, MERCHANT, accept.record), accept.record, order, seen);
    expect(ok.ok).toBe(true);
    const spoof = classifyOrderEvent(custom(1101, USER, accept.record), accept.record, order, seen);
    expect(spoof.ok).toBe(false);
    if (spoof.ok) return;
    expect(spoof.reason).toBe('bad_signer');
    const extra = classifyOrderEvent(custom(1102, MERCHANT, accept.record, { requiredAuths: [USER] }), accept.record, order, seen);
    expect(extra.ok).toBe(false);
  });

  it('重复、过期、终止之后和名单外的事件被忽略', () => {
    resetSeq();
    const ad = sampleAd();
    const order = sampleOrder(ad);
    const base = ctx(ad, 5_000);
    const first = analyze([
      custom(1000, USER, order, { trxId: TRX }),
      custom(1000, USER, order, { trxId: TRX, opInTrx: 1 } as never),
    ], base);
    expect(first.orders).toHaveLength(1);
    expect(first.ignored.some((item) => item.reason === 'duplicate')).toBe(true);

    resetSeq();
    const late = analyze([
      custom(1000, USER, order),
      transfer(1000, USER, ESCROW, '50000000', '1.3.0'),
      custom(2000, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: TRX, escrow: ESCROW, ts: 2000 }),
    ], { ...base, now: 2000 });
    expect(late.orders[0]?.state).toBe('expired');
    expect(late.orders[0]?.ignored.some((item) => item.reason === 'late')).toBe(true);

    resetSeq();
    const off = analyze([
      custom(1000, USER, { ...order, arbiter: '1.2.999' }),
    ], base);
    expect(off.orders).toHaveLength(0);
    expect(off.ignored.some((item) => item.reason === 'off_list' || item.reason === 'ad_mismatch' || item.reason === 'bad_record')).toBe(true);
  });

  it('不认识的版本和已停用的取消事件不影响订单', () => {
    resetSeq();
    const order = sampleOrder();
    const result = analyze([
      custom(1000, USER, order),
      custom(1100, USER, { ...order, v: 2, t: 'paid' }),
      custom(1200, USER, { p: 'cwp2p', v: 1, t: 'cancel', o: TRX, by: 'user', reason: 'user_cancel', ts: 1200 }),
    ], ctx(sampleAd(), 1500));
    const reasons = [...result.ignored, ...result.orders.flatMap((order) => order.ignored)].map((item) => item.reason);
    expect(reasons).toEqual(expect.arrayContaining(['bad_version', 'retired']));
    expect(result.orders[0]?.state).not.toBe('paid');
  });

  it('备用仲裁人只能在升级且超过时效后裁决；平台事件只认配置的账户', () => {
    const row = live({ state: 'paid', disputeOpen: true, disputeTime: 1_000, paid: true, paidTime: 1_200 });
    const resolved = { p: 'cwp2p', v: 1, t: 'resolved', o: TRX, winner: 'buyer', by: BACKUP, reason: 'late', ts: 90_000 };
    const decoded = decodeRecord(resolved);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const early = classifyOrderEvent(custom(2_000, BACKUP, decoded.record), decoded.record, row, new Set());
    expect(early.ok).toBe(false);
    const escalated = live({ ...row, escalated: true, disputeTime: 1_000 });
    const tooSoon = classifyOrderEvent(custom(2_000, BACKUP, decoded.record), decoded.record, escalated, new Set());
    expect(tooSoon.ok).toBe(false);
    if (tooSoon.ok) return;
    expect(tooSoon.reason).toBe('early');
    const ready = classifyOrderEvent(custom(90_000, BACKUP, decoded.record), decoded.record, escalated, new Set());
    expect(ready.ok).toBe(true);

    const slash = decodeRecord({
      p: 'cwp2p', v: 1, t: 'deposit_slash', merchant: MERCHANT, deposit_account: '1.2.700',
      amount: '50000000', asset: '1.3.0', reason: 'inactive', o: TRX, tx: 'cd'.repeat(20), ts: 5,
    });
    expect(slash.ok).toBe(true);
    if (!slash.ok) return;
    expect(globalSignerOk(slash.record, [MERCHANT], PLATFORM, null)).toBe(false);
    expect(globalSignerOk(slash.record, [PLATFORM], PLATFORM, null)).toBe(true);
    expect(globalSignerOk(slash.record, [PLATFORM], null, null)).toBe(false);
    expect(globalSignerOk(slash.record, [REGISTRAR], PLATFORM, null)).toBe(false);
    const text = '规则正文';
    const rules = decodeRecord({ p: 'cwp2p', v: 1, t: 'arb_rules', ver: 1, sha256: sha256Hex(text), text, ts: 1 });
    const list = decodeRecord({ p: 'cwp2p', v: 1, t: 'arbiter_list', arbiters: [ARBITER], updated: 1 });
    const params = decodeRecord({
      p: 'cwp2p', v: 1, t: 'params', accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800,
      settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: '50000000', bond_asset: '1.3.0',
      display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200,
      max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY', asset: '1.3.121', pay: ['alipay'], ts: 1,
      registrar: REGISTRAR,
    });
    expect(rules.ok && list.ok && params.ok).toBe(true);
    if (!rules.ok || !list.ok || !params.ok) return;
    expect(globalSignerOk(rules.record, [REGISTRAR], PLATFORM, null)).toBe(false);
    expect(globalSignerOk(list.record, [REGISTRAR], PLATFORM, null)).toBe(false);
    expect(globalSignerOk(params.record, [REGISTRAR], PLATFORM, null)).toBe(false);
    expect(globalSignerOk(params.record, [PLATFORM], PLATFORM, null)).toBe(true);
    expect(FOUNDATION).toBe('1.2.500');
  });
});
