// Live, read-only: ES history vs node history for committee-account (1.2.0) on mainnet,
// default node api.bitshares.dev, node probes. Run: npm run test:history-live
import { ChainClient, probeNode } from '../src/lib/chain';
import { NETWORKS } from '../src/lib/networks';
import { fetchEsHistory, fetchNodeHistory, fetchHistory, probeEs } from '../src/lib/history';
import { defaultSettings, nodeOrder } from '../src/lib/settings';
import { describeOperation } from '../src/lib/describe';

let fails = 0;
const ok = (name: string, cond: unknown, detail = '') => {
  if (!cond) fails++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

const s = defaultSettings();
const main = s.networks.mainnet;
const pr = await probeNode(main.active!, NETWORKS.mainnet.chainId);
ok('default node api.bitshares.dev: mainnet chain_id', pr.ok, `${pr.latencyMs}ms head ${pr.headBlock} ${pr.headTime}`);
const wrong = await probeNode('wss://testnet.dex.trading/', NETWORKS.mainnet.chainId);
ok('probe rejects a node of another chain', !wrong.ok && /chain_id/.test(wrong.error ?? ''), wrong.error);
const tn = await probeNode(s.networks.testnet.nodes[0]!.url, NETWORKS.testnet.chainId);
ok('testnet default node reachable', tn.ok, `${tn.url} ${tn.latencyMs}ms`);

const es = await probeEs(main.es);
ok('ES reachable anonymously', es.ok, `${es.latencyMs}ms latest op ${es.latest}`);

const c = new ChainClient(NETWORKS.mainnet, 15000, nodeOrder(main));
const call = (api: 'database' | 'history', m: string, p: unknown[]) => c.call(api, m, p);

const acc = '1.2.0';
const p1 = await fetchEsHistory(main.es, { accountId: acc, limit: 10 });
ok('ES page 1: 10 ops newest first', p1.items.length === 10 && p1.items.every((x, i, a) => i === 0 || Number(a[i - 1]!.id.split('.')[2]) > Number(x.id.split('.')[2])), `${p1.items[0]?.id} .. ${p1.items[9]?.id}`);
const p2 = await fetchEsHistory(main.es, { accountId: acc, limit: 10, before: p1.next });
ok('ES page 2 continues strictly below page 1', p2.items.length > 0 && Number(p2.items[0]!.id.split('.')[2]) < p1.next!, `${p2.items[0]?.id}`);
const n1 = await fetchNodeHistory(call, { accountId: acc, limit: 10 });
const same = n1.items.map((x) => x.id).join() === p1.items.map((x) => x.id).join();
ok('node history (get_account_history) matches ES ids', same, n1.items.map((x) => x.id).slice(0, 3).join(',') + ' / ' + p1.items.map((x) => x.id).slice(0, 3).join(','));
ok('node vs ES: same op payloads', JSON.stringify(n1.items.map((x) => x.op)) === JSON.stringify(p1.items.map((x) => x.op)));
ok('node vs ES: same block times', n1.items.every((x, i) => x.time === p1.items[i]!.time), `${n1.items[0]?.time} / ${p1.items[0]?.time}`);
const n2 = await fetchNodeHistory(call, { accountId: acc, limit: 10, before: n1.next });
ok('node page 2 matches ES page 2', n2.items.map((x) => x.id).join() === p2.items.map((x) => x.id).join());

const fb = await fetchHistory({ esUrl: 'https://es-does-not-exist.invalid', call }, { accountId: acc, limit: 5 });
ok('fallback to node when ES fails', fb.source === 'node' && !!fb.esError && fb.items.length === 5, fb.esError);

let decoded = 0;
for (const it of [...p1.items, ...p2.items]) {
  try { describeOperation(it.op as any, 0, { accounts: {}, assets: {}, myAccounts: [] }); decoded++; } catch (e) { console.log('   decode failed', it.id, (e as Error).message); }
}
ok('all ES ops decode with the wallet describer', decoded === p1.items.length + p2.items.length, `${decoded}`);

// a busier account with mixed op types
const busy = await c.call('database', 'get_account_by_name', ['bitshares-fpga']) ?? await c.call('database', 'get_account_by_name', ['init0']);
if (busy) {
  const b = await fetchEsHistory(main.es, { accountId: busy.id, limit: 50 });
  const types = [...new Set(b.items.map((x) => x.op[0]))];
  let bad = 0;
  for (const it of b.items) { try { describeOperation(it.op as any, 0, { accounts: {}, assets: {}, myAccounts: [] }); } catch { bad++; } }
  ok(`ES ${busy.name}: ${b.items.length} ops, op types ${types.join(',')} all decode`, bad === 0, `${bad} failed`);
}
c.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
