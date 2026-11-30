/**
 * Rank BitShares assets by on-chain liquidity and trading activity.
 *
 *   npx vite-node scripts/rank-assets.ts                 # print the top candidates (all assets in pools)
 *   npx vite-node scripts/rank-assets.ts -- --write      # also rewrite rank / tvl_bts / volume_7d_bts in assets/whitelist.json
 *   options: --node https://api.bitshares.dev  --es https://es.bitshares.dev  --top 40
 *
 * Method (all values in BTS):
 *  - Every liquidity pool is read (list_liquidity_pools). Pool share assets are excluded from ranking.
 *  - BTS price of an asset = BTS side / asset side of its deepest BTS pool; assets without a BTS pool get
 *    a one-hop price through the deepest pool against an asset that has one.
 *  - tvl_bts = the asset's own balance across all pools × its BTS price (its pool liquidity).
 *  - volume_24h_bts = pool exchange volume from pool statistics (both directions) + order book
 *    24h volume against BTS (get_24_volume).
 *  - volume_7d_bts = sum of amounts sold and received in liquidity_pool_exchange ops over the last 7 days,
 *    from the Elasticsearch history (if --es is reachable; otherwise 0).
 *  - score = tvl_bts + volume_7d_bts (a week of trading counts like the same amount of standing liquidity).
 *    Rank 1 = highest score; BTS is always rank 1.
 */
import fs from 'node:fs';
import path from 'node:path';
import { poolLiquidity } from '../src/lib/asset-rank';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] ? args[i + 1]! : d; };
const NODE = opt('node', 'https://api.bitshares.dev');
const ES = opt('es', 'https://es.bitshares.dev');
const TOP = Number(opt('top', '40'));
const WRITE = args.includes('--write');
const FILE = path.resolve(import.meta.dirname ?? __dirname, '..', 'assets', 'whitelist.json');

async function call<T = any>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(NODE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: ['database', method, params] }) });
  const j: any = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error).slice(0, 200)}`);
  return j.result as T;
}

export interface AssetStat { id: string; symbol: string; precision: number; issuer: string; price_bts: number | null; tvl_bts: number; volume_24h_bts: number; volume_7d_bts: number; pools: number; score: number }

export async function rankAssets(): Promise<AssetStat[]> {
  const pools: any[] = [];
  let start: string | null = null;
  for (;;) {
    const page: any[] = await call('list_liquidity_pools', [101, start, true]);
    const fresh = start ? page.filter((p) => p.id !== start) : page;
    pools.push(...fresh);
    if (page.length < 101) break;
    start = page[page.length - 1].id;
  }
  const ids = [...new Set(pools.flatMap((p) => [p.asset_a, p.asset_b]))];
  const meta = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 100) for (const a of await call<any[]>('get_assets', [ids.slice(i, i + 100)])) if (a) meta.set(a.id, a);
  const liq = poolLiquidity(pools, (id) => meta.get(id)?.precision);
  const units = (id: string, raw: number | string) => Number(raw) / 10 ** (meta.get(id)?.precision ?? 0);
  const val = (id: string, raw: number | string) => units(id, raw) * (liq.get(id)?.price_bts ?? 0);
  const stat = new Map<string, AssetStat>();
  for (const [id, l] of liq) {
    const m = meta.get(id);
    stat.set(id, { id, symbol: m?.symbol ?? id, precision: m?.precision ?? 0, issuer: m?.issuer ?? '', price_bts: l.price_bts, tvl_bts: l.tvl_bts, volume_24h_bts: l.volume_24h_bts, volume_7d_bts: 0, pools: l.pools, score: 0 });
  }
  // order book 24h volume vs BTS for the top assets
  const top = [...stat.values()].sort((a, b) => b.tvl_bts - a.tvl_bts).slice(0, 80);
  for (const s of top) {
    if (s.id === '1.3.0') continue;
    try { const v = await call<any>('get_24_volume', ['1.3.0', s.id]); s.volume_24h_bts += Number(v.base_volume) || 0; } catch { /* market may not exist */ }
  }
  // 7d pool volume from ES
  try {
    const body = { size: 0, query: { bool: { filter: [{ term: { operation_type: 63 } }, { range: { 'block_data.block_time': { gte: 'now-7d' } } }] } },
      aggs: {
        sold: { terms: { field: 'operation_history.op_object.amount_to_sell.asset_id.keyword', size: 500 }, aggs: { s: { sum: { field: 'operation_history.op_object.amount_to_sell.amount' } } } },
        recv: { terms: { field: 'operation_history.operation_result_object.data_object.received.asset_id.keyword', size: 500 }, aggs: { s: { sum: { field: 'operation_history.operation_result_object.data_object.received.amount' } } } },
      } };
    const r = await fetch(`${ES.replace(/\/+$/, '')}/bitshares-*/_search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j: any = await r.json();
    for (const agg of ['sold', 'recv']) for (const b of j?.aggregations?.[agg]?.buckets ?? []) if (stat.has(b.key)) stat.get(b.key)!.volume_7d_bts += val(b.key, b.s.value);
  } catch (e) { console.error('ES 7d volume unavailable:', (e as Error).message); }
  for (const s of stat.values()) s.score = s.tvl_bts + s.volume_7d_bts;
  return [...stat.values()].sort((a, b) => (a.id === '1.3.0' ? -1 : b.id === '1.3.0' ? 1 : b.score - a.score));
}

const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n.toFixed(0));

const list = await rankAssets();
console.log(['#', 'id', 'symbol', 'tvl_bts', 'vol24h_bts', 'vol7d_bts', 'pools'].join('\t'));
list.slice(0, TOP).forEach((s, i) => console.log([i + 1, s.id, s.symbol, fmt(s.tvl_bts), fmt(s.volume_24h_bts), fmt(s.volume_7d_bts), s.pools].join('\t')));
if (process.env.RANK_JSON) fs.writeFileSync(process.env.RANK_JSON, JSON.stringify(list, null, 1));
if (WRITE) {
  const wl = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const byId = new Map(list.map((s, i) => [s.id, { s, i }]));
  for (const e of wl.assets) {
    if (e.network !== 'mainnet') continue;
    const hit = byId.get(e.id);
    e.tvl_bts = hit ? Math.round(hit.s.tvl_bts) : 0;
    e.volume_7d_bts = hit ? Math.round(hit.s.volume_7d_bts) : 0;
  }
  const main = wl.assets.filter((e: any) => e.network === 'mainnet').sort((a: any, b: any) => (a.id === '1.3.0' ? -1 : b.id === '1.3.0' ? 1 : (b.tvl_bts + b.volume_7d_bts) - (a.tvl_bts + a.volume_7d_bts)));
  main.forEach((e: any, i: number) => { e.rank = i + 1; });
  wl.assets = [...main, ...wl.assets.filter((e: any) => e.network !== 'mainnet')];
  wl.updated = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(FILE, JSON.stringify(wl, null, 2) + '\n');
  console.log(`updated ranks for ${main.length} mainnet entries in ${FILE}`);
}
