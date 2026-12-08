/** Which browser tab the expanded view should treat as "the site in front of the user".
 * MetaMask's fullscreen page is itself the active tab, so the connected-site
 * indicator follows the active tab of the last focused normal window
 * (`chrome.windows` / `tabs.query({ active: true })` in app/scripts/platforms/extension.ts).
 * CubWallet has no `tabs` permission, so a tab URL is often missing: skip this
 * extension page by id, skip known browser-internal URLs when the URL is present,
 * and let the caller ask the rest. If nobody answers, the indicator stays hidden.
 */

/** Session key: tab id of the last non-wallet page the user activated. */
export const LAST_WEB_TAB_KEY = 'cwLastWebTab';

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

/** Remember this tab as the page the user was just looking at.
 * Extension pages and browser UI are skipped. A missing URL is not remembered here;
 * the caller may still ask the content script. */
export function shouldRememberWebTab(url: string | undefined, extensionBase: string): boolean {
  if (!url || isInternalPage(url, extensionBase)) return false;
  return /^https?:/i.test(url);
}

/** Web tabs other than this wallet page, most recently used first.
 * Background tabs count: in the expanded view the wallet tab is the active one,
 * and the dApp is often a background tab in the same window. */
export function rankWebTabs(tabs: TabCandidate[], selfId: number | undefined, extensionBase: string): number[] {
  return tabs
    .filter((t) => t.id != null && t.id !== selfId && !isInternalPage(t.url, extensionBase))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
    .map((t) => t.id as number);
}

/** Saved tab first, then the recency ranking, without duplicates or this page. */
export function orderedWebTabIds(savedId: number | undefined, tabs: TabCandidate[], selfId: number | undefined, extensionBase: string): number[] {
  const ranked = rankWebTabs(tabs, selfId, extensionBase);
  const ids = savedId != null && savedId !== selfId ? [savedId, ...ranked] : ranked;
  return [...new Set(ids)];
}
