/**
 * Nested account-authority walking and dApp signer matching.
 *
 * A required account may be a multisig this origin never connected. Signing is
 * allowed when an authorized non-watch member can contribute weight through
 * account_auths / key_auths. Cycles are ignored and nesting is depth-capped.
 */
import type { Authority } from './authority';
import { biError } from './amount';
import { errorEnOf } from './error-en';
import {
  OWNER_PASSWORD_MESSAGE, resolveKeyMaterial, type ChainAccountAuth, type VaultKeyMaterial,
} from './sign-auth';

export const MAX_AUTHORITY_DEPTH = 8;
export const MAX_AUTHORITY_ACCOUNTS = 64;
export const PARTIAL_WEIGHT_ZH = '部分签名，权重尚不足阈值，不能直接广播';
export const PARTIAL_WEIGHT_EN = 'Partial signature: weight is still below the threshold, so this transaction cannot be broadcast yet.';

export type AuthRole = 'active' | 'owner';
export type ChainAuthMap = ReadonlyMap<string, ChainAccountAuth | null>;

export interface DappAccountRef {
  id: string;
  name: string;
  watchOnly: boolean;
  pubs: { role: 'owner' | 'active' | 'memo'; pub: string }[];
  hasOwnerKey?: boolean;
}

export interface AuthorityNeed {
  accountId: string;
  role: AuthRole;
  threshold: number;
  have: number;
  enough: boolean;
}

export interface MemberSignLine {
  signerId: string;
  requiredId: string;
  role: AuthRole;
}

export interface DappAssessResult {
  privs: { privHex: string; derivedPub: string }[];
  needsOwner: boolean;
  needsOwnerIds: string[];
  weightSatisfied: boolean;
  refuseSign?: string;
  refuseBroadcast?: string;
  noteZh: string;
  noteEn: string;
  accounts: AuthorityNeed[];
  members: MemberSignLine[];
}

const TEMP_ACCOUNT = '1.2.4';

function thresholdOf(auth: Authority | null | undefined): number {
  return Math.max(0, Number(auth?.weight_threshold ?? 0));
}

function authOf(chain: ChainAuthMap, accountId: string, role: AuthRole): Authority | null {
  const row = chain.get(accountId);
  if (!row) return null;
  return role === 'owner' ? row.owner : row.active;
}

function visitKey(accountId: string, role: AuthRole): string {
  return `${accountId}:${role}`;
}

/**
 * Weight recovered pubs currently provide toward one authority, walking nested
 * account_auths. A nested member counts only when that member's matching
 * authority is itself satisfied. Owner can satisfy an active requirement.
 */
export function authorityWeight(
  accountId: string,
  role: AuthRole,
  pubs: ReadonlySet<string>,
  chain: ChainAuthMap,
  depth = 0,
  visiting: Set<string> = new Set(),
): number {
  if (accountId === TEMP_ACCOUNT) return thresholdOf(authOf(chain, accountId, role)) || 1;
  if (depth > MAX_AUTHORITY_DEPTH) return 0;
  const key = visitKey(accountId, role);
  if (visiting.has(key)) return 0;
  const auth = authOf(chain, accountId, role);
  if (!auth) return 0;
  visiting.add(key);
  let weight = 0;
  for (const [pub, w] of auth.key_auths ?? []) {
    const n = Number(w);
    if (n > 0 && pubs.has(String(pub))) weight += n;
  }
  for (const [member, w] of auth.account_auths ?? []) {
    const n = Number(w);
    if (n <= 0) continue;
    if (authoritySatisfied(String(member), role, pubs, chain, depth + 1, visiting)) weight += n;
  }
  visiting.delete(key);
  return weight;
}

export function authoritySatisfied(
  accountId: string,
  role: AuthRole,
  pubs: ReadonlySet<string>,
  chain: ChainAuthMap,
  depth = 0,
  visiting: Set<string> = new Set(),
): boolean {
  if (accountId === TEMP_ACCOUNT) return true;
  const auth = authOf(chain, accountId, role);
  if (!auth) return false;
  const th = thresholdOf(auth);
  if (th === 0) return true;
  if (authorityWeight(accountId, role, pubs, chain, depth, visiting) >= th) return true;
  if (role === 'active') {
    const owner = authOf(chain, accountId, 'owner');
    if (owner && thresholdOf(owner) > 0 && authorityWeight(accountId, 'owner', pubs, chain, depth, visiting) >= thresholdOf(owner)) {
      return true;
    }
  }
  return false;
}

/** Public keys that appear in the authority tree and can contribute weight. */
export function pubsInAuthorityTree(
  accountId: string,
  role: AuthRole,
  chain: ChainAuthMap,
  depth = 0,
  visiting: Set<string> = new Set(),
  out: Set<string> = new Set(),
): Set<string> {
  if (depth > MAX_AUTHORITY_DEPTH) return out;
  const key = visitKey(accountId, role);
  if (visiting.has(key)) return out;
  const auth = authOf(chain, accountId, role);
  if (!auth) return out;
  visiting.add(key);
  for (const [pub] of auth.key_auths ?? []) out.add(String(pub));
  for (const [member] of auth.account_auths ?? []) {
    pubsInAuthorityTree(String(member), role, chain, depth + 1, visiting, out);
  }
  if (role === 'active') pubsInAuthorityTree(accountId, 'owner', chain, depth, visiting, out);
  visiting.delete(key);
  return out;
}

/** Nested account ids reachable from the seed authorities, including the seeds. */
export function collectAuthorityAccountIds(
  seeds: { id: string; role: AuthRole }[],
  lookup: (id: string) => ChainAccountAuth | null | undefined,
): string[] {
  const seen = new Set<string>();
  const walk = (id: string, role: AuthRole, depth: number, visiting: Set<string>) => {
    if (!id || id === TEMP_ACCOUNT || depth > MAX_AUTHORITY_DEPTH) return;
    const mark = visitKey(id, role);
    if (visiting.has(mark)) return;
    if (seen.size >= MAX_AUTHORITY_ACCOUNTS && !seen.has(id)) return;
    seen.add(id);
    const row = lookup(id);
    if (!row) return;
    visiting.add(mark);
    const auth = role === 'owner' ? row.owner : row.active;
    for (const [member] of auth.account_auths ?? []) walk(String(member), role, depth + 1, visiting);
    if (role === 'active') walk(id, 'owner', depth, visiting);
    visiting.delete(mark);
  };
  for (const s of seeds) walk(s.id, s.role, 0, new Set());
  return [...seen];
}

export function resolveDappSigners(permitted: DappAccountRef[], requested?: string[]): DappAccountRef[] {
  const byId = new Map(permitted.map((a) => [a.id, a]));
  if (!requested) return permitted.filter((a) => !a.watchOnly);
  const out: DappAccountRef[] = [];
  for (const id of requested) {
    const acc = byId.get(id);
    if (!acc) throw new Error(`账户 ${id} 未授权给此站点`);
    if (acc.watchOnly) throw new Error(`账户 ${id} 在钱包中没有私钥`);
    out.push(acc);
  }
  if (!out.length) throw new Error('没有可用于签名的已授权账户');
  return out;
}

function pubsOfAccounts(accounts: DappAccountRef[], includeOwner: boolean): Set<string> {
  const out = new Set<string>();
  for (const a of accounts) {
    if (a.watchOnly) continue;
    for (const p of a.pubs) {
      if (p.role === 'owner' && !includeOwner) continue;
      out.add(p.pub);
    }
  }
  return out;
}

function contributingWeight(
  accountId: string, role: AuthRole, pubs: ReadonlySet<string>, chain: ChainAuthMap,
): number {
  const active = authorityWeight(accountId, role, pubs, chain);
  if (role === 'owner') return active;
  return Math.max(active, authorityWeight(accountId, 'owner', pubs, chain));
}

/** Owner requirements that involve this wallet, this origin, or the accounts that will sign. */
export function localOwnerRequirementIds(
  requiredOwner: string[],
  localAccountIds: Iterable<string>,
  chain?: ChainAuthMap,
): string[] {
  const local = new Set([...localAccountIds].filter((id) => id && id !== TEMP_ACCOUNT));
  const out: string[] = [];
  for (const id of requiredOwner) {
    if (!id || id === TEMP_ACCOUNT) continue;
    if (local.has(id)) {
      out.push(id);
      continue;
    }
    if (!chain) continue;
    const tree = collectAuthorityAccountIds([{ id, role: 'owner' }], (accountId) => chain.get(accountId) ?? null);
    if (tree.some((accountId) => local.has(accountId))) out.push(id);
  }
  return [...new Set(out)];
}

export function activeOnlyOwnerBlocked(
  requiredOwner: string[],
  localAccountIds: Iterable<string>,
  chain?: ChainAuthMap,
): boolean {
  return localOwnerRequirementIds(requiredOwner, localAccountIds, chain).length > 0;
}

/**
 * Allow the request when each required account is either a directly authorized
 * signing account, or an authorized member can contribute weight on chain.
 * With `allowForeignOwner`, owner requirements that do not involve a local
 * account are left to other signers.
 */
export function assertDappAuthoritiesAllowed(opts: {
  requiredActive: string[];
  requiredOwner: string[];
  permitted: DappAccountRef[];
  signers: DappAccountRef[];
  chain: ChainAuthMap;
  allowForeignOwner?: boolean;
  localAccountIds?: Iterable<string>;
}): void {
  const permittedIds = new Set(opts.permitted.map((a) => a.id));
  const signerPubs = pubsOfAccounts(opts.signers, true);
  const localIds = opts.localAccountIds ?? [...opts.permitted.map((a) => a.id), ...opts.signers.map((a) => a.id)];
  const ownerNeeds = opts.allowForeignOwner
    ? localOwnerRequirementIds(opts.requiredOwner, localIds, opts.chain)
    : opts.requiredOwner;
  const needs: { id: string; role: AuthRole }[] = [
    ...ownerNeeds.filter((id) => id !== TEMP_ACCOUNT).map((id) => ({ id, role: 'owner' as const })),
    ...opts.requiredActive.filter((id) => id !== TEMP_ACCOUNT && !opts.requiredOwner.includes(id)).map((id) => ({ id, role: 'active' as const })),
  ];
  for (const need of needs) {
    const direct = opts.signers.find((a) => a.id === need.id);
    const weight = contributingWeight(need.id, need.role, signerPubs, opts.chain);
    if (direct && weight > 0) continue;
    if (weight > 0) continue;
    if (!permittedIds.has(need.id)) throw new Error(`账户 ${need.id} 未授权给此站点`);
    const listed = opts.permitted.find((a) => a.id === need.id);
    if (!listed || listed.watchOnly) throw new Error(`账户 ${need.id} 在钱包中没有私钥`);
    throw new Error(`当前站点已授权账户无法为账户 ${need.id} 提供签名权重`);
  }
}

function needsSatisfied(needs: { id: string; role: AuthRole }[], pubs: ReadonlySet<string>, chain: ChainAuthMap): boolean {
  return needs.every((need) => authoritySatisfied(need.id, need.role, pubs, chain)
    || (need.role === 'active' && authoritySatisfied(need.id, 'owner', pubs, chain)));
}

function weightScore(needs: { id: string; role: AuthRole }[], pubs: ReadonlySet<string>, chain: ChainAuthMap): number {
  return needs.reduce((s, need) => s + contributingWeight(need.id, need.role, pubs, chain), 0);
}

/** Add keys that raise weight; stop once every required authority is satisfied. */
function pickWeightKeys(
  needs: { id: string; role: AuthRole }[],
  chain: ChainAuthMap,
  candidates: { privHex: string; derivedPub: string }[],
  existing: ReadonlySet<string>,
): { privHex: string; derivedPub: string }[] {
  const pubs = new Set(existing);
  if (!needs.length || needsSatisfied(needs, pubs, chain)) return [];
  const selected: { privHex: string; derivedPub: string }[] = [];
  const unused = [...candidates];
  let progressed = true;
  while (progressed && !needsSatisfied(needs, pubs, chain)) {
    progressed = false;
    for (let i = 0; i < unused.length; i++) {
      const k = unused[i]!;
      const before = weightScore(needs, pubs, chain);
      pubs.add(k.derivedPub);
      const after = weightScore(needs, pubs, chain);
      if (after > before) {
        selected.push(k);
        unused.splice(i, 1);
        progressed = true;
        break;
      }
      pubs.delete(k.derivedPub);
    }
  }
  return selected;
}

function heldPubsFromKeys(keys: VaultKeyMaterial[], prefix: string, ownerUnlocked: boolean, signerIds: Set<string>): {
  main: Set<string>; owner: Set<string>; resolved: ReturnType<typeof resolveKeyMaterial>;
} {
  const resolved = resolveKeyMaterial(keys.filter((k) => signerIds.has(k.accountId)), prefix);
  const main = new Set<string>();
  const owner = new Set<string>();
  for (const k of resolved) {
    if (k.source === 'owner') owner.add(k.derivedPub);
    else main.add(k.derivedPub);
  }
  if (!ownerUnlocked) {
    /* owner pubs stay listed for the password prompt, but are not used yet */
  }
  return { main, owner, resolved };
}

export function assessDappSigning(input: {
  activeIds: string[];
  ownerIds: string[];
  chain: ChainAuthMap;
  prefix: string;
  existingPubs: Iterable<string>;
  signerAccountIds: Iterable<string>;
  signers?: DappAccountRef[];
  ownerUnlocked: boolean;
  keys?: VaultKeyMaterial[];
  mainPubs?: Iterable<string>;
  ownerPubs?: Iterable<string>;
  accountsWithOwnerKey?: Iterable<string>;
}): DappAssessResult {
  const signerIds = new Set(input.signerAccountIds);
  const existing = new Set(input.existingPubs);
  const usingKeys = input.keys != null;
  const fromKeys = usingKeys ? heldPubsFromKeys(input.keys!, input.prefix, input.ownerUnlocked, signerIds) : null;
  const mainPubs = new Set(usingKeys ? fromKeys!.main : (input.mainPubs ?? []));
  const ownerPubs = new Set(
    usingKeys && input.ownerUnlocked
      ? fromKeys!.owner
      : [...(input.ownerPubs ?? []), ...(usingKeys ? fromKeys!.owner : [])],
  );
  const nowPubs = new Set([...existing, ...mainPubs, ...(input.ownerUnlocked ? ownerPubs : [])]);
  const withOwner = new Set([...existing, ...mainPubs, ...ownerPubs]);
  const ownerAccounts = new Set(input.accountsWithOwnerKey ?? []);

  const needs: { id: string; role: AuthRole }[] = [
    ...input.ownerIds.filter((id) => id !== TEMP_ACCOUNT).map((id) => ({ id, role: 'owner' as const })),
    ...input.activeIds.filter((id) => id !== TEMP_ACCOUNT && !input.ownerIds.includes(id)).map((id) => ({ id, role: 'active' as const })),
  ];

  const treePubs = new Set<string>();
  for (const need of needs) {
    for (const pub of pubsInAuthorityTree(need.id, need.role, input.chain)) treePubs.add(pub);
  }

  const accounts: AuthorityNeed[] = [];
  const members: MemberSignLine[] = [];
  const needsOwnerIds: string[] = [];
  const noteZh: string[] = [];
  const noteEn: string[] = [];
  let hardZh = '';
  let hardEn = '';
  let needsOwner = false;
  let weightSatisfied = needs.length === 0;

  if (needs.length) weightSatisfied = true;
  for (const need of needs) {
    const chain = input.chain.get(need.id);
    if (chain == null) {
      hardZh = `无法读取账户 ${need.id} 的链上权限，已取消签名，不会广播。`;
      hardEn = `Could not read on-chain authority for ${need.id}. Signing was cancelled and nothing will be broadcast.`;
      accounts.push({ accountId: need.id, role: need.role, threshold: 0, have: 0, enough: false });
      weightSatisfied = false;
      continue;
    }
    const auth = need.role === 'owner' ? chain.owner : chain.active;
    const th = thresholdOf(auth);
    const have = contributingWeight(need.id, need.role, nowPubs, input.chain);
    const haveOwner = contributingWeight(need.id, need.role, withOwner, input.chain);
    const enough = authoritySatisfied(need.id, need.role, nowPubs, input.chain)
      || (need.role === 'active' && authoritySatisfied(need.id, 'owner', nowPubs, input.chain));
    const enoughOwner = authoritySatisfied(need.id, need.role, withOwner, input.chain)
      || (need.role === 'active' && authoritySatisfied(need.id, 'owner', withOwner, input.chain));
    accounts.push({ accountId: need.id, role: need.role, threshold: th, have, enough });
    if (!enough) weightSatisfied = false;
    const mainHave = contributingWeight(need.id, need.role, new Set([...existing, ...mainPubs]), input.chain);
    if (mainHave <= 0 && !input.ownerUnlocked && (haveOwner > 0 || ownerAccounts.size > 0) && enoughOwner) {
      needsOwner = true;
      needsOwnerIds.push(need.id);
    }
    noteZh.push(`账户 ${need.id} 的 ${need.role} 权限：阈值 ${th}，当前权重 ${have}（含交易中已有签名与本次将追加的签名）。`);
    noteEn.push(`Account ${need.id} ${need.role} authority: threshold ${th}, current weight ${have} (existing signatures plus signatures this wallet will add).`);
  }

  const candidates: { privHex: string; derivedPub: string }[] = [];
  if (fromKeys) {
    const seen = new Set<string>();
    for (const k of fromKeys.resolved) {
      if (k.source === 'owner' && !input.ownerUnlocked) continue;
      if (!treePubs.has(k.derivedPub) || existing.has(k.derivedPub) || seen.has(k.derivedPub)) continue;
      seen.add(k.derivedPub);
      candidates.push({ privHex: k.privHex, derivedPub: k.derivedPub });
    }
  } else {
    for (const pub of [...mainPubs, ...(input.ownerUnlocked ? ownerPubs : [])]) {
      if (treePubs.has(pub) && !existing.has(pub)) candidates.push({ privHex: '', derivedPub: pub });
    }
  }
  const selected = pickWeightKeys(needs, input.chain, candidates, existing);
  const signedPubs = new Set([...existing, ...selected.map((k) => k.derivedPub)]);
  weightSatisfied = needs.length === 0 || needsSatisfied(needs, signedPubs, input.chain);
  for (const row of accounts) {
    row.have = contributingWeight(row.accountId, row.role, signedPubs, input.chain);
    row.enough = authoritySatisfied(row.accountId, row.role, signedPubs, input.chain)
      || (row.role === 'active' && authoritySatisfied(row.accountId, 'owner', signedPubs, input.chain));
  }

  const canContributeNow = [...mainPubs, ...(input.ownerUnlocked ? ownerPubs : [])].some((p) => treePubs.has(p));
  const canContributeOwner = [...ownerPubs].some((p) => treePubs.has(p));
  if (!hardZh && !canContributeNow && !input.ownerUnlocked && canContributeOwner) {
    needsOwner = true;
  }
  if (!hardZh && !canContributeNow && (input.ownerUnlocked || !canContributeOwner) && selected.length === 0) {
    const already = [...existing].some((p) => treePubs.has(p) && (mainPubs.has(p) || ownerPubs.has(p)));
    if (!already) {
      hardZh = '当前站点已授权账户没有可为此交易提供权重的私钥';
      hardEn = 'No authorized account on this site has a private key that can add weight to this transaction';
    }
  }

  const pubsByAccount = new Map<string, Set<string>>();
  if (fromKeys) {
    for (const k of fromKeys.resolved) {
      const set = pubsByAccount.get(k.accountId) ?? new Set<string>();
      set.add(k.derivedPub);
      pubsByAccount.set(k.accountId, set);
    }
  }
  for (const s of input.signers ?? []) {
    const set = pubsByAccount.get(s.id) ?? new Set<string>();
    for (const p of s.pubs) set.add(p.pub);
    pubsByAccount.set(s.id, set);
  }
  for (const signerId of signerIds) {
    const signerPubs = pubsByAccount.get(signerId) ?? new Set<string>();
    for (const need of needs) {
      if (signerId === need.id) continue;
      const tree = pubsInAuthorityTree(need.id, need.role, input.chain);
      if (![...signerPubs].some((p) => tree.has(p))) continue;
      members.push({ signerId, requiredId: need.id, role: need.role });
    }
  }

  if (!weightSatisfied && !hardZh) {
    noteZh.push(PARTIAL_WEIGHT_ZH);
    noteEn.push(PARTIAL_WEIGHT_EN);
  }

  const refuseBroadcast = hardZh || (!weightSatisfied ? PARTIAL_WEIGHT_ZH : undefined);
  const refuseSign = hardZh || undefined;
  return {
    privs: needsOwner || hardZh ? [] : selected.filter((k) => k.privHex),
    needsOwner: !hardZh && needsOwner,
    needsOwnerIds: hardZh ? [] : [...new Set(needsOwnerIds)],
    weightSatisfied: !hardZh && weightSatisfied,
    refuseSign,
    refuseBroadcast,
    noteZh: [hardZh, ...noteZh].filter(Boolean).join(' '),
    noteEn: [hardEn, ...noteEn].filter(Boolean).join(' '),
    accounts,
    members,
  };
}

export function dappPrivsToSign(plan: DappAssessResult, broadcast: boolean): { privHex: string; derivedPub: string }[] {
  if (plan.needsOwner) throw biError(OWNER_PASSWORD_MESSAGE, errorEnOf(OWNER_PASSWORD_MESSAGE) || OWNER_PASSWORD_MESSAGE);
  const en = plan.noteEn || errorEnOf(plan.refuseSign || plan.refuseBroadcast || '') || 'No key is available to sign';
  if (plan.refuseSign) throw biError(plan.refuseSign, en);
  if (broadcast && plan.refuseBroadcast) throw biError(plan.refuseBroadcast, en);
  if (!plan.privs.length) throw biError(plan.refuseSign || '没有可用于签名的密钥', en);
  return plan.privs;
}
