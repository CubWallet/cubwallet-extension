/** Global market snapshot refresh interval on the trade site. */
export const MARKET_REFRESH_MS = 60_000;

/** Skip a market refresh while a previous load is still running or the tab is hidden. */
export function marketRefreshShouldRun(busy: boolean, hidden: boolean): boolean {
  return !busy && !hidden;
}

/** True when the last successful (or attempted) refresh is older than the interval. */
export function marketRefreshDue(lastAt: number, now: number, interval = MARKET_REFRESH_MS): boolean {
  return lastAt <= 0 || now - lastAt >= interval;
}

/**
 * After the tab becomes visible: refresh immediately when a tick was skipped
 * or the last refresh is already older than the interval.
 */
export function marketRefreshOnVisible(pending: boolean, lastAt: number, now: number, interval = MARKET_REFRESH_MS): boolean {
  return pending || marketRefreshDue(lastAt, now, interval);
}
