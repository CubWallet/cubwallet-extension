import { describe, expect, it } from 'vitest';
import { hdBitsharesKeysAt } from '../src/lib/brain-key';
import { publicKeyFromPrivate, publicKeyToString } from '../src/lib/keys';
import { HD_SCAN_CAP, HD_SCAN_GAP, hdAccountStatus, scanHdAccounts, type HdScanAccount } from '../src/lib/hd-discovery';

const MNEMONIC_A = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

async function pubsAt(accountIndex: number, keyIndex: number) {
  const keys = await hdBitsharesKeysAt(MNEMONIC_A, accountIndex, { owner: keyIndex, active: keyIndex, memo: keyIndex });
  try {
    return {
      owner: publicKeyToString(publicKeyFromPrivate(keys.owner), 'BTS'),
      active: publicKeyToString(publicKeyFromPrivate(keys.active), 'BTS'),
      memo: publicKeyToString(publicKeyFromPrivate(keys.memo), 'BTS'),
    };
  } finally {
    keys.owner.fill(0); keys.active.fill(0); keys.memo.fill(0);
  }
}

function chainOf(occupied: Record<number, string>, rotatedActive?: { index: number; keyIndex: number; pub: string }) {
  const byPub = new Map<string, string>();
  const accounts = new Map<string, HdScanAccount>();
  return {
    async prepare() {
      for (const [indexText, name] of Object.entries(occupied)) {
        const index = Number(indexText);
        const pubs = await pubsAt(index, 0);
        const id = `1.2.${index + 10}`;
        const active = rotatedActive && rotatedActive.index === index ? rotatedActive.pub : pubs.active;
        accounts.set(id, { id, name, owner: [pubs.owner], active: [active], memo: pubs.memo });
        byPub.set(pubs.owner, id);
        byPub.set(active, id);
        byPub.set(pubs.memo, id);
      }
    },
    lookup: async (list: string[]) => list.map((p) => (byPub.get(p) ? [byPub.get(p)!] : [])),
    loadAccounts: async (ids: string[]) => ids.map((id) => accounts.get(id)).filter((a): a is HdScanAccount => !!a),
  };
}

describe('HD discovery scan', () => {
  it('stops after 5 consecutive empty indexes and finds the approved account-0 keys', async () => {
    const chain = chainOf({ 0: 'alice-1', 1: 'bob-trade-2' });
    await chain.prepare();
    const result = await scanHdAccounts({
      derivePubs: pubsAt,
      lookup: chain.lookup,
      loadAccounts: chain.loadAccounts,
    });
    expect(HD_SCAN_GAP).toBe(5);
    expect(result.hits.map((h) => [h.accountIndex, h.name])).toEqual([[0, 'alice-1'], [1, 'bob-trade-2']]);
    expect(result.hits[0]?.roles).toEqual(['owner', 'active', 'memo']);
    expect(result.stopReason).toBe('gap');
    expect(result.scannedTo).toBe(7);
    expect(result.canContinue).toBe(true);
    const a0 = await pubsAt(0, 0);
    expect(a0.owner).toBe('BTS7TP8oMkfCuzQWGTfYvBvkQ2nqYj69yRxsg4RQxtsthtTKZHnXT');
  });

  it('continues from the previous stop and still respects the hard cap of 50', async () => {
    const occupied: Record<number, string> = {};
    for (let i = 0; i < 50; i++) occupied[i] = `acct-${i}-x`;
    const chain = chainOf(occupied);
    await chain.prepare();
    const first = await scanHdAccounts({ derivePubs: pubsAt, lookup: chain.lookup, loadAccounts: chain.loadAccounts });
    expect(first.hits).toHaveLength(50);
    expect(first.stopReason).toBe('cap');
    expect(first.scannedTo).toBe(HD_SCAN_CAP);
    expect(first.canContinue).toBe(false);
    const again = await scanHdAccounts({ startIndex: 50, derivePubs: pubsAt, lookup: chain.lookup, loadAccounts: chain.loadAccounts });
    expect(again.hits).toEqual([]);
    expect(again.stopReason).toBe('cap');
  });

  it('matches a rotated active key at key index 1', async () => {
    const rotated = await pubsAt(0, 1);
    expect(rotated.active).toBeTruthy();
    const chain = chainOf({ 0: 'alice-1' }, { index: 0, keyIndex: 1, pub: rotated.active });
    await chain.prepare();
    const result = await scanHdAccounts({ derivePubs: pubsAt, lookup: chain.lookup, loadAccounts: chain.loadAccounts });
    expect(result.hits[0]?.keyIndex.active).toBe(1);
    expect(result.hits[0]?.roles).toContain('active');
  });

  it('finds an index whose owner, active and memo all rotated off key index 0', async () => {
    const rotated = await pubsAt(0, 2);
    const id = '1.2.10';
    const account: HdScanAccount = { id, name: 'alice-1', owner: [rotated.owner], active: [rotated.active], memo: rotated.memo };
    const byPub = new Map([[rotated.owner, id], [rotated.active, id], [rotated.memo, id]]);
    let lookupSize = 0;
    const result = await scanHdAccounts({
      derivePubs: pubsAt,
      lookup: async (list) => {
        lookupSize = Math.max(lookupSize, list.length);
        return list.map((pub) => (byPub.get(pub) ? [id] : []));
      },
      loadAccounts: async (ids) => ids.includes(id) ? [account] : [],
    });
    expect(lookupSize).toBe(15);
    expect(result.hits).toEqual([{
      accountIndex: 0,
      name: 'alice-1',
      roles: ['owner', 'active', 'memo'],
      keyIndex: { owner: 2, active: 2, memo: 2 },
    }]);
  });

  it('marks owner loss as uncontrolled and keeps a matching active role importable', () => {
    expect(hdAccountStatus({ owner: false, active: true }, { owner: 0, active: 0, memo: 0 })).toBe('uncontrolled');
    expect(hdAccountStatus({ owner: true, active: false }, { owner: 0, active: 0, memo: 0 })).toBe('active-changed');
    expect(hdAccountStatus({ owner: true, active: true }, { owner: 1, active: 0, memo: 0 })).toBe('rotated');
    expect(hdAccountStatus({ owner: true, active: true }, { owner: 0, active: 0, memo: 0 })).toBe('ok');
  });

  it('continues after a gap stop without rescanning earlier indexes', async () => {
    const chain = chainOf({ 0: 'alice-1', 8: 'late-account-8' });
    await chain.prepare();
    const first = await scanHdAccounts({ derivePubs: pubsAt, lookup: chain.lookup, loadAccounts: chain.loadAccounts });
    expect(first.hits.map((h) => h.name)).toEqual(['alice-1']);
    expect(first.scannedTo).toBe(6);
    const more = await scanHdAccounts({ startIndex: first.scannedTo, derivePubs: pubsAt, lookup: chain.lookup, loadAccounts: chain.loadAccounts });
    expect(more.hits.map((h) => [h.accountIndex, h.name])).toEqual([[8, 'late-account-8']]);
  });
});
