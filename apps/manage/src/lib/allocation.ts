/**
 * Overview allocation: available balances, pool shares converted to A/B,
 * locked orders, smartcoin net collateral, vesting and tickets.
 */
import { assetsById, loadFull, type AssetRef, type CallRow, type OverviewData } from './data';
import { loadFiatPrices, ticketFiatFromLocked, type Fiat } from './valuation';
import { loadPoolShareValuations, poolFiatTotal } from './pool-value';
import { manageChain } from './chain-client';
import { loadAccountTickets, loadVestingBalances } from '../../../../src/background/extra-data';

export { poolShareUnderlying } from './pool-value';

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

export function isZeroAllocationSlice(slice: Pick<AllocationSlice, 'fiat' | 'share'>): boolean {
  const fiat = Number(slice.fiat);
  const share = Number(slice.share);
  const fiatZero = !Number.isFinite(fiat) || Math.abs(fiat) < 0.005;
  const shareZero = !Number.isFinite(share) || Math.abs(share) < 0.0005;
  return fiatZero && shareZero;
}

export function splitZeroAllocation<T extends Pick<AllocationSlice, 'fiat' | 'share'>>(
  slices: T[],
  showZeros: boolean,
): { visible: T[]; hidden: T[] } {
  if (showZeros) return { visible: slices, hidden: [] };
  const visible: T[] = [];
  const hidden: T[] = [];
  for (const slice of slices) {
    if (isZeroAllocationSlice(slice)) hidden.push(slice);
    else visible.push(slice);
  }
  return { visible, hidden };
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

async function fiatOf(rows: Array<AssetRef & { amount: string }>, currency: Fiat): Promise<number> {
  if (!rows.length) return 0;
  const priced = await loadFiatPrices(rows.filter((r) => r.amount !== '0'), currency).catch(() => null);
  return priced?.rows.reduce((s, r) => s + (r.fiat ?? 0), 0) ?? 0;
}

export async function loadAllocation(accountId: string, overview: OverviewData, currency: Fiat, ticketFiat: number | null): Promise<{ slices: AllocationSlice[]; total: number }> {
  const shareIds = new Set(overview.pools.map((p) => p.share.id));
  const availableRows = overview.balances.filter((b) => !shareIds.has(b.id));
  const availableFiat = await fiatOf(availableRows, currency);

  const poolFiat = poolFiatTotal(await loadPoolShareValuations(overview.pools, currency).catch(() => []));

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
