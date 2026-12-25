/**
 * One home-page DeFi read: balances + call orders, pools for share assets the
 * account actually holds, and this account's credit offers and deals.
 * Subsection failures become notes so the other sections still render.
 */
import type { ChainClient } from '../lib/chain';
import { biError } from '../lib/amount';
import {
  mapHomeDefi, sectionNote, type CreditDealInput, type CreditOfferInput, type HomeDefiNote, type HomeDefiView, type PoolShareInput,
} from '../lib/home-defi';
import type { AssetRef, CallPositionView } from '../lib/messages';
import { loadCallPositionsBatch } from './defi-data';
import { loadCreditDeals, loadCreditOffers, type CreditDealView, type CreditOfferView } from './extra-data';

function failureNote(kind: 'pools' | 'credit' | 'calls', e: unknown): HomeDefiNote {
  const msg = (e as Error)?.message || String(e);
  const unsupported = /not found|unknown|no method|unhandled|no such|assert exception/i.test(msg);
  return sectionNote(kind, unsupported, msg)!;
}

function apiNote(kind: 'pools' | 'credit' | 'calls', note: { unsupported: boolean; error?: string }): HomeDefiNote | undefined {
  return sectionNote(kind, note.unsupported, note.error);
}

async function poolsByShareAsset(c: ChainClient, ids: string[]): Promise<any[]> {
  const sets = [[ids, false], [ids]];
  let last: unknown;
  for (const params of sets) {
    try {
      const v = await c.call<any[]>('database', 'get_liquidity_pools_by_share_asset', params);
      return Array.isArray(v) ? v : [];
    } catch (e) {
      last = e;
      const msg = (e as Error).message || '';
      if (/connection closed|not connected|timeout|无法连接/.test(msg)) throw e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last ?? '查询失败'));
}

async function loadAssets(c: ChainClient, ids: string[]): Promise<{ refs: Record<string, AssetRef>; raw: Map<string, any> }> {
  const uniq = [...new Set(ids.filter((id) => /^1\.3\.\d+$/.test(id)))];
  const refs: Record<string, AssetRef> = {};
  const raw = new Map<string, any>();
  if (!uniq.length) return { refs, raw };
  const rows = await c.call<any[]>('database', 'get_assets', [uniq]);
  for (const a of rows || []) {
    if (!a?.id) continue;
    raw.set(a.id, a);
    refs[a.id] = { id: a.id, symbol: a.symbol, precision: Number(a.precision ?? 0) };
  }
  return { refs, raw };
}

async function loadPoolShares(c: ChainClient, bals: { asset_id: string; amount: string | number }[]): Promise<PoolShareInput[]> {
  const held = new Map<string, string>();
  for (const b of bals) {
    let amt = 0n;
    try { amt = BigInt(String(b.amount)); } catch { amt = 0n; }
    if (amt > 0n && /^1\.3\.\d+$/.test(b.asset_id)) held.set(b.asset_id, amt.toString());
  }
  const ids = [...held.keys()];
  if (!ids.length) return [];
  const raw = await poolsByShareAsset(c, ids);
  const pools: any[] = [];
  const seen = new Set<string>();
  for (const p of raw) {
    const id = String(p?.id ?? '');
    const share = String(p?.share_asset ?? '');
    if (!/^1\.19\.\d+$/.test(id) || seen.has(id) || !held.has(share)) continue;
    seen.add(id);
    pools.push(p);
  }
  if (!pools.length) return [];
  const assetIds = pools.flatMap((p) => [String(p.asset_a), String(p.asset_b), String(p.share_asset)]);
  const { refs, raw: assetRaw } = await loadAssets(c, assetIds);
  const dynPairs: { assetId: string; dynId: string }[] = [];
  for (const id of new Set(pools.map((p) => String(p.share_asset)))) {
    const dynId = String(assetRaw.get(id)?.dynamic_asset_data_id ?? '');
    if (/^2\.3\.\d+$/.test(dynId)) dynPairs.push({ assetId: id, dynId });
  }
  const dyns = dynPairs.length ? await c.getObjects(dynPairs.map((p) => p.dynId)) : [];
  const supplyOf = new Map<string, string>();
  dynPairs.forEach((p, i) => supplyOf.set(p.assetId, String(dyns[i]?.current_supply ?? '0')));
  const ref = (id: string): AssetRef => refs[id] ?? { id, symbol: id, precision: 0 };
  return pools.map((p): PoolShareInput => {
    const shareId = String(p.share_asset);
    return {
      poolId: String(p.id),
      assetA: ref(String(p.asset_a)),
      assetB: ref(String(p.asset_b)),
      share: ref(shareId),
      balanceA: String(p.balance_a ?? '0'),
      balanceB: String(p.balance_b ?? '0'),
      shareSupply: supplyOf.get(shareId) ?? '0',
      userShares: held.get(shareId) ?? '0',
    };
  });
}

function offerInput(o: CreditOfferView): CreditOfferInput {
  return {
    id: o.id, owner: o.owner, assetId: o.assetId, symbol: o.symbol, precision: o.precision,
    balance: o.balance, currentBalance: o.currentBalance, feeRate: o.feeRate,
    maxDurationSeconds: o.maxDurationSeconds, enabled: o.enabled,
  };
}

function dealInput(d: CreditDealView): CreditDealInput {
  return {
    id: d.id, borrower: d.borrower, borrowerName: d.borrowerName, offerOwner: d.offerOwner, offerOwnerName: d.offerOwnerName,
    debtAsset: d.debtAsset, debtSymbol: d.debtSymbol, debtPrecision: d.debtPrecision, debtAmount: d.debtAmount,
    collateralAsset: d.collateralAsset, collateralSymbol: d.collateralSymbol, collateralPrecision: d.collateralPrecision,
    collateralAmount: d.collateralAmount, latestRepayTime: d.latestRepayTime,
  };
}

export async function loadHomeDefi(
  c: ChainClient,
  accountId: string,
  knownBalances?: { asset_id: string; amount: string | number }[],
): Promise<HomeDefiView> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw biError('账户 ID 格式不正确', 'Invalid account id');
  const [balR, callR, offerR, borrowR, lendR] = await Promise.allSettled([
    knownBalances ? Promise.resolve(knownBalances) : c.getAccountBalances(accountId),
    loadCallPositionsBatch(c, [accountId]),
    loadCreditOffers(c, { ownerId: accountId }),
    loadCreditDeals(c, accountId, 'borrower'),
    loadCreditDeals(c, accountId, 'lender'),
  ]);

  let poolInputs: PoolShareInput[] = [];
  let poolsNote: HomeDefiNote | undefined;
  if (balR.status === 'rejected') poolsNote = failureNote('pools', balR.reason);
  else {
    try {
      poolInputs = await loadPoolShares(c, balR.value);
    } catch (e) {
      poolsNote = failureNote('pools', e);
    }
  }

  let calls: CallPositionView[] = [];
  let callsNote: HomeDefiNote | undefined;
  if (callR.status === 'fulfilled') calls = callR.value.get(accountId) ?? [];
  else callsNote = failureNote('calls', callR.reason);

  const offers = offerR.status === 'fulfilled' ? offerR.value.offers.map(offerInput) : [];
  const borrowDeals = borrowR.status === 'fulfilled' ? borrowR.value.deals.map(dealInput) : [];
  const lendDeals = lendR.status === 'fulfilled' ? lendR.value.deals.map(dealInput) : [];
  const creditFails: HomeDefiNote[] = [];
  if (offerR.status === 'rejected') creditFails.push(failureNote('credit', offerR.reason));
  else {
    const n = apiNote('credit', offerR.value.note);
    if (n) creditFails.push(n);
  }
  if (borrowR.status === 'rejected') creditFails.push(failureNote('credit', borrowR.reason));
  else {
    const n = apiNote('credit', borrowR.value.note);
    if (n) creditFails.push(n);
  }
  if (lendR.status === 'rejected') creditFails.push(failureNote('credit', lendR.reason));
  else {
    const n = apiNote('credit', lendR.value.note);
    if (n) creditFails.push(n);
  }

  const view = mapHomeDefi({ accountId, pools: poolInputs, offers, borrowDeals, lendDeals, calls });
  view.notes = { pools: poolsNote, credit: creditFails[0], calls: callsNote };
  return view;
}
