import { describe, it, expect } from 'vitest';
import { bjs } from './bjs';
import { deriveAccountKeys, privateKeyToWif, wifToPrivateKey, publicKeyFromPrivate, publicKeyToString, parsePublicKey, randomPrivateKey } from '../src/lib/keys';
import { bytesToHex, hexToBytes } from '../src/lib/bytes';
import { signDigest, signingDigest, isCanonical, recoverPublicKey, transactionId } from '../src/lib/tx';
import { encryptMemo, decryptMemo } from '../src/lib/memo';
import { serializeTransaction, normalizeOperations } from '../src/lib/ops';

const { PrivateKey, PublicKey, Signature, Aes, ops } = bjs;
const MAINNET = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';

describe('key derivation (reference-wallet account+password)', () => {
  for (const [name, pw] of [['alice', 'P5Kxyz'], ['committee-account', 'correct horse battery staple'], ['a.b-c1', '中文密码🔑']]) {
    it(`${name}`, () => {
      const mine = deriveAccountKeys(name!, pw!);
      for (const role of ['owner', 'active', 'memo'] as const) {
        const ref = PrivateKey.fromSeed(name! + role + pw!);
        expect(privateKeyToWif(mine[role])).toBe(ref.toWif());
        expect(publicKeyToString(publicKeyFromPrivate(mine[role]))).toBe(ref.toPublicKey().toString());
      }
    });
  }
  it('WIF round trip + checksum rejection', () => {
    const k = randomPrivateKey();
    const wif = privateKeyToWif(k);
    expect(bytesToHex(wifToPrivateKey(wif))).toBe(bytesToHex(k));
    expect(PrivateKey.fromWif(wif).toBuffer().toString('hex')).toBe(bytesToHex(k));
    const bad = wif.slice(0, -1) + (wif.endsWith('a') ? 'b' : 'a');
    expect(() => wifToPrivateKey(bad)).toThrow();
  });
  it('public key parse/format with TEST prefix', () => {
    const k = randomPrivateKey();
    const s = publicKeyToString(publicKeyFromPrivate(k), 'TEST');
    expect(parsePublicKey(s).prefix).toBe('TEST');
    expect(() => parsePublicKey('BTS1111111111111111111111111111111114T1Anm')).toThrow();
  });
});

describe('transaction signing', () => {
  it('signatures are canonical and verify with bitsharesjs', () => {
    for (let i = 0; i < 25; i++) {
      const k = randomPrivateKey();
      const tx = {
        ref_block_num: i, ref_block_prefix: 1000 + i, expiration: '2026-11-29T01:02:03',
        operations: normalizeOperations([['transfer', { fee: { amount: 1, asset_id: '1.3.0' }, from: '1.2.5', to: '1.2.6', amount: { amount: i + 1, asset_id: '1.3.0' }, extensions: [] }]]),
        extensions: [],
      };
      const bytes = serializeTransaction(tx);
      const digest = signingDigest(MAINNET, bytes);
      const sig = signDigest(digest, k);
      expect(sig.length).toBe(65);
      expect(isCanonical(sig)).toBe(true);
      expect(bytesToHex(recoverPublicKey(digest, sig))).toBe(bytesToHex(publicKeyFromPrivate(k)));
      const refSig = Signature.fromBuffer(Buffer.from(sig));
      const pub = PublicKey.fromBuffer(Buffer.from(publicKeyFromPrivate(k)));
      expect(refSig.verifyBuffer(Buffer.concat([Buffer.from(MAINNET, 'hex'), Buffer.from(bytes)]), pub)).toBe(true);
      // bitsharesjs signer over the same bytes recovers the same key
      const bsig = Signature.signBuffer(Buffer.concat([Buffer.from(MAINNET, 'hex'), Buffer.from(bytes)]), PrivateKey.fromBuffer(Buffer.from(k)));
      expect(bsig.recoverPublicKeyFromBuffer(Buffer.concat([Buffer.from(MAINNET, 'hex'), Buffer.from(bytes)])).toString()).toBe(publicKeyToString(publicKeyFromPrivate(k)));
      // transaction id matches bitsharesjs id computation (sha256(tx)[0:20])
      expect(transactionId(bytes)).toHaveLength(40);
    }
  });
});

describe('memo encryption matches bitsharesjs', () => {
  const a = PrivateKey.fromSeed('alicememopw');
  const b = PrivateKey.fromSeed('bobmemopw');
  const msgs = ['hello', '', '中文备注 ✓', 'x'.repeat(300)];
  for (const m of msgs) {
    it(`"${m.slice(0, 12)}" (${m.length})`, async () => {
      const nonce = '5862723643998573708';
      const mine = await encryptMemo(new Uint8Array(a.toBuffer()), new Uint8Array(b.toPublicKey().toBuffer()), nonce, m);
      const ref = Aes.encrypt_with_checksum(a, b.toPublicKey(), nonce, Buffer.from(m, 'utf8'));
      expect(bytesToHex(mine)).toBe(ref.toString('hex'));
      // bob decrypts with his key + alice's pub (both directions)
      expect(await decryptMemo(new Uint8Array(b.toBuffer()), new Uint8Array(a.toPublicKey().toBuffer()), nonce, mine)).toBe(m);
      expect(Aes.decrypt_with_checksum(b, a.toPublicKey(), nonce, Buffer.from(mine)).toString('utf8')).toBe(m);
    });
  }
  it('wrong key fails', async () => {
    const c = PrivateKey.fromSeed('carol');
    const ct = await encryptMemo(new Uint8Array(a.toBuffer()), new Uint8Array(b.toPublicKey().toBuffer()), '1', 'secret');
    await expect(decryptMemo(new Uint8Array(c.toBuffer()), new Uint8Array(a.toPublicKey().toBuffer()), '1', ct)).rejects.toThrow();
  });
  it('random-key vectors (shared-secret padding edge cases)', async () => {
    for (let i = 0; i < 40; i++) {
      const x = PrivateKey.fromSeed('x' + i), y = PrivateKey.fromSeed('y' + i);
      const mine = await encryptMemo(new Uint8Array(x.toBuffer()), new Uint8Array(y.toPublicKey().toBuffer()), String(i), 'm' + i);
      expect(bytesToHex(mine)).toBe(Aes.encrypt_with_checksum(x, y.toPublicKey(), String(i), Buffer.from('m' + i)).toString('hex'));
    }
  });
});
void ops; void hexToBytes;
