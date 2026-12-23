import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { cloneAuthority, type Authority } from '../src/lib/authority';
import {
  buildPermissionUpdateBody, classifyAuthInput, describeAccountUpdate, memoKeyStatus,
  parseThreshold, parseWeight, permissionDraftDirty,
} from '../apps/manage/src/lib/permissions';

const KEY = publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));
const KEY2 = publicKeyToString(publicKeyFromPrivate(randomPrivateKey()));
const auth = (t: number, keys: [string, number][], accs: [string, number][] = []): Authority => ({
  weight_threshold: t, key_auths: keys, account_auths: accs, address_auths: [],
});
const options = {
  memo_key: KEY, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: [] as string[],
};

describe('manage permission helpers', () => {
  it('classifies a valid public key, a bad key, and an account name', () => {
    expect(classifyAuthInput(KEY, 'BTS')).toEqual({ kind: 'key', value: KEY });
    expect(classifyAuthInput(`${KEY}x`, 'BTS').kind).toBe('invalid-key');
    expect(classifyAuthInput('abit', 'BTS')).toEqual({ kind: 'account', value: 'abit' });
    expect(classifyAuthInput('1.2.9', 'BTS')).toEqual({ kind: 'account', value: '1.2.9' });
    expect(classifyAuthInput('  ', 'BTS').kind).toBe('empty');
    expect(classifyAuthInput(KEY, 'TEST').kind).toBe('invalid-key');
  });

  it('accepts only integer weights and thresholds in range', () => {
    expect(parseWeight('1')).toBe(1);
    expect(parseWeight('0')).toBeNull();
    expect(parseWeight('1.5')).toBeNull();
    expect(parseThreshold('2')).toBe(2);
    expect(parseThreshold('0')).toBeNull();
  });

  it('marks memo keys valid or invalid for the current prefix', () => {
    expect(memoKeyStatus(KEY, 'BTS')).toBe('valid');
    expect(memoKeyStatus('BTS111', 'BTS')).toBe('invalid');
    expect(memoKeyStatus('', 'BTS')).toBe('empty');
    expect(memoKeyStatus(KEY, 'TEST')).toBe('invalid');
  });

  it('builds an account_update that only includes changed permission fields', () => {
    const owner = auth(1, [[KEY, 1]]);
    const active = auth(1, [[KEY, 1]]);
    const body = buildPermissionUpdateBody({
      accountId: '1.2.100',
      owner, loadedOwner: cloneAuthority(owner),
      active: auth(1, [[KEY2, 1]]), loadedActive: cloneAuthority(active),
      memo: KEY, loadedMemo: KEY,
      currentOptions: options, prefix: 'BTS',
    });
    expect(body.active).toEqual(auth(1, [[KEY2, 1]]));
    expect(body.owner).toBeUndefined();
    expect(body.new_options).toBeUndefined();
  });

  it('includes memo options only when the memo key changed, and keeps voting fields', () => {
    const owner = auth(1, [[KEY, 1]]);
    const active = auth(1, [[KEY, 1]]);
    const body = buildPermissionUpdateBody({
      accountId: '1.2.100',
      owner, loadedOwner: cloneAuthority(owner),
      active, loadedActive: cloneAuthority(active),
      memo: KEY2, loadedMemo: KEY,
      currentOptions: { ...options, votes: ['0:1'] }, prefix: 'BTS',
    });
    expect(body.owner).toBeUndefined();
    expect(body.active).toBeUndefined();
    expect(body.new_options).toMatchObject({ memo_key: KEY2, votes: ['0:1'], voting_account: '1.2.5' });
  });

  it('refuses an empty change set and an invalid memo key', () => {
    const owner = auth(1, [[KEY, 1]]);
    const active = auth(1, [[KEY, 1]]);
    expect(() => buildPermissionUpdateBody({
      accountId: '1.2.100', owner, loadedOwner: cloneAuthority(owner),
      active, loadedActive: cloneAuthority(active), memo: KEY, loadedMemo: KEY,
      currentOptions: options, prefix: 'BTS',
    })).toThrow(/没有要修改的内容/);
    expect(() => buildPermissionUpdateBody({
      accountId: '1.2.100', owner, loadedOwner: cloneAuthority(owner),
      active, loadedActive: cloneAuthority(active), memo: 'not-a-key', loadedMemo: KEY,
      currentOptions: options, prefix: 'BTS',
    })).toThrow(/备注公钥无效/);
  });

  it('detects dirty drafts across owner, active and memo', () => {
    const owner = auth(1, [[KEY, 1]]);
    const active = auth(1, [[KEY, 1]]);
    expect(permissionDraftDirty({
      owner, loadedOwner: owner, active, loadedActive: active, memo: KEY, loadedMemo: KEY,
    })).toBe(false);
    expect(permissionDraftDirty({
      owner: auth(2, [[KEY, 1], [KEY2, 1]]), loadedOwner: owner, active, loadedActive: active, memo: KEY, loadedMemo: KEY,
    })).toBe(true);
  });

  it('describes which account_update fields changed', () => {
    expect(describeAccountUpdate({ owner: {}, new_options: {} }, 'abit')).toContain('账户权限');
    expect(describeAccountUpdate({ active: {} }, 'abit')).toContain('资金权限');
  });

  it('never truncates public keys on the permissions page or authority editor', () => {
    const page = readFileSync(join(__dirname, '../apps/manage/src/pages/Permissions.tsx'), 'utf8');
    const editor = readFileSync(join(__dirname, '../apps/manage/src/components/auth.tsx'), 'utf8');
    const css = readFileSync(join(__dirname, '../apps/manage/src/styles.css'), 'utf8');
    expect(page).not.toMatch(/shortKey|slice\(0,\s*8\).*slice\(-/);
    expect(editor).not.toMatch(/shortKey|slice\(0,\s*8\).*slice\(-/);
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toContain('word-break: break-all');
    expect(page).toContain('perm-full-key');
    expect(editor).toContain('perm-full-key');
  });
});
