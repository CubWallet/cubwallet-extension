/** Minimal BitShares WebSocket JSON-RPC client with node fallback (read-only; the page never signs). */
import { nodeWebSocketUrl, validateNodeUrl } from '../../../../src/lib/settings';

export const MAINNET_CHAIN_ID = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';
/** Default node first: wss://api.bitshares.dev; the rest are fallbacks tried in order. */
export const DEFAULT_NODE = 'wss://api.bitshares.dev';
/** Built-in local witness node; last so a missing local node does not delay public RPC. */
export const LOCAL_NODE = 'ws://127.0.0.1:8090';
export const NODES = [
  DEFAULT_NODE,
  'wss://api.bts.mobi/ws',
  'wss://dex.iobanker.com/ws',
  'wss://api.dex.trading/',
  LOCAL_NODE,
];

/** Retired mainnet RPC; ignore if a previous visit saved it as the custom trade node. */
export const RETIRED_TRADE_NODE = 'wss://node.xbts.io/ws';

export const TRADE_NODE_KEY = 'bts-trade-node';

/** Preferred custom node first, then the default list (public nodes, then local). */
export function tradeNodeList(custom?: string | null): string[] {
  const raw = String(custom ?? '').trim();
  if (!raw) return [...NODES];
  const url = validateNodeUrl(raw);
  if (url === RETIRED_TRADE_NODE) return [...NODES];
  return [url, ...NODES.filter((n) => n !== url)];
}

export function readCustomTradeNode(): string {
  try {
    const raw = localStorage.getItem(TRADE_NODE_KEY);
    if (!raw) return '';
    const url = validateNodeUrl(raw);
    if (url === RETIRED_TRADE_NODE) {
      try { localStorage.removeItem(TRADE_NODE_KEY); } catch { /* ignore */ }
      return '';
    }
    return url;
  } catch {
    return '';
  }
}

export function writeCustomTradeNode(url: string): string {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) {
    try { localStorage.removeItem(TRADE_NODE_KEY); } catch { /* ignore */ }
    return '';
  }
  const next = validateNodeUrl(trimmed);
  try { localStorage.setItem(TRADE_NODE_KEY, next); } catch { /* ignore */ }
  return next;
}

function initialTradeNodes(): string[] {
  try {
    return tradeNodeList(readCustomTradeNode());
  } catch {
    return [...NODES];
  }
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>; ws: WebSocket };

export class Chain {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private opening: Promise<WebSocket> | null = null;
  private nodeIdx = 0;
  node = '';
  onStatus: (s: { node: string; connected: boolean }) => void = () => {};

  constructor(private nodes: string[] = NODES) {}

  /** Replace the node list and drop the current connection so the next call reconnects. */
  setNodes(nodes: string[]) {
    this.nodes = nodes.length ? [...nodes] : [...NODES];
    this.nodeIdx = 0;
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
    this.node = '';
    this.onStatus({ node: '', connected: false });
  }

  private open(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
    if (this.opening) return this.opening;
    this.opening = (async () => {
      let lastErr: unknown;
      for (let k = 0; k < this.nodes.length; k++) {
        const url = this.nodes[(this.nodeIdx + k) % this.nodes.length]!;
        try {
          const ws = await new Promise<WebSocket>((resolve, reject) => {
            const s = new WebSocket(nodeWebSocketUrl(url));
            const t = setTimeout(() => { s.close(); reject(new Error('timeout')); }, 6000);
            s.onopen = () => { clearTimeout(t); resolve(s); };
            s.onerror = () => { clearTimeout(t); reject(new Error(`cannot connect ${url}`)); };
          });
          const chainId = await new Promise<string>((resolve, reject) => {
            const t = setTimeout(() => { try { ws.close(); } catch { /* */ } reject(new Error('timeout')); }, 6000);
            ws.onmessage = (ev) => {
              let m: any;
              try { m = JSON.parse(String(ev.data)); } catch { return; }
              if (m.id !== 1) return;
              clearTimeout(t);
              if (m.error) reject(new Error(m.error.message ?? 'get_chain_id failed'));
              else resolve(String(m.result ?? ''));
            };
            ws.send(JSON.stringify({ id: 1, method: 'call', params: ['database', 'get_chain_id', []] }));
          });
          if (chainId !== MAINNET_CHAIN_ID) {
            try { ws.close(); } catch { /* */ }
            throw new Error(`chain_id mismatch at ${url}`);
          }
          this.seq = Math.max(this.seq, 1);
          ws.onmessage = (ev) => this.onMessage(ev);
          ws.onclose = () => {
            // A late close from a replaced socket must not tear down the new connection or its pending calls.
            if (this.ws !== ws) return;
            this.ws = null;
            this.onStatus({ node: this.node, connected: false });
            for (const [id, p] of this.pending) {
              if (p.ws !== ws) continue;
              clearTimeout(p.timer);
              p.reject(new Error('connection closed'));
              this.pending.delete(id);
            }
          };
          this.ws = ws; this.node = url; this.nodeIdx = (this.nodeIdx + k) % this.nodes.length;
          this.onStatus({ node: url, connected: true });
          return ws;
        } catch (e) { lastErr = e; }
      }
      throw lastErr instanceof Error ? lastErr : new Error('no node reachable');
    })().finally(() => { this.opening = null; });
    return this.opening;
  }

  private onMessage(ev: MessageEvent) {
    let m: any;
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.error) p.reject(new Error(m.error.message ?? JSON.stringify(m.error).slice(0, 200)));
    else p.resolve(m.result);
  }

  async call<T = any>(api: 'database' | 'history', method: string, params: unknown[], retry = true): Promise<T> {
    const ws = await this.open();
    const id = ++this.seq;
    try {
      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: timeout`)); }, 15000);
        this.pending.set(id, { resolve, reject, timer, ws });
        ws.send(JSON.stringify({ id, method: 'call', params: [api, method, params] }));
      });
    } catch (e) {
      if (retry && /closed|timeout/.test((e as Error).message)) {
        this.nodeIdx = (this.nodeIdx + 1) % this.nodes.length;
        try { this.ws?.close(); } catch { /* ignore */ }
        this.ws = null;
        return this.call<T>(api, method, params, false);
      }
      throw e;
    }
  }

  db<T = any>(method: string, ...params: unknown[]) { return this.call<T>('database', method, params); }
  history<T = any>(method: string, ...params: unknown[]) { return this.call<T>('history', method, params); }
}

export const chain = new Chain(typeof localStorage === 'undefined' ? NODES : initialTradeNodes());
