import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from '../src/lib/bytes';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import {
  assessSigning, OWNER_PASSWORD_MESSAGE, privsToSign, pubsHeldFromMaterial, type ChainAccountAuth, type VaultKeyMaterial,
} from '../src/lib/sign-auth';
import type { Authority } from '../src/lib/authority';
import { recoverPublicKey, signingDigest, signTransactionBytes } from '../src/lib/tx';

const PREFIX = 'BTS';
const CHAIN = 'ab'.repeat(32);
const ACC = '1.2.17';

function pubOf(priv: Uint8Array): string {
  return publicKeyToString(publicKeyFromPrivate(priv), PREFIX);
}

function key(priv: Uint8Array, role: VaultKeyMaterial['role'], source: VaultKeyMaterial['source'], storedPub?: string, accountId = ACC): VaultKeyMaterial {
  return { accountId, role, privHex: bytesToHex(priv), storedPub: storedPub ?? pubOf(priv), source };
}

function auth(threshold: number, keys: [string, number][], accounts: [string, number][] = []): Authority {
  return { weight_threshold: threshold, key_auths: keys, account_auths: accounts, address_auths: [] };
}

function chainOf(active: Authority, owner?: Authority): Map<string, ChainAccountAuth> {
  return new Map([[ACC, { active, owner: owner ?? auth(1, []) }]]);
}

function recover(privHex: string): string {
  const tx = new Uint8Array([9, 8, 7, 6]);
  const [sig] = signTransactionBytes(CHAIN, tx, [hexToBytes(privHex)]);
  return publicKeyToString(recoverPublicKey(signingDigest(CHAIN, tx), hexToBytes(sig!)), PREFIX);
}

describe('active authority signing', () => {
  it('signs the in-authority key and the signature recovers that pub', () => {
    const good = randomPrivateKey();
    const stale = randomPrivateKey();
    const goodPub = pubOf(good);
    const plan = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[goodPub, 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(good, 'active', 'main'), key(stale, 'active', 'main')],
    });
    expect(plan.needsOwner).toBe(false);
    expect(plan.refuseBroadcast).toBeUndefined();
    const signed = privsToSign(plan, true);
    expect(signed.map((k) => k.derivedPub)).toEqual([goodPub]);
    expect(recover(signed[0]!.privHex)).toBe(goodPub);
    expect(signed.map((k) => k.derivedPub)).not.toContain(pubOf(stale));
  });

  it('uses a memo-labelled key and a key stored under another account when the derived pub is in the authority', () => {
    const memo = randomPrivateKey();
    const other = randomPrivateKey();
    const memoPub = pubOf(memo);
    const otherPub = pubOf(other);
    const plan = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(2, [[memoPub, 1], [otherPub, 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(memo, 'memo', 'main'), key(other, 'active', 'main', undefined, '1.2.99')],
    });
    const signed = privsToSign(plan, true);
    expect(signed.map((k) => recover(k.privHex)).sort()).toEqual([memoPub, otherPub].sort());
  });

  it('does not sign a stale active key, and broadcast is refused before a signature is returned', () => {
    const stale = randomPrivateKey();
    const onChain = randomPrivateKey();
    const plan = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[pubOf(onChain), 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(stale, 'active', 'main')],
    });
    expect(plan.privs).toEqual([]);
    expect(plan.refuseBroadcast).toContain('不会广播');
    expect(plan.noteZh).toContain('阈值 1');
    expect(() => privsToSign(plan, true)).toThrow(/不会广播/);
  });

  it('asks for the owner key instead of signing a stale active key, then signs the owner key that is in the active authority', () => {
    const stale = randomPrivateKey();
    const owner = randomPrivateKey();
    const ownerPub = pubOf(owner);
    const locked = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[ownerPub, 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      ownerPubs: [ownerPub],
      accountsWithOwnerKey: [ACC],
      keys: [key(stale, 'active', 'main')],
    });
    expect(locked.needsOwner).toBe(true);
    expect(locked.privs).toEqual([]);
    expect(locked.refuseBroadcast).toBeUndefined();
    expect(locked.noteZh).toContain(ownerPub.slice(0, 10));
    expect(() => privsToSign(locked, true)).toThrow(OWNER_PASSWORD_MESSAGE);

    const open = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[ownerPub, 1]])),
      ownerUnlocked: true, prefix: PREFIX,
      keys: [key(stale, 'active', 'main'), key(owner, 'owner', 'owner')],
    });
    const signed = privsToSign(open, true);
    expect(signed.map((k) => k.derivedPub)).toEqual([ownerPub]);
    expect(recover(signed[0]!.privHex)).toBe(ownerPub);
  });

  it('does not broadcast when the owner vault also lacks the current key', () => {
    const stale = randomPrivateKey();
    const unrelated = randomPrivateKey();
    const onChain = pubOf(randomPrivateKey());
    const open = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[onChain, 1]])),
      ownerUnlocked: true, prefix: PREFIX,
      keys: [key(stale, 'active', 'main'), key(unrelated, 'owner', 'owner')],
    });
    expect(open.needsOwner).toBe(false);
    expect(open.privs.map((k) => k.derivedPub)).not.toContain(pubOf(stale));
    expect(() => privsToSign(open, true)).toThrow(/不会广播/);
  });

  it('matches the public key derived from the private key, not the stored pub', () => {
    const real = randomPrivateKey();
    const decoy = randomPrivateKey();
    const realPub = pubOf(real);
    const decoyPub = pubOf(decoy);
    const storedLies = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[decoyPub, 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(real, 'active', 'main', decoyPub)],
    });
    expect(storedLies.privs).toEqual([]);
    expect(() => privsToSign(storedLies, true)).toThrow(/不会广播/);

    const storedWrongLabel = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[realPub, 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(real, 'active', 'main', decoyPub)],
    });
    const signed = privsToSign(storedWrongLabel, true);
    expect(recover(signed[0]!.privHex)).toBe(realPub);

    const held = pubsHeldFromMaterial([key(real, 'active', 'main', decoyPub)], PREFIX);
    expect(held.map((p) => p.pub)).toEqual([realPub]);
    expect(held.map((p) => p.pub)).not.toContain(decoyPub);
  });

  it('drops an owner pub from the held set once the owner hint is gone', () => {
    const owner = randomPrivateKey();
    const ownerPub = pubOf(owner);
    const withHint = pubsHeldFromMaterial([], PREFIX, [{ role: 'owner', pub: ownerPub }]);
    expect(withHint.map((p) => p.pub)).toContain(ownerPub);
    const removed = pubsHeldFromMaterial([key(owner, 'owner', 'owner')], PREFIX);
    expect(removed.map((p) => p.pub)).not.toContain(ownerPub);
  });

  it('blocks broadcast when one key is under the threshold and does not count account members', () => {
    const a = randomPrivateKey();
    const b = randomPrivateKey();
    const short = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(2, [[pubOf(a), 1]], [['1.2.50', 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(a, 'active', 'main')],
    });
    expect(short.accounts[0]).toMatchObject({ threshold: 2, have: 1, enough: false });
    expect(short.refuseBroadcast).toContain('权重不足');
    expect(short.refuseBroadcast).toContain('阈值 2');
    expect(short.refuseBroadcast).toContain('不会广播');
    expect(short.noteZh).toContain('账户成员');
    expect(() => privsToSign(short, true)).toThrow(/不会广播/);

    const both = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(2, [[pubOf(a), 1], [pubOf(b), 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(a, 'active', 'main'), key(b, 'active', 'main')],
    });
    expect(privsToSign(both, true).map((k) => recover(k.privHex)).sort()).toEqual([pubOf(a), pubOf(b)].sort());
  });

  it('signs only the keys the chain visits before the threshold, so a later key is not an extra signature', () => {
    const first = randomPrivateKey();
    const second = randomPrivateKey();
    const plan = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[pubOf(first), 1], [pubOf(second), 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(first, 'active', 'main'), key(second, 'active', 'main')],
    });
    expect(privsToSign(plan, true).map((k) => k.derivedPub)).toEqual([pubOf(first)]);
  });

  it('satisfies active with the owner authority without using a stale active key', () => {
    const stale = randomPrivateKey();
    const owner = randomPrivateKey();
    const ownerPub = pubOf(owner);
    const plan = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: new Map([[ACC, { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [[ownerPub, 1]]) }]]),
      ownerUnlocked: true, prefix: PREFIX,
      keys: [key(stale, 'active', 'main'), key(owner, 'owner', 'owner')],
    });
    expect(privsToSign(plan, true).map((k) => recover(k.privHex))).toEqual([ownerPub]);
    expect(plan.noteZh).toContain('owner 权限满足');
  });

  it('uses a main-vault key that is in the owner authority without asking for the owner vault', () => {
    const priv = randomPrivateKey();
    const plan = assessSigning({
      activeIds: [], ownerIds: [ACC], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[pubOf(randomPrivateKey()), 1]]), auth(1, [[pubOf(priv), 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      keys: [key(priv, 'active', 'main')],
    });
    expect(plan.needsOwner).toBe(false);
    expect(privsToSign(plan, true).map((k) => k.derivedPub)).toEqual([pubOf(priv)]);
  });

  it('preview from cached pubs agrees with the vault and does not invent a signature', () => {
    const good = randomPrivateKey();
    const goodPub = pubOf(good);
    const preview = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[goodPub, 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      mainPubs: [goodPub],
    });
    expect(preview.needsOwner).toBe(false);
    expect(preview.refuseBroadcast).toBeUndefined();
    expect(preview.privs).toEqual([]);
    expect(preview.noteZh).toContain('阈值 1');
    expect(preview.noteZh).toContain('本钱包权重 1');

    const stalePreview = assessSigning({
      activeIds: [ACC], ownerIds: [], requiredPubs: [], authorities: [],
      chain: chainOf(auth(1, [[goodPub, 1]])),
      ownerUnlocked: false, prefix: PREFIX,
      mainPubs: [pubOf(randomPrivateKey())],
    });
    expect(stalePreview.refuseBroadcast).toContain('不会广播');
    expect(stalePreview.accounts[0]!.enough).toBe(false);
  });
});
