import { describe, expect, it } from 'vitest';
import { PrivateKey, key } from 'bitsharesjs';
import {
  deriveBrainKeySet, hdBitsharesKeys, legacyBrainKey, normalizeBrainKey, privateKeyFromSeedBytes,
} from '../src/lib/brain-key';
import { privateKeyToWif } from '../src/lib/keys';
import { utf8 } from '../src/lib/bytes';
import { shownError } from '../src/lib/amount';
import { presentError } from '../src/lib/error-en';

describe('normalizeBrainKey', () => {
  it('splits on any whitespace and joins with a single space, preserving case', () => {
    expect(normalizeBrainKey('  foo\t\nBAR   baz  ')).toBe('foo BAR baz');
    expect(normalizeBrainKey('already normal')).toBe('already normal');
    expect(() => normalizeBrainKey('   \n\t ')).toThrow(/空/);
  });
});

describe('legacy graphene brain keys (cross-check bitsharesjs)', () => {
  const phrase = '  company   praise\tslim sunrise fade innocent wheat English noise receive whisper grape original width dust ';
  const normalized = normalizeBrainKey(phrase);

  it('matches bitsharesjs normalize_brainKey', () => {
    expect(normalized).toBe(key.normalize_brainKey(phrase));
    expect(normalized).toBe('company praise slim sunrise fade innocent wheat English noise receive whisper grape original width dust');
  });

  it('seq-less key is sha256(normalized), same as PrivateKey.fromSeed', () => {
    const ours = privateKeyToWif(legacyBrainKey(normalized));
    expect(ours).toBe(PrivateKey.fromSeed(normalized).toWif());
    expect(privateKeyToWif(privateKeyFromSeedBytes(utf8(normalized)))).toBe(ours);
  });

  it('seq 0..9 match key.get_brainPrivateKey (sha256(sha512(normalized + " " + seq)))', () => {
    for (let i = 0; i < 10; i++) {
      const ours = privateKeyToWif(legacyBrainKey(normalized, i));
      const ref = key.get_brainPrivateKey(phrase, i).toWif();
      expect(ours, `seq ${i}`).toBe(ref);
    }
  });
});

describe('BIP39 + BIP32 BitShares paths (cross-check independent Python/coincurve vectors)', () => {
  // Vectors generated with hashlib.pbkdf2_hmac + HMAC-SHA512("Bitcoin seed") + BIP32
  // hardened derive, independently of @scure/bip32. First seed matches the official BIP39 vector.
  const vectors = [
    {
      mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
      seed: '5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4',
      owner: '5K5EMMtfLDxxHAHGDDFpsZ5esF5BUW3gHaddhwk1WTWL1QqPkFs',
      active: '5Kdm7iqahsXseKadGKegQWJnufiELCT1ak81JBnJFW1tH4Tcyhs',
      memo: '5JY7u9WGpv8pfBfPdBhipFZWwr8i6gtmbx2d5yyeaoCJjBbVGbW',
    },
    {
      mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow',
      seed: '878386efb78845b3355bd15ea4d39ef97d179cb712b77d5c12b6be415fffeffe5f377ba02bf3f8544ab800b955e51fbff09828f682052a20faa6addbbddfb096',
      owner: '5Kc7TVbiHPZLzqA46mpvGkZRWr4fMo6HPfZpnbR417qXh5eKmX9',
      active: '5JZtd5AYjW8EvGvfoUXG1BYkUQrTpmuPZ5wNXd8JTbF2Dj2pTQu',
      memo: '5K6bxzC83iox1HKG95DMUmrYDY66G8HhSgtZqwb8fYCE9oY6TVf',
    },
    {
      mnemonic: 'company praise slim sunrise fade innocent wheat English noise receive whisper grape original width dust',
      owner: '5J8HQaTVbaPHQWdXPVNhbMtBbTYnBRkNDvAppvBFLkH5TiZ6f8x',
      active: '5JLsV7juREpEsYRbiffJ22N9wkruqz4G5TK1AQvYkm66k1VKea9',
      memo: '5KgRhcA8vnPhPvWis8kDDroB5v6SHKntihMMZuzpd5RvsNGsPYL',
    },
  ];

  for (const v of vectors) {
    it(`derives owner/active/memo for: ${v.mnemonic.split(' ').slice(0, 3).join(' ')}…`, async () => {
      const k = await hdBitsharesKeys(v.mnemonic);
      expect(privateKeyToWif(k.owner)).toBe(v.owner);
      expect(privateKeyToWif(k.active)).toBe(v.active);
      expect(privateKeyToWif(k.memo)).toBe(v.memo);
    });
  }

  it('derives when globalThis.setTimeout is missing (LavaMoat compartment)', async () => {
    const host = globalThis as { setTimeout?: typeof setTimeout };
    const prev = host.setTimeout;
    host.setTimeout = undefined;
    try {
      const k = await hdBitsharesKeys(vectors[0]!.mnemonic);
      expect(privateKeyToWif(k.owner)).toBe(vectors[0]!.owner);
      expect(privateKeyToWif(k.active)).toBe(vectors[0]!.active);
      expect(privateKeyToWif(k.memo)).toBe(vectors[0]!.memo);
    } finally {
      host.setTimeout = prev;
    }
  });

  it('a 16-word phrase derives legacy keys and does not throw', async () => {
    const phrase = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen';
    expect(phrase.split(' ')).toHaveLength(16);
    const set = await deriveBrainKeySet(phrase);
    expect(set.map((s) => s.source)).toEqual([
      'brain',
      'brain-0', 'brain-1', 'brain-2', 'brain-3', 'brain-4',
      'brain-5', 'brain-6', 'brain-7', 'brain-8', 'brain-9',
    ]);
    const normalized = normalizeBrainKey(phrase);
    expect(privateKeyToWif(set[0]!.priv)).toBe(PrivateKey.fromSeed(normalized).toWif());
    for (let i = 0; i < 10; i++) {
      expect(privateKeyToWif(set[i + 1]!.priv), `seq ${i}`).toBe(key.get_brainPrivateKey(phrase, i).toWif());
    }
    for (const k of set) k.priv.fill(0);
  });

  it('other non-BIP39 lengths still derive the legacy keys', async () => {
    const phrase = 'alpha bravo charlie delta echo foxtrot golf';
    expect(phrase.split(' ')).toHaveLength(7);
    const set = await deriveBrainKeySet(phrase);
    expect(set).toHaveLength(11);
    expect(set[0]!.source).toBe('brain');
    expect(privateKeyToWif(set[0]!.priv)).toBe(PrivateKey.fromSeed(phrase).toWif());
    for (const k of set) k.priv.fill(0);
  });

  it('a non-BIP39 length is bilingual if HD is called, and the candidate set still returns legacy keys', async () => {
    const phrase = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen';
    await expect(hdBitsharesKeys(phrase)).rejects.toMatchObject({
      message: '助记词无效',
      en: 'Invalid mnemonic',
    });
    const set = await deriveBrainKeySet(phrase);
    expect(set[0]!.source).toBe('brain');
    expect(presentError('Invalid mnemonic')).toEqual({ zh: '助记词无效', en: 'Invalid mnemonic' });
    expect(shownError(new Error('Invalid mnemonic'), (zh) => zh)).toBe('助记词无效');
    expect(shownError(new Error('Invalid mnemonic'), (_zh, en) => en)).toBe('Invalid mnemonic');
  });

  it('deriveBrainKeySet returns 3 HD + 1 seq-less + 10 sequenced keys', async () => {
    const set = await deriveBrainKeySet('  abandon   abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about ');
    expect(set.map((s) => s.source)).toEqual([
      'hd-owner', 'hd-active', 'hd-memo',
      'brain',
      'brain-0', 'brain-1', 'brain-2', 'brain-3', 'brain-4',
      'brain-5', 'brain-6', 'brain-7', 'brain-8', 'brain-9',
    ]);
    expect(privateKeyToWif(set[0]!.priv)).toBe(vectors[0]!.owner);
    expect(privateKeyToWif(set[3]!.priv)).toBe(PrivateKey.fromSeed(normalizeBrainKey(vectors[0]!.mnemonic)).toWif());
    for (const k of set) k.priv.fill(0);
  });
});
