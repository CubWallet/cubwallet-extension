/**
 * Derive the owner / active / memo keys that will replace an account's
 * on-chain authorities. Callers must wipe the private keys. The UI never
 * imports this module: secrets stay in the service worker.
 *
 * Modes match the wallet's existing import rules:
 * - password: sha256(accountName + role + password), including a 12-word backup phrase
 * - brain: BIP39/BIP32 HD paths when the phrase is a valid mnemonic; otherwise
 *   legacy brain-key sequences 0 / 1 / 2 for owner / active / memo
 * - wif: the same private key for owner, active and memo
 */
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString, wifToPrivateKey, type KeyRole } from './keys';
import { hdBitsharesKeys, isBip39WordCount, legacyBrainKey, normalizeBrainKey } from './brain-key';
import { wipe } from './bytes';

import type { RekeyMode } from './account-control';
export type { RekeyMode };

export interface ReplacementKey {
  role: KeyRole;
  priv: Uint8Array;
  pub: string;
}

export interface ReplacementKeys {
  owner: ReplacementKey;
  active: ReplacementKey;
  memo: ReplacementKey;
  /** Canonical 12-word backup phrase when password mode used one; otherwise null. */
  backupPhrase: string | null;
}

function pubOf(priv: Uint8Array, prefix: string): string {
  return publicKeyToString(publicKeyFromPrivate(priv), prefix);
}

function pack(role: KeyRole, priv: Uint8Array, prefix: string): ReplacementKey {
  return { role, priv, pub: pubOf(priv, prefix) };
}

export function wipeReplacementKeys(keys: ReplacementKeys | null | undefined): void {
  if (!keys) return;
  wipe(keys.owner.priv);
  wipe(keys.active.priv);
  wipe(keys.memo.priv);
}

function passwordSecret(raw: string): { password: string; backupPhrase: string | null } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) throw new Error('账户密码或备份短语不能为空');
  const words = trimmed.split(/\s+/);
  if (words.length === 12 && words.every((w) => /^[a-zA-Z]+$/.test(w))) {
    const canon = words.map((w) => w.toLowerCase()).join(' ');
    if (validateMnemonic(canon, wordlist)) return { password: canon, backupPhrase: canon };
  }
  return { password: trimmed, backupPhrase: null };
}

export async function deriveReplacementKeys(opts: {
  mode: RekeyMode;
  secret: string;
  accountName: string;
  prefix: string;
}): Promise<ReplacementKeys> {
  const prefix = opts.prefix;
  if (opts.mode === 'wif') {
    const priv = wifToPrivateKey(opts.secret);
    try {
      return {
        owner: pack('owner', Uint8Array.from(priv), prefix),
        active: pack('active', Uint8Array.from(priv), prefix),
        memo: pack('memo', Uint8Array.from(priv), prefix),
        backupPhrase: null,
      };
    } finally {
      wipe(priv);
    }
  }
  if (opts.mode === 'password') {
    const { password, backupPhrase } = passwordSecret(opts.secret);
    const derived = deriveAccountKeys(opts.accountName, password);
    return {
      owner: pack('owner', derived.owner, prefix),
      active: pack('active', derived.active, prefix),
      memo: pack('memo', derived.memo, prefix),
      backupPhrase,
    };
  }
  if (opts.mode !== 'brain') throw new Error('密钥更新方式无效');
  const normalized = normalizeBrainKey(opts.secret);
  if (isBip39WordCount(normalized)) {
    if (!validateMnemonic(normalized, wordlist)) throw new Error('助记词无效');
    const hd = await hdBitsharesKeys(normalized);
    return {
      owner: pack('owner', hd.owner, prefix),
      active: pack('active', hd.active, prefix),
      memo: pack('memo', hd.memo, prefix),
      backupPhrase: null,
    };
  }
  const owner = legacyBrainKey(normalized, 0);
  const active = legacyBrainKey(normalized, 1);
  const memo = legacyBrainKey(normalized, 2);
  return {
    owner: pack('owner', owner, prefix),
    active: pack('active', active, prefix),
    memo: pack('memo', memo, prefix),
    backupPhrase: null,
  };
}

export function replacementPubs(keys: ReplacementKeys): { owner: string; active: string; memo: string } {
  return { owner: keys.owner.pub, active: keys.active.pub, memo: keys.memo.pub };
}
