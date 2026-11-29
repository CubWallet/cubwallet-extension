// Compare every operation struct field list with FC_REFLECT in a bitshares-core checkout.
// Usage: BTS_CORE=/path/to/bitshares-core npx vite-node scripts/check-reflect.ts
import { readFileSync, readdirSync } from 'node:fs';
import { ALL_OPS } from '../src/lib/ops';
const dir = (process.env.BTS_CORE ?? "../research/bitshares-core") + "/libraries/protocol/include/graphene/protocol/";
const src = readdirSync(dir).map((f) => readFileSync(dir + f, 'utf8')).join('\n');
const re = /FC_REFLECT\(\s*(?:graphene::protocol::)?(\w+_operation)\s*,\s*((?:\(\s*\w+\s*\)\s*)+)\)/g;
const refl = new Map<string, string[]>();
for (const m of src.matchAll(re)) refl.set(m[1]!, [...m[2]!.matchAll(/\((\w+)\)/g)].map((x) => x[1]!));
let bad = 0;
for (const d of ALL_OPS) {
  const mine = (d.type as any).fields.map((f: any) => f[0]).join(',');
  const theirs = (refl.get(d.name + '_operation') ?? []).join(',');
  if (mine !== theirs) { bad++; console.log('MISMATCH', d.name, '\n mine  ', mine, '\n reflect', theirs); }
}
console.log(`${ALL_OPS.length} ops checked, ${bad} mismatches`);
