/**
 * Account authority (owner / active) editing rules shared by the service worker,
 * the UI and tests. Pure functions only: no chain access, no key material.
 */
import { parsePublicKey } from './keys';
import { addressOrder, idInstance, pubOrder } from './serializer';

export interface Authority {
  weight_threshold: number;
  account_auths: [string, number][];
  key_auths: [string, number][];
  address_auths: [string, number][];
}

export const MAX_WEIGHT = 65535;
export const MAX_THRESHOLD = 0xffffffff;
export const DEFAULT_MAX_MEMBERSHIP = 10;

export function cloneAuthority(a: Partial<Authority> | null | undefined): Authority {
  return {
    weight_threshold: Number(a?.weight_threshold ?? 1),
    account_auths: (a?.account_auths ?? []).map(([k, w]) => [String(k), Number(w)] as [string, number]),
    key_auths: (a?.key_auths ?? []).map(([k, w]) => [String(k), Number(w)] as [string, number]),
    address_auths: (a?.address_auths ?? []).map(([k, w]) => [String(k), Number(w)] as [string, number]),
  };
}

function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

function sortAuthPairs(rows: [string, number][], order: (key: string) => Uint8Array | number): [string, number][] {
  return [...rows].sort((left, right) => {
    const a = order(left[0]), b = order(right[0]);
    if (a instanceof Uint8Array && b instanceof Uint8Array) return cmpBytes(a, b);
    const x = Number(a), y = Number(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/**
 * Canonical Graphene / BitShares `flat_map` order used by `src/lib/serializer.ts`:
 * account ids by numeric instance, public keys by ripemd160(sha512(pubkey)),
 * addresses by the 20 raw address bytes. Returns a new object and leaves `a` unchanged
 * so UI drafts can keep the user's editing order.
 */
export function sortAuthority(a: Authority): Authority {
  return {
    weight_threshold: Number(a.weight_threshold),
    account_auths: sortAuthPairs(a.account_auths ?? [], idInstance),
    key_auths: sortAuthPairs(a.key_auths ?? [], pubOrder),
    address_auths: sortAuthPairs(a.address_auths ?? [], addressOrder),
  };
}

/** Clone then sort: the authority JSON that should be placed on a transaction. */
export function canonicalAuthority(a: Partial<Authority> | null | undefined): Authority {
  return sortAuthority(cloneAuthority(a));
}

export function totalWeight(a: Authority): number {
  return [...a.account_auths, ...a.key_auths, ...a.address_auths].reduce((s, [, w]) => s + Number(w), 0);
}

/** Throws a Chinese message when the authority could never be satisfied or is malformed. */
export function validateAuthority(a: Authority, opts: { prefix: string; label: string; selfId?: string; maxMembership?: number }): void {
  const L = opts.label;
  const th = Number(a.weight_threshold);
  if (!Number.isInteger(th) || th < 1 || th > MAX_THRESHOLD) throw new Error(`${L}:阈值必须是 ≥ 1 的整数`);
  const members = a.account_auths.length + a.key_auths.length + a.address_auths.length;
  if (members === 0) throw new Error(`${L}:至少需要一个公钥或账户`);
  const max = opts.maxMembership ?? DEFAULT_MAX_MEMBERSHIP;
  if (members > max) throw new Error(`${L}:成员数 ${members} 超过链上上限 ${max}`);
  if (a.address_auths.length) throw new Error(`${L}:不支持地址权限 (address_auths)`);
  const seenK = new Set<string>();
  for (const [k, w] of a.key_auths) {
    let p: { prefix: string };
    try { p = parsePublicKey(k); } catch { throw new Error(`${L}:公钥格式无效 ${k}`); }
    if (p.prefix !== opts.prefix) throw new Error(`${L}:公钥前缀应为 ${opts.prefix}`);
    if (seenK.has(k)) throw new Error(`${L}:公钥重复 ${k}`);
    seenK.add(k);
    checkWeight(w, L);
  }
  const seenA = new Set<string>();
  for (const [id, w] of a.account_auths) {
    if (!/^1\.2\.\d+$/.test(id)) throw new Error(`${L}:账户 ID 无效 ${id}`);
    if (opts.selfId && id === opts.selfId) throw new Error(`${L}:不能把账户自己加入自己的权限`);
    if (seenA.has(id)) throw new Error(`${L}:账户重复 ${id}`);
    seenA.add(id);
    checkWeight(w, L);
  }
  if (totalWeight(a) < th) throw new Error(`${L}:权重合计 ${totalWeight(a)} 小于阈值 ${th},该权限将永远无法满足`);
}

function checkWeight(w: number, L: string) {
  if (!Number.isInteger(Number(w)) || Number(w) < 1 || Number(w) > MAX_WEIGHT) throw new Error(`${L}:权重必须是 1–${MAX_WEIGHT} 的整数`);
}

/**
 * Weight the wallet can provide on its own: keys it holds plus accounts it fully controls
 * (one level, through their active authority as the chain does for nested accounts).
 */
export function walletWeight(a: Authority, walletPubs: Set<string>, controlledAccounts: Set<string> = new Set()): number {
  let s = 0;
  for (const [k, w] of a.key_auths) if (walletPubs.has(k)) s += Number(w);
  for (const [id, w] of a.account_auths) if (controlledAccounts.has(id)) s += Number(w);
  return s;
}

export function walletControls(a: Authority, walletPubs: Set<string>, controlledAccounts?: Set<string>): boolean {
  return walletWeight(a, walletPubs, controlledAccounts) >= Number(a.weight_threshold);
}

export function sameAuthority(a: Authority, b: Authority): boolean {
  const norm = (x: Authority) => JSON.stringify({
    t: Number(x.weight_threshold),
    a: [...x.account_auths].map(([k, w]) => `${k}:${w}`).sort(),
    k: [...x.key_auths].map(([k, w]) => `${k}:${w}`).sort(),
  });
  return norm(a) === norm(b);
}

export interface AuthorityDiffLine { kind: 'add' | 'remove' | 'weight' | 'threshold'; what: string; from?: number; to?: number }

export function diffAuthority(before: Authority, after: Authority): AuthorityDiffLine[] {
  const out: AuthorityDiffLine[] = [];
  if (Number(before.weight_threshold) !== Number(after.weight_threshold)) {
    out.push({ kind: 'threshold', what: 'threshold', from: Number(before.weight_threshold), to: Number(after.weight_threshold) });
  }
  const cmp = (b: [string, number][], a: [string, number][]) => {
    const bm = new Map(b.map(([k, w]) => [k, Number(w)]));
    const am = new Map(a.map(([k, w]) => [k, Number(w)]));
    for (const [k, w] of bm) {
      if (!am.has(k)) out.push({ kind: 'remove', what: k, from: w });
      else if (am.get(k) !== w) out.push({ kind: 'weight', what: k, from: w, to: am.get(k) });
    }
    for (const [k, w] of am) if (!bm.has(k)) out.push({ kind: 'add', what: k, to: w });
  };
  cmp(before.account_auths, after.account_auths);
  cmp(before.key_auths, after.key_auths);
  return out;
}

/** Phrase the user must type when the change removes the wallet's own control of the account. */
export const LOSE_CONTROL_PHRASE = 'I UNDERSTAND';

/** Proposal defaults (seconds). */
export const PROPOSAL_DEFAULT_LIFETIME = 3 * 86400;
export const PROPOSAL_AUTHORITY_REVIEW = 3600;

/**
 * Review period rule (bitshares-core proposal_create_evaluator): required and ≥ the chain's
 * committee_proposal_review_period when the proposal needs committee-account authority;
 * otherwise optional. Always strictly less than the proposal's lifetime.
 */
export function checkReviewPeriod(opts: { reviewSeconds: number | null; lifetimeSeconds: number; needsCommittee: boolean; committeeMin: number }): void {
  const { reviewSeconds: r, lifetimeSeconds, needsCommittee, committeeMin } = opts;
  if (r != null && (!Number.isInteger(r) || r < 0)) throw new Error('审核期必须是非负整数(秒)');
  if (needsCommittee) {
    if (r == null) throw new Error(`涉及理事会账户的提案必须设置审核期,至少 ${committeeMin} 秒`);
    if (r < committeeMin) throw new Error(`审核期至少 ${committeeMin} 秒`);
  }
  if (r != null && r >= lifetimeSeconds) throw new Error('审核期必须短于提案有效期');
}
