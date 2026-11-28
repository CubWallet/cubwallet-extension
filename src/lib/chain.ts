/**
 * Thin JSON-RPC-over-WebSocket client with failover and chain_id verification.
 * Designed for MV3 service workers: connects lazily, reconnects on demand.
 */
import { Network } from './networks';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class ChainClient {
  private ws: WebSocket | null = null;
  private url: string | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private connecting: Promise<void> | null = null;
  lastError: string | null = null;

  constructor(readonly network: Network, private readonly timeoutMs = 10_000) {}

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

  private openOne(url: string): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch (e) {
        return reject(e as Error);
      }
      const t = setTimeout(() => {
        try { ws.close(); } catch { /* */ }
        reject(new Error(`timeout ${url}`));
      }, this.timeoutMs);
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

  /** Try nodes in order (preferred first); verify chain id before accepting a node. */
  async connect(preferred?: string | null): Promise<void> {
    if (this.connectedUrl) return;
    if (this.connecting) return this.connecting;
    const order = [...new Set([...(preferred ? [preferred] : []), ...this.network.nodes])];
    this.connecting = (async () => {
      const errors: string[] = [];
      for (const url of order) {
        try {
          const ws = await this.openOne(url);
          this.attach(ws, url);
          const chainId = await this.rawCall('database', 'get_chain_id', []);
          if (chainId !== this.network.chainId) {
            this.close();
            throw new Error(`chain_id mismatch at ${url}: ${chainId}`);
          }
          this.lastError = null;
          return;
        } catch (e) {
          errors.push((e as Error).message);
          this.close();
        }
      }
      this.lastError = errors.join('; ');
      throw new Error(`无法连接任何节点: ${this.lastError}`);
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async call<R = any>(api: 'database' | 'network_broadcast' | 'history', method: string, params: unknown[] = []): Promise<R> {
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.connect(this.url);
      try {
        return await this.rawCall(api, method, params);
      } catch (e) {
        const msg = (e as Error).message;
        if (/connection closed|not connected|timeout/.test(msg) && attempt === 0) {
          // fail over to another node
          const bad = this.url;
          this.close();
          this.url = null;
          await this.connect(this.network.nodes.find((n) => n !== bad) ?? null);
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
}
