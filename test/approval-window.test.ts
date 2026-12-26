import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  approvalIdFromUrl,
  dismissApprovalWindow,
  dismissOrphanApprovalWindows,
  orphanApprovalWindows,
  type ApprovalWindowCloser,
  type OpenApprovalWindow,
} from '../src/lib/approval-window';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

function fakeCloser(initial: OpenApprovalWindow[] = []) {
  const open = new Map(initial.map((win) => [win.windowId, { ...win }]));
  const removedWindows: number[] = [];
  const removedTabs: number[] = [];
  const closer: ApprovalWindowCloser = {
    async removeWindow(windowId) {
      if (!open.has(windowId)) throw new Error('no window');
      open.delete(windowId);
      removedWindows.push(windowId);
    },
    async removeTab(tabId) {
      const hit = [...open.values()].find((win) => win.tabId === tabId);
      if (!hit) throw new Error('no tab');
      open.delete(hit.windowId);
      removedTabs.push(tabId);
    },
    async listOpen() {
      return [...open.values()];
    },
  };
  return { closer, open, removedWindows, removedTabs };
}

describe('approval popup close helpers', () => {
  it('reads the request id from the confirm window url', () => {
    expect(approvalIdFromUrl('chrome-extension://abc/approval.html?id=req-1')).toBe('req-1');
    expect(approvalIdFromUrl('moz-extension://abc/approval.html?id=req-2&x=1')).toBe('req-2');
    expect(approvalIdFromUrl('chrome-extension://abc/popup.html?id=req-1')).toBeNull();
    expect(approvalIdFromUrl('chrome-extension://abc/approval.html')).toBeNull();
    expect(approvalIdFromUrl('not a url')).toBeNull();
  });

  it('closes by window id first, then tab id, then leftover windows for that request', async () => {
    const byWindow = fakeCloser([{ windowId: 7, tabId: 70, approvalId: 'a' }]);
    await dismissApprovalWindow(byWindow.closer, 'a', { windowId: 7, tabId: 70 });
    expect(byWindow.removedWindows).toEqual([7]);
    expect(byWindow.open.size).toBe(0);

    const byTab = fakeCloser([{ windowId: 8, tabId: 80, approvalId: 'b' }]);
    await dismissApprovalWindow(byTab.closer, 'b', { tabId: 80 });
    expect(byTab.removedTabs).toEqual([80]);
    expect(byTab.open.size).toBe(0);

    const byUrl = fakeCloser([
      { windowId: 9, tabId: 90, approvalId: 'c' },
      { windowId: 10, tabId: 100, approvalId: 'other' },
    ]);
    await dismissApprovalWindow(byUrl.closer, 'c', { windowId: 999 });
    expect(byUrl.removedWindows).toEqual([9]);
    expect([...byUrl.open.keys()]).toEqual([10]);
  });

  it('does not close a still-pending confirm window when sweeping leftovers', async () => {
    const pending = fakeCloser([
      { windowId: 1, tabId: 11, approvalId: 'live' },
      { windowId: 2, tabId: 22, approvalId: 'done-msg' },
      { windowId: 3, tabId: 33, approvalId: 'done-tx' },
    ]);
    expect(orphanApprovalWindows(await pending.closer.listOpen(), new Set(['live'])).map((w) => w.approvalId)).toEqual(['done-msg', 'done-tx']);
    await dismissOrphanApprovalWindows(pending.closer, new Set(['live']));
    expect([...pending.open.values()].map((w) => w.approvalId)).toEqual(['live']);
  });

  it('clears leftover message-sign and txid windows so the next request is not blocked by stale popups', async () => {
    const desktop = fakeCloser([
      { windowId: 4, tabId: 44, approvalId: 'signed-message' },
      { windowId: 5, tabId: 55, approvalId: 'signed-tx' },
    ]);
    await dismissOrphanApprovalWindows(desktop.closer, new Set());
    expect(desktop.open.size).toBe(0);
    expect(desktop.removedWindows.sort()).toEqual([4, 5]);
  });
});

describe('dApp approval close wiring', () => {
  it('closes the confirm window after connect, message, memo, and transaction approval', () => {
    const ui = read('src/ui/approval.tsx');
    expect(ui).toContain('function closeApprovalUi()');
    expect(ui).toContain('window.close()');
    expect(ui).not.toContain('消息已签名');
    expect(ui).not.toContain('Message signed');
    expect(ui).not.toContain('已授权连接');
    expect(ui).not.toContain('已完成备注加解密');
    expect(ui).not.toContain('txid:');
    expect(ui).not.toContain('setDone');
    expect(ui).not.toContain('data-testid="done"');
    expect(ui).toMatch(/approved: true, accountIds: ids \}\);\s*closeApprovalUi\(\);/);
    expect(ui).toMatch(/kind === 'memo'[\s\S]*approved: true \}\);\s*closeApprovalUi\(\);/);
    expect(ui).toMatch(/kind === 'message'[\s\S]*approved: true \}\);\s*closeApprovalUi\(\);/);
    expect(ui).toMatch(/confirmName: extra\?\.confirmName \}\);\s*closeApprovalUi\(\);/);
    expect(ui).toContain('approved: false }); closeApprovalUi();');
  });

  it('lets the background dismiss the matching popup and reclaim stale windows', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain('scheduleDismissApproval');
    expect(bg).toContain('chrome.windows.remove');
    expect(bg).toContain('chrome.tabs.remove');
    expect(bg).toContain('reclaimStaleApprovals');
    expect(bg).toContain('dismissOrphanApprovalWindows');
    expect(bg).toContain('attach?.(p)');
    expect(bg).toContain('row.messageBytes = prepared.bytes');
    expect(bg).toContain('row.memoJob = prepared');
    expect(bg).toContain('p.dappSign = dappSign');
    expect(bg).toContain("finish(view.id, new Error('请求超时'), true)");
    expect(bg).toContain('if (!current)');
    expect(bg).toContain('该站点已有待处理的请求');
    expect(bg).toContain('pending.size >= 5');
  });
});
