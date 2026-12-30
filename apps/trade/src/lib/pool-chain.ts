/** Read native pool state for the trade site. Object ids stay in memory and are not rendered. */
import { chain } from './chain';
import type { PoolObject } from '../../../../src/lib/swap';
import type { PoolAssetView, PoolView } from './pool-display';

interface AssetObj {
  id: string;
  symbol: string;
  precision: number;
  dynamic_asset_data_id?: string;
  issuer?: string;
  options?: { max_supply?: string | number };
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

function asPool(raw: Record<string, unknown> | PoolObject): PoolObject {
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

export async function hydratePools(pools: PoolObject[], known: Map<string, PoolAssetView> = new Map()): Promise<PoolView[]> {
  if (!pools.length) return [];
  const ids = pools.flatMap((p) => [p.asset_a, p.asset_b, p.share_asset]);
  const assets = await assetsById(ids);
  const shares = await suppliesOf(pools.map((p) => p.share_asset), assets);
  return pools.map((pool) => {
    const share = shares.get(pool.share_asset);
    return {
      pool,
      assetA: assetView(pool.asset_a, assets, known.get(pool.asset_a)),
      assetB: assetView(pool.asset_b, assets, known.get(pool.asset_b)),
      sharePrecision: share?.precision ?? 8,
      shareSupply: share?.supply ?? 0n,
      maxSupply: share?.max ?? 0n,
    };
  });
}

export async function loadHeldPoolViews(shareBalances: { asset_id: string; amount: bigint }[]): Promise<Array<PoolView & { shares: bigint }>> {
  const held = shareBalances.filter((b) => b.amount > 0n);
  if (!held.length) return [];
  const raw = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools_by_share_asset', held.map((b) => b.asset_id), false).catch(() => [] as Array<Record<string, unknown> | null>);
  const pools = (raw || []).filter((p): p is Record<string, unknown> => !!p?.id).map(asPool);
  const views = await hydratePools(pools);
  const amountOf = new Map(held.map((b) => [b.asset_id, b.amount]));
  return views.map((v) => ({ ...v, shares: amountOf.get(v.pool.share_asset) ?? 0n })).filter((v) => v.shares > 0n);
}

export async function refreshPool(poolId: string): Promise<PoolView | null> {
  const [raw] = await chain.db<Array<Record<string, unknown> | null>>('get_liquidity_pools', [poolId], false, false);
  if (!raw) return null;
  const [view] = await hydratePools([asPool(raw)]);
  return view ?? null;
}
