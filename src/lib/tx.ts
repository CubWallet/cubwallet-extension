import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from './bytes';
import { serializeTransaction, Transaction } from './ops';

export function signingDigest(chainId: string, txBytes: Uint8Array): Uint8Array {
  return sha256(concatBytes(hexToBytes(chainId), txBytes));
}

/** Transaction id = first 20 bytes of sha256(serialized unsigned tx). */
export function transactionId(txBytes: Uint8Array): string {
  return bytesToHex(sha256(txBytes).slice(0, 20));
}

/** graphene/fc `is_canonical` check on a 65-byte compact signature. */
export function isCanonical(sig: Uint8Array): boolean {
  const c = sig;
  return (
    !((c[1] as number) & 0x80) &&
    !(c[1] === 0 && !((c[2] as number) & 0x80)) &&
    !((c[33] as number) & 0x80) &&
    !(c[33] === 0 && !((c[34] as number) & 0x80))
  );
}

/**
 * Sign a 32-byte digest, returning a 65-byte compact signature
 * [27 + 4 + recid, r(32), s(32)] that satisfies graphene canonical rules.
 */
export function signDigest(digest: Uint8Array, priv: Uint8Array): Uint8Array {
  if (digest.length !== 32) throw new Error('digest must be 32 bytes');
  for (let attempt = 0; attempt < 256; attempt++) {
    const extraEntropy = attempt === 0 ? false : sha256(concatBytes(digest, new Uint8Array([attempt])));
    const sig = secp256k1.Signature.fromBytes(
      secp256k1.sign(digest, priv, { prehash: false, lowS: true, format: 'compact', extraEntropy }),
      'compact',
    );
    // recover id: find which recovery yields our pubkey
    const compact = sig.toBytes('compact');
    const pub = secp256k1.getPublicKey(priv, true);
    let recid = -1;
    for (let i = 0; i < 4; i++) {
      try {
        const p = sig.addRecoveryBit(i).recoverPublicKey(digest).toBytes(true);
        if (bytesToHex(p) === bytesToHex(pub)) {
          recid = i;
          break;
        }
      } catch {
        /* try next */
      }
    }
    if (recid < 0) continue;
    const out = concatBytes(new Uint8Array([27 + 4 + recid]), compact);
    if (isCanonical(out)) return out;
  }
  throw new Error('could not produce canonical signature');
}

export function recoverPublicKey(digest: Uint8Array, sig65: Uint8Array): Uint8Array {
  const recid = (sig65[0] as number) - 31;
  if (recid < 0 || recid > 3) throw new Error('bad recovery header');
  const sig = secp256k1.Signature.fromBytes(sig65.slice(1), 'compact').addRecoveryBit(recid);
  return sig.recoverPublicKey(digest).toBytes(true);
}

export function signTransactionBytes(chainId: string, txBytes: Uint8Array, privKeys: Uint8Array[]): string[] {
  const digest = signingDigest(chainId, txBytes);
  return privKeys.map((k) => bytesToHex(signDigest(digest, k)));
}

export function buildSignedJson(tx: Transaction, signatures: string[]): Transaction {
  return { ...tx, signatures };
}

export { serializeTransaction };
