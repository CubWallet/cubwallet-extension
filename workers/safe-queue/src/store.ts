import type { QueueTransaction } from '../../../apps/safe/src/lib/safe-tx';

export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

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

export function txKey(id: string): string {
  return `tx:${id}`;
}

export function accountIndexKey(account: string, id: string): string {
  return `acct:${account}:${id}`;
}

export class MemoryKv implements KvLike {
  private readonly data = new Map<string, { value: string; expiresAt?: number }>();

  constructor(private readonly pageSize = Number.POSITIVE_INFINITY) {}

  async get(key: string): Promise<string | null> {
    const row = this.data.get(key);
    if (!row) return null;
    if (row.expiresAt != null && row.expiresAt <= Date.now()) {
      this.data.delete(key);
      return null;
    }
    return row.value;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const expiresAt = options?.expirationTtl ? Date.now() + options.expirationTtl * 1000 : undefined;
    this.data.set(key, { value, expiresAt });
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async list(options?: { prefix?: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }> {
    const prefix = options?.prefix ?? '';
    const all = [...this.data.keys()].filter((name) => name.startsWith(prefix)).sort();
    const start = options?.cursor ? Number(options.cursor) : 0;
    const size = Number.isFinite(this.pageSize) ? this.pageSize : all.length;
    const slice = all.slice(start, start + size);
    const next = start + slice.length;
    const list_complete = next >= all.length;
    return {
      keys: slice.map((name) => ({ name })),
      list_complete,
      cursor: list_complete ? undefined : String(next),
    };
  }
}
