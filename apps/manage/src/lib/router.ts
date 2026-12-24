import type { NetworkId } from '../../../../src/lib/networks';

export const SECTIONS = ['overview', 'activity', 'stablecoin', 'pools', 'assets', 'flash', 'credit', 'htlc', 'proposals', 'governance', 'vesting', 'permissions', 'withdraw', 'orders', 'batch-transfer', 'custom-storage', 'tx-builder'] as const;
export type Section = (typeof SECTIONS)[number];

export interface ManageRoute {
  section: Section;
  account: string;
  network: NetworkId | null;
  asset: string;
  pool: string;
  mode: string;
}

const SECTION_SET = new Set<string>(SECTIONS);

function decode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function parseManageLocation(hash: string, search: string): ManageRoute {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const raw = hash.replace(/^#\/?/, '');
  const [pathPart, hashQuery] = raw.split('?');
  const hq = new URLSearchParams(hashQuery ?? '');
  const parts = (pathPart ?? '').split('/').filter(Boolean).map(decode);
  const section = SECTION_SET.has(parts[0] ?? '') ? (parts[0] as Section) : 'overview';
  const account = (parts[1] || q.get('account') || hq.get('account') || '').trim();
  const netRaw = (q.get('network') || hq.get('network') || '').trim();
  const network: NetworkId | null = netRaw === 'testnet' || netRaw === 'mainnet' ? netRaw : null;
  const asset = (q.get('asset') || hq.get('asset') || parts[2] || '').trim();
  const pool = (q.get('pool') || hq.get('pool') || '').trim();
  const tab = (q.get('tab') || hq.get('tab') || '').trim();
  const mode = (q.get('mode') || hq.get('mode') || tab || '').trim();
  if (section === 'governance' && (mode === 'vesting' || tab === 'vesting')) {
    return { section: 'vesting', account, network, asset, pool, mode: mode === 'vesting' ? '' : mode };
  }
  return { section, account, network, asset, pool, mode };
}

export function manageHash(route: Partial<ManageRoute> & { section: Section }): string {
  const account = route.account?.trim();
  const path = account ? `#/${route.section}/${encodeURIComponent(account)}` : `#/${route.section}`;
  const q = new URLSearchParams();
  if (route.network) q.set('network', route.network);
  if (route.asset) q.set('asset', route.asset);
  if (route.pool) q.set('pool', route.pool);
  if (route.mode) q.set('mode', route.mode);
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

export function readRoute(): ManageRoute {
  return parseManageLocation(location.hash, location.search);
}

export function writeRoute(route: Partial<ManageRoute> & { section: Section }, replace = false) {
  const next = manageHash(route);
  if (replace) history.replaceState(null, '', next);
  else history.pushState(null, '', next);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
