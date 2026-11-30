/** Minimal BitShares WebSocket JSON-RPC client with node fallback (read-only; the page never signs). */
export const MAINNET_CHAIN_ID = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';
/** Default node first: wss://api.bitshares.dev; the rest are fallbacks tried in order. */
export const DEFAULT_NODE = 'wss://api.bitshares.dev';
export const NODES = [
  DEFAULT_NODE,
  'wss://api.bts.mobi/ws',
  'wss://dex.iobanker.com/ws',
  'wss://node.xbts.io/ws',
  'wss://api.dex.trading/',
];

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class Chain {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private opening: Promise<WebSocket> | null = null;
  private nodeIdx = 0;
  node = '';
  onStatus: (s: { node: string; connected: boolean }) => void = () => {};

  constructor(private nodes: string[] = NODES) {}

  private open(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
    if (this.opening) return this.opening;
    this.opening = (async () => {
      let lastErr: unknown;
      for (let k = 0; k < this.nodes.length; k++) {
        const url = this.nodes[(this.nodeIdx + k) % this.nodes.length]!;
        try {
          const ws = await new Promise<WebSocket>((resolve, reject) => {
            const s = new WebSocket(url);
            const t = setTimeout(() => { s.close(); reject(new Error('timeout')); }, 6000);
            s.onopen = () => { clearTimeout(t); resolve(s); };
            s.onerror = () => { clearTimeout(t); reject(new Error(`cannot connect ${url}`)); };
          });
          ws.onmessage = (ev) => this.onMessage(ev);
          ws.onclose = () => {
            if (this.ws === ws) { this.ws = null; this.onStatus({ node: this.node, connected: false }); }
            for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('connection closed')); this.pending.delete(id); }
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
        this.pending.set(id, { resolve, reject, timer });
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

export const chain = new Chain();
