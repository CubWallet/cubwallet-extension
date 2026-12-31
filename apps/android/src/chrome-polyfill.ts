/**
 * 用内存 / 本地存储模拟扩展用到的 chrome.* API，让现有 background 与 UI 无需改协议即可在 App WebView 中运行。
 * 会话密钥只放内存，对应扩展的 chrome.storage.session。
 */
import { defaultLocalBackend, memoryBackend, type KeyValueBackend } from './storage-backend';
import {
  DAPP_TAB_ID, WALLET_TAB_ID, WALLET_WINDOW_ID,
  onApprovalWindowRemoved, type AndroidHost,
} from './host';
import { originOfUrl } from './dapp-url';

type Dict = Record<string, unknown>;
type ChangeMap = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type StorageListener = (changes: ChangeMap, area: string) => void;
type MessageListener = (msg: unknown, sender: chrome.runtime.MessageSender, sendResponse: (r?: unknown) => void) => boolean | void;
type ConnectListener = (port: chrome.runtime.Port) => void;

interface AlarmRec {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
  timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>;
}

export interface InstallPolyfillOptions {
  host: AndroidHost;
  localBackend?: KeyValueBackend;
  persistLocal?: boolean;
}

let installed = false;

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v)) as T;
}

function asKeyList(keys: unknown): string[] | null {
  if (keys == null) return null;
  if (typeof keys === 'string') return [keys];
  if (Array.isArray(keys)) return keys.filter((k) => typeof k === 'string') as string[];
  if (typeof keys === 'object') return Object.keys(keys as Dict);
  return [];
}

function createArea(name: 'local' | 'session', backend: KeyValueBackend, listeners: Set<StorageListener>) {
  let data: Dict = {};
  let ready: Promise<void> = backend.load().then((loaded) => { data = { ...loaded }; });

  const emit = (changes: ChangeMap) => {
    if (!Object.keys(changes).length) return;
    for (const fn of listeners) {
      try { fn(changes, name); } catch { /* listener errors must not break storage */ }
    }
  };

  const api = {
    async get(keys?: unknown) {
      await ready;
      const list = asKeyList(keys);
      if (list == null) return clone(data);
      const out: Dict = {};
      const defaults = keys && typeof keys === 'object' && !Array.isArray(keys) ? keys as Dict : null;
      for (const k of list) {
        if (k in data) out[k] = clone(data[k]);
        else if (defaults && k in defaults) out[k] = clone(defaults[k]);
      }
      return out;
    },
    async set(items: Dict) {
      await ready;
      const changes: ChangeMap = {};
      for (const [k, v] of Object.entries(items ?? {})) {
        changes[k] = { oldValue: k in data ? clone(data[k]) : undefined, newValue: clone(v) };
        data[k] = clone(v);
      }
      await backend.save(data);
      emit(changes);
    },
    async remove(keys: string | string[]) {
      await ready;
      const list = Array.isArray(keys) ? keys : [keys];
      const changes: ChangeMap = {};
      for (const k of list) {
        if (!(k in data)) continue;
        changes[k] = { oldValue: clone(data[k]), newValue: undefined };
        delete data[k];
      }
      await backend.save(data);
      emit(changes);
    },
    async clear() {
      await ready;
      const changes: ChangeMap = {};
      for (const k of Object.keys(data)) changes[k] = { oldValue: clone(data[k]), newValue: undefined };
      data = {};
      await backend.save(data);
      emit(changes);
    },
    async setAccessLevel() { /* App 内没有内容脚本隔离需求 */ },
    async getBytesInUse() {
      await ready;
      return JSON.stringify(data).length;
    },
  };
  return api;
}

function event<T extends (...args: never[]) => void>() {
  const set = new Set<T>();
  return {
    addListener(fn: T) { set.add(fn); },
    removeListener(fn: T) { set.delete(fn); },
    hasListener(fn: T) { return set.has(fn); },
    dispatch(...args: Parameters<T>) {
      for (const fn of [...set]) {
        try { (fn as (...a: Parameters<T>) => void)(...args); } catch { /* ignore */ }
      }
    },
    listeners: set,
  };
}

export async function installChromePolyfill(opts: InstallPolyfillOptions): Promise<void> {
  if (installed && (globalThis as { chrome?: unknown }).chrome) return;
  const host = opts.host;
  const storageListeners = new Set<StorageListener>();
  const localBackend = opts.localBackend ?? (opts.persistLocal ? await defaultLocalBackend() : memoryBackend());
  const sessionBackend = memoryBackend();

  const local = createArea('local', localBackend, storageListeners);
  const session = createArea('session', sessionBackend, storageListeners);

  const onMessage = event<MessageListener>();
  const onConnect = event<ConnectListener>();
  const onInstalled = event<(d: { reason: string }) => void>();
  const onStartup = event<() => void>();
  const onAlarm = event<(a: { name: string }) => void>();
  const onTabActivated = event<(info: { tabId: number; windowId: number }) => void>();
  const onWindowRemoved = event<(windowId: number) => void>();
  const onIdle = event<(s: string) => void>();
  const onNotifyClick = event<(id: string) => void>();

  const alarms = new Map<string, AlarmRec>();
  let nextWindowId = 100;
  const approvalTabs = new Map<number, { windowId: number; tabId: number; url: string }>();

  const baseUrl = 'https://cubwallet.android/';
  const walletSender = (page: 'home.html' | 'approval.html' | 'popup.html' = 'home.html'): chrome.runtime.MessageSender => ({
    id: host.extensionId,
    url: baseUrl + page,
    origin: 'https://cubwallet.android',
    frameId: 0,
  });

  const runtime = {
    id: host.extensionId,
    lastError: undefined as { message: string } | undefined,
    ContextType: { TAB: 'TAB', POPUP: 'POPUP', BACKGROUND: 'BACKGROUND', OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT', SIDE_PANEL: 'SIDE_PANEL' },
    getURL(path: string) { return baseUrl + String(path ?? '').replace(/^\//, ''); },
    getManifest() {
      return { name: 'CubWallet', version: host.version, manifest_version: 3 };
    },
    async getContexts() {
      return [{ contextType: 'TAB', tabId: WALLET_TAB_ID, documentUrl: runtime.getURL('home.html'), windowId: WALLET_WINDOW_ID }];
    },
    onMessage,
    onConnect,
    onInstalled,
    onStartup,
    sendMessage(message: unknown, ...rest: unknown[]) {
      const cb = typeof rest[0] === 'function' ? rest[0] as (r: unknown) => void
        : typeof rest[1] === 'function' ? rest[1] as (r: unknown) => void
        : undefined;
      const page = (globalThis as { __CUB_APPROVAL_ID__?: string }).__CUB_APPROVAL_ID__ ? 'approval.html' : 'home.html';
      const sender = walletSender(page);
      const p = dispatchMessage(message, sender);
      if (cb) { void p.then(cb, () => cb(undefined)); return undefined; }
      return p;
    },
    connect(info?: { name?: string }) {
      return connectPort(info?.name ?? '', {
        id: host.extensionId,
        origin: host.dappState().origin ?? undefined,
        url: host.dappState().url ?? undefined,
        frameId: 0,
      });
    },
  };

  function dispatchMessage(message: unknown, sender: chrome.runtime.MessageSender): Promise<unknown> {
    return new Promise((resolve) => {
      let settled = false;
      const sendResponse = (r?: unknown) => {
        if (settled) return;
        settled = true;
        resolve(r);
      };
      let async = false;
      for (const listener of onMessage.listeners) {
        try {
          const ret = listener(message, sender, sendResponse);
          if (ret === true) async = true;
        } catch {
          /* ignore */
        }
      }
      if (!async && !settled) resolve(undefined);
      if (async) {
        setTimeout(() => { if (!settled) { settled = true; resolve(undefined); } }, 120_000);
      }
    });
  }

  function connectPort(name: string, sender: chrome.runtime.MessageSender) {
    const bgListeners = new Set<(msg: unknown) => void>();
    const pageListeners = new Set<(msg: unknown) => void>();
    const bgDisconnect = new Set<() => void>();
    const pageDisconnect = new Set<() => void>();
    let disconnected = false;

    const bgPort = {
      name,
      sender,
      onMessage: {
        addListener(fn: (msg: unknown) => void) { bgListeners.add(fn); },
        removeListener(fn: (msg: unknown) => void) { bgListeners.delete(fn); },
      },
      onDisconnect: {
        addListener(fn: () => void) { bgDisconnect.add(fn); },
        removeListener(fn: () => void) { bgDisconnect.delete(fn); },
      },
      postMessage(msg: unknown) {
        if (disconnected) return;
        for (const fn of pageListeners) fn(msg);
      },
      disconnect() {
        if (disconnected) return;
        disconnected = true;
        for (const fn of bgDisconnect) fn();
        for (const fn of pageDisconnect) fn();
      },
    } as unknown as chrome.runtime.Port;

    const pagePort = {
      name,
      sender,
      onMessage: {
        addListener(fn: (msg: unknown) => void) { pageListeners.add(fn); },
        removeListener(fn: (msg: unknown) => void) { pageListeners.delete(fn); },
      },
      onDisconnect: {
        addListener(fn: () => void) { pageDisconnect.add(fn); },
        removeListener(fn: () => void) { pageDisconnect.delete(fn); },
      },
      postMessage(msg: unknown) {
        if (disconnected) return;
        for (const fn of bgListeners) fn(msg);
      },
      disconnect() { bgPort.disconnect(); },
    } as unknown as chrome.runtime.Port;

    onConnect.dispatch(bgPort);
    return pagePort;
  }

  const tabs = {
    onActivated: onTabActivated,
    async create({ url }: { url: string }) {
      if (url.startsWith(runtime.getURL(''))) {
        const hash = url.includes('#') ? url.slice(url.indexOf('#')) : '';
        host.navigateWallet(hash);
        return walletTab();
      }
      host.openUrl(url);
      return dappTab();
    },
    async update(tabId: number, props: { url?: string; active?: boolean }) {
      if (props.url) {
        if (props.url.startsWith(runtime.getURL(''))) {
          const hash = props.url.includes('#') ? props.url.slice(props.url.indexOf('#')) : '';
          host.navigateWallet(hash);
        } else host.openUrl(props.url);
      }
      return tabId === DAPP_TAB_ID ? dappTab() : walletTab();
    },
    async get(tabId: number) {
      if (tabId === DAPP_TAB_ID) return dappTab();
      if (tabId === WALLET_TAB_ID) return walletTab();
      throw new Error('No tab with id: ' + tabId);
    },
    async getCurrent() { return walletTab(); },
    async query(q?: { active?: boolean; currentWindow?: boolean }) {
      const list = [walletTab()];
      if (host.dappState().open) list.push(dappTab());
      if (q?.active) return list.filter((t) => t.active);
      return list;
    },
    async remove(tabId: number) {
      for (const [winId, rec] of approvalTabs) {
        if (rec.tabId === tabId) {
          approvalTabs.delete(winId);
          host.closeApproval(winId);
          onWindowRemoved.dispatch(winId);
        }
      }
    },
    async sendMessage(tabId: number, msg: { type?: string }) {
      if (tabId === DAPP_TAB_ID && host.dappState().open) {
        if (msg?.type === 'bts-wallet:get-origin') {
          const origin = host.dappState().origin;
          if (!origin) throw new Error('no origin');
          return { origin };
        }
        if (msg?.type === 'bts-wallet:poke') {
          host.pokeDapp();
          return true;
        }
      }
      throw new Error('Could not establish connection');
    },
  };

  function walletTab() {
    return { id: WALLET_TAB_ID, windowId: WALLET_WINDOW_ID, url: runtime.getURL('home.html'), active: !host.dappState().open, lastAccessed: Date.now() };
  }
  function dappTab() {
    const st = host.dappState();
    return { id: DAPP_TAB_ID, windowId: WALLET_WINDOW_ID, url: st.url ?? '', active: st.open, lastAccessed: Date.now() };
  }

  const windows = {
    onRemoved: onWindowRemoved,
    async create(opts: { url?: string }) {
      const url = String(opts?.url ?? '');
      const idMatch = /[?&]id=([^&]+)/.exec(url);
      const approvalId = idMatch ? decodeURIComponent(idMatch[1]!) : '';
      const windowId = nextWindowId++;
      const tabId = 1000 + windowId;
      approvalTabs.set(windowId, { windowId, tabId, url });
      host.openApproval(approvalId, windowId);
      return { id: windowId, focused: true, type: 'popup', tabs: [{ id: tabId, url, windowId }] };
    },
    async get(windowId: number) {
      if (windowId === WALLET_WINDOW_ID) return { id: windowId, focused: true, type: 'normal', tabs: [walletTab()] };
      const rec = approvalTabs.get(windowId);
      if (!rec || !host.isApprovalOpen(windowId)) throw new Error('No window with id: ' + windowId);
      return { id: windowId, focused: true, type: 'popup', tabs: [{ id: rec.tabId, url: rec.url, windowId }] };
    },
    async getAll(opts?: { populate?: boolean }) {
      const wallet = { id: WALLET_WINDOW_ID, focused: !host.dappState().open, type: 'normal' as const, tabs: opts?.populate ? [walletTab(), ...(host.dappState().open ? [dappTab()] : [])] : undefined };
      const extras = [...approvalTabs.values()].filter((r) => host.isApprovalOpen(r.windowId)).map((r) => ({
        id: r.windowId, focused: true, type: 'popup' as const, tabs: opts?.populate ? [{ id: r.tabId, url: r.url, windowId: r.windowId }] : undefined,
      }));
      return [wallet, ...extras];
    },
    async getLastFocused() {
      return { id: WALLET_WINDOW_ID, left: 0, top: 0, width: 400, height: 800, focused: true, type: 'normal' };
    },
    async update() { return { id: WALLET_WINDOW_ID, focused: true }; },
    async remove(windowId: number) {
      if (!approvalTabs.has(windowId) && !host.isApprovalOpen(windowId)) return;
      approvalTabs.delete(windowId);
      host.closeApproval(windowId);
      onWindowRemoved.dispatch(windowId);
    },
  };

  onApprovalWindowRemoved(host, (windowId) => {
    if (!approvalTabs.has(windowId)) return;
    approvalTabs.delete(windowId);
    onWindowRemoved.dispatch(windowId);
  });

  const alarmsApi = {
    onAlarm,
    async create(name: string, info: { when?: number; delayInMinutes?: number; periodInMinutes?: number }) {
      const prev = alarms.get(name);
      if (prev) {
        clearTimeout(prev.timer as ReturnType<typeof setTimeout>);
        clearInterval(prev.timer as ReturnType<typeof setInterval>);
      }
      const period = info.periodInMinutes;
      const when = info.when ?? Date.now() + Math.max(0, (info.delayInMinutes ?? period ?? 0) * 60_000);
      const fire = () => onAlarm.dispatch({ name });
      let timer: AlarmRec['timer'];
      if (period && period > 0) {
        const delay = Math.max(0, when - Date.now());
        timer = setTimeout(() => {
          fire();
          const iv = setInterval(fire, period * 60_000);
          const rec = alarms.get(name);
          if (rec) rec.timer = iv;
        }, delay);
      } else {
        timer = setTimeout(fire, Math.max(0, when - Date.now()));
      }
      alarms.set(name, { name, scheduledTime: when, periodInMinutes: period, timer });
    },
    async get(name: string) {
      const rec = alarms.get(name);
      return rec ? { name: rec.name, scheduledTime: rec.scheduledTime, periodInMinutes: rec.periodInMinutes } : undefined;
    },
    async clear(name: string) {
      const rec = alarms.get(name);
      if (!rec) return false;
      clearTimeout(rec.timer as ReturnType<typeof setTimeout>);
      clearInterval(rec.timer as ReturnType<typeof setInterval>);
      alarms.delete(name);
      return true;
    },
  };

  const chromeObj = {
    runtime,
    storage: {
      local,
      session,
      onChanged: {
        addListener(fn: StorageListener) { storageListeners.add(fn); },
        removeListener(fn: StorageListener) { storageListeners.delete(fn); },
      },
    },
    alarms: alarmsApi,
    tabs,
    windows,
    idle: {
      setDetectionInterval() { /* App 使用自动锁定计时，不依赖系统空闲 API */ },
      onStateChanged: onIdle,
    },
    notifications: {
      onClicked: onNotifyClick,
      async create() { return 'nid'; },
      async clear() { return true; },
    },
  };

  (globalThis as { chrome: unknown }).chrome = chromeObj;
  installed = true;

  (globalThis as { __CUB_CONNECT_DAPP__?: (origin: string, url: string) => chrome.runtime.Port }).__CUB_CONNECT_DAPP__ = (origin, url) => {
    host; // keep host referenced
    return connectPort('bts-dapp', {
      id: host.extensionId,
      origin,
      url,
      frameId: 0,
    });
  };

  (globalThis as { __CUB_FIRE_RUNTIME_START__?: () => void }).__CUB_FIRE_RUNTIME_START__ = () => {
    onInstalled.dispatch({ reason: 'install' });
    onStartup.dispatch();
  };

  (globalThis as { __CUB_DISPATCH_MESSAGE__?: typeof dispatchMessage }).__CUB_DISPATCH_MESSAGE__ = dispatchMessage;
  (globalThis as { __CUB_ORIGIN_OF__?: typeof originOfUrl }).__CUB_ORIGIN_OF__ = originOfUrl;
}

export function resetChromePolyfillForTests() {
  installed = false;
  delete (globalThis as { chrome?: unknown }).chrome;
}
