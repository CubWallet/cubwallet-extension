// LIVE check (not part of `npm test`): compare our serializer with the BitShares node's
// own C++ serializer via database_api.get_transaction_hex. Run: npx vite-node test/node-hex.live.ts
import { serializeTransaction, normalizeOperations } from '../src/lib/ops';
import { bytesToHex } from '../src/lib/bytes';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';

const node = process.env.NODE_URL ?? 'wss://api.bts.mobi/ws';
const ws = new WebSocket(node);
let seq = 0;
const pending = new Map<number, (v: any) => void>();
ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); pending.get(d.id)?.(d); };
const call = (method: string, params: unknown[]) => new Promise<any>((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method: 'call', params: ['database', method, params] })); });

const pubs = Array.from({ length: 6 }, () => publicKeyToString(publicKeyFromPrivate(randomPrivateKey())));
const k = deriveAccountKeys('alice', 'pw');
const PUB = publicKeyToString(publicKeyFromPrivate(k.active));
const fee = { amount: '1234', asset_id: '1.3.0' };
const cases: [string, any][] = [
  ['transfer+memo', ['transfer', { fee, from: '1.2.100', to: '1.2.2000000', amount: { amount: '9007199254740993', asset_id: '1.3.121' }, memo: { from: PUB, to: PUB, nonce: '18446744073709551615', message: 'deadbeef00' }, extensions: [] }]],
  ['limit_order_create', ['limit_order_create', { fee, seller: '1.2.5', amount_to_sell: { amount: '100000', asset_id: '1.3.0' }, min_to_receive: { amount: '5', asset_id: '1.3.113' }, expiration: '2030-01-01T00:00:00', fill_or_kill: true, extensions: [] }]],
  ['limit_order_cancel', ['limit_order_cancel', { fee, fee_paying_account: '1.2.5', order: '1.7.123456789', extensions: [] }]],
  ['call_order_update+tcr', ['call_order_update', { fee, funding_account: '1.2.5', delta_collateral: { amount: '-500', asset_id: '1.3.0' }, delta_debt: { amount: '10', asset_id: '1.3.113' }, extensions: { target_collateral_ratio: 1750 } }]],
  ['account_update multi-key + multi-account + votes', ['account_update', { fee, account: '1.2.5',
    owner: { weight_threshold: 3, account_auths: [['1.2.900', 1], ['1.2.17', 1], ['1.2.100000', 2]], key_auths: pubs.map((p, i) => [p, i + 1]), address_auths: [] },
    new_options: { memo_key: PUB, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: ['1:25', '0:91', '2:300', '0:7', '1:4'], extensions: [] }, extensions: [] }]],
  ['account_whitelist', ['account_whitelist', { fee, authorizing_account: '1.2.5', account_to_list: '1.2.6', new_listing: 2, extensions: [] }]],
  ['account_upgrade', ['account_upgrade', { fee, account_to_upgrade: '1.2.5', upgrade_to_lifetime_member: true, extensions: [] }]],
  ['asset_issue', ['asset_issue', { fee, issuer: '1.2.5', asset_to_issue: { amount: '77', asset_id: '1.3.900' }, issue_to_account: '1.2.6', extensions: [] }]],
  ['asset_reserve', ['asset_reserve', { fee, payer: '1.2.5', amount_to_reserve: { amount: '77', asset_id: '1.3.900' }, extensions: [] }]],
  ['vesting_balance_withdraw', ['vesting_balance_withdraw', { fee, vesting_balance: '1.13.42', owner: '1.2.5', amount: { amount: '1', asset_id: '1.3.0' } }]],
  ['override_transfer', ['override_transfer', { fee, issuer: '1.2.5', from: '1.2.6', to: '1.2.7', amount: { amount: '3', asset_id: '1.3.900' }, extensions: [] }]],
  ['liquidity_pool_exchange', ['liquidity_pool_exchange', { fee, account: '1.2.5', pool: '1.19.3', amount_to_sell: { amount: '10', asset_id: '1.3.0' }, min_to_receive: { amount: '1', asset_id: '1.3.2' }, extensions: [] }]],
];
ws.onopen = async () => {
  let fails = 0;
  for (const [label, op] of cases) {
    const tx = { ref_block_num: 34567, ref_block_prefix: 3123456789, expiration: '2026-11-29T01:02:03', operations: normalizeOperations([op]), extensions: [] };
    const mine = bytesToHex(serializeTransaction(tx));
    const r = await call('get_transaction_hex', [{ ...tx, signatures: [] }]);
    const nodeHex: string = r.result ?? '';
    // node returns signed_transaction hex => our unsigned bytes + 00 (empty signatures array)
    const same = nodeHex === mine + '00';
    if (!same) fails++;
    console.log(same ? 'MATCH' : 'DIFF ', label, same ? '' : `\n  mine=${mine}\n  node=${nodeHex || JSON.stringify(r.error).slice(0, 300)}`);
  }
  console.log(fails === 0 ? `ALL ${cases.length} MATCH node serializer (${node})` : `${fails} DIFF`);
  ws.close();
  process.exit(fails ? 1 : 0);
};
