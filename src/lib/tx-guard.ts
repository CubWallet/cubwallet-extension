/**
 * Pre-sign checks: chain_id must match the selected network, and expiration
 * must be in the future but not unreasonably far ahead.
 *
 * BitShares `maximum_time_until_expiration` is typically 1 day (86400s)
 * from head-block time. This wallet is stricter: more than 1 hour ahead is
 * rejected so a malicious dApp cannot leave a long-lived signed tx around.
 */
export const MAX_TX_EXPIRATION_FUTURE_SEC = 3600;
export const BITSHARES_MAX_EXPIRATION_SEC = 86400;

/** BitShares chain timestamps are UTC without a zone suffix (`YYYY-MM-DDTHH:MM:SS`). */
export function parseChainTime(s: string): number {
  const raw = String(s ?? '').trim();
  if (!raw) throw new Error('无效的时间');
  const iso = /Z|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) throw new Error(`无效的时间:${s}`);
  return t;
}

export function assertChainId(expected: string, actual: string): void {
  if (!expected || !actual || expected !== actual) {
    const a = (actual || '').slice(0, 8) || '?';
    const e = (expected || '').slice(0, 8) || '?';
    throw new Error(`chain_id 不匹配:当前网络 ${e}…, 节点/交易 ${a}…`);
  }
}

export function assertTxTiming(expiration: string, headTime: string, nowMs = Date.now()): void {
  const exp = parseChainTime(expiration);
  const head = parseChainTime(headTime);
  if (exp <= head || exp <= nowMs) throw new Error('交易已过期,已拒绝签名');
  const ahead = (exp - head) / 1000;
  if (ahead > BITSHARES_MAX_EXPIRATION_SEC) {
    throw new Error('交易过期时间超过 BitShares 上限(1 天),已拒绝签名');
  }
  if (ahead > MAX_TX_EXPIRATION_FUTURE_SEC) {
    throw new Error('交易过期时间过长(超过 1 小时),已拒绝签名');
  }
}

export function txGuardError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
