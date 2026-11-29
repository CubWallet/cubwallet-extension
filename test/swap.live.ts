// Live, READ-ONLY: verify the wallet's liquidity-pool quote against real executed mainnet exchanges.
// For several active pools: anchor = current pool state from the node; ES gives the latest pool ops
// (counts cross-checked with the pool's on-chain statistics so nothing is missing); each exchange is
// reversed to its pre-state and re-quoted -> received + all 3 fees must match the chain result exactly.
// No signing, no broadcasting. Run: npm run test:swap-live
import { ChainClient } from '../src/lib/chain';
import { NETWORKS } from '../src/lib/networks';
import { defaultSettings, nodeOrder } from '../src/lib/settings';
import { quoteExchange, preExchangeState, rankPools, minToReceive, sortPair, PoolObject, SwapAsset } from '../src/lib/swap';

let fails = 0, checked = 0;
const ok = (name: string, cond: unknown, detail = '') => {
  if (!cond) fails++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const s = defaultSettings().networks.mainnet;
const c = new ChainClient(NETWORKS.mainnet, 20000, nodeOrder(s));
const db = <T>(m: string, p: unknown[]) => c.call('database', m, p) as Promise<T>;
const es = async (path: string, body: unknown) => {
  const r = await fetch(`${s.es}/bitshares-*/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`ES ${r.status}`);
  return r.json() as Promise<any>;
};
const poolTerm = (id: string) => ({ term: { 'operation_history.op_object.pool.keyword': id } });
const count = async (id: string, type: number) => (await es('_count', { query: { bool: { filter: [poolTerm(id), { term: { operation_type: type } }] } } })).count as number;

// 1) active pools from recent exchanges
const recent = await es('_search', { size: 300, track_total_hits: false, sort: [{ operation_id_num: 'desc' }], query: { bool: { filter: [{ term: { operation_type: 63 } }, { range: { 'block_data.block_time': { gte: 'now-7d' } } }] } }, _source: ['operation_history.op_object.pool'] });
const poolIds = [...new Set<string>(recent.hits.hits.map((h: any) => h._source.operation_history.op_object.pool))].slice(0, 8);
ok('ES: recent liquidity_pool_exchange ops found', poolIds.length > 0, poolIds.join(','));

for (const pid of poolIds) {
  const latest = await es('_search', { size: 8, sort: [{ operation_id_num: 'desc' }], query: { bool: { filter: [poolTerm(pid)] } }, _source: ['operation_type', 'operation_history', 'operation_id_num', 'block_data'] });
  const [pool] = await db<any[]>('get_liquidity_pools', [[pid], false, true]);
  const st = pool.statistics;
  const [n63, n61, n62] = await Promise.all([count(pid, 63), count(pid, 61), count(pid, 62)]);
  const statEx = st.total_exchange_a2b_count + st.total_exchange_b2a_count;
  const complete = n63 === statEx && n61 === st.total_deposit_count && n62 === st.total_withdrawal_count;
  if (!complete) { console.log(`SKIP ${pid}: ES counts ${n63}/${n61}/${n62} vs chain stats ${statEx}/${st.total_deposit_count}/${st.total_withdrawal_count} (indexing lag / race)`); continue; }
  const [pool2] = await db<any[]>('get_liquidity_pools', [[pid], false, false]);
  if (pool2.balance_a !== pool.balance_a || pool2.balance_b !== pool.balance_b) { console.log(`SKIP ${pid}: pool changed during the check`); continue; }
  const assets: Record<string, SwapAsset> = Object.fromEntries((await db<any[]>('get_assets', [[pool.asset_a, pool.asset_b]])).map((a) => [a.id, a]));
  let state: PoolObject = pool, n = 0;
  for (const h of latest.hits.hits) {
    const src = h._source;
    if (src.operation_type !== 63) break; // only walk back across consecutive exchanges
    const op = src.operation_history.op_object;
    const res = JSON.parse(src.operation_history.operation_result)[1];
    const sell = BigInt(op.amount_to_sell.amount), received = BigInt(res.received[0].amount);
    const fees = res.fees.map((f: any) => BigInt(f.amount)) as [bigint, bigint, bigint];
    const pre = preExchangeState(state, op.amount_to_sell.asset_id, sell, received, fees);
    const q = quoteExchange(pre, op.amount_to_sell.asset_id, sell, assets);
    const match = q.receive === received && q.makerMarketFee === fees[0] && q.takerMarketFee === fees[1] && q.poolTakerFee === fees[2] && q.receive >= BigInt(op.min_to_receive.amount);
    checked++;
    ok(`${pid} op 1.11.${src.operation_id_num} (${assets[op.amount_to_sell.asset_id]!.symbol}->${assets[q.receiveAsset]!.symbol})`, match,
      `chain received ${received} fees [${fees.join(',')}] | wallet ${q.receive} [${q.makerMarketFee},${q.takerMarketFee},${q.poolTakerFee}]`);
    state = pre;
    if (++n >= 5) break;
  }
}
ok('verified at least 5 real exchanges', checked >= 5, `${checked} checked`);

// 2) pool lookup by pair + a live quote (no signing)
const [a, b] = sortPair('1.3.113', '1.3.0');
const pools = await db<any[]>('get_liquidity_pools_by_both_assets', [a, b, 101, null, false]);
ok('get_liquidity_pools_by_both_assets(BTS, CNY)', pools.length > 0, pools.map((p) => p.id).join(','));
const assets: Record<string, SwapAsset> = Object.fromEntries((await db<any[]>('get_assets', [['1.3.0', '1.3.113']])).map((x) => [x.id, x]));
const ranked = rankPools(pools, '1.3.0', 100n * 100000n, assets);
const best = ranked[0]!;
ok('live quote 100 BTS -> CNY', !!best.quote, best.quote ? `pool ${best.pool.id} receive ${best.quote.receive} (${Number(best.quote.receive) / 10 ** assets['1.3.113']!.precision} ${assets['1.3.113']!.symbol}) impact ${best.quote.priceImpactBps}bps, min@0.5% ${minToReceive(best.quote.receive, 50)}` : best.error);
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
