/** Read-only helpers for grid positions. Signing stays in the wallet. */
import { chain } from './chain';
import { assetsById, loadFull, type AssetRef } from './data';
import {
  GRID_CATALOG, GRID_SEQ_KEY, decodeGridStorage, markOfOrder, normalizeGridConfig,
  parseGridSeqValue, resolveGridLastSeq,
  type GridConfig, type LiveGridOrder,
} from './grid-v3';

/**
 * quote_per_base means how much quote one unit of base is worth.
 * bitshares-core get_ticker(base, quote).latest is base units per 1 quote.
 * CNY per 1 BTS is therefore get_ticker('CNY', 'BTS').latest, about 0.039.
 * get_ticker('BTS', 'CNY').latest is about 25.64, which is BTS per 1 CNY.
 * get_order_book(base, quote).price uses the same orientation: base per 1 quote.
 */
export function quotePerBaseFromTicker(latest: unknown): string | null {
  const n = Number(latest);
  if (!Number.isFinite(n) || n <= 0) return null;
  return trimPrice(n);
}

export function quotePerBaseFromBook(book: { bids?: Array<{ price?: string }>; asks?: Array<{ price?: string }> } | null | undefined): string | null {
  const bid = Number(book?.bids?.[0]?.price);
  const ask = Number(book?.asks?.[0]?.price);
  const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : bid > 0 ? bid : ask;
  if (!Number.isFinite(mid) || mid <= 0) return null;
  return trimPrice(mid);
}

/** Prefer bid/ask mid when both sides of the book are live; otherwise fall back to last trade. */
export function quotePerBaseFromTickerQuote(ticker: {
  latest?: string;
  highest_bid?: string;
  lowest_ask?: string;
} | null | undefined): string | null {
  const bid = Number(ticker?.highest_bid);
  const ask = Number(ticker?.lowest_ask);
  if (Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask > 0) return trimPrice((bid + ask) / 2);
  return quotePerBaseFromTicker(ticker?.latest);
}

export async function loadPairPrice(base: AssetRef, quote: AssetRef): Promise<string | null> {
  const ticker = await chain.db<{ latest?: string; highest_bid?: string; lowest_ask?: string } | null>('get_ticker', quote.symbol, base.symbol).catch(() => null);
  const fromTicker = quotePerBaseFromTickerQuote(ticker);
  if (fromTicker) return fromTicker;
  const book = await chain.db<{ bids?: Array<{ price?: string }>; asks?: Array<{ price?: string }> }>('get_order_book', quote.symbol, base.symbol, 1).catch(() => null);
  return quotePerBaseFromBook(book);
}

const OP_IDS: Record<string, number> = {
  transfer: 0,
  limit_order_create: 1,
  limit_order_cancel: 2,
  liquidity_pool_deposit: 61,
  custom: 35,
};

export async function estimateRequiredBtsFee(ops: Array<[string, Record<string, unknown>]>): Promise<string | null> {
  try {
    const numeric = ops.map(([name, data]) => {
      const id = OP_IDS[name];
      if (id == null) throw new Error('未知操作');
      return [id, data];
    });
    const fees = await chain.db<Array<{ amount?: string | number }>>('get_required_fees', numeric, '1.3.0');
    const total = (fees || []).reduce((sum, fee) => sum + BigInt(fee?.amount ?? 0), 0n);
    return total.toString();
  } catch {
    return null;
  }
}

export async function estimateGridFees(ops: Array<[string, Record<string, unknown>]>): Promise<string | null> {
  try {
    const numeric = ops.map(([name, data]) => {
      const id = name === 'limit_order_create' ? 1 : name === 'limit_order_cancel' ? 2 : name === 'custom' ? 35 : -1;
      if (id < 0) throw new Error('未知操作');
      return [id, data];
    });
    const fees = await chain.db<Array<{ amount?: string | number }>>('get_required_fees', numeric, '1.3.0');
    const total = (fees || []).reduce((sum, fee) => sum + BigInt(fee?.amount ?? 0), 0n);
    return total.toString();
  } catch {
    return null;
  }
}

const HISTORY_PAGE = 100;
const HISTORY_MAX_PAGES = 40;
const STORAGE_PAGE = 100;
const STORAGE_MAX_PAGES = 20;

export interface GridAccountState {
  configs: GridConfig[];
  lastSeq: number;
}

export async function loadGridConfigs(accountId: string): Promise<GridConfig[]> {
  return (await loadGridAccountState(accountId)).configs;
}

export async function loadGridAccountState(accountId: string): Promise<GridAccountState> {
  const found = new Map<string, GridConfig>();
  let storageSupported = false;
  let counter = 0;
  try {
    let start: string | null = null;
    for (let page = 0; page < STORAGE_MAX_PAGES; page++) {
      const rows = await chain.call<Array<{ id?: string; key?: string; value?: unknown; catalog?: string }>>('custom_operations', 'get_storage_info', [accountId, GRID_CATALOG, null, STORAGE_PAGE, start]);
      storageSupported = true;
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const row of rows) {
        if (start && row.id === start) continue;
        if (row.key === GRID_SEQ_KEY) {
          counter = Math.max(counter, parseGridSeqValue(row.value));
          continue;
        }
        const config = asConfig(row.value, row.key);
        if (config) found.set(config.id, config);
      }
      if (rows.length < STORAGE_PAGE) break;
      const last = rows[rows.length - 1]?.id;
      if (!last || last === start) break;
      start = nextObjectId(last);
    }
  } catch { /* plugin may be absent; history still has the custom operation */ }

  const history = await scanGridHistory();
  if (!storageSupported) {
    for (const [id, config] of history.live) found.set(id, config);
    counter = Math.max(counter, history.counter);
  }
  const configs = [...found.values()];
  return {
    configs,
    lastSeq: resolveGridLastSeq({
      counter: Math.max(counter, history.counter),
      historicalSeqs: history.seqs,
      activeSeqs: configs.map((row) => row.seq),
    }),
  };

  async function scanGridHistory(): Promise<{ live: Map<string, GridConfig>; seqs: number[]; counter: number }> {
    const live = new Map<string, GridConfig>();
    const seqs: number[] = [];
    let histCounter = 0;
    try {
      const events: Array<{ remove: boolean; entries: Array<{ key: string; value: string | null }> }> = [];
      let start = '1.11.0';
      for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
        const rows = await chain.call<Array<{ id?: string; op?: [number, Record<string, unknown>] }>>('history', 'get_account_history', [accountId, '1.11.0', HISTORY_PAGE, start]);
        if (!Array.isArray(rows) || rows.length === 0) break;
        for (const item of rows) {
          if (item?.op?.[0] !== 35) continue;
          const decoded = decodeGridStorage(String(item.op[1]?.data ?? ''));
          if (!decoded || decoded.catalog !== GRID_CATALOG) continue;
          events.push({ remove: decoded.remove, entries: decoded.entries });
          histCounter = Math.max(histCounter, decoded.lastSeq);
          if (decoded.config?.seq) seqs.push(decoded.config.seq);
        }
        if (rows.length < HISTORY_PAGE) break;
        const oldest = rows[rows.length - 1]?.id;
        const n = Number(String(oldest ?? '').split('.')[2]);
        if (!Number.isInteger(n) || n <= 1) break;
        start = `1.11.${n - 1}`;
      }
      for (const event of events.reverse()) {
        for (const entry of event.entries) {
          if (entry.key === GRID_SEQ_KEY) {
            if (event.remove || entry.value == null) continue;
            histCounter = Math.max(histCounter, parseGridSeqValue(entry.value));
            continue;
          }
          if (event.remove || entry.value == null) {
            live.delete(entry.key);
            continue;
          }
          const config = asConfig(entry.value, entry.key);
          if (config) {
            live.set(config.id, config);
            if (config.seq) seqs.push(config.seq);
          }
        }
      }
    } catch { /* history plugin may be absent; counter and live storage still apply */ }
    return { live, seqs, counter: histCounter };
  }
}

function nextObjectId(id: string): string {
  const parts = id.split('.');
  return `${parts[0]}.${parts[1]}.${BigInt(parts[2] ?? '0') + 1n}`;
}

export async function loadLiveGridOrders(accountId: string): Promise<LiveGridOrder[]> {
  const full = await loadFull(accountId);
  const raw = (full.limit_orders as Array<Record<string, unknown>>) ?? [];
  const ids = raw.flatMap((o) => {
    const price = o.sell_price as { base?: { asset_id?: string }; quote?: { asset_id?: string } } | undefined;
    return [String(price?.base?.asset_id ?? ''), String(price?.quote?.asset_id ?? '')];
  });
  await assetsById(ids);
  const out: LiveGridOrder[] = [];
  for (const order of raw) {
    const mark = markOfOrder(order);
    if (mark == null) continue;
    const price = order.sell_price as { base?: { asset_id?: string; amount?: string | number }; quote?: { asset_id?: string; amount?: string | number } } | undefined;
    out.push({
      id: String(order.id ?? ''),
      mark,
      sellAsset: String(price?.base?.asset_id ?? ''),
      sellAmount: String(order.for_sale ?? price?.base?.amount ?? 0),
      receiveAsset: String(price?.quote?.asset_id ?? ''),
      receiveAmount: String(price?.quote?.amount ?? 0),
    });
  }
  return out;
}

function asConfig(value: unknown, key?: string): GridConfig | null {
  if (key === GRID_SEQ_KEY) return null;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const c = parsed as GridConfig;
  if (c.app !== 'cubwallet' || c.kind !== 'grid' || !c.id) return null;
  if (key && c.id !== key) return null;
  return normalizeGridConfig(c).config;
}

export async function loadAccountAssetBalances(accountId: string): Promise<Record<string, string>> {
  const full = await loadFull(accountId);
  const out: Record<string, string> = { '1.3.0': '0' };
  for (const row of (full.balances as Array<{ asset_type?: string; balance?: string | number }>) ?? []) {
    const id = String(row.asset_type ?? '');
    if (/^1\.3\.\d+$/.test(id)) out[id] = String(row.balance ?? 0);
  }
  return out;
}

function trimPrice(n: number): string {
  return n.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
}
