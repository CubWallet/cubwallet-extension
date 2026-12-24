import type { Section } from './router';

export type NavGroup = 'portfolio' | 'trade' | 'defi' | 'account' | 'advanced';

export type NavItem = { id: Section; zh: string; en: string; icon: string; group: NavGroup };

export const NAV: NavItem[] = [
  { id: 'overview', zh: '总览', en: 'Overview', icon: 'home', group: 'portfolio' },
  { id: 'activity', zh: '交易记录', en: 'Activity', icon: 'history', group: 'portfolio' },
  { id: 'orders', zh: '挂单管理', en: 'Open orders', icon: 'order', group: 'trade' },
  { id: 'pools', zh: '流动池', en: 'Pools', icon: 'swap', group: 'trade' },
  { id: 'batch-transfer', zh: '批量转账', en: 'Batch transfer', icon: 'send', group: 'trade' },
  { id: 'stablecoin', zh: '智能币', en: 'Smartcoins', icon: 'shield', group: 'defi' },
  { id: 'credit', zh: '借贷', en: 'Credit', icon: 'handshake', group: 'defi' },
  { id: 'flash', zh: '闪电贷', en: 'Flash loans', icon: 'loop', group: 'defi' },
  { id: 'htlc', zh: '哈希时间锁', en: 'Hash time lock', icon: 'hourglass', group: 'defi' },
  { id: 'vesting', zh: '锁仓余额', en: 'Vesting balances', icon: 'lock', group: 'defi' },
  { id: 'governance', zh: '治理', en: 'Governance', icon: 'ballot', group: 'account' },
  { id: 'proposals', zh: '提案 / 多签', en: 'Proposals', icon: 'contacts', group: 'account' },
  { id: 'permissions', zh: '账户权限', en: 'Permissions', icon: 'key', group: 'account' },
  { id: 'withdraw', zh: '定期提款', en: 'Withdrawals', icon: 'history', group: 'account' },
  { id: 'assets', zh: '资产发行', en: 'Asset issuance', icon: 'coins', group: 'advanced' },
  { id: 'custom-storage', zh: '自定义存储', en: 'Custom storage', icon: 'list', group: 'advanced' },
  { id: 'tx-builder', zh: '交易构建器', en: 'Tx builder', icon: 'sliders', group: 'advanced' },
];

export const NAV_GROUPS: Array<{ id: NavGroup; zh: string; en: string; defaultOpen: boolean }> = [
  { id: 'portfolio', zh: '投资组合', en: 'Portfolio', defaultOpen: true },
  { id: 'trade', zh: '交易与流动池', en: 'Trade and pools', defaultOpen: true },
  { id: 'defi', zh: 'DeFi 金融', en: 'DeFi', defaultOpen: true },
  { id: 'account', zh: '治理与账户', en: 'Governance and account', defaultOpen: true },
  { id: 'advanced', zh: '资产发行与高级工具', en: 'Issuance and tools', defaultOpen: false },
];

export const SIDE_COLLAPSED_KEY = 'bts-manage-side-collapsed';
export const NAV_GROUPS_KEY = 'bts-manage-nav-groups';

export function defaultNavGroupOpen(): Record<NavGroup, boolean> {
  return Object.fromEntries(NAV_GROUPS.map((g) => [g.id, g.defaultOpen])) as Record<NavGroup, boolean>;
}

export function readSideCollapsed(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(SIDE_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistSideCollapsed(collapsed: boolean, storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
  try { storage?.setItem(SIDE_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch { /* ignore quota / private mode */ }
}

export function readNavGroupOpen(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Record<NavGroup, boolean> {
  const next = defaultNavGroupOpen();
  try {
    const raw = storage?.getItem(NAV_GROUPS_KEY);
    if (!raw) return next;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const group of NAV_GROUPS) {
      if (typeof parsed[group.id] === 'boolean') next[group.id] = parsed[group.id] as boolean;
    }
  } catch { /* ignore broken storage */ }
  return next;
}

export function persistNavGroupOpen(state: Record<NavGroup, boolean>, storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
  try { storage?.setItem(NAV_GROUPS_KEY, JSON.stringify(state)); } catch { /* ignore quota / private mode */ }
}

export function filterNavItems(query: string, zh: boolean): NavItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return NAV;
  return NAV.filter((item) => {
    const hay = `${item.id} ${item.zh} ${item.en} ${item.group}`.toLowerCase();
    return hay.includes(q) || (zh ? item.zh.includes(query.trim()) : item.en.toLowerCase().includes(q));
  });
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
