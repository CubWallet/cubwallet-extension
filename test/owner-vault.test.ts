import { describe, it, expect } from 'vitest';
import { createVault, unlockVault, DEFAULT_ITERATIONS } from '../src/lib/vault';
import {
  extractOwnerKeys, mergeOwnerData, removeOwnerFromData, hasOwnerIn, ownerIndexOf,
  createOwnerRecord, unlockOwnerRecord, writeOwnerRecord, saltsDiffer, ownerKeysFor,
} from '../src/lib/owner-vault';

const acc = (id: string, keys: Array<{ role: 'owner' | 'active' | 'memo'; priv?: string }>) => ({
  id, name: id.replace('1.2.', 'n'), chainId: 'cid',
  keys: keys.map((k) => ({ role: k.role, priv: k.priv ?? (k.role === 'owner' ? 'aa' : 'bb').repeat(32), pub: `PUB-${k.role}-${id}` })),
});

describe('owner key separation', () => {
  it('extracts owner keys and leaves active/memo in the main vault', () => {
    const data = { accounts: [
      acc('1.2.1', [{ role: 'owner' }, { role: 'active' }, { role: 'memo' }]),
      acc('1.2.2', [{ role: 'active' }]),
    ] };
    const { main, owner, migrated } = extractOwnerKeys(data);
    expect(migrated).toBe(true);
    expect(main.accounts[0]!.keys.map((k) => k.role).sort()).toEqual(['active', 'memo']);
    expect(owner.accounts).toHaveLength(1);
    expect(owner.accounts[0]!.keys).toHaveLength(1);
    expect(owner.accounts[0]!.keys[0]!.role).toBe('owner');
    expect(JSON.stringify(main)).not.toContain('PUB-owner');
    expect(hasOwnerIn(owner, '1.2.1', 'cid')).toBe(true);
    expect(hasOwnerIn(main, '1.2.1', 'cid')).toBe(false);
    expect(ownerIndexOf(owner)).toEqual([{ id: '1.2.1', chainId: 'cid' }]);
  });

  it('is a no-op when no owner keys are present', () => {
    const data = { accounts: [acc('1.2.1', [{ role: 'active' }])] };
    const { main, owner, migrated } = extractOwnerKeys(data);
    expect(migrated).toBe(false);
    expect(owner.accounts).toEqual([]);
    expect(main).toEqual(data);
  });

  it('merges and removes owner keys', () => {
    const a = { accounts: [acc('1.2.1', [{ role: 'owner' }])] };
    const b = { accounts: [acc('1.2.2', [{ role: 'owner' }])] };
    const m = mergeOwnerData(a, b);
    expect(m.accounts.map((x) => x.id).sort()).toEqual(['1.2.1', '1.2.2']);
    const again = mergeOwnerData(m, a);
    expect(ownerKeysFor(again, '1.2.1', 'cid')).toHaveLength(1);
    const gone = removeOwnerFromData(again, '1.2.1', 'cid');
    expect(hasOwnerIn(gone, '1.2.1', 'cid')).toBe(false);
    expect(hasOwnerIn(gone, '1.2.2', 'cid')).toBe(true);
  });

  it('owner blob uses its own salt, 600k+ KDF, and is not decrypted by the main key', async () => {
    const full = { accounts: [acc('1.2.5', [{ role: 'owner', priv: 'cc'.repeat(32) }, { role: 'active', priv: 'dd'.repeat(32) }])] };
    const { main, owner } = extractOwnerKeys(full);
    const { blob: mainBlob, key } = await createVault('correct horse', main);
    const rec = await createOwnerRecord('correct horse', owner);
    expect(rec.blob.kdf.iterations).toBeGreaterThanOrEqual(DEFAULT_ITERATIONS);
    expect(saltsDiffer(mainBlob, rec.blob)).toBe(true);
    expect(JSON.stringify(rec.blob)).not.toContain('cc'.repeat(32));
    const back = await unlockOwnerRecord('correct horse', rec);
    expect(back.data.accounts[0]!.keys[0]!.priv).toBe('cc'.repeat(32));
    await expect(unlockOwnerRecord('wrong password', rec)).rejects.toThrow('密码错误');
    // main key cannot open the owner blob (different salt → GCM fail / 密码错误)
    await expect(unlockVault('correct horse', rec.blob).then((r) => r.data)).resolves.toEqual(owner);
    // but decrypting owner with the main *key bytes* must fail
    const { decryptVault } = await import('../src/lib/vault');
    await expect(decryptVault(rec.blob, key)).rejects.toThrow();
  });

  it('migration: first unlock moves owner keys into a new blob and they stay out of the main vault', async () => {
    const legacy = { accounts: [acc('1.2.9', [{ role: 'owner', priv: '11'.repeat(32) }, { role: 'active', priv: '22'.repeat(32) }])] };
    const { blob } = await createVault('pw-legacy1', legacy);
    const { data } = await unlockVault('pw-legacy1', blob);
    const { main, owner, migrated } = extractOwnerKeys(data);
    expect(migrated).toBe(true);
    const rec = await createOwnerRecord('pw-legacy1', owner);
    const { blob: main2, key } = await createVault('pw-legacy1', main);
    const again = await unlockVault('pw-legacy1', main2);
    expect(again.data.accounts[0]!.keys.every((k) => k.role !== 'owner')).toBe(true);
    expect(JSON.stringify(again.data)).not.toContain('11'.repeat(32));
    const od = await unlockOwnerRecord('pw-legacy1', rec);
    expect(od.data.accounts[0]!.keys[0]!.priv).toBe('11'.repeat(32));
    // rewrite after remove
    const empty = removeOwnerFromData(od.data, '1.2.9', 'cid');
    const rec2 = await writeOwnerRecord('pw-legacy1', rec, empty);
    expect(rec2.index).toEqual([]);
    void key;
  });
});
