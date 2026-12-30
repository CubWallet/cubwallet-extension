/** Read native pool state for the trade site. Object ids and share symbols stay in memory and are not rendered. */
import { chain } from './chain';
import { verifyPool, type PoolVerifyAsset } from '../../../../src/lib/pool-verify';
import type { PoolObject } from '../../../../src/lib/swap';
import type { PoolAssetView, PoolView } from './pool-display';
import { mergePoolObjects } from './pool-exist';

interface AssetObj extends PoolVerifyAsset {
  precision: number;
  dynamic_asset_data_id?: string;
  options?: PoolVerifyAsset['options'] & { max_supply?: string | number };
}

async function assetsById(ids: string[]): Promise<Map<string, AssetObj>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, AssetObj>();
  for (let i = 0; i < uniq.length; i += 100) {
    const chunk = uniq.slice(i, i + 100);
    const rows = await chain.db<(AssetObj | null)[]>('get_assets', chunk, false).catch(() => chain.db<(AssetObj | null)[]>('get_assets', chunk));
    for (const a of rows) if (a?.id) out.set(a.id, a);
  }
  return out;
}

export function asPool(raw: Record<string, unknown> | PoolObject): PoolObject {
  const statistics = raw && typeof raw === 'object' && 'statistics' in raw && raw.statistics && typeof raw.statistics === 'object'
    ? raw.statistics as Record<string, unknown>
    : undefined;
  return {
    id: String(raw.id),
    asset_a: String(raw.asset_a),
    asset_b: String(raw.asset_b),
    balance_a: String(raw.balance_a ?? 0),
    balance_b: String(raw.balance_b ?? 0),
    share_asset: String(raw.share_asset),
    taker_fee_percent: Number(raw.taker_fee_percent ?? 0),
    withdrawal_fee_percent: Number(raw.withdrawal_fee_percent ?? 0),
    virtual_value: String(raw.virtual_value ?? 0),
    ...(statistics ? { statistics } : {}),
  };
}

async function suppliesOf(shareIds: string[], assets: Map<string, AssetObj>): Promise<Map<string, { supply: bigint; max: bigint; precision: number }>> {
  const dynIds = shareIds.map((id) => assets.get(id)?.dynamic_asset_data_id).filter((x): x is string => !!x);
  const dyn = dynIds.length ? await chain.db<Array<{ id?: string; current_supply?: string | number } | null>>('get_objects', dynIds) : [];
  const byDyn = new Map<string, bigint>();
  dynIds.forEach((id, i) => { byDyn.set(id, BigInt(dyn[i]?.current_supply ?? 0)); });
  const out = new Map<string, { supply: bigint; max: bigint; precision: number }>();
  for (const id of shareIds) {
    const a = assets.get(id);
    out.set(id, {
      supply: a?.dynamic_asset_data_id ? (byDyn.get(a.dynamic_asset_data_id) ?? 0n) : 0n,
      max: BigInt(a?.options?.max_supply ?? 0),
      precision: a?.precision ?? 8,
    });
  }
  return out;
}

function assetView(id: string, assets: Map<string, AssetObj>, fallback?: PoolAssetView): PoolAssetView {
  const a = assets.get(id);
  if (a) return { id: a.id, symbol: a.symbol, precision: a.precision };
  if (fallback) return fallback;
  return { id, symbol: '—', precision: 5 };
}

function verifyAsset(id: string, assets: Map<string, AssetObj>, fallback?: PoolAssetView): PoolVerifyAsset | null {
  const a = assets.get(id);
  if (a) return a;
  if (fallback) return { id: fallback.id, symbol: fallback.symbol };
  return null;
}

function poolStamp(pool: PoolObject): string {
  return [
    pool.id, pool.asset_a, pool.asset_b, pool.share_asset,
    pool.balance_a, pool.balance_b, pool.taker_fee_percent, pool.withdrawal_fee_percent,
  ].join(':');
}

/** Fingerprint of a pool set. Detail and list reuse hydrated views when this matches. */
export function poolHydrateKey(pools: PoolObject[]): string {
  return pools.map(poolStamp).join('|');
}

const hydratedById = new Map<string, { stamp: string; view: PoolView }>();
const inflight = new Map<string, Promise<PoolView[]>>();

function rememberHydrated(views: PoolView[]): void {
  for (const view of views) hydratedById.set(view.pool.id, { stamp: poolStamp(view.pool), view });
}

/** Cached views for this exact pool set, or null when any pool is missing or stale. */
export function peekHydratedPools(pools: PoolObject[]): PoolView[] | null {
  if (!pools.length) return [];
  const out: PoolView[] = [];
  for (const pool of pools) {
    const hit = hydratedById.get(pool.id);
    if (!hit || hit.stamp !== poolStamp(pool)) return null;
    out.push(hit.view);
  }
  return out;
}

/** Any hydrated views still in memory, including a subset from the list or positions page. */
export function cachedPoolViews(): PoolView[] {
  return [...hydratedById.values()].map((row) => row.view);
}

export function invalidateHydratedPools(): void {
  hydratedById.clear();
  inflight.clear();
}

async function hydratePoolsUncached(pools: PoolObject[], known: Map<string, PoolAssetView>): Promise<PoolView[]> {
  const ids = pools.flatMap((p) => [p.asset_a, p.asset_b, p.share_asset]);
  const assets = await assetsById(ids);
  const shares = await suppliesOf(pools.map((p) => p.share_asset), assets);
  return pools.map((pool) => {
    const share = shares.get(pool.share_asset);
    const assetA = assetView(pool.asset_a, assets, known.get(pool.asset_a));
    const assetB = assetView(pool.asset_b, assets, known.get(pool.asset_b));
    return {
      pool,
      assetA,
      assetB,
      sharePrecision: share?.precision ?? 8,
      shareSupply: share?.supply ?? 0n,
      maxSupply: share?.max ?? 0n,
      verify: verifyPool({
        withdrawalFeePercent: pool.withdrawal_fee_percent,
        share: verifyAsset(pool.share_asset, assets),
        assetA: verifyAsset(pool.asset_a, assets, assetA),
        assetB: verifyAsset(pool.asset_b, assets, assetB),
      }),
    };
  });
}

export async function hydratePools(pools: PoolObject[], known: Map<string, PoolAssetView> = new Map()): Promise<PoolView[]> {
  if (!pools.length) return [];
  const cached = peekHydratedPools(pools);
  if (cached) return cached;
  const key = poolHydrateKey(pools);
  const pending = inflight.get(key);
  if (pending) return pending;
  const promise = hydratePoolsUncached(pools, known).then((views) => {
    rememberHydrated(views);
    return views;
  }).finally(() => {
    if (inflight.get(key) === promise) inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
}

/** Load pools by object id in batches. Callers pass `for_liquidity_pool` ids from share assets. */
export async function loadPoolsByObjectIds(ids: string[]): Promise<PoolView[]> {
  const uniq = [...new Set(ids.filter((id) => /^1\.19\.\d+$/.test(id)))];
  if (!uniq.length) return [];
  const raw: Array<Record<string, unknown> | null> = [];
  for (let i = 0; i < uniq.length; i += 100) {
    const chunk = uniq.slice(i, i + 100);
    const rows = await chain.db<Array<Record<string, unknown> | null>>('get_objects', chunk);
    raw.push(...(rows || []));
  }
  const pools = raw.filter((p): p is Record<string, unknown> => !!p?.id && String(p.id).startsWith('1.19.')).map(asPool);
  return hydratePools(pools);
}

export async function loadHeldPoolViews(shareBalances: { asset_id: string; amount: bigint }[]): Promise<Array<PoolView & { shares: bigint }>> {
  const held = shareBalances.filter((b) => b.amount > 0n);
  if (!held.length) return [];
  const raw = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools_by_share_asset', held.map((b) => b.asset_id), true).catch(() => [] as Array<Record<string, unknown> | null>);
  const pools = (raw || []).filter((p): p is Record<string, unknown> => !!p?.id).map(asPool);
  const views = await hydratePools(pools);
  const amountOf = new Map(held.map((b) => [b.asset_id, b.amount]));
  return views.map((v) => ({ ...v, shares: amountOf.get(v.pool.share_asset) ?? 0n })).filter((v) => v.shares > 0n);
}

export async function refreshPool(poolId: string): Promise<PoolView | null> {
  const [raw] = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools', [poolId], true);
  if (!raw) return null;
  const [view] = await hydratePools([asPool(raw)]);
  return view ?? null;
}

/** Pools for one pair, either asset order, including pools created by anyone. */
export async function loadPoolsForPair(assetA: string, assetB: string): Promise<PoolObject[]> {
  const load = async (a: string, b: string) => {
    const rows = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools_by_both_assets', a, b, 101, null, true).catch(() => [] as Array<Record<string, unknown> | null>);
    return (rows || []).filter((p): p is Record<string, unknown> => !!p?.id).map(asPool);
  };
  const [ab, ba] = await Promise.all([load(assetA, assetB), load(assetB, assetA)]);
  return mergePoolObjects([ab, ba]);
}
