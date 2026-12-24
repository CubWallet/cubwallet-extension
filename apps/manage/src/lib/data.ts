import { chain } from './chain';
import { asBig, collateralRatioX1000, formatRatioPct, isGloballySettled, type PriceLike } from '../../../../src/lib/smartcoin';
import { readInitialCollateralRatio } from './smartcoin-form';
import { settleBlockReason } from '../../../../src/lib/holder-ops';
import type { PoolObject } from '../../../../src/lib/swap';
import { loadCreditOffers, type CreditOfferView } from '../../../../src/background/extra-data';
import { manageChain } from './chain-client';

export interface AssetRef { id: string; symbol: string; precision: number }

/** Show the asset symbol, or the id when the chain symbol is missing. */
export function assetLabel(symbol: unknown, id: string): string {
  const text = typeof symbol === 'string' ? symbol.trim() : symbol == null ? '' : String(symbol).trim();
  if (!text || text === 'undefined' || text === 'null') return id;
  return text;
}
export interface AccountRef { id: string; name: string }

export interface BalanceRow extends AssetRef { amount: string }

export interface CallRow {
  debt: AssetRef;
  backing: AssetRef;
  collateral: string;
  debtAmount: string;
  crText: string;
  mcr: number;
  target?: number;
}

export interface PoolShareRow {
  poolId: string;
  share: AssetRef;
  shares: string;
  assetA: AssetRef;
  assetB: AssetRef;
}

export interface OrderRow {
  id: string;
  sell: string;
  sellPrecision: number;
  sellSymbol: string;
  receiveSymbol: string;
}

export interface CreditRow {
  id: string;
  kind: 'offer' | 'deal';
  text: string;
  symbol: string;
  amount: string;
  precision: number;
  detail: string;
}

export interface OverviewData {
  account: AccountRef;
  balances: BalanceRow[];
  calls: CallRow[];
  pools: PoolShareRow[];
  orders: OrderRow[];
  credit: CreditRow[];
}

function unwrapFull(row: unknown): Record<string, unknown> {
  if (!row) return {};
  if (Array.isArray(row) && row.length >= 2 && row[1] && typeof row[1] === 'object') return row[1] as Record<string, unknown>;
  return row as Record<string, unknown>;
}

export async function lookupAccount(query: string): Promise<AccountRef | null> {
  const q = query.trim();
  if (!q) return null;
  if (/^1\.2\.\d+$/.test(q)) {
    const rows = await chain.db<Array<{ id: string; name: string } | null>>('get_accounts', [q]);
    const a = rows?.[0];
    return a?.id ? { id: a.id, name: a.name } : null;
  }
  const a = await chain.db<{ id: string; name: string } | null>('get_account_by_name', q.toLowerCase());
  return a?.id ? { id: a.id, name: a.name } : null;
}

export async function resolveAccountInputs(text: string): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[\s,，]+/).map((x) => x.trim()).filter(Boolean)) {
    const acc = await lookupAccount(part);
    if (!acc) throw new Error(`找不到账户 ${part}`);
    if (seen.has(acc.id)) continue;
    seen.add(acc.id);
    out.push(acc.id);
  }
  return out;
}

export async function resolveAssetInputs(text: string): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[\s,，]+/).map((x) => x.trim()).filter(Boolean)) {
    const asset = await lookupAsset(part);
    if (!asset) throw new Error(`找不到资产 ${part}`);
    if (seen.has(asset.id)) continue;
    seen.add(asset.id);
    out.push(asset.id);
  }
  return out;
}

export async function lookupAsset(query: string): Promise<(AssetRef & { raw: Record<string, unknown> }) | null> {
  const q = query.trim();
  if (!q) return null;
  if (/^1\.3\.\d+$/.test(q)) {
    const rows = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [q]);
    const a = rows?.[0];
    return a?.id ? { id: String(a.id), symbol: assetLabel(a.symbol, String(a.id)), precision: Number(a.precision), raw: a } : null;
  }
  const rows = await chain.db<Array<Record<string, unknown> | null>>('lookup_asset_symbols', [q.toUpperCase()]);
  const a = rows?.[0];
  return a?.id ? { id: String(a.id), symbol: assetLabel(a.symbol, String(a.id)), precision: Number(a.precision), raw: a } : null;
}

export async function assetsById(ids: string[]): Promise<Record<string, AssetRef>> {
  const uniq = [...new Set(ids.filter((id) => /^1\.3\.\d+$/.test(id)))];
  const out: Record<string, AssetRef> = {};
  if (!uniq.length) return out;
  const objs = await chain.db<Array<Record<string, unknown> | null>>('get_assets', uniq);
  for (const o of objs || []) if (o?.id) out[String(o.id)] = { id: String(o.id), symbol: assetLabel(o.symbol, String(o.id)), precision: Number(o.precision) };
  return out;
}

export async function accountsById(ids: string[]): Promise<Record<string, AccountRef>> {
  const uniq = [...new Set(ids.filter((id) => /^1\.2\.\d+$/.test(id)))];
  const out: Record<string, AccountRef> = {};
  if (!uniq.length) return out;
  const rows = await chain.db<Array<{ id?: string; name?: string } | null>>('get_accounts', uniq);
  for (const a of rows || []) if (a?.id && a.name) out[a.id] = { id: a.id, name: a.name };
  return out;
}

function asAsset(a: Record<string, unknown>): AssetRef {
  const id = String(a.id);
  return { id, symbol: assetLabel(a.symbol, id), precision: Number(a.precision) };
}

export async function searchAssets(query: string): Promise<AssetRef[]> {
  const q = query.trim();
  if (!q) {
    const popular = ['BTS', 'CNY', 'USD', 'BTC', 'ETH', 'GOLD', 'SILVER', 'EUR'];
    const rows = await chain.db<Array<Record<string, unknown> | null>>('lookup_asset_symbols', popular);
    return (rows || []).filter((a) => a?.id).map((a) => asAsset(a!));
  }
  if (/^1\.3\.\d+$/.test(q)) {
    const rows = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [q]);
    return (rows || []).filter((a) => a?.id).map((a) => asAsset(a!));
  }
  const rows = await chain.db<Array<Record<string, unknown>>>('list_assets', q.toUpperCase(), 20);
  const upper = q.toUpperCase();
  return (rows || []).filter((a) => a?.id && String(a.symbol).startsWith(upper)).map(asAsset);
}

export async function listIssuedAssets(accountId: string): Promise<Array<AssetRef & { issuer: string; bitasset: boolean }>> {
  const out: Array<AssetRef & { issuer: string; bitasset: boolean }> = [];
  const seen = new Set<string>();
  let start = '1.3.0';
  for (let page = 0; page < 20; page++) {
    const batch = await chain.db<Array<Record<string, unknown> | null>>('get_assets_by_issuer', accountId, start, 100);
    if (!Array.isArray(batch) || batch.length === 0) break;
    let added = 0;
    for (const asset of batch) {
      if (!asset?.id) continue;
      const id = String(asset.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ ...asAsset(asset), issuer: String(asset.issuer ?? accountId), bitasset: !!asset.bitasset_data_id });
      added++;
    }
    if (added === 0 || batch.length < 100) break;
    const last = String(batch[batch.length - 1]?.id ?? '');
    if (!/^1\.3\.\d+$/.test(last)) break;
    start = `1.3.${BigInt(last.split('.')[2]!) + 1n}`;
  }
  return out;
}

export async function assetManageTarget(assetId: string, accountId?: string): Promise<{ section: 'stablecoin' | 'pools' | 'assets' | 'overview'; asset?: string; pool?: string }> {
  const [asset] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [assetId]);
  if (asset?.bitasset_data_id) return { section: 'stablecoin', asset: assetId };
  try {
    const pools = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools_by_share_asset', [assetId], false);
    const pool = (pools || []).find((p) => p?.id);
    if (pool?.id) return { section: 'pools', pool: String(pool.id) };
  } catch { /* not a share asset */ }
  if (accountId && String(asset?.issuer ?? '') === accountId) return { section: 'assets', asset: assetId };
  return { section: 'overview' };
}

export async function loadFull(accountId: string): Promise<Record<string, unknown>> {
  const rows = await chain.db<unknown[]>('get_full_accounts', [accountId], false);
  return unwrapFull(rows?.[0]);
}

export async function loadOverview(account: AccountRef): Promise<OverviewData> {
  const full = await loadFull(account.id);
  const balsRaw = ((full.balances as Array<{ asset_type?: string; balance?: string }>) ?? []).map((b) => ({
    asset_id: String(b.asset_type ?? ''), amount: String(b.balance ?? 0),
  })).filter((b) => b.asset_id && b.amount !== '0');
  const callsRaw = (full.call_orders as Array<Record<string, unknown>>) ?? [];
  const ordersRaw = (full.limit_orders as Array<Record<string, unknown>>) ?? [];
  const ids = new Set<string>(['1.3.0', ...balsRaw.map((b) => b.asset_id)]);
  for (const c of callsRaw) {
    const price = c.call_price as { base?: { asset_id?: string }; quote?: { asset_id?: string } } | undefined;
    if (price?.quote?.asset_id) ids.add(String(price.quote.asset_id));
    if (price?.base?.asset_id) ids.add(String(price.base.asset_id));
  }
  for (const o of ordersRaw) {
    const p = o.sell_price as { base?: { asset_id?: string }; quote?: { asset_id?: string } } | undefined;
    if (p?.base?.asset_id) ids.add(String(p.base.asset_id));
    if (p?.quote?.asset_id) ids.add(String(p.quote.asset_id));
  }
  const assets = await assetsById([...ids]);
  const balances: BalanceRow[] = balsRaw.filter((b) => assets[b.asset_id]).map((b) => ({ ...assets[b.asset_id]!, amount: b.amount }));

  const debtIds = [...new Set(callsRaw.map((c) => String((c.call_price as { quote?: { asset_id?: string } } | undefined)?.quote?.asset_id ?? '')).filter((id) => /^1\.3\.\d+$/.test(id)))];
  const debtAssets = debtIds.length ? await chain.db<Array<Record<string, unknown> | null>>('get_assets', debtIds) : [];
  const baIds = (debtAssets || []).map((a) => a?.bitasset_data_id).filter(Boolean).map(String);
  const baObjs = baIds.length ? await chain.db<Array<Record<string, unknown> | null>>('get_objects', baIds) : [];
  const baByDebt = new Map<string, Record<string, unknown>>();
  (debtAssets || []).forEach((a, i) => { if (a?.id && baObjs[i]) baByDebt.set(String(a.id), baObjs[i]!); });

  const calls: CallRow[] = [];
  for (const call of callsRaw) {
    const price = call.call_price as { base?: { asset_id?: string }; quote?: { asset_id?: string } } | undefined;
    const debtId = String(price?.quote?.asset_id ?? '');
    const backId = String(price?.base?.asset_id ?? '1.3.0');
    const debt = assets[debtId];
    const backing = assets[backId];
    const ba = baByDebt.get(debtId);
    if (!debt || !backing || !ba) continue;
    const feed = (ba.current_feed as { settlement_price?: PriceLike; maintenance_collateral_ratio?: number } | undefined);
    const col = asBig(String(call.collateral ?? 0));
    const debtAmt = asBig(String(call.debt ?? 0));
    const cr = feed?.settlement_price ? collateralRatioX1000(col, debtAmt, feed.settlement_price, debt.id) : null;
    calls.push({
      debt, backing, collateral: col.toString(), debtAmount: debtAmt.toString(),
      crText: formatRatioPct(cr), mcr: Number(feed?.maintenance_collateral_ratio ?? 1750),
      target: call.target_collateral_ratio != null ? Number(call.target_collateral_ratio) : undefined,
    });
  }

  const shareIds = balances.map((b) => b.id);
  let pools: PoolShareRow[] = [];
  if (shareIds.length) {
    try {
      const raw = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools_by_share_asset', shareIds, false);
      const poolAssets = await assetsById((raw || []).flatMap((p) => p ? [String(p.asset_a), String(p.asset_b), String(p.share_asset)] : []));
      pools = (raw || []).filter(Boolean).map((p) => {
        const shareId = String(p!.share_asset);
        const bal = balances.find((b) => b.id === shareId);
        return {
          poolId: String(p!.id),
          share: poolAssets[shareId] ?? { id: shareId, symbol: shareId, precision: 8 },
          shares: bal?.amount ?? '0',
          assetA: poolAssets[String(p!.asset_a)] ?? { id: String(p!.asset_a), symbol: String(p!.asset_a), precision: 5 },
          assetB: poolAssets[String(p!.asset_b)] ?? { id: String(p!.asset_b), symbol: String(p!.asset_b), precision: 5 },
        };
      });
    } catch { pools = []; }
  }

  const orders: OrderRow[] = ordersRaw.map((o) => {
    const p = o.sell_price as { base?: { asset_id?: string; amount?: string }; quote?: { asset_id?: string } } | undefined;
    const sellId = String(p?.base?.asset_id ?? '');
    const recvId = String(p?.quote?.asset_id ?? '');
    return {
      id: String(o.id ?? ''),
      sell: String(o.for_sale ?? p?.base?.amount ?? 0),
      sellPrecision: assets[sellId]?.precision ?? 5,
      sellSymbol: assets[sellId]?.symbol ?? sellId,
      receiveSymbol: assets[recvId]?.symbol ?? recvId,
    };
  });

  const creditAssetIds = [
    ...(((full.credit_offers as Array<Record<string, unknown>>) ?? []).map((o) => String(o.asset_type ?? ''))),
    ...(((full.credit_deals as Array<Record<string, unknown>>) ?? []).flatMap((d) => [String(d.debt_asset ?? ''), String(d.collateral_asset ?? '')])),
  ];
  const creditAssets = await assetsById(creditAssetIds);
  const credit: CreditRow[] = [];
  for (const offer of (full.credit_offers as Array<Record<string, unknown>>) ?? []) {
    const assetId = String(offer.asset_type ?? '');
    const meta = creditAssets[assetId] ?? assets[assetId];
    const symbol = meta?.symbol ?? assetId;
    const precision = meta?.precision ?? 5;
    const amount = String(offer.current_balance ?? offer.total_balance ?? 0);
    const fee = Number(offer.fee_rate ?? 0);
    const days = Math.round(Number(offer.max_duration_seconds ?? 0) / 86400);
    credit.push({
      id: String(offer.id ?? ''),
      kind: 'offer',
      text: String(offer.id ?? ''),
      symbol,
      amount,
      precision,
      detail: `${symbol} · ${offer.enabled ? '启用' : '关闭'} · 费率 ${(fee / 10000).toString()}% · 最长 ${days} 天`,
    });
  }
  for (const deal of (full.credit_deals as Array<Record<string, unknown>>) ?? []) {
    const debtId = String(deal.debt_asset ?? '');
    const colId = String(deal.collateral_asset ?? '');
    const debt = creditAssets[debtId] ?? assets[debtId];
    const col = creditAssets[colId] ?? assets[colId];
    const symbol = debt?.symbol ?? debtId;
    const precision = debt?.precision ?? 5;
    credit.push({
      id: String(deal.id ?? ''),
      kind: 'deal',
      text: String(deal.id ?? ''),
      symbol,
      amount: String(deal.debt_amount ?? 0),
      precision,
      detail: `${symbol} · 抵押 ${col?.symbol ?? colId} · 最晚还 ${String(deal.latest_repay_time ?? '')}`,
    });
  }

  return { account, balances, calls, pools, orders, credit };
}

export async function lookupDefaultSmartcoins(): Promise<AssetRef[]> {
  const symbols = ['USD', 'EUR', 'CNY'];
  const r = await chain.db<Array<Record<string, unknown> | null>>('lookup_asset_symbols', symbols);
  return (r || []).filter((a) => a?.bitasset_data_id).map((a) => ({ id: String(a!.id), symbol: assetLabel(a!.symbol, String(a!.id)), precision: Number(a!.precision) }));
}

export async function searchBitassets(query: string): Promise<AssetRef[]> {
  const q = query.trim().toUpperCase();
  if (!q) {
    const popular = ['CNY', 'USD', 'EUR', 'GOLD', 'SILVER', 'BTC', 'RUBLE', 'JPY', 'GBP', 'CAD'];
    const r = await chain.db<Array<Record<string, unknown> | null>>('lookup_asset_symbols', popular);
    return (r || []).filter((a) => a?.bitasset_data_id).map((a) => ({ id: String(a!.id), symbol: assetLabel(a!.symbol, String(a!.id)), precision: Number(a!.precision) }));
  }
  if (/^1\.3\.\d+$/.test(q)) {
    const r = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [q]);
    return (r || []).filter((a) => a?.bitasset_data_id).map((a) => ({ id: String(a!.id), symbol: assetLabel(a!.symbol, String(a!.id)), precision: Number(a!.precision) }));
  }
  const r = await chain.db<Array<Record<string, unknown>>>('list_assets', q, 20);
  return (r || []).filter((a) => a?.bitasset_data_id && String(a.symbol).startsWith(q)).map((a) => ({ id: String(a.id), symbol: assetLabel(a.symbol, String(a.id)), precision: Number(a.precision) }));
}

export interface SmartMarket {
  asset: AssetRef;
  backing: AssetRef;
  feed: PriceLike | null;
  mcr: number;
  icr: number;
  globallySettled: boolean;
  flags: number;
  feedNull: boolean;
  predictionMarket: boolean;
  individuallySettled: boolean;
  offsetPercent: number;
  maxVolumePercent: number;
  delaySec: number;
}

export async function loadSmartMarket(assetId: string): Promise<SmartMarket> {
  const [asset] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [assetId]);
  if (!asset?.bitasset_data_id) throw new Error('该资产不是智能币');
  const [ba] = await chain.db<Array<Record<string, unknown> | null>>('get_objects', [asset.bitasset_data_id]);
  if (!ba) throw new Error('找不到智能币数据');
  const backingId = String((ba.options as { short_backing_asset?: string } | undefined)?.short_backing_asset ?? '1.3.0');
  const assets = await assetsById([String(asset.id), backingId]);
  const feedRaw = (ba.current_feed as { settlement_price?: PriceLike; maintenance_collateral_ratio?: number } | undefined)?.settlement_price;
  const feed = feedRaw && asBig(feedRaw.base.amount) > 0n && asBig(feedRaw.quote.amount) > 0n ? feedRaw : null;
  const mcr = Number((ba.current_feed as { maintenance_collateral_ratio?: number } | undefined)?.maintenance_collateral_ratio ?? 1750);
  return {
    asset: assets[String(asset.id)] ?? { id: String(asset.id), symbol: String(asset.symbol), precision: Number(asset.precision) },
    backing: assets[backingId] ?? { id: backingId, symbol: backingId, precision: 5 },
    feed,
    mcr,
    icr: readInitialCollateralRatio(ba, mcr),
    globallySettled: isGloballySettled(ba as { settlement_price?: PriceLike | null; settlement_fund?: string | number }),
    flags: Number((asset.options as { flags?: number } | undefined)?.flags ?? 0),
    feedNull: !feed,
    predictionMarket: !!ba.is_prediction_market,
    individuallySettled: asBig(String(ba.individual_settlement_debt ?? 0)) > 0n,
    offsetPercent: Number((ba.options as { force_settlement_offset_percent?: number } | undefined)?.force_settlement_offset_percent ?? 0),
    maxVolumePercent: Number((ba.options as { maximum_force_settlement_volume?: number } | undefined)?.maximum_force_settlement_volume ?? 0),
    delaySec: Number((ba.options as { force_settlement_delay_sec?: number } | undefined)?.force_settlement_delay_sec ?? 0),
  };
}

export function settleBlocked(market: SmartMarket) {
  return settleBlockReason({
    isBitasset: true,
    flags: market.flags,
    globallySettled: market.globallySettled,
    individuallySettled: market.individuallySettled,
    predictionMarket: market.predictionMarket,
    feedNull: market.feedNull,
    offsetPercent: market.offsetPercent,
    maxVolumePercent: market.maxVolumePercent,
  });
}

export async function loadPool(poolId: string, accountId: string) {
  const [raw] = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools', [poolId], false, false);
  if (!raw) throw new Error('流动池不存在');
  const pool: PoolObject = {
    id: String(raw.id), asset_a: String(raw.asset_a), asset_b: String(raw.asset_b),
    balance_a: String(raw.balance_a), balance_b: String(raw.balance_b),
    share_asset: String(raw.share_asset), taker_fee_percent: Number(raw.taker_fee_percent),
    withdrawal_fee_percent: Number(raw.withdrawal_fee_percent), virtual_value: String(raw.virtual_value ?? 0),
  };
  const assets = await assetsById([pool.asset_a, pool.asset_b, pool.share_asset]);
  const [shareObj] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [pool.share_asset]);
  const dynId = shareObj?.dynamic_asset_data_id ? String(shareObj.dynamic_asset_data_id) : '';
  const [dyn] = dynId ? await chain.db<Array<Record<string, unknown> | null>>('get_objects', [dynId]) : [null];
  const full = accountId ? await loadFull(accountId) : {};
  const bals = ((full.balances as Array<{ asset_type?: string; balance?: string }>) ?? []);
  const amt = (id: string) => String(bals.find((b) => b.asset_type === id)?.balance ?? 0);
  return {
    pool,
    assetA: assets[pool.asset_a] ?? { id: pool.asset_a, symbol: pool.asset_a, precision: 5 },
    assetB: assets[pool.asset_b] ?? { id: pool.asset_b, symbol: pool.asset_b, precision: 5 },
    share: assets[pool.share_asset] ?? { id: pool.share_asset, symbol: String(shareObj?.symbol ?? pool.share_asset), precision: Number(shareObj?.precision ?? 8) },
    shareSupply: String(dyn?.current_supply ?? 0),
    maxSupply: String((shareObj?.options as { max_supply?: string } | undefined)?.max_supply ?? 0),
    userShares: amt(pool.share_asset),
    balanceA: amt(pool.asset_a),
    balanceB: amt(pool.asset_b),
    owner: String(shareObj?.issuer ?? ''),
  };
}

async function pageObjects(method: string, startId: string): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  let start: string | null = null;
  for (let page = 0; page < 40; page++) {
    let batch: Array<Record<string, unknown>> = [];
    const attempts: unknown[][] = start
      ? [[100, start], [start, 100], [100]]
      : [[100], [startId, 100], [null, 100]];
    for (const params of attempts) {
      try {
        const raw = await chain.db<unknown>(method, ...params);
        if (Array.isArray(raw)) { batch = raw as Array<Record<string, unknown>>; break; }
      } catch { /* try the next argument shape */ }
    }
    if (!batch.length) break;
    let added = 0;
    for (const row of batch) {
      if (!row?.id) continue;
      const id = String(row.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(row);
      added++;
    }
    if (added === 0 || batch.length < 100) break;
    const last = String(batch[batch.length - 1]?.id ?? '');
    if (!last || last === start) break;
    start = last;
  }
  return out;
}

export async function listCreditOfferObjects(): Promise<Array<Record<string, unknown>>> {
  return pageObjects('list_credit_offers', '1.21.0');
}

export async function loadMarketCreditOffers(assetId?: string): Promise<{ offers: CreditOfferView[]; note: { unsupported: boolean; error?: string } }> {
  if (assetId) return loadCreditOffers(manageChain, { assetId });
  const listed = await listCreditOfferObjects().catch(() => [] as Array<Record<string, unknown>>);
  const assetIds = [...new Set(listed.map((o) => String(o.asset_type ?? '')).filter((id) => /^1\.3\.\d+$/.test(id)))];
  const fallback = assetIds.length ? assetIds : ['1.3.0'];
  if (!assetIds.length) {
    const popular = ['BTS', 'CNY', 'USD', 'BTC', 'ETH', 'GOLD', 'EUR'];
    const rows = await chain.db<Array<Record<string, unknown> | null>>('lookup_asset_symbols', popular).catch(() => []);
    for (const a of rows || []) if (a?.id) fallback.push(String(a.id));
  }
  const uniq = [...new Set(fallback)];
  const chunks = await Promise.all(uniq.map((id) => loadCreditOffers(manageChain, { assetId: id })));
  const seen = new Set<string>();
  const offers: CreditOfferView[] = [];
  let note = { unsupported: false as boolean, error: undefined as string | undefined };
  for (const chunk of chunks) {
    if (chunk.note.unsupported) note = { unsupported: true, error: chunk.note.error };
    else if (chunk.note.error && !note.error) note = { unsupported: false, error: chunk.note.error };
    for (const offer of chunk.offers) {
      if (seen.has(offer.id)) continue;
      seen.add(offer.id);
      offers.push(offer);
    }
  }
  return { offers, note };
}

export async function loadCommitteeMember(accountId: string): Promise<{ id: string; url: string; totalVotes: string; voteId: string } | null> {
  try {
    const obj = await chain.db<Record<string, unknown> | null>('get_committee_member_by_account', accountId);
    if (!obj?.id) return null;
    return { id: String(obj.id), url: String(obj.url ?? ''), totalVotes: String(obj.total_votes ?? 0), voteId: String(obj.vote_id ?? '') };
  } catch {
    return null;
  }
}

export async function listSametFunds(): Promise<Array<{ id: string; owner: string; assetId: string; balance: string; feeRate: number; symbol?: string; precision?: number }>> {
  const list = await pageObjects('list_samet_funds', '1.20.0');
  const funds = list.filter((f) => f?.id).map((f) => ({
    id: String(f.id),
    owner: String(f.owner_account ?? ''),
    assetId: String(f.asset_type ?? ''),
    balance: String(f.balance ?? 0),
    feeRate: Number(f.fee_rate ?? 0),
  }));
  const assets = await assetsById(funds.map((f) => f.assetId));
  return funds.map((f) => ({ ...f, symbol: assets[f.assetId]?.symbol, precision: assets[f.assetId]?.precision }));
}

export async function nextIds(): Promise<{ nextAssetId: string | null; nextPoolId: string | null }> {
  try {
    const dgp = await chain.db<Record<string, unknown>>('get_dynamic_global_properties');
    const nextAsset = dgp?.next_available_asset_id ? String(dgp.next_available_asset_id) : null;
    let nextPool: string | null = null;
    try {
      const pools = await chain.db<Array<Record<string, unknown>>>('list_liquidity_pools', 1);
      const last = pools?.[pools.length - 1];
      if (last?.id) {
        const n = Number(String(last.id).split('.')[2] ?? 0) + 1;
        nextPool = `1.19.${n}`;
      }
    } catch { /* optional */ }
    return { nextAssetId: nextAsset, nextPoolId: nextPool };
  } catch {
    return { nextAssetId: null, nextPoolId: null };
  }
}

export interface PoolChoice {
  id: string;
  assetA: AssetRef;
  assetB: AssetRef;
  share: AssetRef;
  owner: string;
  ownerName?: string;
  balanceA?: string;
  balanceB?: string;
  takerFeePercent?: number;
  withdrawalFeePercent?: number;
  stats24h?: {
    exchangeA2bAmountA: string;
    exchangeA2bAmountB: string;
    exchangeB2aAmountA: string;
    exchangeB2aAmountB: string;
  } | null;
}

async function pageLiquidityPools(): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  let start: string | null = null;
  for (let page = 0; page < 40; page++) {
    let batch: Array<Record<string, unknown>> = [];
    const attempts: unknown[][] = start
      ? [[100, start, true], [100, start], [start, 100]]
      : [[100, null, true], [100, '1.19.0', true], [100], [null, 100]];
    for (const params of attempts) {
      try {
        const raw = await chain.db<unknown>('list_liquidity_pools', ...params);
        if (Array.isArray(raw)) { batch = raw as Array<Record<string, unknown>>; break; }
      } catch { /* try the next argument shape */ }
    }
    if (!batch.length) break;
    let added = 0;
    for (const row of batch) {
      if (!row?.id) continue;
      const id = String(row.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(row);
      added++;
    }
    if (added === 0 || batch.length < 100) break;
    const last = String(batch[batch.length - 1]?.id ?? '');
    if (!last || last === start) break;
    start = last;
  }
  return out;
}

function statsFromPool(row: Record<string, unknown>): PoolChoice['stats24h'] {
  const st = row.statistics;
  if (!st || typeof st !== 'object') return null;
  const s = st as Record<string, unknown>;
  if (
    s._24h_exchange_a2b_amount_a == null
    && s._24h_exchange_a2b_amount_b == null
    && s._24h_exchange_b2a_amount_a == null
    && s._24h_exchange_b2a_amount_b == null
  ) return null;
  return {
    exchangeA2bAmountA: String(s._24h_exchange_a2b_amount_a ?? 0),
    exchangeA2bAmountB: String(s._24h_exchange_a2b_amount_b ?? 0),
    exchangeB2aAmountA: String(s._24h_exchange_b2a_amount_a ?? 0),
    exchangeB2aAmountB: String(s._24h_exchange_b2a_amount_b ?? 0),
  };
}

export async function listPools(): Promise<PoolChoice[]> {
  const raw = await pageLiquidityPools();
  const shareIds = [...new Set(raw.map((p) => String(p.share_asset ?? '')).filter((id) => /^1\.3\.\d+$/.test(id)))];
  const ids = raw.flatMap((p) => [String(p.asset_a ?? ''), String(p.asset_b ?? ''), String(p.share_asset ?? '')]);
  const assets = await assetsById(ids);
  const shareObjs = shareIds.length ? await chain.db<Array<Record<string, unknown> | null>>('get_assets', shareIds) : [];
  const ownerByShare = new Map<string, string>();
  for (const a of shareObjs || []) if (a?.id) ownerByShare.set(String(a.id), String(a.issuer ?? ''));
  const owners = await accountsById([...ownerByShare.values()]);
  return raw.filter((p) => p?.id).map((p) => {
    const shareId = String(p.share_asset ?? '');
    const owner = ownerByShare.get(shareId) ?? '';
    return {
      id: String(p.id),
      assetA: assets[String(p.asset_a)] ?? { id: String(p.asset_a), symbol: String(p.asset_a), precision: 5 },
      assetB: assets[String(p.asset_b)] ?? { id: String(p.asset_b), symbol: String(p.asset_b), precision: 5 },
      share: assets[shareId] ?? { id: shareId, symbol: shareId, precision: 8 },
      owner,
      ownerName: owners[owner]?.name,
      balanceA: String(p.balance_a ?? 0),
      balanceB: String(p.balance_b ?? 0),
      takerFeePercent: Number(p.taker_fee_percent ?? 0),
      withdrawalFeePercent: Number(p.withdrawal_fee_percent ?? 0),
      stats24h: statsFromPool(p),
    };
  });
}

export async function loadAccountObject(accountId: string) {
  const [acc] = await chain.db<Array<Record<string, unknown> | null>>('get_accounts', [accountId]);
  if (!acc) throw new Error('找不到账户');
  return acc;
}
