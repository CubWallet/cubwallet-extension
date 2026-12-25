/**
 * Thin JSON-RPC-over-WebSocket client with failover and chain_id verification.
 * Designed for MV3 service workers: connects lazily, reconnects on demand.
 */
import { Network } from './networks';
import { nodeWebSocketUrl } from './settings';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

/** Handshake timeout. Request timeout stays on `timeoutMs` so a healthy node is not cut short. */
export const CONNECT_TIMEOUT_MS = 4_000;

export class ChainClient {
  private ws: WebSocket | null = null;
  private url: string | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private callbacks = new Map<number, (payload: unknown) => void>();
  private cbSeq = 1_000_000;
  private connecting: Promise<void> | null = null;
  lastError: string | null = null;
  /** connection order (user settings); defaults to the network's built-in list */
  nodes: string[];

  constructor(
    readonly network: Network,
    private readonly timeoutMs = 10_000,
    nodes?: string[],
    private readonly connectTimeoutMs = CONNECT_TIMEOUT_MS,
  ) {
    this.nodes = nodes?.length ? [...nodes] : [...network.nodes];
  }

  /** Replace the node list; drops the current connection if its node is no longer first choice. */
  setNodes(nodes: string[]) {
    const next = nodes.length ? [...nodes] : [...this.network.nodes];
    const changed = next[0] !== this.nodes[0] || (this.url !== null && !next.includes(this.url));
    this.nodes = next;
    if (changed) {
      this.close();
      this.url = null;
    }
  }

  get connectedUrl() {
    return this.ws && this.ws.readyState === WebSocket.OPEN ? this.url : null;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
  }

  private failAll(err: Error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private openOne(url: string, timeoutMs = this.connectTimeoutMs): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(nodeWebSocketUrl(url));
      } catch (e) {
        return reject(e as Error);
      }
      const t = setTimeout(() => {
        try { ws.close(); } catch { /* */ }
        reject(new Error(`timeout ${url}`));
      }, timeoutMs);
      ws.onopen = () => {
        clearTimeout(t);
        resolve(ws);
      };
      ws.onerror = () => {
        clearTimeout(t);
        reject(new Error(`connect failed ${url}`));
      };
    });
  }

  /** Read chain id on a socket that is not yet the active connection. */
  private readChainId(ws: WebSocket): Promise<string> {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('timeout: get_chain_id'));
      }, this.connectTimeoutMs);
      const onMessage = (ev: MessageEvent) => {
        let msg: any;
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        if (msg.id !== id) return;
        cleanup();
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error).slice(0, 300)));
        else resolve(String(msg.result ?? ''));
      };
      const onClose = () => {
        cleanup();
        reject(new Error('connection closed'));
      };
      const cleanup = () => {
        clearTimeout(timer);
        ws.removeEventListener('message', onMessage);
        ws.removeEventListener('close', onClose);
      };
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.send(JSON.stringify({ id, method: 'call', params: ['database', 'get_chain_id', []] }));
    });
  }

  private async probeCandidate(url: string): Promise<{ ws: WebSocket; url: string }> {
    const ws = await this.openOne(url);
    try {
      const chainId = await this.readChainId(ws);
      if (chainId !== this.network.chainId) {
        try { ws.close(); } catch { /* */ }
        throw new Error(`chain_id mismatch at ${url}: ${chainId}`);
      }
      return { ws, url };
    } catch (e) {
      try { ws.close(); } catch { /* */ }
      throw e;
    }
  }

  private attach(ws: WebSocket, url: string) {
    this.ws = ws;
    this.url = url;
    ws.onmessage = (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.method === 'notice' && Array.isArray(msg.params)) {
        const cbId = Number(msg.params[0]);
        const cb = this.callbacks.get(cbId);
        if (cb) {
          this.callbacks.delete(cbId);
          try { cb(msg.params[1]); } catch { /* ignore */ }
        }
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error).slice(0, 300)));
      else p.resolve(msg.result);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.failAll(new Error('connection closed'));
    };
  }

  private rawCall(api: string, method: string, params: unknown[]): Promise<any> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('not connected'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout: ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method: 'call', params: [api, method, params] }));
    });
  }

  /**
   * Probe candidates in parallel, but keep list order: an earlier node that
   * succeeds within the handshake timeout wins over a faster later node.
   * `skip` is omitted from this attempt (used after that node just failed).
   */
  async connect(preferred?: string | null, skip?: string | null): Promise<void> {
    if (this.connectedUrl) return;
    if (this.connecting) return this.connecting;
    const order = [...new Set([...(preferred && preferred !== skip ? [preferred] : []), ...this.nodes])]
      .filter((url) => url !== skip);
    this.connecting = (async () => {
      const winner = await new Promise<{ ws: WebSocket; url: string }>((resolve, reject) => {
        if (!order.length) {
          reject(new Error('无法连接任何节点: '));
          return;
        }
        type Slot =
          | { status: 'pending' }
          | { status: 'ok'; ws: WebSocket; url: string }
          | { status: 'fail'; error: string };
        const slots: Slot[] = order.map(() => ({ status: 'pending' }));
        let settled = false;
        const closeWs = (ws: WebSocket) => {
          try { ws.close(); } catch { /* */ }
        };
        const consider = () => {
          if (settled) return;
          for (let i = 0; i < slots.length; i++) {
            const slot = slots[i]!;
            if (slot.status === 'pending') return;
            if (slot.status === 'ok') {
              settled = true;
              for (let j = 0; j < slots.length; j++) {
                const other = slots[j]!;
                if (j !== i && other.status === 'ok') closeWs(other.ws);
              }
              resolve({ ws: slot.ws, url: slot.url });
              return;
            }
          }
          settled = true;
          const errors = slots.map((slot) => (slot.status === 'fail' ? slot.error : '')).filter(Boolean);
          reject(new Error(`无法连接任何节点: ${errors.join('; ')}`));
        };
        order.forEach((url, i) => {
          void this.probeCandidate(url).then((hit) => {
            if (settled) {
              closeWs(hit.ws);
              return;
            }
            slots[i] = { status: 'ok', ws: hit.ws, url: hit.url };
            consider();
          }, (e) => {
            if (settled) return;
            slots[i] = { status: 'fail', error: (e as Error).message };
            consider();
          });
        });
      });
      this.attach(winner.ws, winner.url);
      this.lastError = null;
    })().catch((e) => {
      this.lastError = (e as Error).message.replace(/^无法连接任何节点: /, '');
      throw e instanceof Error && e.message.startsWith('无法连接任何节点:')
        ? e
        : new Error(`无法连接任何节点: ${this.lastError}`);
    }).finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async call<R = any>(api: 'database' | 'network_broadcast' | 'history', method: string, params: unknown[] = []): Promise<R> {
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.connect(this.url ?? this.nodes[0]);
      try {
        return await this.rawCall(api, method, params);
      } catch (e) {
        const msg = (e as Error).message;
        if (/connection closed|not connected|timeout/.test(msg) && attempt === 0) {
          // fail over to another node
          const bad = this.url;
          this.close();
          this.url = null;
          await this.connect(this.nodes.find((n) => n !== bad) ?? null, bad);
          continue;
        }
        throw e;
      }
    }
    throw new Error('unreachable');
  }

  // ---- typed helpers ----
  getAccountByName(name: string) {
    return this.call<any | null>('database', 'get_account_by_name', [name]);
  }
  getObjects(ids: string[]) {
    return this.call<any[]>('database', 'get_objects', [ids, false]);
  }
  getAccountBalances(accountId: string) {
    return this.call<{ amount: string | number; asset_id: string }[]>('database', 'get_account_balances', [accountId, []]);
  }
  getKeyReferences(pubs: string[]) {
    return this.call<string[][]>('database', 'get_key_references', [pubs]);
  }
  getDynamicGlobalProperties() {
    return this.call<any>('database', 'get_dynamic_global_properties', []);
  }
  getRequiredFees(ops: unknown[], assetId: string) {
    return this.call<any[]>('database', 'get_required_fees', [ops, assetId]);
  }
  lookupAssetSymbols(symbols: string[]) {
    return this.call<any[]>('database', 'lookup_asset_symbols', [symbols]);
  }
  broadcastTransaction(signedTx: unknown) {
    return this.call<null>('network_broadcast', 'broadcast_transaction', [signedTx]);
  }
  getTicker(base: string, quote: string) {
    return this.call<any>('database', 'get_ticker', [base, quote]);
  }
  lookupAccounts(prefix: string, limit = 10) {
    return this.call<[string, string][]>('database', 'lookup_accounts', [prefix, Math.min(Math.max(1, limit), 20)]);
  }
  getRecentTransactionById(txid: string) {
    return this.call<any | null>('database', 'get_recent_transaction_by_id', [txid]);
  }
  /**
   * Broadcast and register a node callback invoked when the tx is included
   * in a block. The call itself returns as soon as the node accepts the tx.
   * If the socket drops, `onIncluded` may never fire — callers should poll too.
   */
  async broadcastTransactionWithCallback(signedTx: unknown, onIncluded?: (payload: unknown) => void): Promise<null> {
    const cbId = ++this.cbSeq;
    if (onIncluded) this.callbacks.set(cbId, onIncluded);
    try {
      return await this.call<null>('network_broadcast', 'broadcast_transaction_with_callback', [cbId, signedTx]);
    } catch (e) {
      this.callbacks.delete(cbId);
      throw e;
    }
  }
}

export interface NodeProbe {
  url: string;
  ok: boolean;
  latencyMs?: number;
  chainId?: string;
  headBlock?: number;
  headTime?: string;
  error?: string;
}

/** One-off connectivity + chain_id check (used by the node settings latency test). Read-only. */
export function probeNode(url: string, expectedChainId: string, timeoutMs = 8000): Promise<NodeProbe> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    let done = false;
    const finish = (r: NodeProbe) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* */ }
      resolve(r);
    };
    const timer = setTimeout(() => finish({ url, ok: false, error: '超时' }), timeoutMs);
    try {
      ws = new WebSocket(nodeWebSocketUrl(url));
    } catch (e) {
      clearTimeout(timer);
      return resolve({ url, ok: false, error: (e as Error).message });
    }
    let latency = 0;
    ws.onerror = () => finish({ url, ok: false, error: '连接失败' });
    ws.onopen = () => {
      const tSend = Date.now();
      ws.send(JSON.stringify({ id: 1, method: 'call', params: ['database', 'get_chain_id', []] }));
      ws.onmessage = (ev) => {
        let m: any;
        try { m = JSON.parse(String(ev.data)); } catch { return finish({ url, ok: false, error: '响应不是 JSON' }); }
        if (m.id === 1) {
          latency = Date.now() - tSend;
          if (m.result !== expectedChainId) return finish({ url, ok: false, latencyMs: latency, chainId: m.result, error: 'chain_id 不匹配' });
          ws.send(JSON.stringify({ id: 2, method: 'call', params: ['database', 'get_dynamic_global_properties', []] }));
        } else if (m.id === 2) {
          finish({ url, ok: true, latencyMs: latency, chainId: expectedChainId, headBlock: m.result?.head_block_number, headTime: m.result?.time });
        }
      };
    };
  });
}
