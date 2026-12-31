import { SHORTCUTS, type BrowserTab } from './types';

function tabId(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeBrowserUrl(raw: string): string {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('请输入网址');
  if (/^https:\/\//i.test(text)) return text;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(text)) return text;
  if (/^[a-z0-9.-]+\.[a-z]{2,}([/:?#].*)?$/i.test(text)) return `https://${text}`;
  throw new Error('仅支持 https 页面');
}

export class BrowserController {
  tabs: BrowserTab[] = [];
  activeId: string | null = null;
  readonly shortcuts = SHORTCUTS;

  get active(): BrowserTab | null {
    return this.tabs.find((t) => t.id === this.activeId) ?? null;
  }

  open(url: string, title?: string): BrowserTab {
    const href = normalizeBrowserUrl(url);
    const tab: BrowserTab = {
      id: tabId(),
      url: href,
      title: title || hostOf(href),
      canGoBack: false,
      canGoForward: false,
    };
    this.tabs.push(tab);
    this.activeId = tab.id;
    return tab;
  }

  activate(id: string): BrowserTab {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) throw new Error('标签不存在');
    this.activeId = id;
    return tab;
  }

  close(id: string): void {
    const idx = this.tabs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    this.tabs.splice(idx, 1);
    if (this.activeId === id) this.activeId = this.tabs[Math.max(0, idx - 1)]?.id ?? this.tabs[0]?.id ?? null;
  }

  update(id: string, patch: Partial<BrowserTab>): void {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) return;
    Object.assign(tab, patch);
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}
