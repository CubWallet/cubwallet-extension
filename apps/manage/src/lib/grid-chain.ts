/** Read-only helpers for grid positions. Signing stays in the wallet. */
import { chain } from './chain';
import { assetsById, loadFull, type AssetRef } from './data';
import {
  GRID_CATALOG, decodeGridStorage, markOfOrder,
  type GridConfig, type LiveGridOrder,
} from './grid-v3';

export async function loadPairPrice(base: AssetRef, quote: AssetRef): Promise<string | null> {
  const ticker = await chain.db<{ latest?: string } | null>('get_ticker', quote.symbol, base.symbol).catch(() => null);
  const latest = Number(ticker?.latest);
  if (Number.isFinite(latest) && latest > 0) return trimPrice(latest);
  const book = await chain.db<{ bids?: Array<{ price?: string }>; asks?: Array<{ price?: string }> }>('get_order_book', quote.symbol, base.symbol, 1).catch(() => null);
  const bid = Number(book?.bids?.[0]?.price);
  const ask = Number(book?.asks?.[0]?.price);
  const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : bid > 0 ? bid : ask;
  if (Number.isFinite(mid) && mid > 0) return trimPrice(mid);
  return null;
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

export async function loadGridConfigs(accountId: string): Promise<GridConfig[]> {
  const found = new Map<string, GridConfig>();
  try {
    const rows = await chain.call<Array<{ key?: string; value?: unknown; catalog?: string }>>('custom_operations', 'get_storage_info', [accountId, GRID_CATALOG, null, 100, null]);
    for (const row of rows || []) {
      const config = asConfig(row.value, row.key);
      if (config) found.set(config.id, config);
    }
  } catch { /* plugin may be absent; history still has the custom operation */ }
  if (found.size) return [...found.values()];
  try {
    const history = await chain.call<Array<{ op?: [number, Record<string, unknown>] }>>('history', 'get_account_history', [accountId, '1.11.0', 100, '1.11.0']);
    for (const item of history || []) {
      if (item?.op?.[0] !== 35) continue;
      const decoded = decodeGridStorage(String(item.op[1]?.data ?? ''));
      if (!decoded || decoded.catalog !== GRID_CATALOG) continue;
      if (decoded.remove) found.delete(decoded.id);
      else if (decoded.config) found.set(decoded.config.id, decoded.config);
    }
  } catch { /* read-only listing can still group live orders by marker */ }
  return [...found.values()];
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
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const c = parsed as GridConfig;
  if (c.app !== 'cubwallet' || c.kind !== 'grid' || !c.id) return null;
  if (key && c.id !== key) return null;
  return c;
}

function trimPrice(n: number): string {
  return n.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
}
