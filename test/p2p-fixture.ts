import { adHash, fiatCents, formatFiat, limitsFromParams, sha256Hex, type AdRecord, type OrderRecord } from '../apps/p2p/src/lib/protocol';
import type { ChainOp } from '../apps/p2p/src/lib/events';
import type { ComputeContext } from '../apps/p2p/src/lib/machine';

export const MERCHANT = '1.2.100';
export const USER = '1.2.200';
export const ARBITER = '1.2.300';
export const BACKUP = '1.2.301';
export const ESCROW = '1.2.400';
export const FOUNDATION = '1.2.500';
export const PLATFORM = '1.2.600';
export const REGISTRAR = '1.2.610';
export const DEPOSIT = '1.2.700';
export const TRX = 'ab'.repeat(20);
export const RULES = '双方同意按当时公布的规则处理争议。';
export const RULES_SHA = sha256Hex(RULES);
export const RULES_HASH = `sha256:${RULES_SHA}`;
export const BOND = '50000000';
export const USD_AMOUNT = '1000000';

export function sampleAd(over: Partial<AdRecord> = {}): AdRecord {
  const price = '7.20';
  const max = '50000000';
  const fiat = fiatCents(BigInt(max), price);
  const ad: AdRecord = {
    p: 'cwp2p', v: 1, t: 'ad', side: 'sell', asset: '1.3.121', fiat: 'CNY', price,
    min: '100000', max, total: '500000000', max_fiat: formatFiat(fiat!),
    pay: ['alipay', 'bank'], pay_secs: 1800, accept_secs: 900, transfer_secs: 900, ad_ver: 1,
    arbiters: [{ arbiter: ARBITER, backup_arbiter: BACKUP }],
    arb_secs: 86400, arb_rules_ver: 1, arb_rules_hash: RULES_HASH,
    display_deposit: '1000000000', display_deposit_asset: '1.3.0',
    deposit_account: DEPOSIT, deposit_ref: '1.11.10',
    bond: { amount: BOND, asset: '1.3.0' }, foundation: FOUNDATION,
    status: 'open', ts: 1_000,
    ...over,
  };
  return ad;
}

export function sampleOrder(ad = sampleAd(), over: Partial<OrderRecord> = {}): OrderRecord {
  const amount = USD_AMOUNT;
  const fiat = fiatCents(BigInt(amount), ad.price);
  return {
    p: 'cwp2p', v: 1, t: 'order', ad: `${MERCHANT}/a1`, ad_hash: adHash(ad), seller: MERCHANT,
    price: ad.price, amount: { amount, asset_id: '1.3.121' }, fiat: 'CNY', fiat_amount: formatFiat(fiat!),
    pay_method: 'alipay', arbiter: ARBITER, backup_arbiter: BACKUP,
    arb_rules_ver: 1, arb_rules_hash: RULES_HASH, escrow: ESCROW, bond: BOND, bond_asset: '1.3.0', ts: 1_000,
    ...over,
  };
}

let seq = 0;
export function custom(time: number, payer: string, data: unknown, extra: Partial<ChainOp> & { requiredAuths?: string[] } = {}): ChainOp {
  seq += 1;
  const { requiredAuths = [], ...rest } = extra;
  return {
    blockNum: time,
    trxInBlock: 0,
    opInTrx: seq,
    blockTime: time,
    trxId: TRX,
    ...rest,
    op: { type: 'custom', payer, requiredAuths, data },
  };
}

export function transfer(time: number, from: string, to: string, amount: string, asset: string): ChainOp {
  seq += 1;
  return {
    blockNum: time, trxInBlock: 0, opInTrx: seq, blockTime: time, trxId: TRX,
    op: { type: 'transfer', from, to, amount, asset },
  };
}

export function resetSeq() { seq = 0; }

export function ctx(ad = sampleAd(), now = 10_000): ComputeContext {
  return {
    now,
    platform: PLATFORM,
    foundation: FOUNDATION,
    arbiters: [ARBITER, BACKUP],
    ratingPublisher: null,
    limits: limitsFromParams(null),
    ads: new Map([[`${MERCHANT}/a1`, ad]]),
  };
}
