/** Read-only BitShares WebSocket client. Supports mainnet and testnet; never signs. */
import { NETWORKS, type NetworkId } from '../../../../src/lib/networks';
import { nodeWebSocketUrl } from '../../../../src/lib/settings';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class Chain {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private opening: Promise<WebSocket> | null = null;
  private nodeIdx = 0;
  node = '';
  network: NetworkId = 'mainnet';
  onStatus: (s: { node: string; connected: boolean }) => void = () => {};

  setNetwork(network: NetworkId) {
    if (this.network === network && this.ws) return;
    this.network = network;
    this.nodeIdx = 0;
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
    this.node = '';
    this.onStatus({ node: '', connected: false });
  }

  private nodes(): string[] {
    return NETWORKS[this.network].nodes;
  }

  private open(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
    if (this.opening) return this.opening;
    const expected = NETWORKS[this.network].chainId;
    const nodes = this.nodes();
    this.opening = (async () => {
      let lastErr: unknown;
      for (let k = 0; k < nodes.length; k++) {
        const url = nodes[(this.nodeIdx + k) % nodes.length]!;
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
              let m: { id?: number; error?: { message?: string }; result?: unknown };
              try { m = JSON.parse(String(ev.data)); } catch { return; }
              if (m.id !== 1) return;
              clearTimeout(t);
              if (m.error) reject(new Error(m.error.message ?? 'get_chain_id failed'));
              else resolve(String(m.result ?? ''));
            };
            ws.send(JSON.stringify({ id: 1, method: 'call', params: ['database', 'get_chain_id', []] }));
          });
          if (chainId !== expected) {
            try { ws.close(); } catch { /* */ }
            throw new Error(`chain_id mismatch at ${url}`);
          }
          this.seq = Math.max(this.seq, 1);
          ws.onmessage = (ev) => this.onMessage(ev);
          ws.onclose = () => {
            if (this.ws === ws) { this.ws = null; this.onStatus({ node: this.node, connected: false }); }
            for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('connection closed')); this.pending.delete(id); }
          };
          this.ws = ws; this.node = url; this.nodeIdx = (this.nodeIdx + k) % nodes.length;
          this.onStatus({ node: url, connected: true });
          return ws;
        } catch (e) { lastErr = e; }
      }
      throw lastErr instanceof Error ? lastErr : new Error('no node reachable');
    })().finally(() => { this.opening = null; });
    return this.opening;
  }

  private onMessage(ev: MessageEvent) {
    let m: { id?: number; error?: { message?: string }; result?: unknown };
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    if (m.id == null) return;
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.error) p.reject(new Error(m.error.message ?? JSON.stringify(m.error).slice(0, 200)));
    else p.resolve(m.result);
  }

  async call<T = unknown>(api: 'database' | 'history', method: string, params: unknown[], retry = true): Promise<T> {
    const ws = await this.open();
    const id = ++this.seq;
    try {
      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: timeout`)); }, 15000);
        this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
        ws.send(JSON.stringify({ id, method: 'call', params: [api, method, params] }));
      });
    } catch (e) {
      if (retry && /closed|timeout/.test((e as Error).message)) {
        this.nodeIdx = (this.nodeIdx + 1) % this.nodes().length;
        try { this.ws?.close(); } catch { /* ignore */ }
        this.ws = null;
        return this.call<T>(api, method, params, false);
      }
      throw e;
    }
  }

  db<T = unknown>(method: string, ...params: unknown[]) { return this.call<T>('database', method, params); }
}

export const chain = new Chain();
