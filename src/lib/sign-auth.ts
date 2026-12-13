/**
 * Choose which private keys may sign a transaction.
 *
 * The chain accepts a signature only when the recovered public key is inside the
 * account's current authority and the visited keys reach the threshold. Extra keys
 * are rejected as unnecessary signatures. A stored "pub" field is not evidence:
 * the signature recovers publicKeyFromPrivate(priv), so that derived key is the
 * only one matched against the chain and the only one labelled as held.
 *
 * Owner-vault keys are selected only after the caller has decrypted that vault
 * (explicit password). Account authorities are not walked: a shortfall there is
 * reported locally instead of broadcasting a signature the chain will reject.
 */
import { biError } from './amount';
import { errorEnOf } from './error-en';
import type { Authority } from './authority';
import { hexToBytes, wipe } from './bytes';
import { publicKeyFromPrivate, publicKeyToString, type KeyRole } from './keys';

export const OWNER_PASSWORD_MESSAGE = '此交易需要 owner 私钥。请在确认窗口重新输入钱包密码并明确同意。';

export interface VaultKeyMaterial {
  accountId: string;
  role: KeyRole;
  privHex: string;
  storedPub: string;
  source: 'main' | 'owner';
}

export interface ResolvedHeld extends VaultKeyMaterial {
  derivedPub: string;
  /** storedPub is not the key this private key actually produces */
  mismatch: boolean;
}

export interface ChainAccountAuth {
  active: Authority;
  owner: Authority;
}

export interface AssessInput {
  activeIds: string[];
  ownerIds: string[];
  requiredPubs: string[];
  authorities: Authority[];
  chain: ReadonlyMap<string, ChainAccountAuth | null>;
  /** Cached pubs used when `keys` is omitted (preview). Ignored when `keys` is set. */
  mainPubs?: Iterable<string>;
  ownerPubs?: Iterable<string>;
  accountsWithOwnerKey?: Iterable<string>;
  ownerUnlocked: boolean;
  keys?: VaultKeyMaterial[];
  prefix: string;
}

export interface AccountCoverage {
  accountId: string;
  role: 'active' | 'owner';
  threshold: number;
  have: number;
  enough: boolean;
  needsOwner: boolean;
}

export interface AssessResult {
  /** Keys whose recovered pub the chain will mark as used. Empty when owner consent is still required. */
  privs: { privHex: string; derivedPub: string }[];
  needsOwnerIds: string[];
  needsOwner: boolean;
  /** Set when broadcasting this signature set would be rejected by the chain. */
  refuseBroadcast?: string;
  /** Set when there is no in-authority key to sign with. */
  refuseSign?: string;
  noteZh: string;
  noteEn: string;
  accounts: AccountCoverage[];
}

const TEMP_ACCOUNT = '1.2.4';

export function resolveKeyMaterial(keys: VaultKeyMaterial[], prefix: string): ResolvedHeld[] {
  const out: ResolvedHeld[] = [];
  for (const k of keys) {
    let priv: Uint8Array | undefined;
    try {
      priv = hexToBytes(k.privHex);
      if (priv.length !== 32) continue;
      const derivedPub = publicKeyToString(publicKeyFromPrivate(priv), prefix);
      out.push({ ...k, derivedPub, mismatch: derivedPub !== k.storedPub });
    } catch {
      /* unreadable or off-curve key: it cannot satisfy an authority */
    } finally {
      if (priv) wipe(priv);
    }
  }
  return out;
}

/**
 * Public keys this wallet can actually produce.
 * Owner hints are included only when the caller still has an owner-vault entry;
 * a stored pub that does not match its private key is not included.
 */
export function pubsHeldFromMaterial(
  keys: VaultKeyMaterial[],
  prefix: string,
  ownerHints: { role: KeyRole; pub: string }[] = [],
): { role: KeyRole; pub: string }[] {
  const out: { role: KeyRole; pub: string }[] = [];
  const seen = new Set<string>();
  const add = (role: KeyRole, pub: string) => {
    const sig = role + ':' + pub;
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push({ role, pub });
  };
  for (const k of resolveKeyMaterial(keys, prefix)) {
    if (k.source === 'owner') continue;
    add(k.role, k.derivedPub);
  }
  for (const h of ownerHints) if (h.role === 'owner') add('owner', h.pub);
  return out;
}

function pubsOf(keys: ResolvedHeld[], source: 'main' | 'owner'): Set<string> {
  const s = new Set<string>();
  for (const k of keys) if (k.source === source) s.add(k.derivedPub);
  return s;
}

function keyWeight(auth: Authority | null | undefined, pubs: Set<string>): number {
  if (!auth) return 0;
  let s = 0;
  for (const [pub, w] of auth.key_auths ?? []) {
    const n = Number(w);
    if (n > 0 && pubs.has(String(pub))) s += n;
  }
  return s;
}

function thresholdOf(auth: Authority | null | undefined): number {
  return Math.max(0, Number(auth?.weight_threshold ?? 0));
}

function accountAuthCount(auth: Authority | null | undefined): number {
  return auth?.account_auths?.length ?? 0;
}

/** Active authority, or the owner authority when that authority itself reaches its threshold. */
function coversActive(chain: ChainAccountAuth, pubs: Set<string>): boolean {
  const aTh = thresholdOf(chain.active);
  if (aTh === 0 || keyWeight(chain.active, pubs) >= aTh) return true;
  const oTh = thresholdOf(chain.owner);
  return oTh > 0 && keyWeight(chain.owner, pubs) >= oTh;
}

function activeMetByActive(chain: ChainAccountAuth, pubs: Set<string>): boolean {
  const aTh = thresholdOf(chain.active);
  return aTh === 0 || keyWeight(chain.active, pubs) >= aTh;
}

function coversOwner(chain: ChainAccountAuth, pubs: Set<string>): boolean {
  const th = thresholdOf(chain.owner);
  return th === 0 || keyWeight(chain.owner, pubs) >= th;
}

function shortPub(pub: string): string {
  return pub.length <= 18 ? pub : `${pub.slice(0, 10)}…${pub.slice(-4)}`;
}

function keyList(auth: Authority, pubs: Set<string>, lang: 'zh' | 'en'): string {
  const parts: string[] = [];
  for (const [pub, w] of (auth.key_auths ?? []).slice(0, 8)) {
    const held = pubs.has(String(pub));
    const weight = Number(w);
    parts.push(lang === 'zh'
      ? `${shortPub(String(pub))} 权重 ${weight}${held ? '（本钱包）' : ''}`
      : `${shortPub(String(pub))} weight ${weight}${held ? ' (this wallet)' : ''}`);
  }
  if ((auth.key_auths?.length ?? 0) > 8) parts.push(lang === 'zh' ? '…' : '...');
  return parts.join(lang === 'zh' ? '、' : ', ');
}

interface Index {
  byPub: Map<string, ResolvedHeld>;
}

function indexUnlocked(keys: ResolvedHeld[], ownerUnlocked: boolean): Index {
  const byPub = new Map<string, ResolvedHeld>();
  for (const k of keys) {
    if (k.source === 'owner' && !ownerUnlocked) continue;
    const prev = byPub.get(k.derivedPub);
    if (!prev || (prev.source === 'owner' && k.source === 'main')) byPub.set(k.derivedPub, k);
  }
  return { byPub };
}

/** Keys the chain will visit before the threshold is met, in authority order. */
function pickUntil(auth: Authority, index: Index): ResolvedHeld[] {
  const th = thresholdOf(auth);
  if (th <= 0) return [];
  const out: ResolvedHeld[] = [];
  let w = 0;
  const seen = new Set<string>();
  for (const [pub, weight] of auth.key_auths ?? []) {
    const n = Number(weight);
    if (n <= 0) continue;
    const k = index.byPub.get(String(pub));
    if (!k || seen.has(k.derivedPub)) continue;
    seen.add(k.derivedPub);
    out.push(k);
    w += n;
    if (w >= th) break;
  }
  return out;
}

function dedupePrivs(keys: ResolvedHeld[]): { privHex: string; derivedPub: string }[] {
  const seen = new Set<string>();
  const out: { privHex: string; derivedPub: string }[] = [];
  for (const k of keys) {
    if (seen.has(k.derivedPub)) continue;
    seen.add(k.derivedPub);
    out.push({ privHex: k.privHex, derivedPub: k.derivedPub });
  }
  return out;
}

export function assessSigning(input: AssessInput): AssessResult {
  const resolved = input.keys ? resolveKeyMaterial(input.keys, input.prefix) : [];
  const usingKeys = input.keys != null;
  const mainPubs = new Set<string>(usingKeys ? pubsOf(resolved, 'main') : (input.mainPubs ?? []));
  const ownerPubs = new Set<string>(usingKeys && input.ownerUnlocked ? pubsOf(resolved, 'owner') : (input.ownerPubs ?? []));
  const withOwner = new Set<string>([...mainPubs, ...ownerPubs]);
  const nowPubs = input.ownerUnlocked ? withOwner : mainPubs;
  const shown = new Set<string>([...mainPubs, ...ownerPubs]);
  const ownerAccounts = new Set(input.accountsWithOwnerKey ?? []);
  const index = indexUnlocked(resolved, input.ownerUnlocked);

  const accounts: AccountCoverage[] = [];
  const needsOwnerIds: string[] = [];
  const hardZh: string[] = [];
  const hardEn: string[] = [];
  const noteZh: string[] = [];
  const noteEn: string[] = [];
  const selected: ResolvedHeld[] = [];
  let needsOwnerPub = false;

  const consider = (accountId: string, role: 'active' | 'owner') => {
    if (accountId === TEMP_ACCOUNT) return;
    const chain = input.chain.get(accountId);
    if (chain == null) {
      const zh = `无法读取账户 ${accountId} 的链上权限，已取消签名，不会广播。`;
      const en = `Could not read on-chain authority for ${accountId}. Signing was cancelled and nothing will be broadcast.`;
      hardZh.push(zh); hardEn.push(en); noteZh.push(zh); noteEn.push(en);
      accounts.push({ accountId, role, threshold: 0, have: 0, enough: false, needsOwner: false });
      return;
    }
    const auth = role === 'owner' ? chain.owner : chain.active;
    const th = thresholdOf(auth);
    const enough = role === 'owner' ? coversOwner(chain, nowPubs) : coversActive(chain, nowPubs);
    const enoughWithOwner = role === 'owner' ? coversOwner(chain, withOwner) : coversActive(chain, withOwner);
    const reported = role === 'owner'
      ? keyWeight(chain.owner, nowPubs)
      : Math.max(keyWeight(chain.active, nowPubs), keyWeight(chain.owner, nowPubs));
    const soft = !input.ownerUnlocked && !enough && (enoughWithOwner || ownerAccounts.has(accountId));
    accounts.push({ accountId, role, threshold: th, have: soft ? Math.max(reported, keyWeight(auth, withOwner)) : reported, enough: enough || soft, needsOwner: soft });
    if (enough) {
      const viaOwner = role === 'active' && !activeMetByActive(chain, nowPubs);
      const used = viaOwner || role === 'owner' ? chain.owner : chain.active;
      if (thresholdOf(used) > 0) selected.push(...pickUntil(used, index));
      const listed = keyList(used, shown, 'zh');
      const listedEn = keyList(used, shown, 'en');
      const usedTh = thresholdOf(used);
      const usedHave = keyWeight(used, shown);
      noteZh.push(viaOwner
        ? `链上 active 权限由 owner 权限满足：阈值 ${usedTh}，本钱包权重 ${usedHave}。${listed ? '密钥 ' + listed + '。' : ''}将用对应私钥签名。`
        : `链上 ${role} 权限：阈值 ${usedTh}，本钱包权重 ${usedHave}。${listed ? '密钥 ' + listed + '。' : ''}将用对应私钥签名。`);
      noteEn.push(viaOwner
        ? `On-chain active authority is satisfied by the owner authority: threshold ${usedTh}, this wallet's weight ${usedHave}.${listedEn ? ' Keys ' + listedEn + '.' : ''} The matching private key will be used.`
        : `On-chain ${role} authority: threshold ${usedTh}, this wallet's weight ${usedHave}.${listedEn ? ' Keys ' + listedEn + '.' : ''} The matching private key will be used.`);
      return;
    }
    if (soft) {
      needsOwnerIds.push(accountId);
      const haveOwner = role === 'owner' ? keyWeight(chain.owner, withOwner) : Math.max(keyWeight(chain.active, withOwner), keyWeight(chain.owner, withOwner));
      const listed = keyList(role === 'owner' ? chain.owner : chain.active, shown, 'zh');
      const listedEn = keyList(role === 'owner' ? chain.owner : chain.active, shown, 'en');
      if (enoughWithOwner) {
        noteZh.push(`账户 ${accountId} 的 ${role} 权限需要 owner 私钥。阈值 ${th}，确认钱包密码后本钱包可提供权重 ${haveOwner}。${listed ? '密钥 ' + listed + '。' : ''}`);
        noteEn.push(`Account ${accountId} ${role} authority needs the owner private key. Threshold ${th}; after the wallet password this wallet can provide weight ${haveOwner}.${listedEn ? ' Keys ' + listedEn + '.' : ''}`);
      } else {
        noteZh.push(`账户 ${accountId} 当前的 ${role} 私钥不在链上权限中（阈值 ${th}）。本钱包另存有 owner 私钥，确认钱包密码后再试。不会用已不在权限中的密钥广播。${listed ? '密钥 ' + listed + '。' : ''}`);
        noteEn.push(`Account ${accountId} has no current ${role} private key in the on-chain authority (threshold ${th}). This wallet has a separate owner key; enter the wallet password to try it. A key that is no longer in the authority will not be broadcast.${listedEn ? ' Keys ' + listedEn + '.' : ''}`);
      }
      return;
    }
    const extraN = accountAuthCount(auth);
    const extraZh = extraN ? `该权限还包含 ${extraN} 个账户成员，本钱包不会代替那些账户签名。` : '';
    const extraEn = extraN ? ` That authority also lists ${extraN} account member(s); this wallet will not sign for them.` : '';
    const listed = keyList(auth, shown, 'zh');
    const listedEn = keyList(auth, shown, 'en');
    const zh = reported <= 0
      ? `本钱包没有账户 ${accountId} 当前链上 ${role} 权限中的私钥：阈值 ${th}。${listed ? '密钥 ' + listed + '。' : ''}不会广播。${extraZh}`
      : `账户 ${accountId} 的 ${role} 权限权重不足：阈值 ${th}，本钱包可提供 ${reported}。${listed ? '密钥 ' + listed + '。' : ''}不会广播。${extraZh}`;
    const en = reported <= 0
      ? `This wallet has no private key in the current on-chain ${role} authority of ${accountId} (threshold ${th}).${listedEn ? ' Keys ' + listedEn + '.' : ''} Nothing will be broadcast.${extraEn}`
      : `Account ${accountId} ${role} weight is short: threshold ${th}, this wallet can provide ${reported}.${listedEn ? ' Keys ' + listedEn + '.' : ''} Nothing will be broadcast.${extraEn}`;
    hardZh.push(zh); hardEn.push(en); noteZh.push(zh); noteEn.push(en);
    const partialAuth = role === 'owner' ? chain.owner : chain.active;
    const partial = pickUntil(partialAuth, index);
    selected.push(...(partial.length || role === 'owner' ? partial : pickUntil(chain.owner, index)));
  };

  for (const id of input.ownerIds) consider(id, 'owner');
  for (const id of input.activeIds) {
    if (input.ownerIds.includes(id)) continue;
    consider(id, 'active');
  }

  for (const pub of input.requiredPubs) {
    if (!pub) continue;
    if (nowPubs.has(pub) || index.byPub.has(pub)) {
      const k = index.byPub.get(pub);
      if (k) selected.push(k);
      continue;
    }
    if (!input.ownerUnlocked && ownerPubs.has(pub)) {
      needsOwnerPub = true;
      noteZh.push(`公钥 ${shortPub(pub)} 在 owner 密钥中，需要钱包密码后才能签名。`);
      noteEn.push(`Public key ${shortPub(pub)} is an owner key and needs the wallet password before it can sign.`);
      continue;
    }
    const zh = `本钱包没有公钥 ${pub} 对应的私钥`;
    const en = `This wallet has no private key for ${pub}`;
    hardZh.push(zh); hardEn.push(en); noteZh.push(zh); noteEn.push(en);
  }

  for (const au of input.authorities) {
    const th = thresholdOf(au);
    if (th <= 0) continue;
    const have = keyWeight(au, nowPubs);
    if (have >= th) {
      selected.push(...pickUntil(au, index));
      continue;
    }
    if (!input.ownerUnlocked && keyWeight(au, withOwner) >= th) {
      needsOwnerPub = true;
      noteZh.push(`有一处权限需要 owner 私钥才能达到阈值 ${th}。`);
      noteEn.push(`An authority needs the owner private key to reach threshold ${th}.`);
      continue;
    }
    const zh = `本钱包没有满足所需权限的密钥：阈值 ${th}，本钱包可提供 ${have}。不会广播。`;
    const en = `This wallet cannot satisfy an authority: threshold ${th}, this wallet can provide ${have}. Nothing will be broadcast.`;
    hardZh.push(zh); hardEn.push(en); noteZh.push(zh); noteEn.push(en);
  }

  const hard = hardZh.length > 0;
  const needsOwner = !hard && (needsOwnerIds.length > 0 || needsOwnerPub);
  // Preview passes pubs only. Privs are filled only when real key material was provided.
  const privs = !usingKeys || needsOwner ? [] : dedupePrivs(selected);
  const refuseBroadcast = hard ? hardZh.join(' ') : undefined;
  const asked = input.activeIds.length + input.ownerIds.length + input.requiredPubs.length + input.authorities.length > 0;
  const refuseSign = usingKeys && !needsOwner && privs.length === 0 && (hard || asked)
    ? (hardZh.join(' ') || '没有可用于签名的密钥')
    : undefined;

  return {
    privs,
    needsOwnerIds: hard ? [] : [...new Set(needsOwnerIds)],
    needsOwner,
    refuseBroadcast,
    refuseSign: refuseBroadcast && privs.length === 0 ? refuseBroadcast : refuseSign,
    noteZh: noteZh.join(' '),
    noteEn: noteEn.join(' '),
    accounts,
  };
}

/** Privs to actually sign. Broadcast of a short or out-of-authority set throws before any signature is returned. */
export function privsToSign(plan: AssessResult, broadcast: boolean): { privHex: string; derivedPub: string }[] {
  if (plan.needsOwner) throw biError(OWNER_PASSWORD_MESSAGE, errorEnOf(OWNER_PASSWORD_MESSAGE) || OWNER_PASSWORD_MESSAGE);
  const en = plan.noteEn || errorEnOf(plan.refuseSign || plan.refuseBroadcast || '') || 'No key is available to sign';
  if (broadcast && plan.refuseBroadcast) throw biError(plan.refuseBroadcast, en);
  if (!plan.privs.length) throw biError(plan.refuseSign || plan.refuseBroadcast || '没有可用于签名的密钥', en);
  if (!broadcast && plan.refuseSign && plan.refuseBroadcast) throw biError(plan.refuseSign, en);
  return plan.privs;
}
