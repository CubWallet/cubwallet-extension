/** MetaMask-style placement of the approval popup: top-right of the browser window, under the toolbar icons. */
export const POPUP_WIDTH = 360;
export const POPUP_HEIGHT = 620;
const RIGHT_MARGIN = 16;
const TOP_OFFSET = 80;

export interface WinBounds { left?: number; top?: number; width?: number; height?: number }

export function popupBounds(win: WinBounds | null | undefined, width = POPUP_WIDTH, height = POPUP_HEIGHT): { left?: number; top?: number; width: number; height: number } {
  if (!win || win.left === undefined || win.top === undefined || win.width === undefined || win.height === undefined) return { width, height };
  let left = win.left + win.width - width - RIGHT_MARGIN;
  let top = win.top + TOP_OFFSET;
  // keep it inside the browser window (we have no system.display permission to read the screen size)
  left = Math.max(win.left, Math.min(left, win.left + win.width - width));
  if (top + height > win.top + win.height) top = Math.max(win.top, win.top + win.height - height);
  return { left: Math.round(left), top: Math.round(top), width, height };
}
