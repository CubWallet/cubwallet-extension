/** BitShares tools site (https://bitshares-tool.deed.page/). Available on every network. */
export const TOOL_SITE = 'https://bitshares-tool.deed.page/';

/** Open in a new browser tab (same path as the Trade icon: chrome.tabs.create, or window.open as fallback). */
export function openToolSite(): void {
  const c = (globalThis as any).chrome;
  if (c?.tabs?.create) c.tabs.create({ url: TOOL_SITE });
  else window.open(TOOL_SITE, '_blank', 'noopener,noreferrer');
}
