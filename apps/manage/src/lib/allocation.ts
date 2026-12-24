/**
 * Overview allocation: available balances, pool shares converted to A/B,
 * locked orders, smartcoin net collateral, vesting and tickets.
 */
import { chain } from './chain';
import { assetsById, loadFull, type AssetRef, type CallRow, type OverviewData, type PoolShareRow } from './data';
import { loadFiatPrices, ticketFiatFromLocked, type Fiat } from './valuation';
import { manageChain } from './chain-client';
import { loadAccountTickets, loadVestingBalances } from '../../../../src/background/extra-data';

export type AllocationId = 'available' | 'pools' | 'orders' | 'smartcoin' | 'vesting' | 'tickets';

export interface AllocationSlice {
  id: AllocationId;
  fiat: number;
  share: number;
}

export interface AllocationInput {
  availableFiat: number;
  poolFiat: number;
  orderFiat: number;
  smartcoinFiat: number;
  vestingFiat: number;
  ticketFiat: number;
}

export function splitAllocation(input: AllocationInput): { slices: AllocationSlice[]; total: number } {
  const raw: Array<[AllocationId, number]> = [
    ['available', Math.max(0, input.availableFiat)],
    ['pools', Math.max(0, input.poolFiat)],
    ['orders', Math.max(0, input.orderFiat)],
    ['smartcoin', input.smartcoinFiat],
    ['vesting', Math.max(0, input.vestingFiat)],
    ['tickets', Math.max(0, input.ticketFiat)],
  ];
  const positive = raw.reduce((s, [, v]) => s + Math.max(0, v), 0);
  const total = raw.reduce((s, [, v]) => s + v, 0);
  const denom = positive > 0 ? positive : 0;
  return {
    total,
    slices: raw.map(([id, fiat]) => ({ id, fiat, share: denom > 0 ? Math.max(0, fiat) / denom : 0 })),
  };
}

/** Convert pool shares into the underlying A/B amounts using current reserves. */
export function poolShareUnderlying(input: {
  shares: bigint;
  supply: bigint;
  balanceA: bigint;
  balanceB: bigint;
}): { amountA: bigint; amountB: bigint } {
  if (input.shares <= 0n || input.supply <= 0n) return { amountA: 0n, amountB: 0n };
  return {
    amountA: (input.balanceA * input.shares) / input.supply,
    amountB: (input.balanceB * input.shares) / input.supply,
  };
}

async function fiatOf(rows: Array<AssetRef & { amount: string }>, currency: Fiat): Promise<number> {
  if (!rows.length) return 0;
  const priced = await loadFiatPrices(rows.filter((r) => r.amount !== '0'), currency).catch(() => null);
  return priced?.rows.reduce((s, r) => s + (r.fiat ?? 0), 0) ?? 0;
}

async function shareSupplies(shareIds: string[]): Promise<Map<string, bigint>> {
  const uniq = [...new Set(shareIds.filter((id) => /^1\.3\.\d+$/.test(id)))];
  const out = new Map<string, bigint>();
  if (!uniq.length) return out;
  const assets = await chain.db<Array<Record<string, unknown> | null>>('get_assets', uniq);
  const dynIds = (assets || []).map((a) => String(a?.dynamic_asset_data_id ?? '')).filter(Boolean);
  const dyns = dynIds.length ? await chain.db<Array<Record<string, unknown> | null>>('get_objects', dynIds) : [];
  (assets || []).forEach((asset) => {
    if (!asset?.id) return;
    const dynId = String(asset.dynamic_asset_data_id ?? '');
    const dynIndex = dynIds.indexOf(dynId);
    const dyn = dynIndex >= 0 ? dyns[dynIndex] : null;
    out.set(String(asset.id), BigInt(String(dyn?.current_supply ?? 0)));
  });
  return out;
}

export async function loadAllocation(accountId: string, overview: OverviewData, currency: Fiat, ticketFiat: number | null): Promise<{ slices: AllocationSlice[]; total: number }> {
  const shareIds = new Set(overview.pools.map((p) => p.share.id));
  const availableRows = overview.balances.filter((b) => !shareIds.has(b.id));
  const availableFiat = await fiatOf(availableRows, currency);

  const poolRows = await convertPools(overview.pools);
  const poolFiat = await fiatOf(poolRows, currency);

  const orderRows = overview.orders.map((o) => ({
    id: '',
    symbol: o.sellSymbol,
    precision: o.sellPrecision,
    amount: o.sell,
  }));
  const full = await loadFull(accountId);
  const ordersRaw = (full.limit_orders as Array<Record<string, unknown>>) ?? [];
  const orderAssets = await assetsById(ordersRaw.map((o) => String((o.sell_price as { base?: { asset_id?: string } } | undefined)?.base?.asset_id ?? '')));
  const locked: Array<AssetRef & { amount: string }> = ordersRaw.map((o) => {
    const sellId = String((o.sell_price as { base?: { asset_id?: string } } | undefined)?.base?.asset_id ?? '');
    const meta = orderAssets[sellId] ?? { id: sellId, symbol: sellId, precision: 5 };
    const price = o.sell_price as { base?: { amount?: string | number } } | undefined;
    return { ...meta, amount: String(o.for_sale ?? price?.base?.amount ?? 0) };
  });
  const orderFiat = await fiatOf(locked.length ? locked : orderRows.filter((r) => r.id), currency);

  const smartRows: Array<AssetRef & { amount: string }> = [];
  let debtFiat = 0;
  for (const call of overview.calls) {
    smartRows.push({ ...call.backing, amount: call.collateral });
  }
  const colFiat = await fiatOf(smartRows, currency);
  const debtRows = overview.calls.map((c: CallRow) => ({ ...c.debt, amount: c.debtAmount }));
  debtFiat = await fiatOf(debtRows, currency);
  const smartcoinFiat = overview.calls.length ? colFiat - debtFiat : 0;

  const vesting = await loadVestingBalances(manageChain, accountId).catch(() => ({ rows: [] as Array<{ assetId: string; symbol: string; precision: number; total: string }> }));
  const vestingFiat = await fiatOf(vesting.rows.map((r) => ({ id: r.assetId, symbol: r.symbol, precision: r.precision, amount: r.total })), currency);

  let tickets = ticketFiat ?? 0;
  if (ticketFiat == null) {
    const book = await loadAccountTickets(manageChain, accountId).catch(() => ({ tickets: [] as Array<{ amount: string }> }));
    const lockedBts = book.tickets.reduce((s, t) => s + BigInt(t.amount || '0'), 0n);
    tickets = (await ticketFiatFromLocked(lockedBts.toString(), currency)) ?? 0;
  }

  return splitAllocation({ availableFiat, poolFiat, orderFiat, smartcoinFiat, vestingFiat, ticketFiat: tickets });
}

async function convertPools(pools: PoolShareRow[]): Promise<Array<AssetRef & { amount: string }>> {
  if (!pools.length) return [];
  try {
    const objs = await chain.db<Array<Record<string, unknown> | null>>('get_objects', pools.map((p) => p.poolId));
    const supplies = await shareSupplies(pools.map((p) => p.share.id));
    const rows: Array<AssetRef & { amount: string }> = [];
    pools.forEach((pool, i) => {
      const obj = objs?.[i];
      const converted = poolShareUnderlying({
        shares: BigInt(pool.shares || '0'),
        supply: supplies.get(pool.share.id) ?? 0n,
        balanceA: BigInt(String(obj?.balance_a ?? 0)),
        balanceB: BigInt(String(obj?.balance_b ?? 0)),
      });
      rows.push(
        { ...pool.assetA, amount: converted.amountA.toString() },
        { ...pool.assetB, amount: converted.amountB.toString() },
      );
    });
    return rows;
  } catch {
    return [];
  }
}
