import { send } from './common';
import type { Nav } from './nav';
import { POPUP_ROUTE_KEY } from './route';

/** Full-page wallet: stay in this tab. Popup: open or focus the management tab, then close. */
export async function openAccountManageFromUi(nav: Nav): Promise<void> {
  if (document.body.classList.contains('full')) {
    nav.go('account-manage');
    return;
  }
  await send({ type: 'openAccountManage' });
  try { await chrome.storage.session.remove(POPUP_ROUTE_KEY); } catch { /* popup route is best-effort */ }
  window.close();
}
