/** Which browser tab the expanded view should treat as "the site in front of the user".
 * MetaMask's fullscreen page is itself the active tab, so the connected-site
 * indicator follows the active tab of the last focused normal window
 * (`chrome.windows` / `tabs.query({ active: true })` in app/scripts/platforms/extension.ts).
 * CubWallet has no `tabs` permission, so a tab URL is often missing: skip this
 * extension page by id, skip known browser-internal URLs when the URL is present,
 * and let the caller ask the rest. If nobody answers, the indicator stays hidden.
 */

export interface TabCandidate {
  id?: number;
  active?: boolean;
  lastAccessed?: number;
  url?: string;
}

export function isInternalPage(url: string | undefined, extensionBase: string): boolean {
  if (!url) return false;
  if (extensionBase && url.startsWith(extensionBase)) return true;
  return /^(chrome|chrome-extension|moz-extension|edge|about|devtools):/i.test(url);
}

/** Active tabs other than this wallet page, most recently used first. */
export function rankWebTabs(tabs: TabCandidate[], selfId: number | undefined, extensionBase: string): number[] {
  return tabs
    .filter((t) => t.active !== false && t.id != null && t.id !== selfId && !isInternalPage(t.url, extensionBase))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
    .map((t) => t.id as number);
}
