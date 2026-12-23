import { describe, expect, it } from 'vitest';
import { bytesToHex, wipe } from '../src/lib/bytes';
import {
  deriveOwnerSecretKeys, matchOwnerControlSaveKeys, ownerAuthorityCovered, ownerSecretMaterial,
  pubsOfOwnerSecret, selectOwnerControlPrivs, wipeOwnerSecretKeys,
} from '../src/lib/account-owner-auth';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { base58 } from '@scure/base';
import { deriveAccountKeys, parsePublicKey, privateKeyToWif, publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { concatBytes } from '../src/lib/bytes';
import { hdBitsharesKeys } from '../src/lib/brain-key';
import type { Authority } from '../src/lib/authority';
import type { ChainAccountAuth, VaultKeyMaterial } from '../src/lib/sign-auth';

const PREFIX = 'BTS';
const CLONE = '1.2.420186';
const YIP = '1.2.139653';

function pubOf(priv: Uint8Array): string {
  return publicKeyToString(publicKeyFromPrivate(priv), PREFIX);
}

function auth(threshold: number, keys: [string, number][] = [], accounts: [string, number][] = [], addresses: [string, number][] = []): Authority {
  return { weight_threshold: threshold, key_auths: keys, account_auths: accounts, address_auths: addresses };
}

function grapheneAddress(pub: string): string {
  const payload = ripemd160(sha512(parsePublicKey(pub).bytes));
  return PREFIX + base58.encode(concatBytes(payload, ripemd160(payload).slice(0, 4)));
}

function chainMap(rows: Record<string, { active: Authority; owner?: Authority }>): Map<string, ChainAccountAuth> {
  return new Map(Object.entries(rows).map(([id, row]) => [id, { active: row.active, owner: row.owner ?? auth(1) }]));
}

function key(priv: Uint8Array, accountId: string, role: VaultKeyMaterial['role'] = 'owner', source: VaultKeyMaterial['source'] = 'owner'): VaultKeyMaterial {
  return { accountId, role, privHex: bytesToHex(priv), storedPub: pubOf(priv), source };
}

describe('recursive owner authority', () => {
  it('covers an account whose owner is another account when that member owner key is held', () => {
    const yipOwner = randomPrivateKey();
    const yipPub = pubOf(yipOwner);
    const chain = chainMap({
      [CLONE]: { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [], [[YIP, 1]]) },
      [YIP]: { active: auth(1, [[yipPub, 1]]), owner: auth(1, [[yipPub, 1]]) },
    });
    expect(ownerAuthorityCovered(CLONE, new Set(), chain)).toBe(false);
    expect(ownerAuthorityCovered(CLONE, new Set([yipPub]), chain)).toBe(true);
    wipe(yipOwner);
  });

  it('covers parent owner when the nested member owner and active differ and the active key is held', () => {
    const owner = randomPrivateKey();
    const active = randomPrivateKey();
    const chain = chainMap({
      [CLONE]: { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [], [[YIP, 1]]) },
      [YIP]: { active: auth(1, [[pubOf(active), 1]]), owner: auth(1, [[pubOf(owner), 1]]) },
    });
    expect(ownerAuthorityCovered(CLONE, new Set([pubOf(active)]), chain)).toBe(true);
    expect(ownerAuthorityCovered(CLONE, new Set([pubOf(owner)]), chain)).toBe(true);
    expect(ownerAuthorityCovered(CLONE, new Set(), chain)).toBe(false);
    expect(matchOwnerControlSaveKeys(chain, [pubOf(active)])).toEqual([{ id: YIP, role: 'active', pub: pubOf(active) }]);
    wipe(owner); wipe(active);
  });

  it('signs the nested active key when parent owner is the nested account', () => {
    const active = randomPrivateKey();
    const owner = randomPrivateKey();
    const activePub = pubOf(active);
    const chain = chainMap({
      [CLONE]: { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [], [[YIP, 1]]) },
      [YIP]: { active: auth(1, [[activePub, 1]]), owner: auth(1, [[pubOf(owner), 1]]) },
    });
    const picked = selectOwnerControlPrivs(CLONE, [key(active, YIP, 'active', 'main'), key(owner, YIP)], PREFIX, chain);
    expect(picked.map((k) => k.derivedPub)).toEqual([activePub]);
    wipe(active); wipe(owner);
  });

  it('selects both nested active keys when the member active authority is 2-of-2', () => {
    const a = randomPrivateKey();
    const b = randomPrivateKey();
    const extra = randomPrivateKey();
    const chain = chainMap({
      [CLONE]: { active: auth(1, [[pubOf(extra), 1]]), owner: auth(1, [], [[YIP, 1]]) },
      [YIP]: { active: auth(2, [[pubOf(a), 1], [pubOf(b), 1]]), owner: auth(1, [[pubOf(extra), 1]]) },
    });
    expect(selectOwnerControlPrivs(CLONE, [key(a, YIP, 'active', 'main')], PREFIX, chain)).toEqual([]);
    const picked = selectOwnerControlPrivs(
      CLONE,
      [key(a, YIP, 'active', 'main'), key(b, YIP, 'active', 'main'), key(extra, YIP)],
      PREFIX,
      chain,
    );
    expect(picked.map((k) => k.derivedPub).sort()).toEqual([pubOf(a), pubOf(b)].sort());
    wipe(a); wipe(b); wipe(extra);
  });

  it('counts address_auths when deciding coverage and selecting signing keys', () => {
    const priv = randomPrivateKey();
    const pub = pubOf(priv);
    const addr = grapheneAddress(pub);
    const chain = chainMap({
      [CLONE]: { active: auth(1, [[pubOf(randomPrivateKey()), 1]]), owner: auth(1, [], [], [[addr, 1]]) },
    });
    expect(ownerAuthorityCovered(CLONE, new Set([pub]), chain)).toBe(true);
    expect(ownerAuthorityCovered(CLONE, new Set(), chain)).toBe(false);
    expect(selectOwnerControlPrivs(CLONE, [key(priv, CLONE, 'owner', 'owner')], PREFIX, chain).map((k) => k.derivedPub)).toEqual([pub]);
    expect(matchOwnerControlSaveKeys(chain, [pub])).toEqual([{ id: CLONE, role: 'owner', pub }]);
    wipe(priv);
  });
});

describe('temporary owner secret derivation', () => {
  it('maps a WIF to its public key and does not keep extra copies after wipe', async () => {
    const priv = randomPrivateKey();
    try {
      const keys = await deriveOwnerSecretKeys({ secret: privateKeyToWif(priv), prefix: PREFIX, accountNames: ['clone'] });
      try {
        expect(pubsOfOwnerSecret(keys)).toEqual([pubOf(priv)]);
        const material = ownerSecretMaterial(keys, CLONE);
        expect(material[0]?.source).toBe('main');
      } finally {
        wipeOwnerSecretKeys(keys);
      }
      expect(keys[0]?.priv.every((b) => b === 0)).toBe(true);
    } finally {
      wipe(priv);
    }
  });

  it('derives nested account-name keys from a 12-word phrase', async () => {
    const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const derived = deriveAccountKeys('yip', phrase);
    try {
      const keys = await deriveOwnerSecretKeys({ secret: phrase, prefix: PREFIX, accountNames: ['clone', 'yip'] });
      try {
        expect(pubsOfOwnerSecret(keys)).toContain(pubOf(derived.owner));
      } finally {
        wipeOwnerSecretKeys(keys);
      }
    } finally {
      wipe(derived.owner); wipe(derived.active); wipe(derived.memo);
    }
  });

  it('derives BIP39 HD owner keys from a mnemonic', async () => {
    const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const hd = await hdBitsharesKeys(phrase);
    try {
      const keys = await deriveOwnerSecretKeys({ secret: phrase, prefix: PREFIX, accountNames: [] });
      try {
        expect(pubsOfOwnerSecret(keys)).toContain(pubOf(hd.owner));
      } finally {
        wipeOwnerSecretKeys(keys);
      }
    } finally {
      wipe(hd.owner); wipe(hd.active); wipe(hd.memo);
    }
  });
});
