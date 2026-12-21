import { afterEach, describe, expect, it } from 'vitest';
import {
  displayAccountName, peekAccountName, readAccountNameCache, rememberAccountName, replaceAccountIds,
  requestAccountNames, resetAccountNameCache, resolveAccountNames, uniqueAccountIds, writeAccountNameCache,
} from '../apps/p2p/src/lib/account-names';
import { memoryCacheStore } from '../apps/p2p/src/lib/escache';
import type { FetchLike } from '../apps/p2p/src/lib/reader';

const API = 'https://node.example';

afterEach(() => {
  resetAccountNameCache({ store: null });
});

function accountFetch(table: Record<string, string | null>, calls: string[][] = []): FetchLike {
  return async (_url, init) => {
    const body = JSON.parse(init?.body ?? '{}') as { params?: [string, string, unknown[]] };
    const method = body.params?.[1];
    const ids = (body.params?.[2]?.[0] ?? []) as string[];
    if (method !== 'get_accounts') return json({ result: null });
    calls.push(ids);
    return json({
      result: ids.map((id) => {
        const name = table[id];
        return name ? { id, name } : null;
      }),
    });
  };
}

function json(result: unknown) {
  return { ok: true, status: 200, json: async () => result, text: async () => JSON.stringify(result) };
}

describe('账户名解析', () => {
  it('去重后批量查询，重复账户号只请求一次', async () => {
    const calls: string[][] = [];
    const store = memoryCacheStore();
    resetAccountNameCache({ store });
    const fetchFn = accountFetch({ '1.2.10': 'alice', '1.2.11': 'bob', '1.2.12': 'carol' }, calls);
    const first = resolveAccountNames(['1.2.10', '1.2.11', '1.2.10', 'not-an-id', '1.2.11'], { apiUrl: API, fetchFn, store });
    const second = resolveAccountNames(['1.2.11', '1.2.12'], { apiUrl: API, fetchFn, store });
    const [a, b] = await Promise.all([first, second]);
    expect(uniqueAccountIds(['1.2.10', '1.2.10', 'bob', '1.2.11'])).toEqual(['1.2.10', '1.2.11']);
    expect(a.get('1.2.10')).toBe('alice');
    expect(a.get('1.2.11')).toBe('bob');
    expect(b.get('1.2.12')).toBe('carol');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(['1.2.10', '1.2.11', '1.2.12']);
  });

  it('命中内存或本地缓存时不再请求节点', async () => {
    const calls: string[][] = [];
    const store = memoryCacheStore();
    resetAccountNameCache({ store });
    const fetchFn = accountFetch({ '1.2.20': 'dave' }, calls);
    await resolveAccountNames(['1.2.20'], { apiUrl: API, fetchFn, store });
    expect(calls).toHaveLength(1);
    expect(displayAccountName('1.2.20')).toBe('dave');
    await resolveAccountNames(['1.2.20'], { apiUrl: API, fetchFn, store });
    expect(calls).toHaveLength(1);

    resetAccountNameCache({ store, hydrate: true });
    expect(peekAccountName('1.2.20')).toBe('dave');
    await resolveAccountNames(['1.2.20'], { apiUrl: API, fetchFn, store });
    expect(calls).toHaveLength(1);
    expect(readAccountNameCache(store)['1.2.20']).toBe('dave');
  });

  it('损坏的本地缓存当作没有缓存', () => {
    const store = memoryCacheStore();
    store.setItem('cwp2p.account-names.v1', '{bad');
    expect(readAccountNameCache(store)).toEqual({});
    writeAccountNameCache(store, { '1.2.1': 'erin', bad: 'nope', '1.2.2': '1.2.2' });
    expect(readAccountNameCache(store)).toEqual({ '1.2.1': 'erin' });
  });

  it('查询失败或账户不存在时回退显示账户号，并且不抛错', async () => {
    const store = memoryCacheStore();
    resetAccountNameCache({ store });
    const missing = accountFetch({ '1.2.30': null });
    await expect(resolveAccountNames(['1.2.30'], { apiUrl: API, fetchFn: missing, store })).resolves.toEqual(new Map());
    expect(displayAccountName('1.2.30')).toBe('1.2.30');

    const down: FetchLike = async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => 'down' });
    await expect(resolveAccountNames(['1.2.31'], { apiUrl: API, fetchFn: down, store })).resolves.toEqual(new Map());
    expect(displayAccountName('1.2.31')).toBe('1.2.31');
    expect(replaceAccountIds('500 → 1.2.30')).toBe('500 → 1.2.30');
  });

  it('记住已知账户名后，展示文本里的账户号会换成名字', async () => {
    const store = memoryCacheStore();
    resetAccountNameCache({ store });
    rememberAccountName('1.2.40', 'grok-5');
    expect(displayAccountName('1.2.40')).toBe('grok-5');
    expect(replaceAccountIds('买家 1.2.40 / 托管 1.2.41')).toBe('买家 grok-5 / 托管 1.2.41');
    const calls: string[][] = [];
    requestAccountNames(['1.2.40', '1.2.41'], { apiUrl: API, fetchFn: accountFetch({ '1.2.41': 'escrow-a' }, calls), store });
    await resolveAccountNames(['1.2.41'], { apiUrl: API, fetchFn: accountFetch({ '1.2.41': 'escrow-a' }, calls), store });
    expect(displayAccountName('1.2.41')).toBe('escrow-a');
    expect(calls.every((ids) => !ids.includes('1.2.40'))).toBe(true);
  });
});
