import { describe, it, expect } from 'vitest';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '../src/lib/bytes';
import {
  borrowRoom, collateralPriceFromPerUnit, collateralReleased, creditAcceptPlan, creditFee, creditOfferIdle, maxBorrowForCollateral, requiredCollateral, sortCreditOffers, sumUnpaidOnOffer,
} from '../src/lib/credit';
import { classifyVesting, isVestingDust, vestingWithdrawable } from '../src/lib/vesting';
import { diffVotes } from '../src/lib/voting';
import { opTypeName } from '../src/lib/describe';
import { generatePreimage, hashPreimage, prepareHtlcHash } from '../src/lib/htlc';
import { filterPoolChoices, mapPoolChoices, mapSametFunds, mapTickets } from '../src/lib/pickers';
import { csvEscape, filterHistory, historyExportRecords, historyFacts, historySummary, historyToCsv, historyToJson, priceRatio } from '../src/lib/history-export';
import { chainTimePlus } from '../src/lib/credit';
import { formatProposalExpiration } from '../src/lib/proposal-wrap';
import { feeRatePercent } from '../src/lib/defi-ops';
import { buildLimitOrderUpdate } from '../src/lib/order-update';
import { describeOperation } from '../src/lib/describe';
import { existingWorkerVotes, markWorkerFunding, replaceWorkerVotes } from '../src/lib/workers';
import { assertWalletDefiOps } from '../src/lib/defi-ops';
import { OPS_BY_NAME, type Operation } from '../src/lib/ops';
import { buildProposalCreate } from '../src/lib/proposal-wrap';

const utf8 = (s: string) => new TextEncoder().encode(s);
const acct = '1.2.100';

function op(name: string, data: Record<string, unknown>): Operation {
  return [OPS_BY_NAME.get(name)!.id, data];
}

describe('credit accept math', () => {
  it('rounds the fee up, matching the chain', () => {
    expect(creditFee(1_000_000n, 10_000)).toBe(10_000n);
    expect(creditFee(3n, 1)).toBe(1n);
    expect(creditFee(0n, 10_000)).toBe(0n);
    expect(creditFee(100n, 0)).toBe(0n);
    expect(() => creditFee(1n, 1_000_001)).toThrow(/费率/);
  });

  it('computes max borrow from collateral price and the fee and duration', () => {
    // ceil(borrow * 200 / 100) <= 10  => borrow <= 5
    expect(maxBorrowForCollateral(10n, 100n, 200n)).toBe(5n);
    expect(requiredCollateral(5n, 100n, 200n)).toBe(10n);
    expect(requiredCollateral(6n, 100n, 200n)).toBe(12n);
    const plan = creditAcceptPlan({
      collateral: 10n, priceBase: 100n, priceQuote: 200n,
      offerBalance: 4n, minDeal: 1n,
      whitelist: [{ accountId: acct, limit: 3n }], borrower: acct, alreadyBorrowed: 0n, unpaidKnown: true,
      borrow: 3n, feeRate: 10_000, minDurationSeconds: 3600, maxDurationSeconds: 86400,
    });
    expect(plan.maxBorrow).toBe(3n);
    expect(plan.fee).toBe(creditFee(3n, 10_000));
    expect(plan.loanSeconds).toBe(86400);
    expect(plan.problems).toEqual([]);
    const tooLong = creditAcceptPlan({
      collateral: 10n, priceBase: 100n, priceQuote: 200n,
      offerBalance: 100n, minDeal: 1n,
      whitelist: null, borrower: acct, alreadyBorrowed: 0n, unpaidKnown: true,
      borrow: 1n, feeRate: 0, minDurationSeconds: 100, maxDurationSeconds: 50,
    });
    expect(tooLong.problems.some((p) => /期限/.test(p.zh) && /duration/i.test(p.en))).toBe(true);
    expect(collateralReleased(50n, 100n, 10n)).toBe(5n);
    expect(collateralReleased(100n, 100n, 10n)).toBe(10n);
    const price = collateralPriceFromPerUnit('1.3.0', 5, '1.3.113', 4, 25_000n);
    expect(price.base).toEqual({ amount: '100000', asset_id: '1.3.0' });
    expect(price.quote.asset_id).toBe('1.3.113');
  });

  it('subtracts unpaid deals on this offer from the whitelist cap, then applies balance and min deal', () => {
    // credit_offer_accept_evaluator: already_borrowed + borrow <= acceptable_borrowers[borrower]
    // already_borrowed is the sum of unpaid debt_amount for this (offer, borrower).
    // borrow <= current_balance, and borrow >= min_deal_amount. Empty whitelist skips the personal cap.
    const offer = '1.21.9';
    const unpaid = sumUnpaidOnOffer([
      { offerId: offer, borrower: acct, debt: 300n },
      { offerId: offer, borrower: acct, debt: 100n },
      { offerId: offer, borrower: '1.2.8', debt: 999n },
      { offerId: '1.21.1', borrower: acct, debt: 50n },
    ], offer, acct);
    expect(unpaid).toBe(400n);
    const capped = borrowRoom({
      currentBalance: 10_000n, minDeal: 100n, collateralMax: 9_000n,
      whitelist: [{ accountId: acct, limit: 1_000n }],
      borrower: acct, alreadyBorrowed: unpaid,
    });
    expect(capped.remainingAllowance).toBe(600n);
    expect(capped.maxBorrow).toBe(600n);
    const byBalance = borrowRoom({
      currentBalance: 250n, minDeal: 1n, collateralMax: 10_000n,
      whitelist: [{ accountId: acct, limit: 1_000n }],
      borrower: acct, alreadyBorrowed: unpaid,
    });
    expect(byBalance.remainingAllowance).toBe(600n);
    expect(byBalance.maxBorrow).toBe(250n);
    const tooSmall = borrowRoom({
      currentBalance: 10_000n, minDeal: 80n, collateralMax: 10_000n,
      whitelist: [{ accountId: acct, limit: 450n }],
      borrower: acct, alreadyBorrowed: unpaid,
    });
    expect(tooSmall.remainingAllowance).toBe(50n);
    expect(tooSmall.headroom).toBe(50n);
    expect(tooSmall.maxBorrow).toBe(0n);
    const open = borrowRoom({
      currentBalance: 1_000n, minDeal: 1n, collateralMax: 1_000n,
      whitelist: [], borrower: acct, alreadyBorrowed: unpaid,
    });
    expect(open.remainingAllowance).toBeNull();
    expect(open.maxBorrow).toBe(1_000n);
    const absent = borrowRoom({
      currentBalance: 1_000n, minDeal: 1n, collateralMax: 1_000n,
      whitelist: [{ accountId: '1.2.8', limit: 5_000n }],
      borrower: acct, alreadyBorrowed: 0n,
    });
    expect(absent.remainingAllowance).toBe(0n);
    expect(absent.maxBorrow).toBe(0n);
  });

  it('accepts a wallet credit op and the same op inside a proposal', () => {
    const created = op('credit_offer_create', {
      owner_account: acct, asset_type: '1.3.0', balance: '1000', fee_rate: 10000,
      max_duration_seconds: 86400, min_deal_amount: '1', enabled: true,
      auto_disable_time: '2030-01-01T00:00:00', acceptable_collateral: [], acceptable_borrowers: [], extensions: [],
    });
    expect(() => assertWalletDefiOps([created], acct)).not.toThrow();
    const wrapped = buildProposalCreate({
      feePayingAccount: acct, expirationTime: '2030-01-02T00:00:00', operations: [created],
    });
    expect(() => assertWalletDefiOps([wrapped], acct)).not.toThrow();
  });
});

describe('vesting withdrawable', () => {
  const linear = [0, { begin_timestamp: '2020-01-01T00:00:00', vesting_cliff_seconds: 0, vesting_duration_seconds: 100, begin_balance: '1000' }];
  const begin = Math.floor(Date.parse('2020-01-01T00:00:00Z') / 1000);

  it('classifies cashback, worker, witness pay and other', () => {
    expect(classifyVesting(linear)).toBe('worker');
    expect(classifyVesting([1, { vesting_seconds: 2592000 }], 2592000)).toBe('cashback');
    expect(classifyVesting([1, { vesting_seconds: 86400 }], 2592000)).toBe('witness');
    expect(classifyVesting([2, {}])).toBe('other');
    expect(classifyVesting([1, { vesting_seconds: 10 }], 2592000)).toBe('other');
  });

  it('matches linear and coin-days rules', () => {
    expect(vestingWithdrawable(linear, 1000n, begin)).toBe(0n);
    expect(vestingWithdrawable(linear, 1000n, begin + 50)).toBe(500n);
    expect(vestingWithdrawable(linear, 800n, begin + 100)).toBe(800n);
    const cdd = [1, {
      vesting_seconds: 10, start_claim: '2020-01-01T00:00:00',
      coin_seconds_earned: '0', coin_seconds_earned_last_update: '2020-01-01T00:00:00',
    }];
    expect(vestingWithdrawable(cdd, 100n, begin)).toBe(0n);
    expect(vestingWithdrawable(cdd, 100n, begin + 10)).toBe(100n);
    expect(vestingWithdrawable(cdd, 100n, begin + 4)).toBe(40n);
    expect(vestingWithdrawable([2, {}], 7n, begin)).toBe(7n);
  });
});

describe('HTLC hash and preimage', () => {
  const abc = utf8('abc');
  it('matches the published sha256 and ripemd160 vectors and chain hash160', () => {
    expect(hashPreimage('sha256', abc)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hashPreimage('ripemd160', abc)).toBe('8eb208f7e05d987a9b044a8e98c6b087f15a0bfc');
    const hash160 = bytesToHex(ripemd160(sha256(abc)));
    expect(hashPreimage('hash160', abc)).toBe(hash160);
    expect(hash160).toHaveLength(40);
    const built = prepareHtlcHash({ algo: 'sha256', preimage: abc });
    expect(built.preimageHash[0]).toBe(2);
    expect(built.preimageSize).toBe(3);
    expect(built.preimageHex).toBe(bytesToHex(abc));
    expect(JSON.stringify(built.preimageHash)).not.toContain(built.preimageHex!);
    const supplied = prepareHtlcHash({ algo: 'hash160', hashHex: hash160, preimageSize: 3 });
    expect(supplied.preimageHex).toBeNull();
    expect(supplied.preimageHash).toEqual([3, hash160]);
  });

  it('generates a preimage of the requested length and never puts it in the hash field', () => {
    const secret = generatePreimage(16);
    expect(secret).toHaveLength(16);
    const built = prepareHtlcHash({ algo: 'ripemd160', preimage: secret });
    expect(built.preimageHash[0]).toBe(0);
    expect(built.preimageHash[1]).toHaveLength(40);
    expect(built.preimageHash[1]).not.toBe(built.preimageHex);
  });
});

describe('picker mapping', () => {
  it('maps pools, tickets and samet funds and keeps held pools first', () => {
    const pools = mapPoolChoices(
      [
        { id: '1.19.2', asset_a: '1.3.0', asset_b: '1.3.113', share_asset: '1.3.9' },
        { id: '1.19.8', asset_a: '1.3.0', asset_b: '1.3.121', share_asset: '1.3.50' },
        { id: 'bad', asset_a: '1.3.0', asset_b: '1.3.1', share_asset: '1.3.2' },
      ],
      { '1.3.0': { symbol: 'BTS' }, '1.3.113': { symbol: 'CNY' }, '1.3.121': { symbol: 'USD' }, '1.3.50': { symbol: 'POOLUSD' }, '1.3.9': { symbol: 'POOLCNY' } },
      ['1.3.50'],
    );
    expect(pools.map((p) => p.id)).toEqual(['1.19.8', '1.19.2']);
    expect(pools[0]!.held).toBe(true);
    expect(pools[0]!.label).toBe('BTS / USD');
    expect(filterPoolChoices(pools, 'cny').map((p) => p.id)).toEqual(['1.19.2']);
    expect(mapTickets([{ id: '1.18.4', account: acct, target_type: 1, current_type: 1, amount: '500000' }])).toEqual([
      { id: '1.18.4', account: acct, targetType: 1, currentType: 1, amount: '500000', assetId: '1.3.0' },
    ]);
    expect(mapSametFunds([{ id: '1.20.3', owner_account: acct, asset_type: '1.3.0', balance: '9', fee_rate: 100 }])).toEqual([
      { id: '1.20.3', owner: acct, assetId: '1.3.0', balance: '9', feeRate: 100 },
    ]);
  });
});

describe('history filter and csv', () => {
  const assets = { '1.3.0': { symbol: 'BTS', precision: 5 } };
  const accounts = { '1.2.9': 'alice' };
  const transfer = historyFacts(
    [0, { fee: { amount: '100', asset_id: '1.3.0' }, from: acct, to: '1.2.9', amount: { amount: '100000', asset_id: '1.3.0' }, memo: { message: 'aa' } }],
    { accounts, assets }, acct, 'out',
  );
  const row = {
    time: '2026-06-02T00:00:00', name: 'transfer', label: '转账', direction: 'out' as const,
    amountsText: transfer.amountsText, counterparty: transfer.counterparty, feeText: transfer.feeText,
    assetIds: transfer.assetIds, group: transfer.group, memo: 'say "hi", please',
  };

  it('filters by group, asset, direction and date', () => {
    expect(transfer.amountsText).toContain('BTS');
    expect(transfer.counterparty).toBe('alice');
    expect(transfer.feeText).toContain('BTS');
    expect(transfer.group).toBe('transfer');
    const rows = [row, { ...row, time: '2026-01-01T00:00:00', direction: 'in' as const, name: 'htlc_create', group: 'htlc', label: 'HTLC' }];
    expect(filterHistory(rows, { direction: 'out' })).toHaveLength(1);
    expect(filterHistory(rows, { group: 'htlc' })).toHaveLength(1);
    expect(filterHistory(rows, { asset: 'bts' })).toHaveLength(2);
    expect(filterHistory(rows, { asset: '1.3.121' })).toHaveLength(0);
    expect(filterHistory(rows, { from: '2026-06-01', to: '2026-06-02' })).toHaveLength(1);
    expect(filterHistory(rows, { from: '2026-07-01' })).toHaveLength(0);
  });

  it('escapes csv fields that contain commas, quotes or newlines', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('1,000 BTS')).toBe('"1,000 BTS"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    const csv = historyToCsv([row]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"say ""hi"", please"');
    expect(csv).toContain('alice');
    const json = JSON.parse(historyToJson([{ ...row, id: '1.11.9', trx_id: 'abc', block_num: 12, legs: [{ assetId: '1.3.0', symbol: 'BTS', amount: '1' }], feeAmount: '0.001', feeSymbol: 'BTS' }])) as { memo: string; op_type: string; time: string; txid: string; amount: string }[];
    expect(json[0]!.memo).toBe('say "hi", please');
    expect(json[0]!.op_type).toBe('transfer');
    expect(json[0]!.time.endsWith('Z')).toBe(true);
    expect(json[0]!.txid).toBe('abc');
    expect(json[0]!.amount).toBe('1');
    const nasty = historyToCsv([{ ...row, memo: '=1+1', name: 'transfer' }]);
    expect(nasty).toContain("'=1+1");
    expect(historyToCsv([{ ...row, feeAmount: '-2', name: 'transfer' }])).toContain("'-2");
  });

  it('puts the fee on the first fill leg and tags buy and sell', () => {
    const fillAssets = { ...assets, '1.3.113': { symbol: 'CNY', precision: 4 } };
    const facts = historyFacts(
      [4, {
        fee: { amount: '1000', asset_id: '1.3.0' },
        order_id: '1.7.8',
        account_id: acct,
        pays: { amount: '500000', asset_id: '1.3.0' },
        receives: { amount: '20000', asset_id: '1.3.113' },
        fill_price: {
          base: { amount: '100000', asset_id: '1.3.0' },
          quote: { amount: '4000', asset_id: '1.3.113' },
        },
      }],
      { accounts, assets: fillAssets },
      acct,
      'in',
    );
    expect(facts.legs.map((l) => l.side)).toEqual(['pays', 'receives']);
    expect(facts.legs.map((l) => l.symbol)).toEqual(['BTS', 'CNY']);
    expect(facts.price).toBe('0.4');
    expect(priceRatio({ base: { amount: '100000', asset_id: '1.3.0' }, quote: { amount: '4000', asset_id: '1.3.113' } }, fillAssets)).toBe('0.4');
    const exported = historyExportRecords([{
      ...row, name: 'fill_order', legs: facts.legs, feeAmount: facts.feeAmount, feeSymbol: facts.feeSymbol, price: facts.price,
    }]);
    expect(exported).toHaveLength(2);
    expect(exported[0]!.leg_index).toBe('0');
    expect(exported[0]!.direction).toBe('pays');
    expect(exported[0]!.side).toBe('sell');
    expect(exported[0]!.price).toBe('0.4');
    expect(exported[0]!.fee).toBe(facts.feeAmount);
    expect(exported[1]!.leg_index).toBe('1');
    expect(exported[1]!.direction).toBe('receives');
    expect(exported[1]!.side).toBe('buy');
    expect(exported[1]!.fee).toBe('');
    expect(exported[1]!.fee_symbol).toBe('');
    expect(exported[1]!.asset_symbol).toBe('CNY');
    expect(exported.every((r) => r.asset_symbol === 'BTS' || r.asset_symbol === 'CNY')).toBe(true);
  });

  it('exports only real movements, not prices or exchange rates', () => {
    const updated = historyFacts(
      [11, {
        fee: { amount: '50000', asset_id: '1.3.0' },
        issuer: acct,
        asset_to_update: '1.3.113',
        new_options: {
          max_supply: '10000000000',
          core_exchange_rate: {
            base: { amount: '10000', asset_id: '1.3.113' },
            quote: { amount: '100000', asset_id: '1.3.0' },
          },
        },
      }],
      { accounts, assets: { ...assets, '1.3.113': { symbol: 'CNY', precision: 4 } } },
      acct,
    );
    expect(updated.legs).toEqual([]);
    expect(updated.amountsText).toBe('');
    expect(updated.feeSymbol).toBe('BTS');
    const order = historyFacts(
      [1, {
        fee: { amount: '100', asset_id: '1.3.0' },
        seller: acct,
        amount_to_sell: { amount: '500000', asset_id: '1.3.0' },
        min_to_receive: { amount: '20000', asset_id: '1.3.113' },
      }],
      { accounts, assets: { ...assets, '1.3.113': { symbol: 'CNY', precision: 4 } } },
      acct,
    );
    expect(order.legs.map((l) => l.symbol)).toEqual(['BTS']);
    const pool = historyFacts(
      [16, { fee: { amount: '100', asset_id: '1.3.0' }, from_account: acct, asset_id: '1.3.113', amount: '250000' }],
      { accounts, assets },
      acct,
    );
    expect(pool.legs).toEqual([{ assetId: '1.3.0', symbol: 'BTS', amount: '2.5', side: undefined }]);
  });

  it('picks the history summary for the locale and formats the HTLC hint time', () => {
    expect(historySummary({ summary: '向 bob 转账 1 BTS', summaryEn: 'alice transfers 1 BTS to bob' }, 'en')).toBe('alice transfers 1 BTS to bob');
    expect(historySummary({ summary: '向 bob 转账 1 BTS', summaryEn: 'alice transfers 1 BTS to bob' }, 'zh')).toBe('向 bob 转账 1 BTS');
    const raw = chainTimePlus(3600, Date.parse('2026-12-09T04:02:40Z'));
    expect(raw).toBe('2026-12-09T05:02:40');
    const shown = formatProposalExpiration(raw, 'Asia/Bangkok');
    expect(shown.local).toBe('2026-12-09 12:02 (GMT+7)');
    expect(shown.local).not.toContain('T05:02:40');
  });
});

describe('browser follow-ups', () => {
  it('hides vesting dust under the fee or under 0.01 of a token when precision is at least 4', () => {
    expect(isVestingDust(50n, 5, 100_000n)).toBe(true);
    expect(isVestingDust(200_000n, 5, 100_000n)).toBe(false);
    expect(isVestingDust(50n, 5)).toBe(true);
    expect(isVestingDust(1_000n, 5)).toBe(false);
    expect(isVestingDust(11n, 4)).toBe(true);
    expect(isVestingDust(100n, 4)).toBe(false);
  });
  it('sorts funded enabled offers ahead of empty and disabled ones, balance descending inside a group', () => {
    const rows = sortCreditOffers([
      { id: '1.21.2', enabled: false, currentBalance: '5' },
      { id: '1.21.4', enabled: false, currentBalance: '80' },
      { id: '1.21.3', enabled: true, currentBalance: '0' },
      { id: '1.21.5', enabled: true, currentBalance: '4' },
      { id: '1.21.1', enabled: true, currentBalance: '9' },
    ]);
    expect(rows.map((r) => r.id)).toEqual(['1.21.1', '1.21.5', '1.21.3', '1.21.4', '1.21.2']);
    expect(creditOfferIdle(rows[2]!)).toBe(true);
    expect(creditOfferIdle(rows[0]!)).toBe(false);
  });
  it('names added and removed votes', () => {
    const diff = diffVotes(['1:1', '2:9'], ['1:1', '0:3'], { '0:3': { name: 'alice', kind: 'committee' }, '2:9': { name: 'worker-a', kind: 'worker' } });
    expect(diff.added.map((x) => x.name)).toEqual(['alice']);
    expect(diff.removed.map((x) => x.name)).toEqual(['worker-a']);
  });
  it('translates virtual op labels', () => {
    expect(opTypeName('fill_order', '订单成交(虚拟操作)', 'en')).toBe('Fill Order (virtual)');
    expect(opTypeName('fill_order', '订单成交(虚拟操作)', 'zh')).toBe('订单成交(虚拟操作)');
  });
  it('formats small fee rates with enough decimals', () => {
    expect(feeRatePercent(10)).toBe('0.001%');
    expect(feeRatePercent(300)).toBe('0.03%');
    expect(feeRatePercent(10000)).toBe('1%');
  });
  it('describes a nested transfer in English and rejects an unchanged order edit in English', () => {
    const view = describeOperation(
      [0, { fee: { amount: 0, asset_id: '1.3.0' }, from: '1.2.1', to: '1.2.9', amount: { amount: '100000', asset_id: '1.3.0' }, extensions: [] }],
      0,
      { accounts: { '1.2.1': 'alice', '1.2.9': 'bob' }, assets: { '1.3.0': { symbol: 'BTS', precision: 5 } }, myAccounts: ['1.2.1'], lang: 'en' },
    );
    expect(view.label).toBe('Transfer');
    expect(view.summary).toMatch(/transfers/i);
    expect(view.summary).not.toMatch(/转账/);
    expect(() => buildLimitOrderUpdate({
      seller: '1.2.1', orderId: '1.7.1', sellAssetId: '1.3.0', receiveAssetId: '1.3.113',
      sellPrecision: 5, receivePrecision: 4, forSale: 100000n, nextForSale: 100000n,
      priceBase: 100000n, priceQuote: 10000n, nextPrice: null,
    })).toThrow(/unchanged|没有变化/);
    try {
      buildLimitOrderUpdate({
        seller: '1.2.1', orderId: '1.7.1', sellAssetId: '1.3.0', receiveAssetId: '1.3.113',
        sellPrecision: 5, receivePrecision: 4, forSale: 100000n, nextForSale: 100000n,
        priceBase: 100000n, priceQuote: 10000n, nextPrice: null,
      });
    } catch (e) {
      expect((e as { en?: string }).en).toMatch(/unchanged/i);
    }
  });
});

describe('worker vote ids', () => {
  it('replaces only worker votes and keeps the rest visible', () => {
    const current = ['0:2', '1:4', '2:9', '2:9'];
    expect(existingWorkerVotes(current)).toEqual(['2:9']);
    expect(replaceWorkerVotes(current, ['2:3', '2:3'])).toEqual(['0:2', '1:4', '2:3']);
    expect(() => replaceWorkerVotes(current, ['1:1'])).toThrow(/2:/);
    const marked = markWorkerFunding([
      { id: '1.14.1', dailyPay: 80n, votesFor: 50n, votesAgainst: 10n, beginSec: 0, endSec: 100, voteFor: '2:1' },
      { id: '1.14.2', dailyPay: 40n, votesFor: 20n, votesAgainst: 0n, beginSec: 0, endSec: 100, voteFor: '2:2' },
      { id: '1.14.3', dailyPay: 10n, votesFor: 1n, votesAgainst: 5n, beginSec: 0, endSec: 100, voteFor: '2:3' },
      { id: '1.14.4', dailyPay: 10n, votesFor: 9n, votesAgainst: 0n, beginSec: 200, endSec: 300, voteFor: '2:4' },
    ], 100n, 50);
    const byId = Object.fromEntries(marked.map((w) => [w.id, w.funded]));
    expect(byId['1.14.1']).toBe(true);
    expect(byId['1.14.2']).toBe(true);
    expect(byId['1.14.3']).toBe(false);
    expect(byId['1.14.4']).toBe(false);
  });
});
