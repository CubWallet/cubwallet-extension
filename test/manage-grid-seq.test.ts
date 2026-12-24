import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadGridAccountState, loadGridConfigs } from '../apps/manage/src/lib/grid-chain';
import { chain } from '../apps/manage/src/lib/chain';
import {
  GRID_SEQ_KEY, buildGridConfig, decodeGridStorage, encodeGridStorage, nextGridSeq, planGridFromDeposits,
} from '../apps/manage/src/lib/grid-v3';

vi.mock('../apps/manage/src/lib/chain', () => ({
  chain: {
    db: vi.fn(),
    call: vi.fn(),
  },
}));

const call = chain.call as unknown as ReturnType<typeof vi.fn>;

const base = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const quote = { id: '1.3.113', symbol: 'CNY', precision: 4 };

afterEach(() => {
  call.mockReset();
});

function sampleConfig(id: string, seq: number) {
  const plan = planGridFromDeposits({
    base, quote, minPrice: '0.0312', maxPrice: '0.0468', currentPrice: '0.039',
    gridN: 4, depositA: '8000', depositB: '120', markBase: 4200000000 + seq * 10,
  });
  return buildGridConfig(plan, id, 1714568596, { seq });
}

describe('grid seq persistence', () => {
  it('writes last_seq in the same custom storage payload as the new position', () => {
    const config = sampleConfig('11'.repeat(16), 3);
    const hex = encodeGridStorage(config, false, { lastSeq: 3 });
    const decoded = decodeGridStorage(hex);
    expect(decoded?.remove).toBe(false);
    expect(decoded?.config?.id).toBe(config.id);
    expect(decoded?.lastSeq).toBe(3);
    expect(decoded?.entries).toHaveLength(2);
    expect(decoded?.entries[1]?.key).toBe(GRID_SEQ_KEY);
    expect(JSON.parse(decoded!.entries[1]!.value!)).toMatchObject({ kind: 'grid_seq', last_seq: 3 });
  });

  it('recovers lastSeq from the counter after every live position is gone', async () => {
    const gone = sampleConfig('22'.repeat(16), 2);
    call.mockImplementation(async (api: string, method: string) => {
      if (api === 'custom_operations' && method === 'get_storage_info') {
        return [{ id: '1.40.1', key: GRID_SEQ_KEY, catalog: 'cubwallet.grid.v1', value: JSON.stringify({ v: 1, app: 'cubwallet', kind: 'grid_seq', last_seq: 2 }) }];
      }
      if (api === 'history' && method === 'get_account_history') {
        return [
          { id: '1.11.20', op: [35, { data: encodeGridStorage(gone, true) }] },
          { id: '1.11.19', op: [35, { data: encodeGridStorage(gone, false, { lastSeq: 2 }) }] },
        ];
      }
      throw new Error(`unexpected ${api}.${method}`);
    });
    const state = await loadGridAccountState('1.2.9');
    expect(state.configs).toEqual([]);
    expect(state.lastSeq).toBe(2);
    expect(nextGridSeq(state.configs, state.lastSeq)).toBe(3);
  });

  it('scans deleted historical positions when old accounts have no counter record', async () => {
    const first = sampleConfig('33'.repeat(16), 1);
    const second = sampleConfig('44'.repeat(16), 2);
    call.mockImplementation(async (api: string, method: string) => {
      if (api === 'custom_operations' && method === 'get_storage_info') return [];
      if (api === 'history' && method === 'get_account_history') {
        return [
          { id: '1.11.40', op: [35, { data: encodeGridStorage(second, true) }] },
          { id: '1.11.39', op: [35, { data: encodeGridStorage(first, true) }] },
          { id: '1.11.38', op: [35, { data: encodeGridStorage(second) }] },
          { id: '1.11.37', op: [35, { data: encodeGridStorage(first) }] },
        ];
      }
      throw new Error(`unexpected ${api}.${method}`);
    });
    const state = await loadGridAccountState('1.2.9');
    expect(state.configs).toEqual([]);
    expect(state.lastSeq).toBe(2);
    expect(nextGridSeq(state.configs, state.lastSeq)).toBe(3);
    await expect(loadGridConfigs('1.2.9')).resolves.toEqual([]);
  });

  it('keeps live legacy positions readable and uses their seq when no counter exists', async () => {
    const live = sampleConfig('55'.repeat(16), 1);
    const legacy = { ...live, seq: undefined };
    call.mockImplementation(async (api: string, method: string) => {
      if (api === 'custom_operations' && method === 'get_storage_info') {
        return [{ id: '1.40.8', key: live.id, catalog: 'cubwallet.grid.v1', value: JSON.stringify(legacy) }];
      }
      if (api === 'history' && method === 'get_account_history') return [];
      throw new Error(`unexpected ${api}.${method}`);
    });
    const state = await loadGridAccountState('1.2.9');
    expect(state.configs).toHaveLength(1);
    expect(state.configs[0]?.id).toBe(live.id);
    expect(state.configs[0]?.seq).toBe(1);
    expect(state.lastSeq).toBe(1);
    expect(nextGridSeq(state.configs, state.lastSeq)).toBe(2);
  });
});
