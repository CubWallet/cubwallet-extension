/** Read-only BitShares WebSocket client. Supports mainnet and testnet; never signs. */
import { NETWORKS, type NetworkId } from '../../../../src/lib/networks';
import { nodeWebSocketUrl } from '../../../../src/lib/settings';
import { isDocumentHidden } from './live-refresh';
import { autoProbeNodes, httpsPageBlocksPlainWs, HTTPS_PLAIN_WS_HINT, nodeBelongsToNetwork, normalizeManageNodeUrl, readPinnedNode, writePinnedNode } from './node-pref';
import { RpcCache } from './rpc-cache';

export const CONNECT_TIMEOUT_MS = 6000;
export const RPC_TIMEOUT_MS = 15000;
export const HEARTBEAT_MS = 28000;
export const HEARTBEAT_HIDDEN_MS = 90000;
export const CONSECUTIVE_TIMEOUT_LIMIT = 3;

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
type Status = { node: string; connected: boolean; latencyMs: number | null };
type WsLike = {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
};

export type NodeProbe = { url: string; latencyMs: number | null; ok: boolean };

export interface ChainOptions {
  createSocket?: (url: string) => WsLike;
  now?: () => number;
  heartbeatMs?: number;
  hiddenHeartbeatMs?: number;
  rpcTimeoutMs?: number;
  cache?: RpcCache;
}

export class Chain {
  private ws: WsLike | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private opening: Promise<WsLike> | null = null;
  private reconnecting: Promise<void> | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveTimeouts = 0;
  private lastActivity = 0;
  private racing: WsLike[] = [];
  private intentionalClose = false;
  node = '';
  latencyMs: number | null = null;
  network: NetworkId = 'mainnet';
  walletNode: string | null = null;
  onStatus: (s: Status) => void = () => {};
  readonly cache: RpcCache;
  private createSocket: (url: string) => WsLike;
  private now: () => number;
  private heartbeatMs: number;
  private hiddenHeartbeatMs: number;
  private rpcTimeoutMs: number;

  constructor(opts: ChainOptions = {}) {
    this.createSocket = opts.createSocket ?? ((url) => new WebSocket(url) as unknown as WsLike);
    this.now = opts.now ?? (() => Date.now());
    this.heartbeatMs = opts.heartbeatMs ?? HEARTBEAT_MS;
    this.hiddenHeartbeatMs = opts.hiddenHeartbeatMs ?? HEARTBEAT_HIDDEN_MS;
    this.rpcTimeoutMs = opts.rpcTimeoutMs ?? RPC_TIMEOUT_MS;
    this.cache = opts.cache ?? new RpcCache(this.now);
  }

  setNetwork(network: NetworkId) {
    if (this.network === network && this.ws) return;
    this.network = network;
    this.dropSocket();
    this.node = '';
    this.latencyMs = null;
    this.cache.clearAll();
    this.onStatus({ node: '', connected: false, latencyMs: null });
  }

  setWalletNode(url: string | null, walletNetwork?: NetworkId) {
    if (!url) { this.walletNode = null; return; }
    if (walletNetwork && walletNetwork !== this.network) { this.walletNode = null; return; }
    if (httpsPageBlocksPlainWs(url)) { this.walletNode = null; return; }
    this.walletNode = nodeBelongsToNetwork(url, this.network) || this.isCustomCandidate(url) ? url : null;
  }

  /** Reuse the wallet node unless the user pinned a manage-page node. */
  async syncWalletNode(url: string | null, walletNetwork?: NetworkId) {
    this.setWalletNode(url, walletNetwork);
    await this.preferWalletNode();
  }

  async preferWalletNode() {
    if (this.pinnedNode() || !this.walletNode) return;
    if (this.opening) await this.opening.catch(() => null);
    if (this.pinnedNode() || !this.walletNode) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.node === this.walletNode) return;
    this.cache.clearAll();
    this.dropSocket();
    this.node = '';
    this.latencyMs = null;
    this.emitStatus(false);
    await this.open();
  }

  pinnedNode(): string | null {
    return readPinnedNode(this.network);
  }

  async usePinnedNode(url: string | null) {
    if (url) {
      const normalized = normalizeManageNodeUrl(url);
      if (httpsPageBlocksPlainWs(normalized)) throw new Error(HTTPS_PLAIN_WS_HINT);
    }
    writePinnedNode(this.network, url);
    this.cache.clearAll();
    this.dropSocket();
    this.node = '';
    this.latencyMs = null;
    this.onStatus({ node: '', connected: false, latencyMs: null });
    await this.open();
  }

  invalidateVolatile() {
    this.cache.invalidateVolatile();
  }

  invalidateDynamic() {
    this.cache.invalidateDynamic();
  }

  async probeNodes(urls = this.candidateNodes()): Promise<NodeProbe[]> {
    const expected = NETWORKS[this.network].chainId;
    return Promise.all(urls.map(async (url) => {
      const started = this.now();
      try {
        const raced = await this.connectAndVerify(url, expected);
        try { raced.ws.close(); } catch { /* ignore */ }
        return { url, latencyMs: Math.max(0, this.now() - started), ok: true };
      } catch {
        return { url, latencyMs: null, ok: false };
      }
    }));
  }

  private isCustomCandidate(url: string): boolean {
    try { return /^wss?:\/\//.test(url); } catch { return false; }
  }

  private candidateNodes(): string[] {
    const pinned = this.pinnedNode();
    const builtin = autoProbeNodes(this.network);
    const extra = [pinned, this.walletNode].filter((u): u is string => !!u);
    return [...new Set([...extra, ...builtin])];
  }

  private dropSocket() {
    this.stopHeartbeat();
    this.intentionalClose = true;
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* ignore */ }
    this.closeRacers();
    this.failAll(new Error('connection closed'));
    this.intentionalClose = false;
  }

  private failAll(err: Error) {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pending.delete(id);
    }
  }

  private emitStatus(connected: boolean) {
    this.onStatus({ node: this.node, connected, latencyMs: this.latencyMs });
  }

  private connectAndVerify(url: string, expected: string): Promise<{ ws: WsLike; latencyMs: number }> {
    const started = this.now();
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WsLike;
      try {
        ws = this.createSocket(nodeWebSocketUrl(url));
      } catch (e) {
        reject(e as Error);
        return;
      }
      this.racing.push(ws);
      const finish = (err?: Error, value?: { ws: WsLike; latencyMs: number }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.racing = this.racing.filter((s) => s !== ws);
        if (err) {
          try { ws.close(); } catch { /* ignore */ }
          reject(err);
        } else resolve(value!);
      };
      const timer = setTimeout(() => finish(new Error('timeout')), CONNECT_TIMEOUT_MS);
      ws.onopen = () => {
        ws.onmessage = (ev) => {
          let m: { id?: number; error?: { message?: string }; result?: unknown };
          try { m = JSON.parse(String(ev.data)); } catch { return; }
          if (m.id !== 1) return;
          if (m.error) finish(new Error(m.error.message ?? 'get_chain_id failed'));
          else if (String(m.result ?? '') !== expected) finish(new Error(`chain_id mismatch at ${url}`));
          else finish(undefined, { ws, latencyMs: Math.max(0, this.now() - started) });
        };
        try {
          ws.send(JSON.stringify({ id: 1, method: 'call', params: ['database', 'get_chain_id', []] }));
        } catch (e) {
          finish(e as Error);
        }
      };
      ws.onerror = () => finish(new Error(`cannot connect ${url}`));
      ws.onclose = () => finish(new Error(`cannot connect ${url}`));
    });
  }

  private closeRacers(except?: WsLike) {
    for (const ws of this.racing) {
      if (ws === except) continue;
      try { ws.close(); } catch { /* ignore */ }
    }
    this.racing = except ? [except] : [];
  }

  private attach(ws: WsLike, url: string, latencyMs: number) {
    this.seq = Math.max(this.seq, 1);
    ws.onmessage = (ev) => this.onMessage(ev);
    ws.onclose = () => {
      if (this.intentionalClose || this.ws !== ws) return;
      this.ws = null;
      this.stopHeartbeat();
      this.failAll(new Error('connection closed'));
      this.emitStatus(false);
      void this.reconnect();
    };
    ws.onerror = () => {
      if (this.ws !== ws) return;
      try { ws.close(); } catch { /* ignore */ }
    };
    this.ws = ws;
    this.node = url;
    this.latencyMs = latencyMs;
    this.consecutiveTimeouts = 0;
    this.lastActivity = this.now();
    this.emitStatus(true);
    this.startHeartbeat();
  }

  private async connectPreferred(url: string): Promise<WsLike | null> {
    try {
      const won = await this.connectAndVerify(url, NETWORKS[this.network].chainId);
      this.closeRacers(won.ws);
      this.attach(won.ws, url, won.latencyMs);
      return won.ws;
    } catch {
      return null;
    }
  }

  private raceNodes(urls: string[]): Promise<WsLike> {
    const expected = NETWORKS[this.network].chainId;
    if (!urls.length) return Promise.reject(new Error('no node reachable'));
    return new Promise((resolve, reject) => {
      let left = urls.length;
      let lastErr: unknown;
      let won = false;
      for (const url of urls) {
        void this.connectAndVerify(url, expected).then((hit) => {
          if (won) {
            try { hit.ws.close(); } catch { /* ignore */ }
            return;
          }
          won = true;
          this.closeRacers(hit.ws);
          this.attach(hit.ws, url, hit.latencyMs);
          resolve(hit.ws);
        }, (e) => {
          lastErr = e;
          left -= 1;
          if (!won && left <= 0) reject(lastErr instanceof Error ? lastErr : new Error('no node reachable'));
        });
      }
    });
  }

  private open(): Promise<WsLike> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
    if (this.opening) return this.opening;
    this.opening = (async () => {
      const pinned = this.pinnedNode();
      if (pinned && httpsPageBlocksPlainWs(pinned)) {
        throw new Error(HTTPS_PLAIN_WS_HINT);
      }
      if (pinned) {
        const hit = await this.connectPreferred(pinned);
        if (hit) return hit;
      } else if (this.walletNode && (nodeBelongsToNetwork(this.walletNode, this.network) || this.isCustomCandidate(this.walletNode))) {
        const hit = await this.connectPreferred(this.walletNode);
        if (hit) return hit;
      }
      const nodes = autoProbeNodes(this.network).filter((url) => url !== pinned && url !== this.walletNode);
      return this.raceNodes(nodes.length ? nodes : autoProbeNodes(this.network));
    })().finally(() => { this.opening = null; });
    return this.opening;
  }

  private reconnect(): Promise<void> {
    if (this.reconnecting) return this.reconnecting;
    this.reconnecting = (async () => {
      this.dropSocket();
      try {
        await this.open();
      } catch {
        this.emitStatus(false);
      }
    })().finally(() => { this.reconnecting = null; });
    return this.reconnecting;
  }

  private onMessage(ev: { data: unknown }) {
    let m: { id?: number; error?: { message?: string }; result?: unknown };
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    if (m.id == null) return;
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    this.lastActivity = this.now();
    this.consecutiveTimeouts = 0;
    if (m.error) p.reject(new Error(m.error.message ?? JSON.stringify(m.error).slice(0, 200)));
    else p.resolve(m.result);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    if (this.heartbeatMs <= 0) return;
    const tick = () => {
      const hidden = isDocumentHidden();
      const wait = hidden ? this.hiddenHeartbeatMs : this.heartbeatMs;
      this.heartbeatTimer = setTimeout(() => { void this.beat().finally(tick); }, wait);
    };
    tick();
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private async beat() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.now() - this.lastActivity < (isDocumentHidden() ? this.hiddenHeartbeatMs : this.heartbeatMs) - 1000) return;
    try {
      await this.rawCall('database', 'get_chain_id', [], Math.min(8000, this.rpcTimeoutMs === RPC_TIMEOUT_MS ? 8000 : this.rpcTimeoutMs));
    } catch {
      await this.reconnect();
    }
  }

  private rawCall<T>(api: string, method: string, params: unknown[], timeoutMs = this.rpcTimeoutMs): Promise<T> {
    return this.open().then((ws) => new Promise<T>((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method}: timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
      try {
        ws.send(JSON.stringify({ id, method: 'call', params: [api, method, params] }));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e as Error);
      }
    }));
  }

  async call<T = unknown>(api: string, method: string, params: unknown[], retry = true): Promise<T> {
    const run = () => this.cache.wrap<T>(api, method, params, (next) => this.rawCall<T>(api, method, next));
    try {
      const value = await run();
      this.consecutiveTimeouts = 0;
      return value;
    } catch (e) {
      const msg = (e as Error).message ?? '';
      const timedOut = /timeout/.test(msg);
      const closed = /closed|cannot connect|not connected/.test(msg);
      if (timedOut) this.consecutiveTimeouts += 1;
      if (retry && timedOut && this.consecutiveTimeouts < CONSECUTIVE_TIMEOUT_LIMIT) {
        return this.call<T>(api, method, params, false);
      }
      if (retry && (closed || this.consecutiveTimeouts >= CONSECUTIVE_TIMEOUT_LIMIT)) {
        this.consecutiveTimeouts = 0;
        await this.reconnect();
        return this.call<T>(api, method, params, false);
      }
      throw e;
    }
  }

  db<T = unknown>(method: string, ...params: unknown[]) { return this.call<T>('database', method, params); }
}

export const chain = new Chain();
