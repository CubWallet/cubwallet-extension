import { describe, it, expect } from 'vitest';
import { orderedPermitted, siteAccess, grantAccount, revokeAccount, connectCandidates, promoteAccount, accountsSig, type Permissions } from '../src/lib/dapp-accounts';

const A = (id: string, name: string, network = 'mainnet') => ({ id, name, network });
const wallet = [A('1.2.1', 'alice'), A('1.2.2', 'bob'), A('1.2.3', 'carol'), A('1.2.9', 'tester', 'testnet')];
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('orderedPermitted (what a site sees)', () => {
  it('puts the active account first, not the first account of the wallet (refresh bug)', () => {
    // granted alice + bob + carol; wallet currently on carol
    expect(ids(orderedPermitted(wallet, ['1.2.1', '1.2.2', '1.2.3'], 'mainnet', '1.2.3'))).toEqual(['1.2.3', '1.2.1', '1.2.2']);
    expect(ids(orderedPermitted(wallet, ['1.2.1', '1.2.2', '1.2.3'], 'mainnet', '1.2.2'))).toEqual(['1.2.2', '1.2.1', '1.2.3']);
  });
  it('keeps grant order when the active account is not granted, and never reveals it', () => {
    const r = orderedPermitted(wallet, ['1.2.2', '1.2.1'], 'mainnet', '1.2.3');
    expect(ids(r)).toEqual(['1.2.2', '1.2.1']);
    expect(ids(r)).not.toContain('1.2.3');
  });
  it('ignores removed accounts, duplicates and other networks; names come from the wallet', () => {
    expect(orderedPermitted(wallet, ['1.2.7', '1.2.2', '1.2.2', '1.2.9'], 'mainnet', '1.2.2')).toEqual([{ id: '1.2.2', name: 'bob' }]);
    expect(orderedPermitted(wallet, undefined, 'mainnet', '1.2.1')).toEqual([]);
    expect(orderedPermitted(wallet, ['1.2.9'], 'testnet', '1.2.9')).toEqual([{ id: '1.2.9', name: 'tester' }]);
  });
  it('is stable for a single account and when selection is unknown', () => {
    expect(ids(orderedPermitted(wallet, ['1.2.1'], 'mainnet', '1.2.1'))).toEqual(['1.2.1']);
    expect(ids(orderedPermitted(wallet, ['1.2.1', '1.2.2'], 'mainnet', null))).toEqual(['1.2.1', '1.2.2']);
  });
  it('signature changes when the active account switches between granted accounts, not otherwise', () => {
    const g = ['1.2.1', '1.2.2'];
    const a = accountsSig(orderedPermitted(wallet, g, 'mainnet', '1.2.1'));
    const b = accountsSig(orderedPermitted(wallet, g, 'mainnet', '1.2.2'));
    const c = accountsSig(orderedPermitted(wallet, g, 'mainnet', '1.2.3')); // not granted: site keeps what it had
    expect(a).not.toBe(b);
    expect(c).toBe(a);
  });
});

describe('siteAccess', () => {
  const perms: Permissions = { 'https://a.example': { mainnet: ['1.2.1', '1.2.2'] } };
  it('connected / other / none', () => {
    expect(siteAccess(perms, 'https://a.example', 'mainnet', '1.2.2')).toBe('connected');
    expect(siteAccess(perms, 'https://a.example', 'mainnet', '1.2.3')).toBe('other');
    expect(siteAccess(perms, 'https://b.example', 'mainnet', '1.2.1')).toBe('none');
    expect(siteAccess(perms, 'https://a.example', 'testnet', '1.2.1')).toBe('none');
    expect(siteAccess(perms, null, 'mainnet', '1.2.1')).toBe('none');
  });
  it('ignores granted ids that are no longer in the wallet', () => {
    expect(siteAccess(perms, 'https://a.example', 'mainnet', '1.2.3', ['1.2.3'])).toBe('none');
  });
});

describe('grant / revoke one account', () => {
  it('grant appends once and does not mutate', () => {
    const p: Permissions = { 'https://a.example': { mainnet: ['1.2.1'] } };
    const n = grantAccount(p, 'https://a.example', 'mainnet', '1.2.3');
    expect(n['https://a.example']!.mainnet).toEqual(['1.2.1', '1.2.3']);
    expect(p['https://a.example']!.mainnet).toEqual(['1.2.1']);
    expect(grantAccount(n, 'https://a.example', 'mainnet', '1.2.3')).toBe(n);
  });
  it('granting the current account after a switch puts it first for the site', () => {
    const p: Permissions = { 'https://a.example': { mainnet: ['1.2.1'] } };
    const n = promoteAccount(grantAccount(p, 'https://a.example', 'mainnet', '1.2.3'), 'mainnet', '1.2.3');
    expect(ids(orderedPermitted(wallet, n['https://a.example']!.mainnet, 'mainnet', '1.2.3'))).toEqual(['1.2.3', '1.2.1']);
  });
  it('revoke removes one account, then the network, then the origin', () => {
    let p: Permissions = { 'https://a.example': { mainnet: ['1.2.1', '1.2.2'], testnet: ['1.2.9'] } };
    p = revokeAccount(p, 'https://a.example', 'mainnet', '1.2.1');
    expect(p['https://a.example']).toEqual({ mainnet: ['1.2.2'], testnet: ['1.2.9'] });
    p = revokeAccount(p, 'https://a.example', 'mainnet', '1.2.2');
    expect(p['https://a.example']).toEqual({ testnet: ['1.2.9'] });
    p = revokeAccount(p, 'https://a.example', 'testnet', '1.2.9');
    expect(p).toEqual({});
    expect(revokeAccount(p, 'https://a.example', 'mainnet', '1.2.1')).toBe(p);
  });
});

describe('connect window candidates', () => {
  it('lists the active account first so it is the pre-selected one', () => {
    const c = connectCandidates([{ id: '1.2.1' }, { id: '1.2.2' }, { id: '1.2.3' }], '1.2.3');
    expect(c.map((x) => x.id)).toEqual(['1.2.3', '1.2.1', '1.2.2']);
    expect(connectCandidates([{ id: '1.2.1' }], '1.2.1')).toHaveLength(1);
    expect(connectCandidates([{ id: '1.2.1' }, { id: '1.2.2' }], null).map((x) => x.id)).toEqual(['1.2.1', '1.2.2']);
  });
});

describe('promoteAccount (sites keep the last granted account used)', () => {
  const perms: Permissions = {
    'https://a.example': { mainnet: ['1.2.1', '1.2.2'] },
    'https://b.example': { mainnet: ['1.2.1'] },
    'https://c.example': { mainnet: ['1.2.2', '1.2.1'], testnet: ['1.2.9'] },
  };
  it('moves the new active account to the front only for sites that were granted it', () => {
    const n = promoteAccount(perms, 'mainnet', '1.2.2');
    expect(n['https://a.example']!.mainnet).toEqual(['1.2.2', '1.2.1']);
    expect(n['https://b.example']!.mainnet).toEqual(['1.2.1']); // not granted: untouched
    expect(n['https://c.example']).toEqual(perms['https://c.example']); // already first
    expect(perms['https://a.example']!.mainnet).toEqual(['1.2.1', '1.2.2']); // input not mutated
  });
  it('switching to an ungranted account changes nothing, so the page keeps its order', () => {
    expect(promoteAccount(perms, 'mainnet', '1.2.3')).toBe(perms);
    // site a saw [2, 1] after the user used 2; the user then switches to 3 (not granted): still [2, 1]
    const after2 = promoteAccount(perms, 'mainnet', '1.2.2');
    const after3 = promoteAccount(after2, 'mainnet', '1.2.3');
    expect(ids(orderedPermitted(wallet, after3['https://a.example']!.mainnet, 'mainnet', '1.2.3'))).toEqual(['1.2.2', '1.2.1']);
  });
  it('does not touch other networks', () => {
    expect(promoteAccount(perms, 'testnet', '1.2.9')).toBe(perms);
  });
});
