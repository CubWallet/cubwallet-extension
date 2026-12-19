import { describe, expect, it } from 'vitest';
import { analyze } from '../apps/p2p/src/lib/machine';
import { proposalAgrees, transfersOf } from '../apps/p2p/src/lib/flow';
import { compensatedSettle } from '../apps/p2p/src/lib/later';
import { adMatchesFilters, cnyLimit, formatUsdAmount, merchantCredit, sortAds } from '../apps/p2p/src/lib/listing';
import { ARBITER, BOND, ESCROW, FOUNDATION, MERCHANT, USD_AMOUNT, USER, ctx, custom, resetSeq, sampleAd, sampleOrder, transfer } from './p2p-fixture';

const BTS = '1.3.0';
const USD = '1.3.121';

function place(order = sampleOrder()) {
  return [
    custom(1_000, USER, order),
    transfer(1_000, USER, ESCROW, BOND, BTS),
  ];
}

describe('订单状态机', () => {
  it('出售广告：下单、接单、锁币、付款、放币', () => {
    resetSeq();
    const order = sampleOrder();
    const result = analyze([
      ...place(order),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
      custom(1_300, USER, { p: 'cwp2p', v: 1, t: 'paid', o: orderId(), ref: 'REF1', ts: 1_300 }),
      transfer(1_400, ESCROW, USER, USD_AMOUNT, USD),
      transfer(1_400, ESCROW, USER, BOND, BTS),
      transfer(1_400, ESCROW, MERCHANT, BOND, BTS),
    ], ctx());
    expect(result.orders[0]?.state).toBe('done');
    expect(result.orders[0]?.fundsSettled).toBe(true);
    expect(result.orders[0]?.parties.side).toBe('sell');
  });

  it('少付不算锁币，买家冒充接单会被忽略', () => {
    resetSeq();
    const result = analyze([
      ...place(),
      custom(1_100, USER, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      custom(1_150, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_150 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, '999999', USD),
    ], ctx(sampleAd(), 1_500));
    expect(result.orders[0]?.state).toBe('accepted');
    expect(result.orders[0]?.ignored.some((item) => item.reason === 'bad_signer')).toBe(true);
  });

  it('商家拒绝或超时未接受则过期', () => {
    resetSeq();
    const declined = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'decline', o: orderId(), reason: 'merchant_declined', ts: 1_100 }),
    ], ctx(sampleAd(), 1_200));
    expect(declined.orders[0]?.state).toBe('expired');

    resetSeq();
    const quiet = analyze(place(), ctx(sampleAd(), 1_000 + 901));
    expect(quiet.orders[0]?.state).toBe('expired');
  });

  it('协商取消退回保证金，不把币放给买家', () => {
    resetSeq();
    const result = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      custom(1_200, USER, {
        p: 'cwp2p', v: 1, t: 'settle_offer', o: orderId(), proposal: '1.10.12',
        split: [{ to: 'buyer', amount: BOND, asset: BTS, kind: 'bond_return' }],
        fee_payer: 'buyer', reason: 'mutual_cancel', ts: 1_200,
      }),
      transfer(1_300, ESCROW, USER, BOND, BTS),
    ], ctx());
    expect(result.orders[0]?.state).toBe('settled');
    expect(result.orders[0]?.fundsSettled).toBe(true);
  });

  it('双方都退回后即使还没有协商事件也算协商取消', () => {
    resetSeq();
    const result = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
      transfer(1_300, ESCROW, MERCHANT, USD_AMOUNT, USD),
      transfer(1_300, ESCROW, USER, BOND, BTS),
      transfer(1_300, ESCROW, MERCHANT, BOND, BTS),
    ], ctx());
    expect(result.orders[0]?.state).toBe('settled');
  });

  it('买家不付款时，卖币方可以争议或全额退回', () => {
    resetSeq();
    const locked = [
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
    ];
    const waiting = analyze(locked, ctx(sampleAd(), 1_200 + 1_801));
    expect(waiting.orders[0]?.state).toBe('nopay');

    resetSeq();
    const claimed = analyze([
      ...locked,
      custom(3_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'nopay_claim', o: orderId(), payer: USER, deadline_block: 3_100, ts: 3_100 }),
      transfer(3_200, ESCROW, MERCHANT, USD_AMOUNT, USD),
      transfer(3_200, ESCROW, MERCHANT, '75000000', BTS),
      transfer(3_200, ESCROW, ARBITER, '5000000', BTS),
      transfer(3_200, ESCROW, FOUNDATION, '20000000', BTS),
    ], ctx(sampleAd(), 4_000));
    expect(claimed.orders[0]?.state).toBe('nopay_dispute');
    expect(claimed.orders[0]?.fundsSettled).toBe(true);

    resetSeq();
    const refunded = analyze([
      ...locked,
      custom(3_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'nopay_refund', o: orderId(), proposal: '1.10.70', payer: USER, reason: 'nopay', ts: 3_100 }),
      transfer(3_200, ESCROW, MERCHANT, USD_AMOUNT, USD),
      transfer(3_200, ESCROW, MERCHANT, BOND, BTS),
      transfer(3_200, ESCROW, USER, BOND, BTS),
    ], ctx(sampleAd(), 4_000));
    expect(refunded.orders[0]?.state).toBe('nopay_refund');
    expect(refunded.orders[0]?.fundsSettled).toBe(true);
  });

  it('收购广告由接单用户锁币，由商家标记付款', () => {
    resetSeq();
    const ad = sampleAd({ side: 'buy' });
    const order = sampleOrder(ad, { seller: USER });
    const result = analyze([
      custom(1_000, USER, order),
      transfer(1_000, USER, ESCROW, BOND, BTS),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_150, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, USER, ESCROW, USD_AMOUNT, USD),
      custom(1_300, MERCHANT, { p: 'cwp2p', v: 1, t: 'paid', o: orderId(), ref: 'BANK1', ts: 1_300 }),
      transfer(1_400, ESCROW, MERCHANT, USD_AMOUNT, USD),
      transfer(1_400, ESCROW, USER, BOND, BTS),
      transfer(1_400, ESCROW, MERCHANT, BOND, BTS),
    ], ctx(ad));
    expect(result.orders[0]?.state).toBe('done');
    expect(result.orders[0]?.parties.fiatPayer).toBe(MERCHANT);
    expect(result.orders[0]?.parties.coinSeller).toBe(USER);
  });

  it('没有用户保证金的下单不生效；同价广告按更新时间排序', () => {
    resetSeq();
    const bare = analyze([custom(1_000, USER, sampleOrder())], ctx(sampleAd(), 1_200));
    expect(bare.orders[0]?.state).toBe('unfunded');
    const rows = [
      { ad: sampleAd({ price: '7.20' }), updated: 20 },
      { ad: sampleAd({ price: '7.10' }), updated: 50 },
      { ad: sampleAd({ price: '7.20' }), updated: 10 },
    ];
    expect(sortAds(rows, 'sell').map((row) => row.updated)).toEqual([50, 10, 20]);
    expect(sortAds(rows, 'buy').map((row) => row.updated)).toEqual([10, 20, 50]);
    const credit = merchantCredit([
      view('done', 1_000),
      view('expired', 1_000),
      view('settled', 1_000),
      view('ordered', 1_000),
    ], MERCHANT, 2_000);
    expect(credit.trades).toBe(1);
    expect(credit.rate).toBe(0.5);
    const ad = sampleAd();
    expect(cnyLimit('1000000', '7.20')).toBe('720.00');
    expect(cnyLimit('1', '7.20')).toBe('0.01');
    expect(formatUsdAmount('70615200')).toBe('7,061.52');
    expect(adMatchesFilters(ad, { amountCents: 72000n })).toBe(true);
    expect(adMatchesFilters(ad, { amountCents: 1n })).toBe(false);
    expect(adMatchesFilters(ad, { pay: 'wechat' })).toBe(false);
    expect(adMatchesFilters(ad, { pay: 'alipay' })).toBe(true);
  });

  it('裁决执行后进入 ruled，买方胜和卖方胜、两种交易币去向都算结束', () => {
    const split = [
      { to: 'buyer', amount: BOND, asset: BTS, kind: 'bond_return' },
      { to: 'buyer', amount: '25000000', asset: BTS, kind: 'loser_to_winner' },
      { to: 'arbiter', amount: '5000000', asset: BTS, kind: 'loser_to_arbiter' },
      { to: 'foundation', amount: '20000000', asset: BTS, kind: 'loser_to_foundation' },
    ];
    const sellerSplit = split.map((line) => ({ ...line, to: line.to === 'buyer' ? 'seller' : line.to }));
    const base = [
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
      custom(1_300, USER, { p: 'cwp2p', v: 1, t: 'paid', o: orderId(), ref: 'REF1', ts: 1_300 }),
      custom(1_500, USER, { p: 'cwp2p', v: 1, t: 'dispute', o: orderId(), reason: 'missing', ts: 1_500 }),
    ];
    resetSeq();
    const buyerCoins = analyze([
      ...base,
      custom(1_600, ARBITER, { p: 'cwp2p', v: 1, t: 'ruling_split', o: orderId(), proposal: '1.10.9', winner: 'buyer', loser: 'seller', usd_to: 'buyer', split, ts: 1_600 }),
      transfer(1_700, ESCROW, USER, USD_AMOUNT, USD),
      transfer(1_700, ESCROW, USER, '75000000', BTS),
      transfer(1_700, ESCROW, ARBITER, '5000000', BTS),
      transfer(1_700, ESCROW, FOUNDATION, '20000000', BTS),
    ], ctx(sampleAd(), 2_000));
    expect(buyerCoins.orders[0]?.state).toBe('ruled');
    expect(buyerCoins.orders[0]?.terminal).toBe(true);
    resetSeq();
    const sellerCoins = analyze([
      ...base,
      custom(1_600, ARBITER, { p: 'cwp2p', v: 1, t: 'ruling_split', o: orderId(), proposal: '1.10.9', winner: 'seller', loser: 'buyer', usd_to: 'seller', split: sellerSplit, ts: 1_600 }),
      transfer(1_700, ESCROW, MERCHANT, USD_AMOUNT, USD),
      transfer(1_700, ESCROW, MERCHANT, '75000000', BTS),
      transfer(1_700, ESCROW, ARBITER, '5000000', BTS),
      transfer(1_700, ESCROW, FOUNDATION, '20000000', BTS),
    ], ctx(sampleAd(), 2_000));
    expect(sellerCoins.orders[0]?.state).toBe('ruled');
    expect(sellerCoins.orders[0]?.terminal).toBe(true);
    const credit = merchantCredit([buyerCoins.orders[0]!], MERCHANT, 2_000);
    expect(credit.trades).toBe(0);
    expect(credit.rate).toBeNull();
  });

  it('拒绝协商后不再沿用旧的补偿金额', () => {
    resetSeq();
    const offered = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
      custom(1_300, USER, {
        p: 'cwp2p', v: 1, t: 'settle_offer', o: orderId(), proposal: '1.10.9', fee_payer: 'buyer', reason: 'mutual_cancel', ts: 1_300,
        split: [{ to: 'seller', amount: '1000000', asset: BTS, kind: 'fee' }],
      }),
    ], ctx(sampleAd(), 1_400));
    expect(offered.orders[0]?.settleFeeFrom).toBe('buyer');
    resetSeq();
    const rejected = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
      custom(1_300, USER, {
        p: 'cwp2p', v: 1, t: 'settle_offer', o: orderId(), proposal: '1.10.9', fee_payer: 'buyer', reason: 'mutual_cancel', ts: 1_300,
        split: [{ to: 'seller', amount: '1000000', asset: BTS, kind: 'fee' }],
      }),
      custom(1_400, MERCHANT, { p: 'cwp2p', v: 1, t: 'settle_reject', o: orderId(), proposal: '1.10.9', reason: 'disagree', ts: 1_400 }),
    ], ctx(sampleAd(), 1_500));
    const order = rejected.orders[0];
    expect(order?.settleFeeFrom ?? null).toBeNull();
    expect(order?.settleFeeAmount ?? null).toBeNull();
    const full = transfersOf((compensatedSettle(USER, order!, null, '0', 1_500)[1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(proposalAgrees(order!, 'cancel', full)).toBe(true);
  });

  it('接受后还没有交易币，裁决仍能结束', () => {
    resetSeq();
    const split = [
      { to: 'buyer', amount: BOND, asset: BTS, kind: 'bond_return' },
      { to: 'buyer', amount: '25000000', asset: BTS, kind: 'loser_to_winner' },
      { to: 'arbiter', amount: '5000000', asset: BTS, kind: 'loser_to_arbiter' },
      { to: 'foundation', amount: '20000000', asset: BTS, kind: 'loser_to_foundation' },
    ];
    const result = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      custom(1_200, USER, { p: 'cwp2p', v: 1, t: 'dispute', o: orderId(), reason: 'need_arbiter', ts: 1_200 }),
      custom(1_300, ARBITER, { p: 'cwp2p', v: 1, t: 'ruling_split', o: orderId(), proposal: '1.10.9', winner: 'buyer', loser: 'seller', usd_to: null, split, ts: 1_300 }),
      transfer(1_500, ESCROW, USER, BOND, BTS),
      transfer(1_500, ESCROW, USER, '25000000', BTS),
      transfer(1_500, ESCROW, ARBITER, '5000000', BTS),
      transfer(1_500, ESCROW, FOUNDATION, '20000000', BTS),
    ], ctx(sampleAd(), 2_000));
    expect(result.orders[0]?.coinIn).toBe('0');
    expect(result.orders[0]?.usdTo ?? null).toBeNull();
    expect(result.orders[0]?.state).toBe('ruled');
    expect(result.orders[0]?.terminal).toBe(true);
  });

  it('保证金处理完后，同一托管账户的新订单有效', () => {
    resetSeq();
    const second = 'cd'.repeat(20);
    const early = analyze([
      ...place(),
      custom(1_500, USER, { ...sampleOrder(), ts: 1_500 }, { trxId: second }),
    ], ctx(sampleAd(), 2_000));
    expect(early.orders).toHaveLength(1);
    expect(early.ignored.some((item) => item.reason === 'escrow_taken')).toBe(true);
    resetSeq();
    const again = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
      custom(1_300, USER, { p: 'cwp2p', v: 1, t: 'paid', o: orderId(), ref: 'REF1', ts: 1_300 }),
      transfer(1_400, ESCROW, USER, USD_AMOUNT, USD),
      transfer(1_400, ESCROW, USER, BOND, BTS),
      transfer(1_400, ESCROW, MERCHANT, BOND, BTS),
      custom(5_000, USER, { ...sampleOrder(), ts: 5_000 }, { trxId: second }),
      { ...transfer(5_000, USER, ESCROW, BOND, BTS), trxId: second },
    ], ctx(sampleAd(), 5_500));
    expect(again.ignored.filter((item) => item.reason === 'escrow_taken')).toEqual([]);
    expect(again.orders.find((order) => order.id === orderId())?.state).toBe('done');
    expect(again.orders.find((order) => order.id === second)?.state).toBe('ordered');
  });

  it('结束后的迟到转入不算进下一笔订单', () => {
    resetSeq();
    const second = 'cd'.repeat(20);
    const late = '1.2.777';
    const result = analyze([
      ...place(),
      custom(1_100, MERCHANT, { p: 'cwp2p', v: 1, t: 'accept', o: orderId(), escrow: ESCROW, ts: 1_100 }),
      transfer(1_200, MERCHANT, ESCROW, BOND, BTS),
      transfer(1_200, MERCHANT, ESCROW, USD_AMOUNT, USD),
      custom(1_300, USER, { p: 'cwp2p', v: 1, t: 'paid', o: orderId(), ref: 'REF1', ts: 1_300 }),
      transfer(1_400, ESCROW, USER, USD_AMOUNT, USD),
      transfer(1_400, ESCROW, USER, BOND, BTS),
      transfer(1_400, ESCROW, MERCHANT, BOND, BTS),
      { ...transfer(2_000, late, ESCROW, '1000', BTS), blockNum: 2_000 },
      { ...custom(5_000, USER, { ...sampleOrder(), ts: 5_000 }, { trxId: second }), blockNum: 5_000 },
      { ...transfer(5_000, USER, ESCROW, BOND, BTS), trxId: second, blockNum: 5_000 },
    ], ctx(sampleAd(), 5_500));
    const next = result.orders.find((order) => order.id === second);
    expect(next?.credits?.some((row) => row.from === late)).toBe(false);
    expect(next?.userBond).toBe(BOND);
    expect(next?.stray?.find((row) => row.from === late)?.amount).toBe('1000');
  });

  it('按时间过期时记下截止时刻', () => {
    resetSeq();
    const result = analyze(place(), ctx(sampleAd(), 10_000));
    expect(result.orders[0]?.state).toBe('expired');
    expect(result.orders[0]?.endedTime).toBe(1_000 + 900);
    expect(result.orders[0]?.ended).toBeUndefined();
  });

  it('接单时限为 1 小时时，15 分钟后尚未过期', () => {
    resetSeq();
    const ad = sampleAd({ accept_secs: 3600 });
    const order = sampleOrder(ad);
    const early = analyze([
      custom(1_000, USER, order),
      transfer(1_000, USER, ESCROW, BOND, BTS),
    ], ctx(ad, 1_000 + 900 + 1));
    expect(early.orders[0]?.state).not.toBe('expired');
    const late = analyze([
      custom(1_000, USER, order),
      transfer(1_000, USER, ESCROW, BOND, BTS),
    ], ctx(ad, 1_000 + 3600 + 1));
    expect(late.orders[0]?.state).toBe('expired');
    expect(late.orders[0]?.endedTime).toBe(4_600);
  });
});

function orderId() {
  return 'ab'.repeat(20);
}

function view(state: 'done' | 'expired' | 'settled' | 'ordered', orderTime: number) {
  const order = sampleOrder();
  return {
    id: state + String(orderTime), state, parties: { side: 'sell' as const, merchant: MERCHANT, user: USER, coinSeller: MERCHANT, coinBuyer: USER, fiatPayer: USER },
    order, orderTime, acceptTime: null, lockTime: null, paidTime: null, settleStarted: null, offerBy: null, settleSecs: 7200, fundsSettled: state === 'done' || state === 'settled', terminal: state !== 'ordered',
    userBond: BOND, merchantBond: '0', coinIn: '0', userBondOut: '0', disputeTime: null, resolvedTime: null, resolvedWinner: null, resolvedReason: null, credits: [], acceptSecs: 900, transferSecs: 900, paySecs: 1800, releaseSecs: 1800, ignored: [],
  };
}
