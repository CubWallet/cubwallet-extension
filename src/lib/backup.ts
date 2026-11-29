/**
 * Backup phrase for newly created accounts.
 * 12 English BIP39 words (128-bit entropy) used as the BitShares account password: keys are derived
 * with the reference-wallet rule sha256(accountName + role + phrase) (see keys.ts deriveAccountKeys),
 * so the phrase + account name also restores the account in bitshares-ui "password login" and in
 * this wallet's "account name + password" import. It is NOT a BIP32/BIP44 seed.
 */
import { generateMnemonic, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString } from './keys';
import { wipe } from './bytes';

export function newBackupPhrase(): string[] {
  return generateMnemonic(wordlist, 128).split(' ');
}
export function phraseToPassword(words: string[]): string {
  return words.map((w) => w.trim().toLowerCase()).join(' ');
}
export function isValidPhrase(words: string[]): boolean {
  return validateMnemonic(phraseToPassword(words), wordlist);
}
export function phrasePublicKeys(name: string, password: string, prefix: string) {
  const k = deriveAccountKeys(name, password);
  try {
    return {
      owner: publicKeyToString(publicKeyFromPrivate(k.owner), prefix),
      active: publicKeyToString(publicKeyFromPrivate(k.active), prefix),
      memo: publicKeyToString(publicKeyFromPrivate(k.memo), prefix),
    };
  } finally {
    wipe(k.owner); wipe(k.active); wipe(k.memo);
  }
}
/** pick `count` distinct random indices in [0, n) for the confirmation quiz */
export function quizIndices(n: number, count = 3): number[] {
  const out = new Set<number>();
  const r = new Uint32Array(1);
  while (out.size < Math.min(count, n)) {
    crypto.getRandomValues(r);
    out.add((r[0] as number) % n);
  }
  return [...out].sort((a, b) => a - b);
}
