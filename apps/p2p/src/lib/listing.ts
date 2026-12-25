/**
 * 广告列表：价格最优，同价按更新时间早的在前。
 * 展示保证金白名单保持商家、平台、委员会三方结构，与交易多签分离。
 */
import { COMMITTEE_ACCOUNT, fiatCents, type PayMethod } from './format';
import type { Ad } from './types';

export interface ChainAuthority {
  weight_threshold: number;
  account_auths: [string, number][];
  key_auths?: unknown[];
  address_auths?: unknown[];
}

export function comparePrice(a: string, b: string): number {
  const pa = Number(a);
  const pb = Number(b);
  if (!Number.isFinite(pa) || !Number.isFinite(pb)) return a < b ? -1 : a > b ? 1 : 0;
  return pa === pb ? 0 : pa < pb ? -1 : 1;
}

export function sortAds(rows: readonly Ad[], side: 'sell' | 'buy'): Ad[] {
  return [...rows].sort((a, b) => {
    const price = comparePrice(a.price, b.price);
    const directed = side === 'sell' ? price : -price;
    if (directed !== 0) return directed;
    return a.updated_at - b.updated_at;
  });
}

export function isDisplayAuthority(auth: ChainAuthority | null | undefined, merchant: string, platform: string, committee = COMMITTEE_ACCOUNT): boolean {
  if (!auth || auth.weight_threshold !== 2) return false;
  if ((auth.key_auths?.length ?? 0) > 0 || (auth.address_auths?.length ?? 0) > 0) return false;
  if (auth.account_auths.length !== 3) return false;
  const got = new Map(auth.account_auths);
  if (got.size !== 3) return false;
  for (const id of [merchant, platform, committee]) {
    if (got.get(id) !== 1) return false;
  }
  return true;
}

/** 商家交易多签：商家、平台、单个仲裁账号各 1 票，阈值 2。 */
export function isTradeAuthority(auth: ChainAuthority | null | undefined, merchant: string, platform: string, arbiter: string): boolean {
  if (!auth || auth.weight_threshold !== 2) return false;
  if ((auth.key_auths?.length ?? 0) > 0 || (auth.address_auths?.length ?? 0) > 0) return false;
  if (auth.account_auths.length !== 3) return false;
  const got = new Map(auth.account_auths);
  if (got.size !== 3) return false;
  for (const id of [merchant, platform, arbiter]) {
    if (got.get(id) !== 1) return false;
  }
  return true;
}

export function adMatchesFilters(ad: Ad, filters: { amountCents?: bigint | null; pay?: PayMethod | '' }): boolean {
  if (filters.pay && !ad.pay.includes(filters.pay)) return false;
  if (filters.amountCents == null) return true;
  const min = fiatCents(BigInt(ad.min), ad.price);
  const max = fiatCents(BigInt(ad.max), ad.price);
  if (min == null || max == null) return false;
  return filters.amountCents >= min && filters.amountCents <= max;
}

export function merchantCredit(ads: readonly Ad[], merchant: string): { trades: number; rate: number | null } {
  const mine = ads.filter((ad) => ad.merchant === merchant);
  const trades = mine.reduce((sum, ad) => sum + (ad.trades ?? 0), 0);
  const rates = mine.map((ad) => ad.completion_rate).filter((rate): rate is number => typeof rate === 'number');
  return { trades, rate: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null };
}
