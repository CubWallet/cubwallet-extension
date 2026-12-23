/** Filter native V2 liquidity pools by asset A and/or asset B. Pair order does not matter. */
export interface PoolPairRef {
  assetA: { id: string };
  assetB: { id: string };
}

export function poolHasAsset(pool: PoolPairRef, assetId: string): boolean {
  return pool.assetA.id === assetId || pool.assetB.id === assetId;
}

export function poolMatchesPair(pool: PoolPairRef, assetA: string, assetB: string): boolean {
  const ids = new Set([pool.assetA.id, pool.assetB.id]);
  return ids.has(assetA) && ids.has(assetB) && assetA !== assetB;
}

/** Only A: pools that contain A. A and B: pools of that pair, either order. */
export function filterPoolsByAssets<T extends PoolPairRef>(pools: T[], assetA?: string | null, assetB?: string | null): T[] {
  const a = assetA && /^1\.3\.\d+$/.test(assetA) ? assetA : '';
  const b = assetB && /^1\.3\.\d+$/.test(assetB) ? assetB : '';
  if (a && b) return pools.filter((p) => poolMatchesPair(p, a, b));
  if (a) return pools.filter((p) => poolHasAsset(p, a));
  if (b) return pools.filter((p) => poolHasAsset(p, b));
  return pools;
}
