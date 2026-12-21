/**
 * 多签待签队列。只保存交易 JSON 和签名，不接触私钥，也不代为广播。
 */
import {
  ACCOUNT_ID, MAINNET_CHAIN_ID, assertExpirationWindow, assertSignaturesRecoverable, isExpired, mergeQueueSignatures,
  parseChainTimeMs, parseQueueTransaction, sameUnsignedFields, signedJson,
} from '../../../apps/safe/src/lib/safe-tx';
import { accountIndexKey, txKey, type KvLike, type QueueRecord } from './store';

export const MAX_BODY_BYTES = 64 * 1024;
export const RATE_LIMIT_PER_MINUTE = 60;
export const ALLOWED_ORIGIN = 'https://cubwallet.github.io';

export interface HandlerEnv {
  SAFE_QUEUE: KvLike;
  CHAIN_ID?: string;
  PREFIX?: string;
}

export interface HandlerOptions {
  nowMs?: number;
  clientIp?: string;
}

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function corsOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (origin === ALLOWED_ORIGIN) return origin;
  if (LOCAL_ORIGIN.test(origin)) return origin;
  return null;
}

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = corsOrigin(origin);
  if (!allowed) return {};
  return {
    'access-control-allow-origin': allowed,
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'vary': 'Origin',
  };
}

function json(status: number, body: unknown, origin: string | null, extra?: Record<string, string>): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...corsHeaders(origin),
    ...extra,
  };
  // Fetch / Cloudflare Workers 不允许 204、205、304 带响应体。
  if (NULL_BODY_STATUSES.has(status)) return new Response(null, { status, headers });
  return new Response(JSON.stringify(body), { status, headers });
}

function noContent(origin: string | null): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'cache-control': 'no-store',
      ...corsHeaders(origin),
    },
  });
}

function error(status: number, message: string, origin: string | null): Response {
  return json(status, { error: message }, origin);
}

async function readBody(request: Request): Promise<unknown> {
  const length = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) throw Object.assign(new Error('请求体过大'), { status: 413 });
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) throw Object.assign(new Error('请求体过大'), { status: 413 });
  if (!buf.byteLength) return {};
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    throw Object.assign(new Error('JSON 无效'), { status: 400 });
  }
}

async function rateLimit(kv: KvLike, ip: string, nowMs: number): Promise<boolean> {
  const minute = Math.floor(nowMs / 60000);
  const key = `rl:${ip || 'unknown'}:${minute}`;
  const current = Number((await kv.get(key)) ?? '0');
  if (current >= RATE_LIMIT_PER_MINUTE) return false;
  await kv.put(key, String(current + 1), { expirationTtl: 120 });
  return true;
}

function ttlFor(expiration: string, nowMs: number): number {
  const left = Math.ceil((parseChainTimeMs(expiration) - nowMs) / 1000) + 3600;
  return Math.max(60, Math.min(left, 86400 + 3600));
}

async function loadRecord(kv: KvLike, id: string): Promise<QueueRecord | null> {
  const raw = await kv.get(txKey(id));
  if (!raw) return null;
  return JSON.parse(raw) as QueueRecord;
}

async function saveRecord(kv: KvLike, record: QueueRecord, nowMs: number): Promise<void> {
  const ttl = ttlFor(record.transaction.expiration, nowMs);
  await kv.put(txKey(record.id), JSON.stringify(record), { expirationTtl: ttl });
  await kv.put(accountIndexKey(record.account, record.id), record.id, { expirationTtl: ttl });
}

async function dropRecord(kv: KvLike, record: QueueRecord): Promise<void> {
  await kv.delete(txKey(record.id));
  await kv.delete(accountIndexKey(record.account, record.id));
}

async function listPrefix(kv: KvLike, prefix: string): Promise<string[]> {
  const names: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const listed = await kv.list({ prefix, cursor });
    for (const key of listed.keys) names.push(key.name);
    if (listed.list_complete) return names;
    if (!listed.cursor || listed.cursor === cursor) return names;
    cursor = listed.cursor;
  }
  return names;
}

async function listAccount(kv: KvLike, account: string, nowMs: number): Promise<QueueRecord[]> {
  const prefix = `acct:${account}:`;
  const names = await listPrefix(kv, prefix);
  const out: QueueRecord[] = [];
  for (const name of names) {
    const id = name.slice(prefix.length);
    const record = await loadRecord(kv, id);
    if (!record) {
      await kv.delete(name);
      continue;
    }
    if (isExpired(record.transaction.expiration, nowMs) && record.status !== 'broadcasted') {
      await dropRecord(kv, record);
      continue;
    }
    out.push(record);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

function chainOf(env: HandlerEnv): { chainId: string; prefix: string } {
  return { chainId: env.CHAIN_ID || MAINNET_CHAIN_ID, prefix: env.PREFIX || 'BTS' };
}

export async function handleSafeQueue(request: Request, env: HandlerEnv, options: HandlerOptions = {}): Promise<Response> {
  const origin = request.headers.get('origin');
  const nowMs = options.nowMs ?? Date.now();
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    if (!corsOrigin(origin) && origin) return error(403, '来源不被允许', origin);
    return noContent(origin);
  }

  if (!(await rateLimit(env.SAFE_QUEUE, options.clientIp ?? request.headers.get('cf-connecting-ip') ?? 'unknown', nowMs))) {
    return error(429, '请求过于频繁，请稍后再试', origin);
  }

  try {
    if (request.method === 'GET' && url.pathname === '/health') {
      return json(200, { ok: true }, origin);
    }

    const listMatch = /^\/v1\/accounts\/(1\.2\.\d+)\/transactions$/.exec(url.pathname);
    if (request.method === 'GET' && listMatch) {
      const rows = await listAccount(env.SAFE_QUEUE, listMatch[1]!, nowMs);
      return json(200, { transactions: rows }, origin);
    }

    const oneMatch = /^\/v1\/transactions\/([0-9a-f]{40})$/.exec(url.pathname);
    if (request.method === 'GET' && oneMatch) {
      const record = await loadRecord(env.SAFE_QUEUE, oneMatch[1]!);
      if (!record) return error(404, '交易不存在', origin);
      if (isExpired(record.transaction.expiration, nowMs) && record.status !== 'broadcasted') {
        await dropRecord(env.SAFE_QUEUE, record);
        return error(404, '交易已过期', origin);
      }
      return json(200, record, origin);
    }

    if (request.method === 'POST' && url.pathname === '/v1/transactions') {
      const body = await readBody(request) as { account?: unknown; transaction?: unknown };
      const account = String(body.account ?? '');
      if (!ACCOUNT_ID.test(account)) return error(400, '多签账户必须是 1.2.x', origin);
      const { chainId, prefix } = chainOf(env);
      const parsed = parseQueueTransaction(body.transaction, prefix);
      try { assertExpirationWindow(parsed.tx.expiration, nowMs); }
      catch (e) { return error(400, (e as Error).message, origin); }
      assertSignaturesRecoverable(chainId, parsed.bytes, parsed.tx.signatures, prefix);
      const existing = await loadRecord(env.SAFE_QUEUE, parsed.txid);
      if (existing) {
        if (existing.account !== account) return error(409, '这笔交易已在其他账户队列中', origin);
        if (!sameUnsignedFields(existing.transaction, parsed.tx)) return error(409, '交易字段与队列中的记录不一致', origin);
        const merged = mergeQueueSignatures(existing.transaction.signatures, parsed.tx.signatures);
        assertSignaturesRecoverable(chainId, parsed.bytes, merged, prefix);
        const next: QueueRecord = {
          ...existing,
          transaction: signedJson(existing.transaction, merged),
          updatedAt: nowMs,
        };
        await saveRecord(env.SAFE_QUEUE, next, nowMs);
        return json(200, next, origin);
      }
      const record: QueueRecord = {
        id: parsed.txid,
        account,
        transaction: signedJson(parsed.tx, parsed.tx.signatures),
        createdAt: nowMs,
        updatedAt: nowMs,
        status: 'pending',
      };
      await saveRecord(env.SAFE_QUEUE, record, nowMs);
      return json(201, record, origin);
    }

    const sigMatch = /^\/v1\/transactions\/([0-9a-f]{40})\/signatures$/.exec(url.pathname);
    if (request.method === 'POST' && sigMatch) {
      const record = await loadRecord(env.SAFE_QUEUE, sigMatch[1]!);
      if (!record) return error(404, '交易不存在', origin);
      if (isExpired(record.transaction.expiration, nowMs) && record.status !== 'broadcasted') {
        await dropRecord(env.SAFE_QUEUE, record);
        return error(410, '交易已过期', origin);
      }
      if (record.status === 'broadcasted') return error(409, '交易已上链', origin);
      const body = await readBody(request) as { signatures?: unknown; transaction?: unknown };
      const { chainId, prefix } = chainOf(env);
      if (body.transaction != null) {
        const parsed = parseQueueTransaction(body.transaction, prefix);
        if (parsed.txid !== record.id || !sameUnsignedFields(record.transaction, parsed.tx)) {
          return error(409, '不能改写交易字段，只能追加签名', origin);
        }
      }
      const incoming = Array.isArray(body.signatures) ? body.signatures.map((s) => String(s)) : [];
      if (!incoming.length) return error(400, 'signatures 不能为空', origin);
      const parsedExisting = parseQueueTransaction(record.transaction, prefix);
      assertSignaturesRecoverable(chainId, parsedExisting.bytes, incoming, prefix);
      const merged = mergeQueueSignatures(record.transaction.signatures, incoming);
      const next: QueueRecord = {
        ...record,
        transaction: signedJson(record.transaction, merged),
        updatedAt: nowMs,
      };
      await saveRecord(env.SAFE_QUEUE, next, nowMs);
      return json(200, next, origin);
    }

    const doneMatch = /^\/v1\/transactions\/([0-9a-f]{40})\/broadcasted$/.exec(url.pathname);
    if (request.method === 'POST' && doneMatch) {
      const record = await loadRecord(env.SAFE_QUEUE, doneMatch[1]!);
      if (!record) return error(404, '交易不存在', origin);
      const body = await readBody(request) as { txid?: unknown };
      const txid = String(body.txid ?? '').toLowerCase();
      if (txid !== record.id) return error(400, 'txid 与交易不匹配', origin);
      const next: QueueRecord = {
        ...record,
        status: 'broadcasted',
        txid,
        broadcastedAt: nowMs,
        updatedAt: nowMs,
      };
      await saveRecord(env.SAFE_QUEUE, next, nowMs);
      return json(200, next, origin);
    }

    return error(404, '接口不存在', origin);
  } catch (e) {
    const status = typeof (e as { status?: number }).status === 'number' ? (e as { status: number }).status : 400;
    return error(status, (e as Error).message || '请求无效', origin);
  }
}
