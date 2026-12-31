/** 本地持久化：优先 IndexedDB，其次 localStorage，测试环境退回内存。会话数据始终只放内存。 */

export interface KeyValueBackend {
  load(): Promise<Record<string, unknown>>;
  save(data: Record<string, unknown>): Promise<void>;
}

export function memoryBackend(initial: Record<string, unknown> = {}): KeyValueBackend {
  let data = { ...initial };
  return {
    async load() { return { ...data }; },
    async save(next) { data = { ...next }; },
  };
}

export function localStorageBackend(prefix = 'cubwallet.android.local.'): KeyValueBackend {
  return {
    async load() {
      const out: Record<string, unknown> = {};
      if (typeof localStorage === 'undefined') return out;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        try { out[k.slice(prefix.length)] = JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { /* skip broken row */ }
      }
      return out;
    },
    async save(data) {
      if (typeof localStorage === 'undefined') return;
      const keep = new Set(Object.keys(data).map((k) => prefix + k));
      const drop: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix) && !keep.has(k)) drop.push(k);
      }
      for (const k of drop) localStorage.removeItem(k);
      for (const [k, v] of Object.entries(data)) localStorage.setItem(prefix + k, JSON.stringify(v));
    },
  };
}

const IDB_NAME = 'cubwallet-android';
const IDB_STORE = 'local';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
  });
}

export function indexedDbBackend(): KeyValueBackend {
  return {
    async load() {
      const db = await openDb();
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).get('snapshot');
          req.onsuccess = () => resolve((req.result as Record<string, unknown>) ?? {});
          req.onerror = () => reject(req.error ?? new Error('indexedDB read failed'));
        });
      } finally {
        db.close();
      }
    },
    async save(data) {
      const db = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(data, 'snapshot');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('indexedDB write failed'));
        });
      } finally {
        db.close();
      }
    },
  };
}

export async function defaultLocalBackend(): Promise<KeyValueBackend> {
  if (typeof indexedDB !== 'undefined') {
    try {
      const backend = indexedDbBackend();
      await backend.load();
      return backend;
    } catch {
      /* fall through */
    }
  }
  if (typeof localStorage !== 'undefined') return localStorageBackend();
  return memoryBackend();
}
