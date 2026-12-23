/** Links from the wallet to the CubWallet Manage web app. Mainnet and testnet both have a manage site. */
import type { NetworkId } from './networks';

export const MANAGE_SITE = 'https://cubwallet.github.io/manage/';

export type ManageSection = 'overview' | 'stablecoin' | 'pools' | 'assets' | 'flash' | 'credit' | 'htlc' | 'proposals' | 'governance' | 'vesting' | 'permissions';

export function manageUrl(opts: {
  account?: string;
  network: NetworkId | string;
  section?: ManageSection;
  asset?: string;
  pool?: string;
  mode?: string;
}): string {
  const section = opts.section ?? 'overview';
  const account = (opts.account ?? '').trim();
  const path = account ? `#/${section}/${encodeURIComponent(account)}` : `#/${section}`;
  const q = new URLSearchParams();
  q.set('network', opts.network === 'testnet' ? 'testnet' : 'mainnet');
  if (opts.asset) q.set('asset', opts.asset);
  if (opts.pool) q.set('pool', opts.pool);
  if (opts.mode) q.set('mode', opts.mode);
  return `${MANAGE_SITE}${path}?${q.toString()}`;
}

/** Open in a new browser tab (works from the popup and the full-page view). */
export function openManage(opts: {
  account?: string;
  network: NetworkId | string;
  section?: ManageSection;
  asset?: string;
  pool?: string;
  mode?: string;
}): void {
  const url = manageUrl(opts);
  const c = (globalThis as { chrome?: { tabs?: { create?: (o: { url: string }) => void } } }).chrome;
  if (c?.tabs?.create) c.tabs.create({ url });
  else window.open(url, '_blank', 'noopener,noreferrer');
}
