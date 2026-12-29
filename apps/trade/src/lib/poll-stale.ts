/** Mark polled market data stale after a failed refresh so the UI can freeze click-to-fill. */
export function pollBecameStale(consecutiveFails: number, hasData: boolean): boolean {
  return hasData && consecutiveFails >= 1;
}

export function nextPollFailCount(prev: number, ok: boolean): number {
  return ok ? 0 : prev + 1;
}

/** Skip a poll tick when a request is still in flight or the page is hidden. */
export function pollShouldRun(busy: boolean, hidden: boolean): boolean {
  return !busy && !hidden;
}

/** Ignore a response that belongs to an unmounted effect or an older in-flight generation. */
export function pollResultIsCurrent(alive: boolean, startedGen: number, currentGen: number): boolean {
  return alive && startedGen === currentGen;
}
