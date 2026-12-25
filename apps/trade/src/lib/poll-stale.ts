/** Mark polled market data stale after a failed refresh so the UI can freeze click-to-fill. */
export function pollBecameStale(consecutiveFails: number, hasData: boolean): boolean {
  return hasData && consecutiveFails >= 1;
}

export function nextPollFailCount(prev: number, ok: boolean): number {
  return ok ? 0 : prev + 1;
}
