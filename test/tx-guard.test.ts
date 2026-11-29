import { describe, it, expect } from 'vitest';
import {
  assertChainId, assertTxTiming, parseChainTime,
  MAX_TX_EXPIRATION_FUTURE_SEC, BITSHARES_MAX_EXPIRATION_SEC,
} from '../src/lib/tx-guard';

const MAIN = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';
const TEST = '39f5e2ede1f8bc1a3a54a7914414e3779e33193f1f5693510e73cb7a87617447';

describe('tx guards', () => {
  it('rejects chain_id mismatch and accepts a match', () => {
    expect(() => assertChainId(MAIN, MAIN)).not.toThrow();
    expect(() => assertChainId(MAIN, TEST)).toThrow(/chain_id 不匹配/);
    expect(() => assertChainId(MAIN, '')).toThrow(/chain_id 不匹配/);
  });

  it('parses chain UTC timestamps without a Z suffix', () => {
    expect(parseChainTime('2026-11-29T12:00:00')).toBe(Date.parse('2026-11-29T12:00:00Z'));
    expect(() => parseChainTime('nope')).toThrow(/无效/);
  });

  it('rejects already-expired transactions', () => {
    const head = '2026-11-29T12:00:00';
    const now = Date.parse(head + 'Z');
    expect(() => assertTxTiming('2026-11-29T11:59:59', head, now)).toThrow(/已过期/);
    expect(() => assertTxTiming('2026-11-29T12:00:00', head, now)).toThrow(/已过期/);
  });

  it(`rejects expiration more than ${MAX_TX_EXPIRATION_FUTURE_SEC}s (1 hour) ahead of head time`, () => {
    const head = '2026-11-29T12:00:00';
    const now = Date.parse(head + 'Z');
    const ok = '2026-11-29T13:00:00'; // exactly 1 hour
    const bad = '2026-11-29T13:00:01';
    expect(() => assertTxTiming(ok, head, now)).not.toThrow();
    expect(() => assertTxTiming(bad, head, now)).toThrow(/超过 1 小时/);
  });

  it('also rejects anything beyond the BitShares 1-day maximum', () => {
    expect(BITSHARES_MAX_EXPIRATION_SEC).toBe(86400);
    const head = '2026-11-29T12:00:00';
    const now = Date.parse(head + 'Z');
    expect(() => assertTxTiming('2026-11-30T12:00:01', head, now)).toThrow(/1 天|1 小时/);
  });
});
