/** 安卓壳与 chrome 适配层之间的宿主接口：确认窗、内置浏览器、钱包导航。 */

export const WALLET_TAB_ID = 1;
export const DAPP_TAB_ID = 2;
export const WALLET_WINDOW_ID = 1;

export interface DappTabState {
  url: string | null;
  origin: string | null;
  open: boolean;
}

export interface AndroidHost {
  version: string;
  extensionId: string;
  openApproval(id: string, windowId: number): void;
  closeApproval(windowId: number): void;
  isApprovalOpen(windowId: number): boolean;
  approvalWindowIds(): number[];
  openUrl(url: string): void;
  navigateWallet(hash: string): void;
  dappState(): DappTabState;
  pokeDapp(): void;
}

export type AndroidHostController = AndroidHost & {
  bindUi(ui: Partial<AndroidHost>): void;
  setDappState(next: Partial<DappTabState>): void;
  notifyApprovalClosed(windowId: number): void;
  onWindowRemoved(fn: (id: number) => void): void;
};

export function createAndroidHost(version: string): AndroidHostController {
  const ui: Partial<AndroidHost> = {};
  const openApprovals = new Set<number>();
  const removed = new Set<(windowId: number) => void>();
  let dapp: DappTabState = { url: null, origin: null, open: false };

  return {
    version,
    extensionId: 'cubwallet-android',
    bindUi(next) { Object.assign(ui, next); },
    setDappState(next) { dapp = { ...dapp, ...next }; },
    notifyApprovalClosed(windowId) {
      if (!openApprovals.has(windowId)) return;
      openApprovals.delete(windowId);
      for (const fn of removed) fn(windowId);
    },
    onWindowRemoved(fn) { removed.add(fn); },
    openApproval(id, windowId) {
      openApprovals.add(windowId);
      ui.openApproval?.(id, windowId);
    },
    closeApproval(windowId) {
      openApprovals.delete(windowId);
      ui.closeApproval?.(windowId);
    },
    isApprovalOpen(windowId) { return openApprovals.has(windowId); },
    approvalWindowIds() { return [...openApprovals]; },
    openUrl(url) { ui.openUrl?.(url); },
    navigateWallet(hash) { ui.navigateWallet?.(hash); },
    dappState() { return { ...dapp }; },
    pokeDapp() { ui.pokeDapp?.(); },
  };
}

export function onApprovalWindowRemoved(host: AndroidHost, fn: (id: number) => void): void {
  (host as AndroidHostController).onWindowRemoved?.(fn);
}
