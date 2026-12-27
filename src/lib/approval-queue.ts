export interface ApprovalQueueMeta {
  pendingCount: number;
  pendingIndex: number;
}

/** 1-based position of `currentId` in the pending approval queue. */
export function approvalQueueMeta(ids: readonly string[], currentId: string): ApprovalQueueMeta {
  const pendingCount = ids.length;
  const i = ids.indexOf(currentId);
  return { pendingCount, pendingIndex: i >= 0 ? i + 1 : (pendingCount > 0 ? 1 : 0) };
}

export function approvalQueueLabel(meta: ApprovalQueueMeta, lang: 'zh' | 'en'): string | null {
  if (meta.pendingCount <= 1) return null;
  return lang === 'en'
    ? `Pending ${meta.pendingIndex}/${meta.pendingCount}`
    : `待处理 ${meta.pendingIndex}/${meta.pendingCount}`;
}

/** Pending confirmations take the toolbar badge only when more than one is waiting. */
export function badgeForPendingApprovals(
  pendingCount: number,
  alert: { text: string; color: string },
): { text: string; color: string } {
  if (pendingCount > 1) {
    return { text: pendingCount > 99 ? '99+' : String(pendingCount), color: '#2471a3' };
  }
  return alert;
}
