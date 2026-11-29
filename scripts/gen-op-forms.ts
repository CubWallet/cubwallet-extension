// Generates examples/dapp-test/op-forms.js: a form schema for every operation, derived from the
// wallet's own serializer types (src/lib/ops.ts), with Chinese labels (src/lib/describe.ts) and
// defaults from test/fixtures/op-samples.ts. Account/asset names for the defaults are looked up
// on a public node (read-only). Run: npm run gen:forms
import { writeFileSync } from 'node:fs';
import { ALL_OPS } from '../src/lib/ops';
import { FIELD_LABELS } from '../src/lib/describe';
import { OP_SAMPLES } from '../test/fixtures/op-samples';
import type { T } from '../src/lib/serializer';

const CATEGORIES = ['账户', '资产', '交易/市场', '提案', '见证人/理事会/工作者', '托管/HTLC', '流动池/借贷/samet', '权限', '其它'] as const;
function category(n: string): string {
  if (n.startsWith('proposal_')) return '提案';
  if (n.startsWith('custom_authority_')) return '权限';
  if (/^(liquidity_pool|samet_fund|credit_)/.test(n)) return '流动池/借贷/samet';
  if (/^(witness_|committee_member_|worker_)/.test(n)) return '见证人/理事会/工作者';
  if (/^(htlc_|vesting_balance_|withdraw_permission_|balance_claim|ticket_)/.test(n)) return '托管/HTLC';
  if (/^(transfer$|limit_order_|call_order_update|bid_collateral|fill_order|execute_bid)/.test(n)) return '交易/市场';
  if (n.startsWith('account_')) return '账户';
  if (n.startsWith('asset_') || n === 'override_transfer' || n === 'fba_distribute') return '资产';
  return '其它';
}

const JSON_STRUCTS = new Set(['chain_parameters', 'fee_schedule']);
type Node = Record<string, unknown>;
const missingLabels = new Set<string>();

function node(t: T<any>, depth: number): Node {
  const m = t.meta;
  const nm = t.name;
  if (m?.kind === 'lazy') return { k: 'json' };
  if (m?.kind === 'struct') {
    if (nm === 'asset') return { k: 'amount' };
    if (nm === 'price') return { k: 'price' };
    if (nm === 'authority') return { k: 'authority' };
    if (nm === 'memo_data') return { k: 'memo' };
    if (JSON_STRUCTS.has(nm) || depth >= 3) return { k: 'json' };
    return { k: 'struct', fields: fields(m.fields!, depth + 1) };
  }
  if (m?.kind === 'protocol_id') return m.protocol === 'account' ? { k: 'account' } : m.protocol === 'asset' ? { k: 'asset' } : { k: 'oid', p: m.protocol };
  if (m?.kind === 'optional') return { k: 'optional', inner: node(m.inner!, depth) };
  if (m?.kind === 'extension') return { k: 'extension', fields: fields(m.fields!, depth + 1) };
  if (m?.kind === 'future_extensions') return { k: 'none' };
  if (m?.kind === 'set') {
    const i = m.inner!.meta;
    if (i?.kind === 'protocol_id' && i.protocol === 'account') return { k: 'accounts' };
    if (i?.kind === 'protocol_id' && i.protocol === 'asset') return { k: 'assets' };
    if (m.inner!.name === 'public_key') return { k: 'pubkeys' };
    return { k: 'json' };
  }
  switch (nm) {
    case 'uint8': case 'uint16': case 'uint32': case 'unsigned_int': return { k: 'int' };
    case 'int64': case 'uint64': return { k: 'bigint' };
    case 'object_id_type': return { k: 'oid', p: 'any' };
    case 'bool': return { k: 'bool' };
    case 'string': return { k: 'string' };
    case 'time_point_sec': return { k: 'time' };
    case 'public_key': return { k: 'pubkey' };
    case 'address': return { k: 'string' };
    case 'bytes': return { k: 'hex' };
  }
  if (/^bytes\(\d+\)$/.test(nm)) return { k: 'hex' };
  return { k: 'json' };
}
function fields(fs: [string, T<any>][], depth: number) {
  return fs.filter(([n]) => n !== 'fee').map(([n, t]) => {
    if (!FIELD_LABELS[n]) missingLabels.add(n);
    return { n, label: FIELD_LABELS[n] ?? n, t: node(t, depth) };
  });
}

/** Form defaults that differ from the serializer samples (so the default form passes the wallet's checks). */
const OVERRIDES: Record<string, Record<string, unknown>> = {
  proposal_update: { key_approvals_to_add: [], key_approvals_to_remove: [] },
};

/** Sample ids that don't exist on mainnet -> real objects, so the default form resolves names/precision. */
const REMAP: Record<string, string> = { '1.2.17': '1.2.90742', '1.2.18': '1.2.1', '1.3.1': '1.3.121' };
const remap = (v: unknown): unknown => JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === 'string' && REMAP[x] ? REMAP[x] : x));

// --- collect ids for name lookup ---
const ops = ALL_OPS.map((d) => {
  const sample = remap({ ...OP_SAMPLES[d.name], ...(OVERRIDES[d.name] ?? {}) }) as Record<string, unknown>;
  const f = (d.type.meta?.fields ?? []) as [string, T<any>][];
  if (d.name === 'proposal_create') {
    // inner ops are built with the other forms
  }
  const schema = fields(f, 0).map((x) => (d.name === 'proposal_create' && x.n === 'proposed_ops' ? { ...x, t: { k: 'ops' } } : x));
  return { id: d.id, name: d.name, label: d.label, risk: d.baseRisk, virtual: !!d.virtual, category: category(d.name), schema, sample };
});
const ids = new Set<string>();
JSON.stringify(ops.map((o) => o.sample), (_k, v) => {
  if (typeof v === 'string' && /^1\.(2|3)\.\d+$/.test(v)) ids.add(v);
  return v;
});

async function lookup(list: string[]) {
  const ws = new WebSocket('wss://api.bts.mobi/ws');
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const r: any = await new Promise((res) => {
    ws.onmessage = (e) => res(JSON.parse(String(e.data)));
    ws.send(JSON.stringify({ id: 1, method: 'call', params: ['database', 'get_objects', [list]] }));
  });
  ws.close();
  return r.result as any[];
}
const list = [...ids].sort();
const objs = await lookup(list);
const accounts: Record<string, string> = {};
const assets: Record<string, { symbol: string; precision: number }> = {};
list.forEach((id, i) => {
  const o = objs[i];
  if (!o) { console.warn('not found on chain:', id); return; }
  if (id.startsWith('1.2.')) accounts[id] = o.name;
  else assets[id] = { symbol: o.symbol, precision: o.precision };
});

const out = `// AUTO-GENERATED by scripts/gen-op-forms.ts — do not edit by hand.
// Form schema for every BitShares-Core operation, derived from the wallet's serializer types.
// "$ACCOUNT" in defaults = the selected signing account. Fee is filled by the wallet.
window.BTS_OP_FORMS = ${JSON.stringify({ categories: CATEGORIES, lookup: { accounts, assets }, ops })};
`;
writeFileSync(new URL('../examples/dapp-test/op-forms.js', import.meta.url), out);
console.log(`wrote ${ops.length} op forms (${ops.filter((o) => !o.virtual).length} signable), ${list.length} ids looked up`);
if (missingLabels.size) console.log('fields without Chinese label:', [...missingLabels].join(', '));
