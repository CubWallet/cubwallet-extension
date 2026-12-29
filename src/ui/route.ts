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
export const DEFI_SECTIONS = ['menu', 'lock', 'flash', 'ltm', 'smartcoin', 'pool', 'pool-create', 'orders', 'voting', 'witness', 'proposals', 'security', 'credit', 'vesting', 'htlc'] as const;
export type DefiSection = (typeof DEFI_SECTIONS)[number];

const DEFI_SET = new Set<string>(DEFI_SECTIONS);

export function defiSection(arg: string | undefined): DefiSection {
  return arg && arg !== 'menu' && DEFI_SET.has(arg) ? (arg as DefiSection) : 'menu';
}

const ORDER_ID = /^1\.7\.\d+$/;
const POOL_ID = /^1\.19\.\d+$/;
const HISTORY_OP_ID = /^1\.11\.\d+$/;

/** `#/defi/orders/1.7.N` focuses that order. `#/defi/pool/1.19.N` opens that pool. Any other extra path falls back to the DeFi menu. */
export function parseDefiTarget(arg: string | undefined): { section: DefiSection; orderId?: string; poolId?: string } {
  if (!arg || arg === 'menu') return { section: 'menu' };
  const slash = arg.indexOf('/');
  const section = slash === -1 ? arg : arg.slice(0, slash);
  const rest = slash === -1 ? '' : arg.slice(slash + 1);
  const sec = defiSection(section);
  if (sec === 'orders' && rest) return ORDER_ID.test(rest) ? { section: 'orders', orderId: rest } : { section: 'menu' };
  if (sec === 'pool' && rest) return POOL_ID.test(rest) ? { section: 'pool', poolId: rest } : { section: 'menu' };
  if (rest || sec === 'menu') return { section: 'menu' };
  return { section: sec };
}

export function historyFocusId(arg: string | undefined): string | undefined {
  return arg && HISTORY_OP_ID.test(arg) ? arg : undefined;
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
    const target = parseDefiTarget(arg);
    if (target.section === 'menu') return [{ name: 'defi' }];
    const routeArg = target.orderId ? `orders/${target.orderId}` : target.poolId ? `pool/${target.poolId}` : target.section;
    return [{ name: 'defi', arg: routeArg }];
  }
  if (name === 'history') {
    const focus = historyFocusId(arg);
    return [focus ? { name: 'history', arg: focus } : { name: 'history' }];
  }
  const r: Route = arg ? { name, arg } : { name };
  if (TAB_ROUTES.has(name) && !arg) return [r];
  if (name === 'settings' && arg) return [{ name: 'home' }, { name: 'settings' }, r];
  if (name === 'account-detail' && arg) return [{ name: 'home' }, { name: 'account-manage' }, r];
  if (name === 'account-export' && arg) {
    if (arg.startsWith('seed|')) return [{ name: 'home' }, { name: 'account-manage' }, r];
    const accountId = arg.split('|')[0];
    return [{ name: 'home' }, { name: 'account-manage' }, { name: 'account-detail', arg: accountId }, r];
  }
  if (name === 'account-add') return [{ name: 'home' }, { name: 'account-manage' }, r];
  return [{ name: 'home' }, r];
}

export function routeHash(route: Route | undefined): string {
  if (!route || route.name === 'home') return '';
  return `#/${route.name}${route.arg ? `/${encodeURIComponent(route.arg)}` : ''}`;
}

export function topHash(stack: Route[]): string {
  return routeHash(stack[stack.length - 1]);
}

export interface HistoryWrite {
  op: 'replace' | 'push';
  index: number;
  stack: Route[];
  hash: string;
}

/** Fresh full-view load. A deep link gets a home entry behind it so browser Back
 * returns to the wallet home instead of leaving the tab (about:blank). The target
 * entry keeps index 0 so the in-app back button still walks the synthetic stack. */
export function seedFullHistory(hash: string, existing: unknown): { stack: Route[]; writes: HistoryWrite[] } {
  const stack = parseHash(hash);
  const h = topHash(stack);
  if (isHistoryMark(existing)) {
    return { stack: existing.stack, writes: [] };
  }
  if (!h) return { stack, writes: [{ op: 'replace', index: 0, stack, hash: '' }] };
  const home: Route[] = [{ name: 'home' }];
  return {
    stack,
    writes: [
      { op: 'replace', index: 0, stack: home, hash: '' },
      { op: 'push', index: 0, stack, hash: h },
    ],
  };
}

/** Popup load. An explicit hash wins. Otherwise the last route saved for this
 * browser session is restored, so a reload does not drop a DeFi subsection. */
export function routeAfterPopupLoad(hash: string, saved: string | null | undefined): Route[] {
  const fromHash = parseHash(hash);
  if (topHash(fromHash)) return fromHash;
  if (saved) {
    const fromSaved = parseHash(saved);
    if (topHash(fromSaved)) return fromSaved;
  }
  return [{ name: 'home' }];
}

export const POPUP_ROUTE_KEY = 'cwPopupRoute';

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
