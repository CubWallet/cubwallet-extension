import {
  MAINNET_CHAIN_ID, assertExpirationWindow, assertSignaturesRecoverable, isExpired, mergeQueueSignatures,
  parseQueueTransaction, sameUnsignedFields, signedJson, type QueueTransaction,
} from './safe-tx';
import { LOCAL_QUEUE_KEY, QUEUE_URL } from './config';

export interface QueueRecord {
  id: string;
  account: string;
  transaction: QueueTransaction;
  createdAt: number;
  updatedAt: number;
  status: 'pending' | 'broadcasted';
  txid?: string;
  broadcastedAt?: number;
}

export function queueConfigured(): boolean {
  return QUEUE_URL.length > 0;
}

async function api(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${QUEUE_URL}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) throw new Error(body.error || `队列服务 HTTP ${res.status}`);
  return body;
}

function readLocal(): QueueRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_QUEUE_KEY);
    const rows = raw ? JSON.parse(raw) as QueueRecord[] : [];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function writeLocal(rows: QueueRecord[]): void {
  localStorage.setItem(LOCAL_QUEUE_KEY, JSON.stringify(rows));
}

function alive(rows: QueueRecord[], nowMs = Date.now()): QueueRecord[] {
  return rows.filter((row) => row.status === 'broadcasted' || !isExpired(row.transaction.expiration, nowMs));
}

export async function listQueue(account: string): Promise<QueueRecord[]> {
  if (queueConfigured()) {
    const body = await api(`/v1/accounts/${account}/transactions`) as { transactions: QueueRecord[] };
    return body.transactions ?? [];
  }
  const rows = alive(readLocal()).filter((row) => row.account === account);
  writeLocal(alive(readLocal()));
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function enqueue(account: string, transaction: unknown): Promise<QueueRecord> {
  const parsed = parseQueueTransaction(transaction);
  assertSignaturesRecoverable(MAINNET_CHAIN_ID, parsed.bytes, parsed.tx.signatures);
  assertExpirationWindow(parsed.tx.expiration);
  if (queueConfigured()) {
    return api('/v1/transactions', { method: 'POST', body: JSON.stringify({ account, transaction: signedJson(parsed.tx, parsed.tx.signatures) }) }) as Promise<QueueRecord>;
  }
  const rows = alive(readLocal());
  const existing = rows.find((row) => row.id === parsed.txid);
  const now = Date.now();
  if (existing) {
    if (existing.account !== account) throw new Error('这笔交易已在其他账户队列中');
    if (!sameUnsignedFields(existing.transaction, parsed.tx)) throw new Error('交易字段与队列中的记录不一致');
    existing.transaction = signedJson(existing.transaction, mergeQueueSignatures(existing.transaction.signatures, parsed.tx.signatures));
    existing.updatedAt = now;
    writeLocal(rows);
    return existing;
  }
  const record: QueueRecord = {
    id: parsed.txid,
    account,
    transaction: signedJson(parsed.tx, parsed.tx.signatures),
    createdAt: now,
    updatedAt: now,
    status: 'pending',
  };
  rows.push(record);
  writeLocal(rows);
  return record;
}

export async function addSignatures(id: string, signatures: string[], transaction?: unknown): Promise<QueueRecord> {
  if (queueConfigured()) {
    return api(`/v1/transactions/${id}/signatures`, { method: 'POST', body: JSON.stringify({ signatures, transaction }) }) as Promise<QueueRecord>;
  }
  const rows = alive(readLocal());
  const record = rows.find((row) => row.id === id);
  if (!record) throw new Error('交易不存在');
  if (transaction != null) {
    const parsed = parseQueueTransaction(transaction);
    if (parsed.txid !== record.id || !sameUnsignedFields(record.transaction, parsed.tx)) throw new Error('不能改写交易字段，只能追加签名');
  }
  const parsed = parseQueueTransaction(record.transaction);
  assertSignaturesRecoverable(MAINNET_CHAIN_ID, parsed.bytes, signatures);
  record.transaction = signedJson(record.transaction, mergeQueueSignatures(record.transaction.signatures, signatures));
  record.updatedAt = Date.now();
  writeLocal(rows);
  return record;
}

export async function markBroadcasted(id: string, txid: string): Promise<QueueRecord> {
  if (queueConfigured()) {
    return api(`/v1/transactions/${id}/broadcasted`, { method: 'POST', body: JSON.stringify({ txid }) }) as Promise<QueueRecord>;
  }
  const rows = alive(readLocal());
  const record = rows.find((row) => row.id === id);
  if (!record) throw new Error('交易不存在');
  if (txid !== record.id) throw new Error('txid 与交易不匹配');
  record.status = 'broadcasted';
  record.txid = txid;
  record.broadcastedAt = Date.now();
  record.updatedAt = Date.now();
  writeLocal(rows);
  return record;
}

export function exportLocalQueue(): string {
  return JSON.stringify({ version: 1, transactions: alive(readLocal()) }, null, 2);
}

export async function importLocalQueue(text: string): Promise<number> {
  let raw: { transactions?: unknown } | unknown[];
  try { raw = JSON.parse(text) as { transactions?: unknown } | unknown[]; }
  catch { throw new Error('队列 JSON 无法解析'); }
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { transactions?: unknown }).transactions) ? (raw as { transactions: unknown[] }).transactions : null;
  if (!list) throw new Error('导入内容必须是队列 JSON');
  let n = 0;
  for (const item of list) {
    const row = item as { account?: string; transaction?: unknown };
    if (!row?.account || !row.transaction) throw new Error('队列记录缺少 account 或 transaction');
    await enqueue(row.account, row.transaction);
    n += 1;
  }
  return n;
}
