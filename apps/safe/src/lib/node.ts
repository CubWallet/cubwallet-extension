/**
 * 主网只读查询和广播。浏览器走 WebSocket，避免公共节点 HTTP 接口没有跨域头。
 */
import { NODE_URLS } from './config';

export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
}

const sockets = new Map<string, Promise<WebSocket>>();

export function apiWebSocketUrl(httpUrl: string): string {
  if (/^wss?:\/\//.test(httpUrl)) return httpUrl;
  const url = new URL(httpUrl);
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  if (url.hostname === 'api.bts.mobi' && (url.pathname === '/' || url.pathname === '')) url.pathname = '/ws';
  return url.toString();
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

async function httpCall(url: string, api: string, method: string, params: unknown[], fetchFn: FetchLike): Promise<unknown> {
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: [api, method, params] }),
  });
  if (!res.ok) throw new Error(`节点 HTTP ${res.status}`);
  const body = await res.json() as { error?: { message?: string }; result?: unknown };
  if (body.error) throw new Error(body.error.message ?? '节点返回错误');
  return body.result;
}

export async function nodeCall(api: string, method: string, params: unknown[], fetchFn?: FetchLike): Promise<unknown> {
  let last = '没有可用节点';
  for (const url of NODE_URLS) {
    try {
      if (!fetchFn && typeof WebSocket === 'function') return await wsCall(url, api, method, params);
      return await httpCall(url, api, method, params, fetchFn ?? fetch);
    } catch (e) {
      last = (e as Error).message || String(e);
    }
  }
  throw new Error(last);
}

export interface ChainAccount {
  id: string;
  name: string;
  owner: AuthorityJson;
  active: AuthorityJson;
  options?: { memo_key?: string };
}

export interface AuthorityJson {
  weight_threshold: number;
  account_auths: [string, number][];
  key_auths: [string, number][];
  address_auths: [string, number][];
}

export interface ChainAsset {
  id: string;
  symbol: string;
  precision: number;
}

export interface HeadInfo {
  head_block_number: number;
  head_block_id: string;
  time: string;
}

export async function getHead(): Promise<HeadInfo> {
  return nodeCall('database', 'get_dynamic_global_properties', []) as Promise<HeadInfo>;
}

export async function resolveAccount(input: string): Promise<ChainAccount> {
  const raw = input.trim();
  if (!raw) throw new Error('请填写账户');
  if (/^1\.2\.\d+$/.test(raw)) {
    const rows = await nodeCall('database', 'get_accounts', [[raw]]) as (ChainAccount | null)[];
    const acc = rows?.[0];
    if (!acc) throw new Error(`找不到账户 ${raw}`);
    return acc;
  }
  const acc = await nodeCall('database', 'get_account_by_name', [raw.toLowerCase()]) as ChainAccount | null;
  if (!acc) throw new Error(`找不到账户 ${raw}`);
  return acc;
}

export async function getAccounts(ids: string[]): Promise<Map<string, ChainAccount>> {
  const out = new Map<string, ChainAccount>();
  const unique = [...new Set(ids.filter((id) => /^1\.2\.\d+$/.test(id)))];
  for (let i = 0; i < unique.length; i += 100) {
    const rows = await nodeCall('database', 'get_accounts', [unique.slice(i, i + 100)]) as (ChainAccount | null)[];
    for (const row of rows ?? []) if (row?.id) out.set(row.id, row);
  }
  return out;
}

export async function resolveAsset(input: string): Promise<ChainAsset> {
  const raw = input.trim();
  if (!raw) throw new Error('请填写资产');
  if (/^1\.3\.\d+$/.test(raw)) {
    const rows = await nodeCall('database', 'get_assets', [[raw]]) as (ChainAsset | null)[];
    const asset = rows?.[0];
    if (!asset) throw new Error(`找不到资产 ${raw}`);
    return asset;
  }
  const rows = await nodeCall('database', 'lookup_asset_symbols', [[raw.toUpperCase()]]) as (ChainAsset | null)[];
  const asset = rows?.[0];
  if (!asset) throw new Error(`找不到资产 ${raw}`);
  return asset;
}

export async function getAssets(ids: string[]): Promise<Map<string, ChainAsset>> {
  const out = new Map<string, ChainAsset>();
  const unique = [...new Set(ids.filter((id) => /^1\.3\.\d+$/.test(id)))];
  if (!unique.length) return out;
  const rows = await nodeCall('database', 'get_assets', [unique]) as (ChainAsset | null)[];
  for (const row of rows ?? []) if (row?.id) out.set(row.id, row);
  return out;
}

export async function requiredFee(op: unknown): Promise<{ amount: string; asset_id: string }> {
  const rows = await nodeCall('database', 'get_required_fees', [[op], '1.3.0']) as { amount: string | number; asset_id: string }[];
  const fee = rows?.[0];
  if (!fee) throw new Error('节点没有返回手续费');
  return { amount: String(fee.amount), asset_id: fee.asset_id };
}

export async function keyReferences(pubs: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!pubs.length) return out;
  const rows = await nodeCall('database', 'get_key_references', [pubs]) as string[][];
  pubs.forEach((pub, i) => out.set(pub, rows?.[i] ?? []));
  return out;
}

export async function broadcastTransaction(tx: unknown): Promise<string> {
  const result = await nodeCall('network_broadcast', 'broadcast_transaction_synchronous', [tx]) as { id?: string } | null;
  if (result?.id) return result.id;
  throw new Error('节点没有返回交易 ID');
}

export async function transactionHex(tx: unknown): Promise<string> {
  return nodeCall('database', 'get_transaction_hex', [tx]) as Promise<string>;
}
