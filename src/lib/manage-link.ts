/** Links from the wallet to the CubWallet Manage app. Extension entries open the bundled local page. */
import type { NetworkId } from './networks';
import {
  MANAGE_SITE,
  extensionTabsCreate,
  localManageUrl,
  manageEntryUrl,
  manageHashQuery,
  onlineManageUrl,
  type ManageLinkOpts,
  type ManageSection,
} from './manage-bridge';

export { MANAGE_SITE };
export type { ManageSection };

export function manageUrl(opts: {
  account?: string;
  network: NetworkId | string;
  section?: ManageSection;
  asset?: string;
  pool?: string;
  mode?: string;
}): string {
  return onlineManageUrl(opts);
}

export function localManageEntryUrl(opts: ManageLinkOpts): string | null {
  return localManageUrl(opts);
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
  const url = manageEntryUrl(opts);
  const create = extensionTabsCreate();
  if (create) create({ url });
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export { manageHashQuery };
