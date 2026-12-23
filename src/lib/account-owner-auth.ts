/**
 * Recursive owner-authority coverage for high-risk account operations.
 *
 * Matches bitshares-core `sign_state::check_authority`: an `account_auths`
 * member is approved when that member's active authority is satisfied.
 * Active itself may be satisfied by the same account's owner authority.
 * Temporary secrets stay in memory: callers wipe the returned private keys.
 */
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import type { Authority } from './authority';
import { bytesToHex, wipe } from './bytes';
import { deriveBrainKeySet } from './brain-key';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString, wifToPrivateKey } from './keys';
import { MAX_AUTHORITY_DEPTH, type ChainAuthMap } from './multisig-sign';
import { resolveKeyMaterial, type VaultKeyMaterial } from './sign-auth';

const TEMP_ACCOUNT = '1.2.4';

export interface OwnerSecretKey {
  priv: Uint8Array;
  pub: string;
}

function thresholdOf(auth: Authority | null | undefined): number {
  return Math.max(0, Number(auth?.weight_threshold ?? 0));
}

function authOf(chain: ChainAuthMap, accountId: string, role: 'owner' | 'active'): Authority | null {
  const row = chain.get(accountId);
  if (!row) return null;
  return role === 'owner' ? row.owner : row.active;
}

function visitKey(accountId: string, role: 'owner' | 'active'): string {
  return `${accountId}:${role}`;
}

/** Nested members are approved by the member's active authority, including via that member's owner. */
function memberApproved(
  accountId: string,
  pubs: ReadonlySet<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): boolean {
  return activeSatisfied(accountId, pubs, chain, depth, visiting);
}

function authorityObjectWeight(
  auth: Authority,
  pubs: ReadonlySet<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): number {
  let weight = 0;
  for (const [pub, w] of auth.key_auths ?? []) {
    const n = Number(w);
    if (n > 0 && pubs.has(String(pub))) weight += n;
  }
  for (const [member, w] of auth.account_auths ?? []) {
    const n = Number(w);
    if (n <= 0) continue;
    if (memberApproved(String(member), pubs, chain, depth + 1, visiting)) weight += n;
  }
  return weight;
}

function authorityObjectSatisfied(
  auth: Authority | null,
  pubs: ReadonlySet<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): boolean {
  if (!auth) return false;
  const th = thresholdOf(auth);
  if (th === 0) return true;
  return authorityObjectWeight(auth, pubs, chain, depth, visiting) >= th;
}

function ownerSatisfied(
  accountId: string,
  pubs: ReadonlySet<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): boolean {
  if (accountId === TEMP_ACCOUNT) return true;
  if (depth > MAX_AUTHORITY_DEPTH) return false;
  const mark = visitKey(accountId, 'owner');
  if (visiting.has(mark)) return false;
  visiting.add(mark);
  const ok = authorityObjectSatisfied(authOf(chain, accountId, 'owner'), pubs, chain, depth, visiting);
  visiting.delete(mark);
  return ok;
}

function activeSatisfied(
  accountId: string,
  pubs: ReadonlySet<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): boolean {
  if (accountId === TEMP_ACCOUNT) return true;
  if (depth > MAX_AUTHORITY_DEPTH) return false;
  const mark = visitKey(accountId, 'active');
  if (visiting.has(mark)) return false;
  visiting.add(mark);
  const activeOk = authorityObjectSatisfied(authOf(chain, accountId, 'active'), pubs, chain, depth, visiting);
  const ok = activeOk || ownerSatisfied(accountId, pubs, chain, depth, visiting);
  visiting.delete(mark);
  return ok;
}

export function ownerAuthorityCovered(accountId: string, pubs: ReadonlySet<string>, chain: ChainAuthMap): boolean {
  return ownerSatisfied(accountId, pubs, chain, 0, new Set());
}

function ownerAuthorityWeight(accountId: string, pubs: ReadonlySet<string>, chain: ChainAuthMap): number {
  const auth = authOf(chain, accountId, 'owner');
  if (!auth) return 0;
  return authorityObjectWeight(auth, pubs, chain, 0, new Set([visitKey(accountId, 'owner')]));
}

function collectAuthPubs(
  auth: Authority | null,
  pubs: Set<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): void {
  if (!auth || depth > MAX_AUTHORITY_DEPTH) return;
  for (const [pub] of auth.key_auths ?? []) pubs.add(String(pub));
  for (const [member] of auth.account_auths ?? []) {
    collectActiveControlPubs(String(member), pubs, chain, depth + 1, visiting);
  }
}

function collectActiveControlPubs(
  accountId: string,
  pubs: Set<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): void {
  if (!accountId || accountId === TEMP_ACCOUNT || depth > MAX_AUTHORITY_DEPTH) return;
  const mark = visitKey(accountId, 'active');
  if (visiting.has(mark)) return;
  visiting.add(mark);
  collectAuthPubs(authOf(chain, accountId, 'active'), pubs, chain, depth, visiting);
  collectOwnerControlPubs(accountId, pubs, chain, depth, visiting);
  visiting.delete(mark);
}

function collectOwnerControlPubs(
  accountId: string,
  pubs: Set<string>,
  chain: ChainAuthMap,
  depth: number,
  visiting: Set<string>,
): void {
  if (!accountId || accountId === TEMP_ACCOUNT || depth > MAX_AUTHORITY_DEPTH) return;
  const mark = visitKey(accountId, 'owner');
  if (visiting.has(mark)) return;
  visiting.add(mark);
  collectAuthPubs(authOf(chain, accountId, 'owner'), pubs, chain, depth, visiting);
  visiting.delete(mark);
}

/** Public keys that can contribute to the parent owner authority under the chain rule. */
export function pubsForOwnerControl(accountId: string, chain: ChainAuthMap): Set<string> {
  const pubs = new Set<string>();
  collectOwnerControlPubs(accountId, pubs, chain, 0, new Set());
  return pubs;
}

export function selectOwnerControlPrivs(
  accountId: string,
  keys: VaultKeyMaterial[],
  prefix: string,
  chain: ChainAuthMap,
): { privHex: string; derivedPub: string }[] {
  const tree = pubsForOwnerControl(accountId, chain);
  const resolved = resolveKeyMaterial(keys, prefix);
  const candidates: { privHex: string; derivedPub: string }[] = [];
  const seen = new Set<string>();
  for (const k of resolved) {
    if (!tree.has(k.derivedPub) || seen.has(k.derivedPub)) continue;
    seen.add(k.derivedPub);
    candidates.push({ privHex: k.privHex, derivedPub: k.derivedPub });
  }
  const selected: { privHex: string; derivedPub: string }[] = [];
  const have = new Set<string>();
  if (ownerAuthorityCovered(accountId, have, chain)) return [];
  let progressed = true;
  while (progressed && !ownerAuthorityCovered(accountId, have, chain)) {
    progressed = false;
    const before = ownerAuthorityWeight(accountId, have, chain);
    for (let i = 0; i < candidates.length; i++) {
      const k = candidates[i]!;
      have.add(k.derivedPub);
      const after = ownerAuthorityWeight(accountId, have, chain);
      if (after > before || ownerAuthorityCovered(accountId, have, chain)) {
        selected.push(k);
        candidates.splice(i, 1);
        progressed = true;
        break;
      }
      have.delete(k.derivedPub);
    }
  }
  return ownerAuthorityCovered(accountId, have, chain) ? selected : [];
}

export interface OwnerControlSaveMatch {
  id: string;
  role: 'owner' | 'active';
  pub: string;
}

/** Keys that actually sit in an authority used by the chain owner check. */
export function matchOwnerControlSaveKeys(chain: ChainAuthMap, pubs: Iterable<string>): OwnerControlSaveMatch[] {
  const want = new Set(pubs);
  const out: OwnerControlSaveMatch[] = [];
  for (const [id, row] of chain) {
    if (!row) continue;
    for (const role of ['owner', 'active'] as const) {
      const auth = role === 'owner' ? row.owner : row.active;
      for (const [pub] of auth.key_auths ?? []) {
        if (want.has(String(pub))) out.push({ id, role, pub: String(pub) });
      }
    }
  }
  return out;
}

function looksLikeWif(secret: string): boolean {
  return /^5[1-9A-HJ-NP-Za-km-z]{50}$/.test(secret.trim());
}

function pushKey(out: OwnerSecretKey[], seen: Set<string>, priv: Uint8Array, prefix: string) {
  const copy = Uint8Array.from(priv);
  try {
    const pub = publicKeyToString(publicKeyFromPrivate(copy), prefix);
    if (seen.has(pub)) {
      wipe(copy);
      return;
    }
    seen.add(pub);
    out.push({ priv: copy, pub });
  } catch {
    wipe(copy);
  }
}

/**
 * Derive candidate owner keys from a WIF, mnemonic / brain key, or
 * account-name + password / 12-word phrase. `accountNames` should include
 * every account in the owner authority tree so a nested member's phrase works.
 */
export async function deriveOwnerSecretKeys(opts: {
  secret: string;
  prefix: string;
  accountNames: string[];
}): Promise<OwnerSecretKey[]> {
  const secret = String(opts.secret ?? '').trim();
  if (!secret) throw new Error('请输入 owner 私钥或助记词');
  const out: OwnerSecretKey[] = [];
  const seen = new Set<string>();
  if (looksLikeWif(secret)) {
    const priv = wifToPrivateKey(secret);
    try {
      pushKey(out, seen, priv, opts.prefix);
    } finally {
      wipe(priv);
    }
    if (!out.length) throw new Error('无效私钥');
    return out;
  }
  const words = secret.split(/\s+/).filter(Boolean);
  const canon = words.map((w) => w.toLowerCase()).join(' ');
  const brainInput = words.length >= 2 ? canon : secret;
  try {
    const derived = await deriveBrainKeySet(brainInput);
    for (const row of derived) {
      try { pushKey(out, seen, row.priv, opts.prefix); }
      finally { wipe(row.priv); }
    }
  } catch {
    /* not a usable brain key; still try the account-name rule below */
  }
  const password = words.length === 12 && words.every((w) => /^[a-zA-Z]+$/.test(w)) && validateMnemonic(canon, wordlist)
    ? canon
    : secret;
  for (const name of opts.accountNames) {
    const n = String(name ?? '').trim().toLowerCase();
    if (!n) continue;
    const keys = deriveAccountKeys(n, password);
    try {
      pushKey(out, seen, keys.owner, opts.prefix);
      pushKey(out, seen, keys.active, opts.prefix);
      pushKey(out, seen, keys.memo, opts.prefix);
    } finally {
      wipe(keys.owner); wipe(keys.active); wipe(keys.memo);
    }
  }
  if (!out.length) throw new Error('无法从输入内容派生可用私钥');
  return out;
}

export function wipeOwnerSecretKeys(keys: OwnerSecretKey[] | null | undefined): void {
  if (!keys) return;
  for (const k of keys) wipe(k.priv);
}

export function ownerSecretMaterial(keys: OwnerSecretKey[], accountId: string): VaultKeyMaterial[] {
  return keys.map((k) => ({
    accountId,
    role: 'owner' as const,
    privHex: bytesToHex(k.priv),
    storedPub: k.pub,
    source: 'main' as const,
  }));
}

export function pubsOfOwnerSecret(keys: OwnerSecretKey[]): string[] {
  return keys.map((k) => k.pub);
}
