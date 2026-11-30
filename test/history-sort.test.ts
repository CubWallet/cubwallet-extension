import { describe, it, expect } from 'vitest';
import { mergePendingHistory, sortHistoryNewestFirst, historyTimeMs } from '../src/lib/pending';
import type { HistoryEntry } from '../src/lib/messages';
import type { PendingTx } from '../src/lib/pending';

const row = (id: string, time: string | undefined, block = 0, trx = 0, op = 0): HistoryEntry => ({
  id, time, block_num: block, trx_in_block: trx, op_in_trx: op, opId: 0, name: 'transfer', label: '', summary: '', brief: '', risk: 'normal', trx_id: 'tx' + id,
});
const pend = (txid: string, createdAt: number, status: PendingTx['status'] = 'pending'): PendingTx => ({
  txid, network: 'mainnet', accountId: '1.2.9', brief: 'b', status, createdAt, updatedAt: createdAt,
});

describe('history ordering', () => {
  it('parses zone-less chain times as UTC', () => {
    expect(historyTimeMs('2026-11-30T00:00:00')).toBe(Date.UTC(2026, 10, 30));
    expect(historyTimeMs('2026-11-30T00:00:00.000Z')).toBe(Date.UTC(2026, 10, 30));
    expect(historyTimeMs(undefined)).toBeNull();
  });
  it('sorts strictly by time, then instance, trx_in_block, op_in_trx', () => {
    const items = [
      row('1.11.5', '2026-11-30T10:00:00', 100),
      row('1.11.9', '2026-11-30T12:00:00', 300),
      row('1.11.7', '2026-11-30T11:00:00', 200, 0, 0),
      row('1.11.8', '2026-11-30T11:00:00', 200, 0, 1),
      row('1.11.6', '2026-11-30T11:00:00', 200, 1, 0),
    ];
    // same time: higher instance first
    expect(sortHistoryNewestFirst(items).map((i) => i.id)).toEqual(['1.11.9', '1.11.8', '1.11.7', '1.11.6', '1.11.5']);
    const tie = [row('x', '2026-11-30T11:00:00', 1, 0, 0), row('y', '2026-11-30T11:00:00', 1, 2, 0), row('z', '2026-11-30T11:00:00', 1, 2, 3)];
    expect(sortHistoryNewestFirst(tie).map((i) => i.id)).toEqual(['z', 'y', 'x']);
  });
  it('places pending rows by createdAt, not pinned on top', () => {
    const items = [row('1.11.9', '2026-11-30T12:00:00', 300), row('1.11.5', '2026-11-30T10:00:00', 100)];
    const merged = mergePendingHistory(items, [pend('p1', Date.UTC(2026, 10, 30, 11)), pend('p2', Date.UTC(2026, 10, 30, 13))], 'mainnet', '1.2.9');
    expect(merged.map((i) => i.id)).toEqual(['pending:p2', '1.11.9', 'pending:p1', '1.11.5']);
  });
  it('drops a completed local row once the chain has it', () => {
    const items = [row('1.11.9', '2026-11-30T12:00:00', 300)];
    const merged = mergePendingHistory(items, [pend('tx1.11.9', Date.UTC(2026, 10, 30, 12), 'completed')], 'mainnet', '1.2.9');
    expect(merged.map((i) => i.id)).toEqual(['1.11.9']);
  });
  it('estimates missing times from block numbers, undated rows go last', () => {
    const items = [row('1.11.1', undefined, 0), row('1.11.3', '2026-11-30T12:00:00', 1000), row('1.11.2', undefined, 1100), row('1.11.4', '2026-11-30T12:01:00', 1020)];
    // block 1100 ≈ 12:05 -> newest
    expect(sortHistoryNewestFirst(items).map((i) => i.id)).toEqual(['1.11.2', '1.11.4', '1.11.3', '1.11.1']);
  });
});
