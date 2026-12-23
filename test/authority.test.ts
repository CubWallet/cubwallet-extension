import { describe, expect, it } from 'vitest';
import { canonicalAuthority, cloneAuthority, sortAuthority, type Authority } from '../src/lib/authority';
import { parsePublicKey } from '../src/lib/keys';
import { deserializeTransaction, normalizeOperations, serializeTransaction } from '../src/lib/ops';
import { addressToString, parseAddress, pubOrder } from '../src/lib/serializer';

/** Raw 33-byte order is the reverse of ripemd160(sha512(pubkey)), matching bitshares-core public_key_type. */
const KEY_RAW_HIGH = 'BTS8T9Qx72LGQ8i8cQcqreeoJqdMsnKBCDXRU82rAzy8W3Ef2Tgxz';
const KEY_RAW_LOW = 'BTS6EdcjfyuM2wqzCYYyYAVjKDJ8FAwRufrvfX5zNRLYNv1jfAgcq';

const FEE = { amount: 0, asset_id: '1.3.0' };

function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

function auth(partial: Partial<Authority>): Authority {
  return cloneAuthority({ weight_threshold: 1, account_auths: [], key_auths: [], address_auths: [], ...partial });
}

function serializedOwner(owner: Authority): Authority {
  const ops = normalizeOperations([['account_update', { fee: FEE, account: '1.2.100', owner, extensions: [] }]]);
  const bytes = serializeTransaction({
    ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: ops, extensions: [],
  });
  return (deserializeTransaction(bytes, 'BTS').operations[0]![1] as { owner: Authority }).owner;
}

describe('canonical authority order', () => {
  it('sorts account_auths by numeric instance, not lexicographic id text', () => {
    const unsorted = auth({ account_auths: [['1.2.10', 1], ['1.2.2', 2], ['1.2.100', 3]] });
    const sorted = sortAuthority(unsorted);
    expect(sorted.account_auths.map(([id]) => id)).toEqual(['1.2.2', '1.2.10', '1.2.100']);
    expect(unsorted.account_auths.map(([id]) => id)).toEqual(['1.2.10', '1.2.2', '1.2.100']);
  });

  it('sorts key_auths by ripemd160(sha512(pubkey)), matching serializeTransaction bytes', () => {
    const rawHigh = parsePublicKey(KEY_RAW_HIGH).bytes;
    const rawLow = parsePublicKey(KEY_RAW_LOW).bytes;
    expect(cmpBytes(rawHigh, rawLow)).toBeGreaterThan(0);
    expect(cmpBytes(pubOrder(KEY_RAW_HIGH), pubOrder(KEY_RAW_LOW))).toBeLessThan(0);

    const unsorted = auth({
      weight_threshold: 2,
      key_auths: [[KEY_RAW_HIGH, 1], [KEY_RAW_LOW, 1]],
    });
    const sorted = canonicalAuthority(unsorted);
    expect(sorted.key_auths.map(([k]) => k)).toEqual([KEY_RAW_HIGH, KEY_RAW_LOW]);
    expect(serializedOwner(unsorted).key_auths.map(([k]) => k)).toEqual(sorted.key_auths.map(([k]) => k));
    expect(serializedOwner(sorted).key_auths.map(([k]) => k)).toEqual([KEY_RAW_HIGH, KEY_RAW_LOW]);
  });

  it('sorts address_auths by the 20 raw address bytes', () => {
    const lowBytes = new Uint8Array(20); lowBytes[0] = 1;
    const highBytes = new Uint8Array(20); highBytes[0] = 10;
    const addrLow = addressToString(lowBytes, 'BTS');
    const addrHigh = addressToString(highBytes, 'BTS');
    expect(cmpBytes(parseAddress(addrLow), parseAddress(addrHigh))).toBeLessThan(0);
    const unsorted = auth({ address_auths: [[addrHigh, 1], [addrLow, 2]] });
    expect(sortAuthority(unsorted).address_auths.map(([a]) => a)).toEqual([addrLow, addrHigh]);
  });

  it('does not mutate the draft authority used while editing', () => {
    const draft = auth({
      account_auths: [['1.2.10', 1], ['1.2.2', 1]],
      key_auths: [[KEY_RAW_LOW, 1], [KEY_RAW_HIGH, 1]],
    });
    const snapshot = JSON.stringify(draft);
    sortAuthority(draft);
    canonicalAuthority(draft);
    expect(JSON.stringify(draft)).toBe(snapshot);
  });
});
