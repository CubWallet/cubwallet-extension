/**
 * dApp 确认弹窗的关闭与残留清理。
 * 结果会返回给发起请求的网页，确认窗本身在批准、拒绝、超时或关闭后都不应继续留在桌面上。
 */

export const APPROVAL_DISMISS_DELAY_MS = 200;

export interface ApprovalWindowRef {
  windowId?: number;
  tabId?: number;
}

export interface OpenApprovalWindow {
  windowId: number;
  tabId?: number;
  approvalId: string;
}

export interface ApprovalWindowCloser {
  removeWindow(windowId: number): Promise<void>;
  removeTab(tabId: number): Promise<void>;
  listOpen(): Promise<OpenApprovalWindow[]>;
}

/** 从 approval.html?id= 取出确认请求 id。 */
export function approvalIdFromUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!parsed.pathname.endsWith('/approval.html')) return null;
    const id = parsed.searchParams.get('id');
    return id && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

/** 仍开着、但后台已经没有对应待处理请求的确认窗。 */
export function orphanApprovalWindows(
  open: readonly OpenApprovalWindow[],
  pendingIds: ReadonlySet<string>,
): OpenApprovalWindow[] {
  return open.filter((win) => !pendingIds.has(win.approvalId));
}

/**
 * 关闭一个确认弹窗。优先 windowId，其次 tabId，最后按请求 id 扫一遍仍打开的确认窗。
 * 窗口或标签已经不在时忽略错误。
 */
export async function dismissApprovalWindow(
  closer: ApprovalWindowCloser,
  approvalId: string,
  ref: ApprovalWindowRef = {},
): Promise<void> {
  if (ref.windowId != null) {
    try {
      await closer.removeWindow(ref.windowId);
      return;
    } catch {
      /* 窗口可能已被页面自己关掉 */
    }
  }
  if (ref.tabId != null) {
    try {
      await closer.removeTab(ref.tabId);
      return;
    } catch {
      /* 标签可能已经不在 */
    }
  }
  const open = await closer.listOpen().catch(() => [] as OpenApprovalWindow[]);
  for (const win of open) {
    if (win.approvalId !== approvalId) continue;
    try {
      await closer.removeWindow(win.windowId);
    } catch {
      if (win.tabId != null) await closer.removeTab(win.tabId).catch(() => undefined);
    }
  }
}

/** 关掉所有已经结束、却还留在桌面上的确认窗。进行中的请求窗口保持不动。 */
export async function dismissOrphanApprovalWindows(
  closer: ApprovalWindowCloser,
  pendingIds: ReadonlySet<string>,
): Promise<void> {
  const open = await closer.listOpen().catch(() => [] as OpenApprovalWindow[]);
  for (const win of orphanApprovalWindows(open, pendingIds)) {
    await dismissApprovalWindow(closer, win.approvalId, win);
  }
}
