/** Hash routes for the expanded view.
 * MetaMask drives home.html with createHashRouter (ui/pages/index.tsx) so the
 * browser Back and Forward buttons move through real history entries. The popup
 * keeps replaceState; the full view pushes and listens for popstate / hashchange.
 */

export interface Route {
  name: string;
  arg?: string;
}

export const TAB_ROUTES = new Set(['home', 'swap', 'defi', 'history']);

/** DeFi subsections. `menu` is the DeFi tab itself (`#/defi`). */
export const DEFI_SECTIONS = ['menu', 'lock', 'flash', 'ltm', 'smartcoin', 'pool', 'orders', 'voting', 'witness', 'proposals', 'security', 'credit', 'vesting', 'htlc'] as const;
export type DefiSection = (typeof DEFI_SECTIONS)[number];

const DEFI_SET = new Set<string>(DEFI_SECTIONS);

export function defiSection(arg: string | undefined): DefiSection {
  return arg && arg !== 'menu' && DEFI_SET.has(arg) ? (arg as DefiSection) : 'menu';
}

export interface HistoryMark {
  cw: true;
  i: number;
  stack: Route[];
}

export function historyMark(index: number, stack: Route[]): HistoryMark {
  return { cw: true, i: index, stack };
}

export function isHistoryMark(v: unknown): v is HistoryMark {
  if (!v || typeof v !== 'object') return false;
  const o = v as HistoryMark;
  return o.cw === true && typeof o.i === 'number' && Array.isArray(o.stack) && o.stack.length > 0 && typeof o.stack[0]?.name === 'string';
}

function decodePart(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** `#/settings/security` → stack whose top route is that page. `#/defi/voting` stays one entry so the tab bar remains. */
export function parseHash(hash: string): Route[] {
  const m = /^#\/([a-z-]+)(?:\/(.+))?$/.exec(hash);
  if (!m || m[1] === 'home') return [{ name: 'home' }];
  const name = m[1] as string;
  const arg = m[2] ? decodePart(m[2]) : undefined;
  if (name === 'defi') {
    const section = defiSection(arg);
    return section === 'menu' ? [{ name: 'defi' }] : [{ name: 'defi', arg: section }];
  }
  const r: Route = arg ? { name, arg } : { name };
  if (TAB_ROUTES.has(name) && !arg) return [r];
  if (name === 'settings' && arg) return [{ name: 'home' }, { name: 'settings' }, r];
  return [{ name: 'home' }, r];
}

export function routeHash(route: Route | undefined): string {
  if (!route || route.name === 'home') return '';
  return `#/${route.name}${route.arg ? `/${encodeURIComponent(route.arg)}` : ''}`;
}

export function topHash(stack: Route[]): string {
  return routeHash(stack[stack.length - 1]);
}

export interface NavSnapshot {
  stack: Route[];
  index: number;
}

export type NavAction =
  | { type: 'go'; name: string; arg?: string }
  | { type: 'back' }
  | { type: 'home' }
  | { type: 'tab'; name: string; arg?: string }
  | { type: 'hash'; hash: string };

export type HistoryOp = 'push' | 'replace' | 'back' | 'none';

function routeOf(name: string, arg?: string): Route {
  return arg ? { name, arg } : { name };
}

/** Decide the next stack and whether the full view should push, replace, or go back.
 * `full === false` never returns `push` (the popup keeps replaceState). */
export function reduceNav(state: NavSnapshot, action: NavAction, full: boolean): { next: NavSnapshot; op: HistoryOp } {
  if (action.type === 'hash') {
    const stack = parseHash(action.hash);
    const same = topHash(stack) === topHash(state.stack) && stack.length === state.stack.length;
    return { next: { stack, index: state.index }, op: same ? 'none' : 'replace' };
  }
  if (action.type === 'back') {
    if (full && state.index > 0) return { next: state, op: 'back' };
    const top = state.stack[state.stack.length - 1];
    let stack = state.stack;
    if (top?.name === 'defi' && top.arg) stack = [{ name: 'defi' }];
    else if (state.stack.length > 1) stack = state.stack.slice(0, -1);
    const changed = topHash(stack) !== topHash(state.stack) || stack.length !== state.stack.length;
    return { next: { stack, index: state.index }, op: changed ? 'replace' : 'none' };
  }
  let stack: Route[];
  if (action.type === 'go') stack = [...state.stack, routeOf(action.name, action.arg)];
  else if (action.type === 'home') stack = [{ name: 'home' }];
  else stack = [routeOf(action.name, action.arg)];
  const same = topHash(stack) === topHash(state.stack);
  if (!full || same) return { next: { stack, index: state.index }, op: same ? 'none' : 'replace' };
  return { next: { stack, index: state.index + 1 }, op: 'push' };
}
