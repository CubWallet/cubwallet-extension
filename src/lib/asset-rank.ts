/**
 * Asset liquidity from liquidity pools, valued in BTS. Shared by scripts/rank-assets.ts and the
 * service worker (search ranking). Pure: callers supply pools and asset precisions.
 */
export interface PoolLite { id: string; asset_a: string; asset_b: string; balance_a: string | number; balance_b: string | number; share_asset: string; statistics?: Record<string, unknown> }
export interface AssetLiquidity { price_bts: number | null; tvl_bts: number; volume_24h_bts: number; pools: number }

export function poolLiquidity(pools: PoolLite[], precision: (id: string) => number | undefined): Map<string, AssetLiquidity> {
  const units = (id: string, raw: number | string) => Number(raw) / 10 ** (precision(id) ?? 0);
  const shares = new Set(pools.map((p) => p.share_asset));
  const price = new Map<string, number>([['1.3.0', 1]]);
  const depth = new Map<string, number>();
  for (const p of pools) {
    const side = p.asset_a === '1.3.0' ? 'a' : p.asset_b === '1.3.0' ? 'b' : null;
    if (!side) continue;
    const other = side === 'a' ? p.asset_b : p.asset_a;
    const bts = units('1.3.0', side === 'a' ? p.balance_a : p.balance_b);
    const amt = units(other, side === 'a' ? p.balance_b : p.balance_a);
    if (bts <= 0 || amt <= 0) continue;
    if (bts > (depth.get(other) ?? 0)) { depth.set(other, bts); price.set(other, bts / amt); }
  }
  const hop = new Map<string, { d: number; v: number }>();
  for (const p of pools) {
    const pairs: [string, string, string | number, string | number][] = [[p.asset_a, p.asset_b, p.balance_a, p.balance_b], [p.asset_b, p.asset_a, p.balance_b, p.balance_a]];
    for (const [x, y, bx, by] of pairs) {
      if (price.has(x) || !price.has(y)) continue;
      const vy = units(y, by) * price.get(y)!, ax = units(x, bx);
      if (vy <= 0 || ax <= 0) continue;
      if (vy > (hop.get(x)?.d ?? 0)) hop.set(x, { d: vy, v: vy / ax });
    }
  }
  for (const [k, { v }] of hop) price.set(k, v);
  const out = new Map<string, AssetLiquidity>();
  const get = (id: string) => {
    let s = out.get(id);
    if (!s) { s = { price_bts: price.get(id) ?? null, tvl_bts: 0, volume_24h_bts: 0, pools: 0 }; out.set(id, s); }
    return s;
  };
  const val = (id: string, raw: number | string) => units(id, raw) * (price.get(id) ?? 0);
  for (const p of pools) {
    if (shares.has(p.asset_a) || shares.has(p.asset_b)) continue;
    const A = get(p.asset_a), B = get(p.asset_b);
    A.tvl_bts += val(p.asset_a, p.balance_a); B.tvl_bts += val(p.asset_b, p.balance_b);
    A.pools++; B.pools++;
    const st = (p.statistics ?? {}) as Record<string, string | number | undefined>;
    A.volume_24h_bts += val(p.asset_a, Number(st._24h_exchange_a2b_amount_a ?? 0) + Number(st._24h_exchange_b2a_amount_a ?? 0));
    B.volume_24h_bts += val(p.asset_b, Number(st._24h_exchange_a2b_amount_b ?? 0) + Number(st._24h_exchange_b2a_amount_b ?? 0));
  }
  return out;
}
