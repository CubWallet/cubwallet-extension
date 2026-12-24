/** Silent manage-page refresh. Form drafts stay in React state and are never reset here. */
export const LIVE_REFRESH_MS = 8000;

export function formatLocalHms(ts: number, date = new Date(ts)): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function shouldAutoRefresh(opts: { enabled: boolean; hidden: boolean }): boolean {
  return opts.enabled && !opts.hidden;
}

export function isDocumentHidden(visibilityState?: string): boolean {
  return (visibilityState ?? (typeof document === 'undefined' ? 'visible' : document.visibilityState)) === 'hidden';
}

/** Keep the user's typed amounts and range when chain data refreshes. */
export function preserveFormDraft<T extends Record<string, unknown>>(draft: T, _refreshKey: number): T {
  return { ...draft };
}
