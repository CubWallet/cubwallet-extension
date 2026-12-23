import type { ChainClient } from '../lib/chain';
import {
  asBig, callPrice, collateralRatioX1000, formatQuotePerBase, formatRatioPct,
  isGloballySettled, ratioWarning, type PriceLike,
} from '../lib/smartcoin';
import { isSelfVoting, votingPowerFromStats, PROXY_TO_SELF } from '../lib/voting';
import { parseChainTime } from '../lib/credit';
import { loadWorkers } from './extra-data';
import { isLifetimeMember } from '../lib/defi-ops';
import { takeProfitFromOnFill } from '../lib/limit-order';
import { OPS_BY_ID, type Operation } from '../lib/ops';
import { isWitnessOpName, witnessFromChain } from '../lib/witness-ops';
import type { PoolObject } from '../lib/swap';
import type {
  AssetRef, BitassetMarketView, CallPositionView, CollateralBidView, OpenOrderView,
  AssetSettleState, PendingSettleView, PoolLiquidityView, SmartcoinState, VoteCandidate, VotingInfo, WitnessAccountView,
} from '../lib/messages';
import { pendingSettleAmount, pendingSettleAssetId, settleBlockReason } from '../lib/holder-ops';

const poolView = (p: any): PoolObject => ({
  id: p.id, asset_a: p.asset_a, asset_b: p.asset_b,
  balance_a: String(p.balance_a), balance_b: String(p.balance_b),
  share_asset: p.share_asset, taker_fee_percent: p.taker_fee_percent,
  withdrawal_fee_percent: p.withdrawal_fee_percent, virtual_value: String(p.virtual_value),
});

function unwrapFull(row: any): any {
  if (!row) return null;
  if (Array.isArray(row) && row.length >= 2 && row[1] && typeof row[1] === 'object') return row[1];
  return row;
}

async function assetsById(c: ChainClient, ids: string[]): Promise<Record<string, AssetRef>> {
  const uniq = [...new Set(ids.filter((id) => /^1\.3\.\d+$/.test(id)))];
  const out: Record<string, AssetRef> = {};
  if (!uniq.length) return out;
  const objs = await c.call<any[]>('database', 'get_assets', [uniq]);
  for (const o of objs || []) if (o) out[o.id] = { id: o.id, symbol: o.symbol, precision: o.precision };
  return out;
}

function feedOf(ba: any): PriceLike | null {
  const p = ba?.current_feed?.settlement_price;
  if (!p || asBig(p.base?.amount ?? 0) <= 0n || asBig(p.quote?.amount ?? 0) <= 0n) return null;
  return p;
}

function marketFrom(asset: any, backing: AssetRef, ba: any, nowSec: number): BitassetMarketView {
  const feed = feedOf(ba);
  const mcr = Number(ba?.current_feed?.maintenance_collateral_ratio ?? 1750);
  const mssr = Number(ba?.current_feed?.maximum_short_squeeze_ratio ?? 1500);
  const pub = Date.parse(String(ba?.current_feed_publication_time ?? '') + (String(ba?.current_feed_publication_time ?? '').endsWith('Z') ? '' : 'Z')) / 1000;
  const life = Number(ba?.options?.feed_lifetime_sec ?? 0);
  const expired = !feed || !Number.isFinite(pub) || (life > 0 && nowSec - pub > life);
  return {
    asset: { id: asset.id, symbol: asset.symbol, precision: asset.precision },
    backing,
    bitassetId: ba.id,
    mcr, mssr,
    feedText: feed ? formatQuotePerBase(feed, asset.symbol, backing.symbol, asset.precision, backing.precision) : '—',
    feed: feed ? { base: { amount: String(feed.base.amount), asset_id: String(feed.base.asset_id) }, quote: { amount: String(feed.quote.amount), asset_id: String(feed.quote.asset_id) } } : undefined,
    feedTime: ba?.current_feed_publication_time,
    feedExpired: !!expired,
    globallySettled: isGloballySettled(ba),
    individualSettled: asBig(ba?.individual_settlement_debt ?? 0) > 0n,
    settlementFund: ba?.settlement_fund != null ? String(ba.settlement_fund) : undefined,
  };
}

function positionView(call: any, debt: AssetRef, backing: AssetRef, ba: any): CallPositionView {
  const col = asBig(call.collateral);
  const debtAmt = asBig(call.debt);
  const feed = feedOf(ba);
  const mcr = Number(ba?.current_feed?.maintenance_collateral_ratio ?? 1750);
  const mssr = Number(ba?.current_feed?.maximum_short_squeeze_ratio ?? 1500);
  const cr = feed ? collateralRatioX1000(col, debtAmt, feed, debt.id) : null;
  const tcr = call.target_collateral_ratio != null ? Number(call.target_collateral_ratio) : undefined;
  const warn = ratioWarning(cr, mcr, tcr);
  let callText = '—';
  try {
    if (col > 0n && debtAmt > 0n) {
      callText = formatQuotePerBase(callPrice(col, debtAmt, mcr, debt.id, backing.id), debt.symbol, backing.symbol, debt.precision, backing.precision);
    }
  } catch { /* keep */ }
  return {
    id: call.id,
    debtAsset: debt,
    backingAsset: backing,
    collateral: col.toString(),
    debt: debtAmt.toString(),
    crX1000: cr != null ? cr.toString() : null,
    crText: formatRatioPct(cr),
    mcr, mssr,
    feedText: feed ? formatQuotePerBase(feed, debt.symbol, backing.symbol, debt.precision, backing.precision) : '—',
    callPriceText: callText,
    targetRatio: tcr,
    level: warn?.level ?? (cr == null ? 'danger' : 'ok'),
    warningZh: warn?.zh,
    warningEn: warn?.en,
  };
}

export async function loadSmartcoinState(c: ChainClient, accountId: string, assetId?: string): Promise<SmartcoinState> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const dgp = await c.call<any>('database', 'get_dynamic_global_properties', []);
  const nowSec = Date.parse(String(dgp?.time ?? '') + 'Z') / 1000 || Date.now() / 1000;
  const fullRows = await c.call<any[]>('database', 'get_full_accounts', [[accountId], false]);
  const full = unwrapFull(fullRows?.[0]) ?? {};
  const calls: any[] = full.call_orders ?? [];
  const balsRaw: { asset_id: string; amount: string }[] = (full.balances ?? []).map((b: any) => ({
    asset_id: b.asset_type ?? b.asset_id, amount: String(b.balance ?? b.amount ?? 0),
  }));
  const wanted = assetId && /^1\.3\.\d+$/.test(assetId) ? assetId : undefined;
  const debtFromCall = (call: any) => String(call.call_price?.quote?.asset_id ?? call.debt_asset ?? '');
  const backFromCall = (call: any) => String(call.call_price?.base?.asset_id ?? '1.3.0');
  const assetIds = new Set<string>(['1.3.0', ...balsRaw.map((b) => b.asset_id)]);
  for (const call of calls) { assetIds.add(debtFromCall(call)); assetIds.add(backFromCall(call)); }
  if (wanted) assetIds.add(wanted);
  const assets = await assetsById(c, [...assetIds]);
  let wantedAsset: any = wanted ? null : null;
  let wantedBa: any = null;
  if (wanted) {
    const [a] = await c.call<any[]>('database', 'get_assets', [[wanted]]);
    if (!a?.bitasset_data_id) throw new Error('该资产不是智能币(抵押稳定币)');
    const [ba] = await c.getObjects([a.bitasset_data_id]);
    if (!ba) throw new Error('找不到智能币数据');
    wantedAsset = a;
    wantedBa = ba;
    const backingId = String(ba.options?.short_backing_asset ?? '1.3.0');
    if (!assets[backingId]) Object.assign(assets, await assetsById(c, [backingId]));
    assetIds.add(backingId);
  }
  const baIds = new Set<string>();
  if (wantedBa) baIds.add(wantedBa.id);
  // fetch bitasset data for each distinct debt asset in positions
  const debtIds = [...new Set(calls.map(debtFromCall).filter((id) => /^1\.3\.\d+$/.test(id)))];
  const debtAssets = debtIds.length ? await c.call<any[]>('database', 'get_assets', [debtIds]) : [];
  const moreBa = (debtAssets || []).map((a: any) => a?.bitasset_data_id).filter(Boolean);
  const baObjs = moreBa.length ? await c.getObjects(moreBa) : [];
  const baByDebt = new Map<string, any>();
  (debtAssets || []).forEach((a: any, i: number) => { if (a && baObjs[i]) baByDebt.set(a.id, baObjs[i]); });
  if (wantedAsset && wantedBa) baByDebt.set(wantedAsset.id, wantedBa);

  const positions: CallPositionView[] = [];
  for (const call of calls) {
    const dId = debtFromCall(call);
    const bId = backFromCall(call);
    const debt = assets[dId], backing = assets[bId];
    const ba = baByDebt.get(dId);
    if (!debt || !backing || !ba) continue;
    positions.push(positionView(call, debt, backing, ba));
  }

  const balances = balsRaw.filter((b) => assets[b.asset_id]).map((b) => ({
    asset_id: b.asset_id, amount: b.amount, symbol: assets[b.asset_id]!.symbol, precision: assets[b.asset_id]!.precision,
  }));

  const out: SmartcoinState = { accountId, balances, positions };
  if (wantedAsset && wantedBa) {
    const backingId = String(wantedBa.options?.short_backing_asset ?? '1.3.0');
    const backing = assets[backingId] ?? { id: backingId, symbol: backingId, precision: 5 };
    out.market = marketFrom(wantedAsset, backing, wantedBa, nowSec);
    if (out.market.globallySettled) {
      try {
        const raw = await c.call<any[]>('database', 'get_collateral_bids', [wantedAsset.id, 50, 0]);
        const names = await c.getObjects([...(raw || []).map((b: any) => b.bidder)].filter(Boolean));
        const nameOf: Record<string, string> = {};
        for (const n of names || []) if (n?.id && n?.name) nameOf[n.id] = n.name;
        out.bids = (raw || []).map((b: any): CollateralBidView => ({
          id: b.id,
          bidder: b.bidder,
          bidderName: nameOf[b.bidder],
          additionalCollateral: String(b.inv_swan_price?.quote?.amount ?? b.additional_collateral?.amount ?? b.collateral ?? 0),
          debtCovered: String(b.inv_swan_price?.base?.amount ?? b.debt_covered?.amount ?? b.debt ?? 0),
        }));
      } catch {
        out.bids = [];
      }
    }
  }
  return out;
}

function priceFields(p: any): { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } } | undefined {
  if (!p?.base?.amount || !p?.quote?.amount) return undefined;
  if (asBig(p.base.amount) <= 0n || asBig(p.quote.amount) <= 0n) return undefined;
  return {
    base: { amount: String(p.base.amount), asset_id: String(p.base.asset_id) },
    quote: { amount: String(p.quote.amount), asset_id: String(p.quote.asset_id) },
  };
}

/** Holder force-settlement view: feed, delay, offset, pending orders, and chain-side blocks. */
export async function loadAssetSettleState(c: ChainClient, accountId: string, assetId: string): Promise<AssetSettleState> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  if (!/^1\.3\.\d+$/.test(assetId)) throw new Error('资产 ID 格式不正确');
  const [asset] = await c.call<any[]>('database', 'get_assets', [[assetId]]);
  if (!asset) throw new Error('链上没有该资产');
  const bals = await c.getAccountBalances(accountId);
  const balance = String(bals.find((b) => b.asset_id === assetId)?.amount ?? 0);
  const flags = Number(asset.options?.flags ?? 0);
  const isBitasset = !!asset.bitasset_data_id;
  let backing: AssetRef = { id: '1.3.0', symbol: 'BTS', precision: 5 };
  let ba: any = null;
  if (isBitasset) {
    const [row] = await c.getObjects([asset.bitasset_data_id]);
    ba = row;
    if (!ba) throw new Error('找不到智能币数据');
    const backingId = String(ba.options?.short_backing_asset ?? '1.3.0');
    const backingMap = await assetsById(c, [backingId]);
    backing = backingMap[backingId] ?? { id: backingId, symbol: backingId, precision: 5 };
  }
  const [dyn] = asset.dynamic_asset_data_id ? await c.getObjects([asset.dynamic_asset_data_id]) : [null];
  const feed = priceFields(ba?.current_feed?.settlement_price);
  const settlementPrice = priceFields(ba?.settlement_price);
  const globallySettled = ba ? isGloballySettled(ba) : false;
  const individuallySettled = asBig(ba?.individual_settlement_debt ?? 0) > 0n;
  const delay = Number(ba?.options?.force_settlement_delay_sec ?? 0);
  const offset = Number(ba?.options?.force_settlement_offset_percent ?? 0);
  const maxVol = Number(ba?.options?.maximum_force_settlement_volume ?? 0);
  const ext = ba?.options?.extensions;
  const extObj = ext && !Array.isArray(ext) ? ext : {};
  const feePct = extObj.force_settle_fee_percent != null ? Number(extObj.force_settle_fee_percent) : undefined;
  const pending: PendingSettleView[] = [];
  try {
    const fullRows = await c.call<any[]>('database', 'get_full_accounts', [[accountId], false]);
    const full = unwrapFull(fullRows?.[0]) ?? {};
    for (const row of full.settle_orders ?? []) {
      if (pendingSettleAssetId(row) !== assetId) continue;
      pending.push({
        id: String(row.id ?? ''),
        amount: pendingSettleAmount(row),
        settlementDate: String(row.settlement_date ?? ''),
      });
    }
  } catch { /* pending list is optional if the node omits settle_orders */ }
  const block = settleBlockReason({
    isBitasset,
    flags,
    globallySettled,
    individuallySettled,
    predictionMarket: !!ba?.is_prediction_market,
    feedNull: !feed,
    offsetPercent: offset,
    maxVolumePercent: maxVol,
  });
  return {
    asset: { id: asset.id, symbol: asset.symbol, precision: asset.precision },
    backing,
    balance,
    currentSupply: String(dyn?.current_supply ?? '0'),
    isBitasset,
    flags,
    globallySettled,
    individuallySettled,
    predictionMarket: !!ba?.is_prediction_market,
    feedNull: !feed,
    feedText: feed ? formatQuotePerBase(feed, asset.symbol, backing.symbol, asset.precision, backing.precision) : '—',
    feed,
    settlementPrice,
    settlementFund: ba?.settlement_fund != null ? String(ba.settlement_fund) : undefined,
    forceSettlementDelaySec: delay,
    forceSettlementOffsetPercent: offset,
    maximumForceSettlementVolume: maxVol,
    forceSettleFeePercent: Number.isFinite(feePct) ? feePct : undefined,
    pending,
    blockReason: block ?? undefined,
  };
}

/** One get_full_accounts plus shared asset/bitasset lookups for every wallet account. */
export async function loadCallPositionsBatch(c: ChainClient, accountIds: string[]): Promise<Map<string, CallPositionView[]>> {
  const out = new Map<string, CallPositionView[]>();
  const ids = [...new Set(accountIds.filter((id) => /^1\.2\.\d+$/.test(id)))];
  for (const id of ids) out.set(id, []);
  if (!ids.length) return out;
  const rows = await c.call<any[]>('database', 'get_full_accounts', [ids, false]);
  const fulls: { id: string; calls: any[] }[] = [];
  for (const row of rows || []) {
    const full = unwrapFull(row);
    const id = String(full?.account?.id ?? (Array.isArray(row) ? row[0] : '') ?? '');
    if (!id) continue;
    fulls.push({ id, calls: full?.call_orders ?? [] });
  }
  const debtFromCall = (call: any) => String(call.call_price?.quote?.asset_id ?? '');
  const backFromCall = (call: any) => String(call.call_price?.base?.asset_id ?? '1.3.0');
  const assetIds = new Set<string>(['1.3.0']);
  for (const f of fulls) for (const call of f.calls) { assetIds.add(debtFromCall(call)); assetIds.add(backFromCall(call)); }
  const assets = await assetsById(c, [...assetIds]);
  const debtIds = [...assetIds].filter((id) => id !== '1.3.0' && /^1\.3\.\d+$/.test(id));
  const debtAssets = debtIds.length ? await c.call<any[]>('database', 'get_assets', [debtIds]) : [];
  const baIds = (debtAssets || []).map((a: any) => a?.bitasset_data_id).filter(Boolean);
  const baObjs = baIds.length ? await c.getObjects(baIds) : [];
  const baByDebt = new Map<string, any>();
  (debtAssets || []).forEach((a: any, i: number) => { if (a && baObjs[i]) baByDebt.set(a.id, baObjs[i]); });
  const backingIds = [...baByDebt.values()].map((ba) => String(ba?.options?.short_backing_asset ?? '')).filter((id) => id && !assets[id]);
  if (backingIds.length) Object.assign(assets, await assetsById(c, backingIds));
  for (const f of fulls) {
    const positions: CallPositionView[] = [];
    for (const call of f.calls) {
      const dId = debtFromCall(call);
      const bId = backFromCall(call);
      const debt = assets[dId];
      const backing = assets[bId];
      const ba = baByDebt.get(dId);
      if (!debt || !backing || !ba) continue;
      positions.push(positionView(call, debt, backing, ba));
    }
    out.set(f.id, positions);
  }
  return out;
}

export async function searchBitassets(c: ChainClient, query: string): Promise<(AssetRef & { bitasset: string })[]> {
  const q = query.trim().toUpperCase();
  if (!q) {
    const popular = ['CNY', 'USD', 'EUR', 'GOLD', 'SILVER', 'BTC', 'RUBLE', 'JPY', 'GBP', 'CAD'];
    const r = await c.call<any[]>('database', 'lookup_asset_symbols', [popular]);
    return (r || []).filter((a: any) => a?.bitasset_data_id).map((a: any) => ({ id: a.id, symbol: a.symbol, precision: a.precision, bitasset: a.bitasset_data_id }));
  }
  if (/^1\.3\.\d+$/.test(q)) {
    const r = await c.call<any[]>('database', 'get_assets', [[q]]);
    return (r || []).filter((a: any) => a?.bitasset_data_id).map((a: any) => ({ id: a.id, symbol: a.symbol, precision: a.precision, bitasset: a.bitasset_data_id }));
  }
  if (!/^[A-Z0-9.]{1,16}$/.test(q)) return [];
  const r = await c.call<any[]>('database', 'list_assets', [q, 20]);
  return (r || []).filter((a: any) => a?.bitasset_data_id && String(a.symbol).startsWith(q)).map((a: any) => ({ id: a.id, symbol: a.symbol, precision: a.precision, bitasset: a.bitasset_data_id }));
}

export async function loadPoolLiquidity(c: ChainClient, poolId: string, accountId: string): Promise<PoolLiquidityView> {
  if (!/^1\.19\.\d+$/.test(poolId)) throw new Error('流动池 ID 格式不正确');
  const [raw] = await c.call<any[]>('database', 'get_liquidity_pools', [[poolId], false, false]);
  if (!raw) throw new Error('流动池不存在');
  const pool = poolView(raw);
  const [assets, shareObj, bals] = await Promise.all([
    assetsById(c, [pool.asset_a, pool.asset_b, pool.share_asset]),
    c.call<any[]>('database', 'get_assets', [[pool.share_asset]]).then((r) => r?.[0]),
    /^1\.2\.\d+$/.test(accountId) ? c.getAccountBalances(accountId) : Promise.resolve([]),
  ]);
  if (!shareObj) throw new Error('找不到份额资产');
  const [dyn] = shareObj.dynamic_asset_data_id ? await c.getObjects([shareObj.dynamic_asset_data_id]) : [null];
  const amt = (id: string) => String((bals as any[]).find((b) => b.asset_id === id)?.amount ?? 0);
  return {
    pool,
    assetA: assets[pool.asset_a] ?? { id: pool.asset_a, symbol: pool.asset_a, precision: 0 },
    assetB: assets[pool.asset_b] ?? { id: pool.asset_b, symbol: pool.asset_b, precision: 0 },
    share: assets[pool.share_asset] ?? { id: pool.share_asset, symbol: shareObj.symbol, precision: shareObj.precision },
    shareSupply: String(dyn?.current_supply ?? 0),
    maxSupply: String(shareObj.options?.max_supply ?? 0),
    userShares: amt(pool.share_asset),
    balanceA: amt(pool.asset_a),
    balanceB: amt(pool.asset_b),
  };
}

export async function loadOpenOrders(c: ChainClient, accountId: string): Promise<OpenOrderView[]> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const rows = await c.call<any[]>('database', 'get_full_accounts', [[accountId], false]);
  const full = unwrapFull(rows?.[0]) ?? {};
  const orders: any[] = full.limit_orders ?? [];
  const ids = [...new Set(orders.flatMap((o) => [o.sell_price?.base?.asset_id, o.sell_price?.quote?.asset_id]).filter(Boolean))];
  const assets = await assetsById(c, ids);
  return orders.map((o): OpenOrderView | null => {
    const sellId = String(o.sell_price?.base?.asset_id ?? '');
    const recvId = String(o.sell_price?.quote?.asset_id ?? '');
    const sell = assets[sellId], recv = assets[recvId];
    if (!sell || !recv) return null;
    const forSale = asBig(o.for_sale);
    const baseAmt = asBig(o.sell_price.base.amount);
    const quoteAmt = asBig(o.sell_price.quote.amount);
    const minRecv = baseAmt > 0n ? (forSale * quoteAmt) / baseAmt : 0n;
    const price: PriceLike = { base: o.sell_price.base, quote: o.sell_price.quote };
    return {
      id: o.id,
      sellAsset: sell,
      receiveAsset: recv,
      forSale: forSale.toString(),
      minReceive: minRecv.toString(),
      priceText: formatQuotePerBase(price, sell.symbol, recv.symbol, sell.precision, recv.precision),
      priceBase: baseAmt.toString(),
      priceQuote: quoteAmt.toString(),
      expiration: String(o.expiration ?? ''),
      takeProfit: takeProfitFromOnFill(o.on_fill),
    };
  }).filter((x): x is OpenOrderView => !!x);
}

export async function loadVotingInfo(c: ChainClient, accountId: string): Promise<VotingInfo> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const [fullRows, gp] = await Promise.all([
    c.call<any[]>('database', 'get_full_accounts', [[accountId], false]),
    c.call<any>('database', 'get_global_properties', []),
  ]);
  const full = unwrapFull(fullRows?.[0]) ?? {};
  const acc = full.account;
  if (!acc) throw new Error('账户不存在');
  const opts = acc.options ?? { memo_key: '', voting_account: PROXY_TO_SELF, num_witness: 0, num_committee: 0, votes: [], extensions: [] };
  let st = full.statistics;
  if (typeof st === 'string') {
    const [obj] = await c.getObjects([st]);
    st = obj ?? {};
  }
  const activeW: string[] = gp.active_witnesses ?? [];
  const activeC: string[] = gp.active_committee_members ?? [];
  // load a window of witness / committee objects so existing votes can be resolved
  const extraW = Array.from({ length: 220 }, (_, i) => `1.6.${i}`);
  const extraC = Array.from({ length: 80 }, (_, i) => `1.5.${i}`);
  const objs = await c.getObjects([...new Set([...activeW, ...activeC, ...extraW, ...extraC])]);
  const witnessesRaw = objs.filter((o: any) => o?.id?.startsWith('1.6.') && o.vote_id);
  const committeeRaw = objs.filter((o: any) => o?.id?.startsWith('1.5.') && o.vote_id);
  const acctIds = [...new Set([
    ...witnessesRaw.map((o: any) => o.witness_account),
    ...committeeRaw.map((o: any) => o.committee_member_account),
    opts.voting_account,
  ].filter(Boolean))];
  const accts = await c.getObjects(acctIds);
  const nameOf: Record<string, string> = {};
  for (const a of accts || []) if (a?.id && a?.name) nameOf[a.id] = a.name;
  const voted = new Set(opts.votes ?? []);
  const toCand = (o: any, kind: 'w' | 'c'): VoteCandidate => {
    const accountId = kind === 'w' ? o.witness_account : o.committee_member_account;
    const activeIds = kind === 'w' ? activeW : activeC;
    return {
      id: o.id,
      accountId,
      name: nameOf[accountId] ?? accountId,
      voteId: o.vote_id,
      totalVotes: String(o.total_votes ?? 0),
      url: o.url || undefined,
      active: activeIds.includes(o.id),
    };
  };
  const witnesses = witnessesRaw.map((o: any) => toCand(o, 'w'))
    .filter((x: VoteCandidate) => x.active || voted.has(x.voteId))
    .sort((a: VoteCandidate, b: VoteCandidate) => Number(BigInt(b.totalVotes) > BigInt(a.totalVotes) ? 1 : BigInt(b.totalVotes) < BigInt(a.totalVotes) ? -1 : 0) || a.name.localeCompare(b.name));
  const committee = committeeRaw.map((o: any) => toCand(o, 'c'))
    .filter((x: VoteCandidate) => x.active || voted.has(x.voteId))
    .sort((a: VoteCandidate, b: VoteCandidate) => Number(BigInt(b.totalVotes) > BigInt(a.totalVotes) ? 1 : BigInt(b.totalVotes) < BigInt(a.totalVotes) ? -1 : 0) || a.name.localeCompare(b.name));
  const power = votingPowerFromStats(st ?? {});
  const head = await c.getDynamicGlobalProperties().catch(() => null);
  const nowSec = parseChainTime(String(head?.time ?? ''));
  const workerBook = await loadWorkers(c, Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000)).catch((e) => ({
    workers: [], budget: '0', note: { unsupported: false, error: (e as Error).message },
  }));
  return {
    accountId,
    options: {
      memo_key: String(opts.memo_key ?? ''),
      voting_account: String(opts.voting_account ?? PROXY_TO_SELF),
      num_witness: Number(opts.num_witness ?? 0),
      num_committee: Number(opts.num_committee ?? 0),
      votes: [...(opts.votes ?? [])],
      extensions: opts.extensions ?? [],
    },
    proxyName: nameOf[opts.voting_account],
    selfVoting: isSelfVoting(String(opts.voting_account ?? ''), accountId),
    power: {
      balance: power.balance.toString(),
      inOrders: power.inOrders.toString(),
      tickets: power.tickets.toString(),
      total: power.total.toString(),
      vpActive: power.vpActive != null ? power.vpActive.toString() : null,
    },
    witnesses,
    committee,
    workers: workerBook.workers,
    workerBudget: workerBook.budget,
    workersNote: workerBook.note.unsupported ? '当前节点不支持预算项目查询' : workerBook.note.error,
  };
}

/** Current account's witness object, or null when `get_witness_by_account` has none. */
export async function loadWitnessAccount(c: ChainClient, accountId: string): Promise<WitnessAccountView> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const acc = (await c.call<any[]>('database', 'get_accounts', [[accountId]]))?.[0];
  if (!acc) throw new Error('账户不存在');
  const raw = await c.call<unknown>('database', 'get_witness_by_account', [accountId]);
  return {
    accountId,
    isLifetime: isLifetimeMember({
      id: String(acc.id),
      lifetime_referrer: acc.lifetime_referrer,
      membership_expiration_date: acc.membership_expiration_date,
    }),
    witness: witnessFromChain(raw, accountId),
  };
}

/** Chain-side gates for a wallet-built witness op: lifetime member, and the witness id belongs to this account. */
export async function assertWitnessOnChain(c: ChainClient, accountId: string, ops: Operation[]): Promise<void> {
  const op = ops.length === 1 ? ops[0] : undefined;
  const name = op ? OPS_BY_ID.get(op[0])?.name : undefined;
  if (!op || !name || !isWitnessOpName(name)) return;
  if (name === 'witness_create') {
    const acc = (await c.call<any[]>('database', 'get_accounts', [[accountId]]))?.[0];
    if (!acc) throw new Error('账户不存在');
    if (!isLifetimeMember({ id: String(acc.id), lifetime_referrer: acc.lifetime_referrer, membership_expiration_date: acc.membership_expiration_date })) {
      throw new Error('只有终身会员可以注册见证人');
    }
    const existing = witnessFromChain(await c.call<unknown>('database', 'get_witness_by_account', [accountId]), accountId);
    if (existing) throw new Error('该账户已经是见证人');
    return;
  }
  const id = String((op[1] as { witness?: string }).witness ?? '');
  const [obj] = await c.call<any[]>('database', 'get_objects', [[id]]);
  const witness = witnessFromChain(obj, accountId);
  if (!witness) throw new Error('链上没有这个见证人');
}

export async function lookupWitnessOrCommittee(c: ChainClient, kind: 'witness' | 'committee', prefix: string): Promise<VoteCandidate[]> {
  const q = prefix.trim().toLowerCase();
  const method = kind === 'witness' ? 'lookup_witness_accounts' : 'lookup_committee_member_accounts';
  const getter = kind === 'witness' ? 'get_witness_by_account' : 'get_committee_member_by_account';
  const rows: [string, string][] = await c.call('database', method, [q, 15]);
  const out: VoteCandidate[] = [];
  const gp = await c.call<any>('database', 'get_global_properties', []);
  const active = new Set((kind === 'witness' ? gp.active_witnesses : gp.active_committee_members) ?? []);
  for (const [name, id] of rows || []) {
    try {
      const obj = await c.call<any>('database', getter, [id]);
      if (!obj?.vote_id) continue;
      out.push({
        id: obj.id,
        accountId: id,
        name,
        voteId: obj.vote_id,
        totalVotes: String(obj.total_votes ?? 0),
        url: obj.url || undefined,
        active: active.has(obj.id),
      });
    } catch { /* skip */ }
  }
  return out;
}

