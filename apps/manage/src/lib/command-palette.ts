import { filterNavItems, type NavItem } from './nav';
import type { RecentAccount } from './recent-accounts';

export type PaletteAction =
  | { kind: 'nav'; id: string; item: NavItem }
  | { kind: 'account'; id: string; query: string }
  | { kind: 'recent'; id: string; account: RecentAccount };

export function paletteShortcutLabel(platform = typeof navigator === 'undefined' ? '' : navigator.platform): string {
  return /mac|iphone|ipad|ipod/i.test(platform) ? '⌘K' : 'Ctrl+K';
}

export function isPaletteHotkey(e: { key: string; metaKey: boolean; ctrlKey: boolean }): boolean {
  return (e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey);
}

export function looksLikeAccountQuery(query: string): boolean {
  const q = query.trim();
  if (!q) return false;
  if (/^1\.2\.\d+$/.test(q)) return true;
  return /^[a-z][a-z0-9.-]{1,62}$/i.test(q);
}

export function buildPaletteActions(opts: {
  query: string;
  zh: boolean;
  recent: RecentAccount[];
}): PaletteAction[] {
  const q = opts.query.trim();
  const actions: PaletteAction[] = [];
  if (looksLikeAccountQuery(q)) {
    actions.push({ kind: 'account', id: `account:${q}`, query: q });
  }
  for (const item of filterNavItems(q, opts.zh)) {
    actions.push({ kind: 'nav', id: `nav:${item.id}`, item });
  }
  if (!q) {
    for (const account of opts.recent) {
      actions.push({ kind: 'recent', id: `recent:${account.network}:${account.name}`, account });
    }
  } else {
    for (const account of opts.recent.filter((row) => row.name.toLowerCase().includes(q.toLowerCase()) || row.id.includes(q))) {
      actions.push({ kind: 'recent', id: `recent:${account.network}:${account.name}`, account });
    }
  }
  return actions;
}

export function movePaletteIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (index + delta + length) % length;
}
