/**
 * Validate assets/whitelist.json and assets/logos/ (used by CI and before every PR).
 *
 *   npx vite-node scripts/validate-whitelist.ts             # schema, unique ids/symbols, logo files
 *   npx vite-node scripts/validate-whitelist.ts -- --chain  # + check every mainnet id/symbol/issuer on chain
 *   options: --node https://api.bitshares.dev
 */
import fs from 'node:fs';
import path from 'node:path';
import { pngProblem, validateWhitelist } from '../src/lib/whitelist';

const args = process.argv.slice(2);
const CHAIN = args.includes('--chain');
const NODE = (() => { const i = args.indexOf('--node'); return i >= 0 ? args[i + 1]! : 'https://api.bitshares.dev'; })();
const ROOT = path.resolve(import.meta.dirname ?? __dirname, '..', 'assets');
const errors: string[] = [];

const raw = fs.readFileSync(path.join(ROOT, 'whitelist.json'), 'utf8');
if (Buffer.byteLength(raw) > 256 * 1024) errors.push('whitelist.json larger than 256 KB');
let file;
try {
  file = validateWhitelist(JSON.parse(raw), { strict: true }).file;
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const used = new Set<string>();
for (const e of file.assets) {
  const p = path.join(ROOT, e.logo);
  used.add(path.basename(e.logo));
  if (!fs.existsSync(p)) { errors.push(`${e.symbol}: logo file missing ${e.logo}`); continue; }
  const prob = pngProblem(new Uint8Array(fs.readFileSync(p)));
  if (prob) errors.push(`${e.symbol}: ${e.logo}: ${prob}`);
}
for (const f of fs.readdirSync(path.join(ROOT, 'logos'))) if (f.endsWith('.png') && !used.has(f)) console.warn(`warning: unused logo logos/${f}`);
const main = file.assets.filter((e) => e.network === 'mainnet');
if (!main.some((e) => e.id === '1.3.0')) errors.push('mainnet BTS (1.3.0) must be listed');

if (CHAIN && !errors.length) {
  const call = async (method: string, params: unknown[]) => {
    const r = await fetch(NODE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: ['database', method, params] }) });
    const j: any = await r.json();
    if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 200));
    return j.result;
  };
  const chainAssets: any[] = await call('get_assets', [main.map((e) => e.id)]);
  const issuers = [...new Set(chainAssets.filter(Boolean).map((a) => a.issuer))];
  const accs: any[] = await call('get_accounts', [issuers]);
  const names = new Map(accs.filter(Boolean).map((a) => [a.id, a.name]));
  main.forEach((e, i) => {
    const a = chainAssets[i];
    if (!a) { errors.push(`${e.symbol}: asset ${e.id} does not exist on mainnet`); return; }
    if (a.symbol !== e.symbol) errors.push(`${e.id}: symbol on chain is ${a.symbol}, whitelist says ${e.symbol}`);
    if (e.issuer && names.get(a.issuer) !== e.issuer) errors.push(`${e.symbol}: issuer on chain is ${names.get(a.issuer)}, whitelist says ${e.issuer}`);
  });
  console.log(`checked ${main.length} mainnet entries on ${NODE}`);
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`whitelist OK: ${file.assets.length} entries (${main.length} mainnet)`);
