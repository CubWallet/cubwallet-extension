/**
 * Recursive owner-authority coverage for high-risk account operations.
 * Nested account_auths are walked with the same owner role the chain uses.
 * Temporary secrets stay in memory: callers wipe the returned private keys.
 */
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { bytesToHex, wipe } from './bytes';
import { deriveBrainKeySet } from './brain-key';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString, wifToPrivateKey } from './keys';
import { authoritySatisfied, type ChainAuthMap } from './multisig-sign';
import type { VaultKeyMaterial } from './sign-auth';

export interface OwnerSecretKey {
  priv: Uint8Array;
  pub: string;
}

export function ownerAuthorityCovered(accountId: string, pubs: ReadonlySet<string>, chain: ChainAuthMap): boolean {
  return authoritySatisfied(accountId, 'owner', pubs, chain);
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
