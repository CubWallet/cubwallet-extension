// LIVE check (not part of `npm test`): compare our serializer with the BitShares node's own
// C++ serializer via the read-only database_api.get_transaction_hex, for EVERY operation
// (0..77, incl. virtual ones) plus extra edge cases. Nothing is signed or broadcast.
// Run: npm run test:live   (NODE_URL=wss://... to pick a node)
import { serializeTransaction, deserializeTransaction, ALL_OPS, OPS_BY_NAME, Operation } from '../src/lib/ops';
import { bytesToHex } from '../src/lib/bytes';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { sampleOp, PUB1, PUB2 } from './fixtures/op-samples';

const node = process.env.NODE_URL ?? 'wss://api.bts.mobi/ws';
const ws = new WebSocket(node);
let seq = 0;
const pending = new Map<number, (v: any) => void>();
ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); pending.get(d.id)?.(d); };
const call = (method: string, params: unknown[]) => new Promise<any>((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method: 'call', params: ['database', method, params] })); });

const toOp = ([name, d]: [string, Record<string, unknown>]): Operation => [OPS_BY_NAME.get(name)!.id, d];
const pubs = Array.from({ length: 6 }, () => publicKeyToString(publicKeyFromPrivate(randomPrivateKey())));
const k = deriveAccountKeys('alice', 'pw');
const PUB = publicKeyToString(publicKeyFromPrivate(k.active));
const fee = { amount: '1234', asset_id: '1.3.0' };

const cases: [string, Operation][] = ALL_OPS.map((d) => [`${d.id} ${d.name}`, toOp(sampleOp(d.name))]);
// edge cases
cases.push(
  ['transfer+memo (max uint64 nonce, >2^53 amount)', [0, { fee, from: '1.2.100', to: '1.2.2000000', amount: { amount: '9007199254740993', asset_id: '1.3.121' }, memo: { from: PUB, to: PUB, nonce: '18446744073709551615', message: 'deadbeef00' }, extensions: [] }]],
  ['account_update multi-key/account/votes', [6, { fee, account: '1.2.5',
    owner: { weight_threshold: 3, account_auths: [['1.2.900', 1], ['1.2.17', 1], ['1.2.100000', 2]], key_auths: pubs.map((p, i) => [p, i + 1]), address_auths: [] },
    active: { weight_threshold: 1, account_auths: [], key_auths: [[PUB1, 1], [PUB2, 1]], address_auths: [] },
    new_options: { memo_key: PUB, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: ['1:25', '0:91', '2:300', '0:7', '1:4'], extensions: [] },
    extensions: { active_special_authority: [0, {}] } }]],
  ['account_create buyback ext', [5, { ...sampleOp('account_create')[1], extensions: { null_ext: {}, buyback_options: { asset_to_buy: '1.3.1000', asset_to_buy_issuer: '1.2.17', markets: ['1.3.113', '1.3.0'] } } }]],
  ['proposal_create nested proposal', [22, { fee, fee_paying_account: '1.2.5', expiration_time: '2030-01-01T00:00:00', proposed_ops: [{ op: toOp(sampleOp('proposal_create')) }], extensions: [] }]],
  ['proposal_update owner+key approvals', [23, { ...sampleOp('proposal_update')[1], owner_approvals_to_add: ['1.2.9', '1.2.5'], key_approvals_to_add: pubs.slice(0, 3), key_approvals_to_remove: [PUB1] }]],
  ['vesting cdd/instant + worker refund/burn', [32, { ...sampleOp('vesting_balance_create')[1], policy: [1, { start_claim: '2030-01-01T00:00:00', vesting_seconds: 100 }] }]],
  ['vesting instant', [32, { ...sampleOp('vesting_balance_create')[1], policy: [2, {}] }]],
  ['worker burn', [34, { ...sampleOp('worker_create')[1], initializer: [2, {}] }]],
  ['htlc_create memo ext + hash160', [49, { ...sampleOp('htlc_create')[1], preimage_hash: [3, '0123456789abcdef0123456789abcdef01234567'], extensions: { memo: { from: PUB, to: PUB, nonce: '5', message: '00ff' } } }]],
  ['custom_authority sets', [54, { ...sampleOp('custom_authority_create')[1], restrictions: [
    { member_index: 0, restriction_type: 6, argument: [24, pubs.slice(0, 4)], extensions: [] },
    { member_index: 1, restriction_type: 6, argument: [22, ['zeta', 'alpha', 'Beta', 'é']], extensions: [] },
    { member_index: 1, restriction_type: 6, argument: [21, ['-5', '100', '3']], extensions: [] },
    { member_index: 1, restriction_type: 6, argument: [25, ['ff'.repeat(32), '00'.repeat(32), '0f'.repeat(32)]], extensions: [] },
    { member_index: 1, restriction_type: 6, argument: [23, ['2030-01-01T00:00:00', '2020-01-01T00:00:00']], extensions: [] },
    { member_index: 1, restriction_type: 6, argument: [20, [true, false]], extensions: [] },
    { member_index: 1, restriction_type: 11, argument: [40, [[{ member_index: 0, restriction_type: 0, argument: [0, {}], extensions: [] }], []]], extensions: [] },
    { member_index: 1, restriction_type: 12, argument: [41, [2, [{ member_index: 0, restriction_type: 0, argument: [3, 'x'], extensions: [] }]]], extensions: [] },
  ] }]],
  ['limit_order_update on_fill', [77, { ...sampleOp('limit_order_update')[1], on_fill: [[0, { fee_asset_id: '1.3.0', spread_percent: 1, size_percent: 2, expiration_seconds: 3, repeat: false, extensions: [] }]] }]],
);

ws.onopen = async () => {
  let fails = 0;
  const diffs: string[] = [];
  for (const [label, o] of cases) {
    const tx = { ref_block_num: 34567, ref_block_prefix: 3123456789, expiration: '2026-11-29T01:02:03', operations: [o], extensions: [] };
    let mine = '';
    let rt = '';
    try {
      const bytes = serializeTransaction(tx as any);
      mine = bytesToHex(bytes);
      rt = bytesToHex(serializeTransaction(deserializeTransaction(bytes)));
    } catch (e) { mine = 'ERROR ' + (e as Error).message; }
    const r = await call('get_transaction_hex', [{ ...tx, signatures: [] }]);
    const nodeHex: string = r.result ?? '';
    const same = nodeHex !== '' && nodeHex === mine + '00' && rt === mine;
    if (!same) { fails++; diffs.push(label); }
    console.log(same ? 'MATCH' : 'DIFF ', label, same ? '' : `\n  mine=${mine.slice(0, 600)}\n  rt  =${rt === mine ? '(same)' : rt.slice(0, 300)}\n  node=${nodeHex.slice(0, 600) || JSON.stringify(r.error).slice(0, 400)}`);
  }
  console.log(fails === 0 ? `ALL ${cases.length} MATCH node serializer (${node}), roundtrip OK` : `${fails}/${cases.length} DIFF: ${diffs.join(', ')}`);
  ws.close();
  process.exit(fails ? 1 : 0);
};
