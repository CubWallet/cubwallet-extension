/**
 * Swap asset whitelist: schema validation, merge (bundled + remote, by asset id only),
 * PNG logo checks and lookalike detection. Pure functions; used by the service worker, UI, tests and CI.
 */
export type WhitelistNetwork = 'mainnet' | 'testnet';

export interface WhitelistEntry {
  network: WhitelistNetwork;
  id: string;
  symbol: string;
  name: string;
  issuer?: string;
  logo: string;
  logo_placeholder?: boolean;
  website?: string;
  tags?: string[];
  rank: number;
  tvl_bts?: number;
  volume_7d_bts?: number;
}

export interface WhitelistFile { version: number; updated?: string; assets: WhitelistEntry[] }

export const WHITELIST_REMOTE_BASE = 'https://raw.githubusercontent.com/CubWallet/cubwallet-extension/main/assets/';
export const WHITELIST_REMOTE_URL = `${WHITELIST_REMOTE_BASE}whitelist.json`;
export const MAX_WHITELIST_BYTES = 256 * 1024;
export const MAX_WHITELIST_ENTRIES = 500;
export const MAX_LOGO_BYTES = 64 * 1024;
export const MAX_LOGO_DIM = 256;

const ID_RE = /^1\.3\.\d{1,9}$/;
const SYMBOL_RE = /^[A-Z][A-Z0-9]{0,15}(\.[A-Z0-9]{1,16})?$/;
const LOGO_RE = /^logos\/[a-z0-9][a-z0-9._-]{0,63}\.png$/;
const TAG_RE = /^[a-z0-9-]{1,24}$/;
const ACCOUNT_RE = /^[a-z][a-z0-9.-]{0,62}$/;

/** Validate one entry; returns a list of problems (empty = valid). */
export function entryProblems(e: any): string[] {
  const p: string[] = [];
  if (!e || typeof e !== 'object') return ['entry is not an object'];
  if (e.network !== 'mainnet' && e.network !== 'testnet') p.push(`network must be mainnet|testnet`);
  if (typeof e.id !== 'string' || !ID_RE.test(e.id)) p.push(`id must look like 1.3.N`);
  if (typeof e.symbol !== 'string' || !SYMBOL_RE.test(e.symbol)) p.push(`symbol invalid`);
  if (typeof e.name !== 'string' || !e.name.trim() || e.name.length > 64) p.push(`name required (≤ 64 chars)`);
  if (typeof e.logo !== 'string' || !LOGO_RE.test(e.logo)) p.push(`logo must be logos/<lowercase>.png`);
  if (e.issuer != null && (typeof e.issuer !== 'string' || !ACCOUNT_RE.test(e.issuer))) p.push('issuer must be an account name');
  if (e.website != null && e.website !== '' && (typeof e.website !== 'string' || !/^https:\/\/[^\s"<>]{3,200}$/.test(e.website))) p.push('website must be https://');
  if (e.tags != null && (!Array.isArray(e.tags) || e.tags.length > 8 || e.tags.some((t: unknown) => typeof t !== 'string' || !TAG_RE.test(t)))) p.push('tags must be ≤ 8 lowercase words');
  if (!Number.isInteger(e.rank) || e.rank < 1 || e.rank > 100000) p.push('rank must be a positive integer');
  for (const k of ['tvl_bts', 'volume_7d_bts']) if (e[k] != null && (typeof e[k] !== 'number' || !Number.isFinite(e[k]) || e[k] < 0)) p.push(`${k} must be a number ≥ 0`);
  if (e.logo_placeholder != null && typeof e.logo_placeholder !== 'boolean') p.push('logo_placeholder must be boolean');
  return p;
}

/** Validate a whole file. Throws on structural problems; `strict` (CI) also throws on any bad entry. */
export function validateWhitelist(json: unknown, opts: { strict?: boolean } = {}): { file: WhitelistFile; problems: string[] } {
  const j = json as any;
  if (!j || typeof j !== 'object' || !Array.isArray(j.assets)) throw new Error('whitelist: missing assets array');
  if (j.version !== 1) throw new Error('whitelist: unsupported version');
  if (j.assets.length > MAX_WHITELIST_ENTRIES) throw new Error(`whitelist: more than ${MAX_WHITELIST_ENTRIES} entries`);
  const problems: string[] = [];
  const ok: WhitelistEntry[] = [];
  const seen = new Set<string>();
  const seenSym = new Set<string>();
  j.assets.forEach((e: any, i: number) => {
    const p = entryProblems(e);
    const key = `${e?.network}:${e?.id}`;
    const skey = `${e?.network}:${e?.symbol}`;
    if (seen.has(key)) p.push(`duplicate id ${e.id} on ${e.network}`);
    if (seenSym.has(skey)) p.push(`duplicate symbol ${e.symbol} on ${e.network}`);
    if (p.length) { problems.push(`#${i} ${e?.symbol ?? '?'} (${e?.id ?? '?'}): ${p.join('; ')}`); return; }
    seen.add(key); seenSym.add(skey);
    ok.push({
      network: e.network, id: e.id, symbol: e.symbol, name: e.name.trim(), logo: e.logo, rank: e.rank,
      ...(e.issuer ? { issuer: e.issuer } : {}), ...(e.website ? { website: e.website } : {}), ...(e.tags ? { tags: [...e.tags] } : {}),
      ...(e.logo_placeholder ? { logo_placeholder: true } : {}),
      ...(e.tvl_bts != null ? { tvl_bts: e.tvl_bts } : {}), ...(e.volume_7d_bts != null ? { volume_7d_bts: e.volume_7d_bts } : {}),
    });
  });
  if (opts.strict && problems.length) throw new Error(`whitelist invalid:\n${problems.join('\n')}`);
  return { file: { version: 1, updated: typeof j.updated === 'string' ? j.updated.slice(0, 32) : undefined, assets: ok }, problems };
}

/**
 * Remote entries override bundled ones with the same (network, id) and may add new ids.
 * Matching is by asset id only: a symbol never links two entries.
 */
export function mergeWhitelist(bundled: WhitelistEntry[], remote: WhitelistEntry[] | null): WhitelistEntry[] {
  const m = new Map<string, WhitelistEntry>();
  for (const e of bundled) m.set(`${e.network}:${e.id}`, e);
  for (const e of remote ?? []) m.set(`${e.network}:${e.id}`, e);
  return sortByRank([...m.values()]);
}

export function sortByRank(list: WhitelistEntry[]): WhitelistEntry[] {
  return [...list].sort((a, b) => (a.id === '1.3.0' ? -1 : b.id === '1.3.0' ? 1 : a.rank - b.rank || a.symbol.localeCompare(b.symbol)));
}

/** PNG only: signature, IHDR dimensions, size. SVG is never accepted (scriptable). */
export function pngProblem(bytes: Uint8Array, maxBytes = MAX_LOGO_BYTES, maxDim = MAX_LOGO_DIM): string | null {
  if (bytes.length > maxBytes) return `logo larger than ${maxBytes} bytes`;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) return 'logo is not a PNG';
  const type = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (type !== 'IHDR') return 'PNG missing IHDR';
  const rd = (o: number) => ((bytes[o]! << 24) | (bytes[o + 1]! << 16) | (bytes[o + 2]! << 8) | bytes[o + 3]!) >>> 0;
  const w = rd(16), h = rd(20);
  if (!w || !h || w > maxDim || h > maxDim) return `logo must be ≤ ${maxDim}×${maxDim} (got ${w}×${h})`;
  if (w !== h) return `logo must be square (got ${w}×${h})`;
  return null;
}

export function pngDataUrl(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return `data:image/png;base64,${btoa(s)}`;
}

// ---------------- lookalikes ----------------

const CONFUSABLE: Record<string, string> = { '0': 'O', '1': 'I', L: 'I', '5': 'S', '8': 'B', '2': 'Z', V: 'U' };
const skeleton = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').split('').map((c) => CONFUSABLE[c] ?? c).join('');

function lev(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return Math.abs(a.length - b.length);
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

/**
 * If `symbol` (an unverified asset) imitates a verified one, return that verified symbol.
 * - confusable characters or a dropped dot (X8TSX.BTC, XBTSXBTC, 0/O, 1/I/L…)
 * - a gateway-like prefix close to a verified gateway's, with the same base (XBTS.BTC, XBTSXX.BTC)
 * - swapped parts (BTC.XBTSX)
 * - one-letter edits of short plain tickers (TWENTIXX)
 * Assets under a verified gateway's own prefix (e.g. any XBTSX.*) are not flagged: on BitShares only
 * the owner of the prefix asset can create those names.
 */
export function lookalikeOf(symbol: string, verified: { id: string; symbol: string }[], id?: string): string | null {
  const S = symbol.toUpperCase();
  if (id && verified.some((v) => v.id === id)) return null;
  const sk = skeleton(S);
  const parts = S.split('.');
  const prefixes = new Set(verified.map((v) => v.symbol.split('.')).filter((p) => p.length === 2).map((p) => p[0]!));
  if (parts.length === 2 && prefixes.has(parts[0]!)) return null;
  for (const v of verified) {
    if (v.symbol === S) continue;
    if (sk === skeleton(v.symbol)) return v.symbol;
  }
  for (const v of verified) {
    const vp = v.symbol.split('.');
    if (v.symbol === S) continue;
    if (vp.length === 2 && parts.length === 2) {
      const [gp, gb] = vp as [string, string];
      const [p0, p1] = parts as [string, string];
      const a = skeleton(p0), g = skeleton(gp);
      if (skeleton(p1) === skeleton(gb) && a !== g && Math.min(a.length, g.length) >= 3 && (lev(a, g) <= 2 || a.startsWith(g) || g.startsWith(a))) return v.symbol;
      if (a === skeleton(gb) && skeleton(p1) === g) return v.symbol;
    } else if (vp.length === 1 && parts.length === 1) {
      const vk = skeleton(v.symbol);
      if (vk.length >= 4 && lev(sk, vk) <= 1) return v.symbol;
    }
  }
  return null;
}
