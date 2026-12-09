/**
 * bitshares-mobile-app compatible mnemonic / brain-key derivation.
 *
 * Input is normalised by splitting on whitespace and joining with a single space
 * (same as WalletManager.normalizeBrainKey).
 *
 * (1) BIP39 mnemonicToSeed(passphrase '') → BIP32 master ("Bitcoin seed")
 *     → owner  m/48'/1'/0'/0'/0'
 *     → active m/48'/1'/1'/0'/0'
 *     → memo   m/48'/1'/3'/0'/0'
 * (2) Legacy graphene brain keys:
 *     seq 0..9: sha256(sha512(normalized + " " + seq))
 *     seq-less: sha256(utf8(normalized))
 *     (__bts_gen_private_key_from_seed = sha256(seed), retry sha256 if invalid)
 *
 * Keys are raw 32-byte secrets; callers must wipe them. The UI must never derive.
 */
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { biError } from './amount';
import { utf8 } from './bytes';

export type BrainKeySource = 'hd-owner' | 'hd-active' | 'hd-memo' | 'brain' | `brain-${number}`;

export interface DerivedBrainKey {
  source: BrainKeySource;
  priv: Uint8Array;
}

export function normalizeBrainKey(input: string): string {
  const n = String(input ?? '').trim().split(/\s+/).filter(Boolean).join(' ');
  if (!n) throw biError('助记词不能为空', 'The phrase cannot be empty');
  return n;
}

/** sha256(seed), re-hash if the result is not a valid secp256k1 secret key. */
export function privateKeyFromSeedBytes(seed: Uint8Array): Uint8Array {
  let k = sha256(seed);
  while (!secp256k1.utils.isValidSecretKey(k)) k = sha256(k);
  return k;
}

/** Legacy graphene brain key. `sequence` omitted → seq-less sha256(normalized). */
export function legacyBrainKey(normalized: string, sequence?: number): Uint8Array {
  if (sequence === undefined) return privateKeyFromSeedBytes(utf8(normalized));
  if (!(Number.isInteger(sequence) && sequence >= 0)) throw new Error('invalid sequence');
  return privateKeyFromSeedBytes(sha512(utf8(`${normalized} ${sequence}`)));
}

export const BTS_HD_PATHS = {
  owner: "m/48'/1'/0'/0'/0'",
  active: "m/48'/1'/1'/0'/0'",
  memo: "m/48'/1'/3'/0'/0'",
} as const;

export async function hdBitsharesKeys(normalized: string): Promise<{ owner: Uint8Array; active: Uint8Array; memo: Uint8Array }> {
  // Sync PBKDF2. mnemonicToSeed() uses pbkdf2Async, which yields via
  // globalThis.setTimeout. Inside the LavaMoat compartment for @noble/hashes
  // that property is not the host timer, so import fails with
  // "t.setTimeout is not a function". 2048 SHA-512 rounds stay on this call.
  const seed = mnemonicToSeedSync(normalized, '');
  const master = HDKey.fromMasterSeed(seed);
  const take = (path: string) => {
    const node = master.derive(path);
    if (!node.privateKey) throw biError('HD 派生失败', 'HD derivation failed');
    return Uint8Array.from(node.privateKey);
  };
  return { owner: take(BTS_HD_PATHS.owner), active: take(BTS_HD_PATHS.active), memo: take(BTS_HD_PATHS.memo) };
}

/** All candidate keys (3 HD + 1 seq-less + 10 sequenced). */
export async function deriveBrainKeySet(input: string): Promise<DerivedBrainKey[]> {
  const n = normalizeBrainKey(input);
  const out: DerivedBrainKey[] = [];
  const hd = await hdBitsharesKeys(n);
  out.push({ source: 'hd-owner', priv: hd.owner }, { source: 'hd-active', priv: hd.active }, { source: 'hd-memo', priv: hd.memo });
  out.push({ source: 'brain', priv: legacyBrainKey(n) });
  for (let i = 0; i < 10; i++) out.push({ source: `brain-${i}`, priv: legacyBrainKey(n, i) });
  return out;
}
