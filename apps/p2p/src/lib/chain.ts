/**
 * 只读链上查询：账户名、余额、展示保证金权限、构造转账草稿。
 * 订单状态不从链上事件推算。
 */
import { rememberAccountNames } from './account-names';
import { p2pConfig } from './config';
import { BTS_ASSET } from './format';
import type { UnsignedTx } from './types';

export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;
}

export interface AccountView {
  name: string;
  owner: unknown;
  active: unknown;
  balances: { asset_id: string; amount: string }[];
}

export function apiWebSocketUrl(httpUrl: string): string {
  if (/^wss?:\/\//.test(httpUrl)) return httpUrl;
  const url = new URL(httpUrl);
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  if (url.pathname === '/' || url.pathname === '') url.pathname = '/ws';
  return url.toString();
}

export async function nodeCall(url: string, api: string, method: string, params: unknown[], fetchFn: FetchLike = fetch): Promise<unknown> {
  if (fetchFn === fetch && typeof WebSocket === 'function') {
    try { return await wsCall(url, api, method, params); } catch { /* 再试 HTTP */ }
  }
  return rpc(url, api, method, params, fetchFn);
}

const sockets = new Map<string, Promise<WebSocket>>();

function wsCall(url: string, api: string, method: string, params: unknown[], timeoutMs = 15000): Promise<unknown> {
  return openSocket(apiWebSocketUrl(url)).then((ws) => new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1_000_000_000);
    const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error(`${method}: 超时`)); }, timeoutMs);
    const onMessage = (ev: MessageEvent) => {
      let body: { id?: number; error?: { message?: string }; result?: unknown };
      try { body = JSON.parse(String(ev.data)) as typeof body; } catch { return; }
      if (body.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      if (body.error) reject(new Error(body.error.message ?? '节点返回错误'));
      else resolve(body.result);
    };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method: 'call', params: [api, method, params] }));
  }));
}

function openSocket(url: string): Promise<WebSocket> {
  const existing = sockets.get(url);
  if (existing) return existing;
  const opening = new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => { ws.close(); reject(new Error(`无法连接 ${url}`)); }, 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(ws); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`无法连接 ${url}`)); });
    ws.addEventListener('close', () => { if (sockets.get(url) === opening) sockets.delete(url); });
  });
  sockets.set(url, opening);
  opening.catch(() => { if (sockets.get(url) === opening) sockets.delete(url); });
  return opening;
}

export async function rpc(url: string, api: string, method: string, params: unknown[], fetchFn: FetchLike, timeoutMs = 15000): Promise<unknown> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: [api, method, params] }),
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`节点 HTTP ${res.status}`);
    const body = await res.json() as { error?: { message?: string }; result?: unknown };
    if (body.error) throw new Error(body.error.message ?? '节点返回错误');
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadAccounts(ids: string[], url = p2pConfig.nodeUrl, fetchFn: FetchLike = fetch): Promise<Map<string, AccountView>> {
  const out = new Map<string, AccountView>();
  if (!ids.length) return out;
  const rows: [string, { account?: { name?: string; owner?: unknown; active?: unknown }; balances?: { asset_type?: string; balance?: string | number }[] }][] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const part = await nodeCall(url, 'database', 'get_full_accounts', [ids.slice(i, i + 100), false], fetchFn) as typeof rows;
    rows.push(...(part ?? []));
  }
  for (const row of rows ?? []) {
    const full = row?.[1];
    if (!full?.account) continue;
    out.set(row[0], {
      name: full.account.name ?? row[0],
      owner: full.account.owner,
      active: full.account.active,
      balances: (full.balances ?? []).map((b) => ({ asset_id: String(b.asset_type), amount: String(b.balance ?? '0') })),
    });
  }
  if (out.size) rememberAccountNames([...out.entries()].map(([id, row]) => ({ id, name: row.name })));
  return out;
}

export function parseChainTimeMs(value: string): number {
  const raw = String(value ?? '').trim();
  const iso = /Z$|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error('时间无效');
  return ms;
}

export function taposFromHead(headBlockNumber: number, headBlockId: string): { ref_block_num: number; ref_block_prefix: number } {
  if (!Number.isInteger(headBlockNumber) || headBlockNumber < 0) throw new Error('区块高度无效');
  const id = String(headBlockId ?? '').trim();
  if (!/^[0-9a-fA-F]{40}$/.test(id)) throw new Error('区块 ID 无效');
  const bytes = id.match(/../g)!.map((hex) => Number.parseInt(hex, 16));
  const prefix = (bytes[4]! | (bytes[5]! << 8) | (bytes[6]! << 16) | (bytes[7]! << 24)) >>> 0;
  return { ref_block_num: headBlockNumber & 0xffff, ref_block_prefix: prefix };
}

/** 放币、提现、裁决交易有效期 10 分钟，与签名节点窗口一致。 */
export const SIGN_EXPIRATION_SEC = 600;

export async function buildUnsignedTransfer(input: {
  from: string;
  to: string;
  amount: string;
  asset?: string;
  memo?: string;
  feeAmount?: string;
  nodeUrl?: string;
  fetchFn?: FetchLike;
}): Promise<UnsignedTx> {
  const url = input.nodeUrl ?? p2pConfig.nodeUrl;
  const fetchFn = input.fetchFn ?? fetch;
  const head = await nodeCall(url, 'database', 'get_dynamic_global_properties', [], fetchFn) as { head_block_number?: number; head_block_id?: string; time?: string };
  if (!head?.head_block_number || !head.head_block_id || !head.time) throw new Error('读不到链头，不能构造交易');
  const tapos = taposFromHead(head.head_block_number, head.head_block_id);
  const expiration = new Date(parseChainTimeMs(head.time) + SIGN_EXPIRATION_SEC * 1000).toISOString().slice(0, 19);
  const asset = input.asset ?? '1.3.121';
  const op: Record<string, unknown> = {
    fee: { amount: input.feeAmount ?? '0', asset_id: BTS_ASSET },
    from: input.from,
    to: input.to,
    amount: { amount: input.amount, asset_id: asset },
    extensions: [],
  };
  if (input.memo) op.memo = input.memo;
  return {
    ...tapos,
    expiration,
    operations: [[0, op]],
    extensions: [],
    signatures: [],
  };
}
