/** 把内置浏览器里的 Provider 请求接到现有后台 dApp 端口协议上。 */
import { allowedDappOrigin, originOfUrl } from './dapp-url';

export interface DappPageRequest {
  id: number;
  method: string;
  params?: unknown;
}

export interface DappBridgeNative {
  deliver(payload: unknown): Promise<void> | void;
}

type PortLike = {
  postMessage(msg: unknown): void;
  disconnect(): void;
  onMessage: { addListener(fn: (msg: unknown) => void): void };
  onDisconnect: { addListener(fn: () => void): void };
};

export function createDappBridge(native: DappBridgeNative) {
  let port: PortLike | null = null;
  let origin: string | null = null;
  let pageUrl: string | null = null;

  const disconnect = () => {
    try { port?.disconnect(); } catch { /* already closed */ }
    port = null;
  };

  const ensurePort = (nextOrigin: string, nextUrl: string) => {
    if (port && origin === nextOrigin) return port;
    disconnect();
    origin = nextOrigin;
    pageUrl = nextUrl;
    const connect = (globalThis as { __CUB_CONNECT_DAPP__?: (o: string, u: string) => PortLike }).__CUB_CONNECT_DAPP__;
    if (!connect) throw new Error('dApp 端口未就绪');
    const p = connect(nextOrigin, nextUrl);
    p.onMessage.addListener((msg) => { void native.deliver(msg); });
    p.onDisconnect.addListener(() => {
      if (port === p) port = null;
      void native.deliver({ type: 'response', id: -1, error: '钱包连接已断开,请重试' });
    });
    port = p;
    return p;
  };

  return {
    setPage(url: string | null) {
      pageUrl = url;
      const next = url ? originOfUrl(url) : null;
      if (!next || next !== origin) disconnect();
      origin = next;
    },
    handleRequest(raw: unknown, pageUrlNow: string) {
      const req = raw as DappPageRequest;
      if (!req || typeof req.id !== 'number' || typeof req.method !== 'string') return;
      const pageOrigin = originOfUrl(pageUrlNow);
      if (!allowedDappOrigin(pageOrigin)) {
        void native.deliver({ type: 'response', id: req.id, error: '当前页面不允许连接钱包' });
        return;
      }
      try {
        const p = ensurePort(pageOrigin, pageUrlNow);
        p.postMessage({ id: req.id, method: req.method, params: req.params });
      } catch (e) {
        void native.deliver({ type: 'response', id: req.id, error: (e as Error).message || '钱包连接失败' });
      }
    },
    poke() {
      if (!port || !origin || !pageUrl) return;
      try { port.postMessage({ id: -1, method: 'bts_accounts' }); } catch { disconnect(); }
    },
    broadcast(event: { type: 'event'; event: string; data?: unknown }) {
      void native.deliver(event);
    },
    disconnect,
    currentOrigin() { return origin; },
  };
}
