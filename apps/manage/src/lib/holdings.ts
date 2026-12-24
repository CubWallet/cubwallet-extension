import type { PricedBalance } from './valuation';

export interface TicketSlice {
  id: 'tickets';
  symbol: string;
  precision: number;
  amount: string;
  units: number;
  fiat: number | null;
  share: number;
}

/** Recompute holding shares so the denominator includes locked-ticket BTS, matching the donut. */
export function applyTicketShare(
  rows: PricedBalance[],
  ticketFiat: number | null,
  lockedBts: string,
  ticketLabel: string,
): { rows: Array<PricedBalance | TicketSlice>; total: number | null } {
  const priced = rows.map((r) => ({ ...r }));
  const extra = ticketFiat != null && ticketFiat > 0 ? ticketFiat : 0;
  const base = priced.reduce((s, r) => s + (r.fiat ?? 0), 0);
  const total = priced.some((r) => r.fiat != null) || extra > 0 ? base + extra : null;
  const denom = total != null && total > 0 ? total : 0;
  for (const row of priced) row.share = denom > 0 && row.fiat != null ? row.fiat / denom : 0;
  const out: Array<PricedBalance | TicketSlice> = [...priced];
  if (extra > 0) {
    out.push({
      id: 'tickets',
      symbol: ticketLabel,
      precision: 5,
      amount: lockedBts,
      units: Number(lockedBts) / 1e5,
      fiat: extra,
      share: denom > 0 ? extra / denom : 0,
    });
  }
  out.sort((a, b) => (b.fiat ?? -1) - (a.fiat ?? -1) || b.units - a.units);
  return { rows: out, total };
}

/** Asset tab lists spendable balances. Tickets and LP share assets belong in Positions. */
export function overviewAssetHoldings<T extends { id: string }>(
  rows: T[],
  poolShareIds: Iterable<string>,
): T[] {
  const shares = poolShareIds instanceof Set ? poolShareIds : new Set(poolShareIds);
  return rows.filter((row) => row.id !== 'tickets' && !shares.has(row.id));
}

/** Recompute each row share against the account-wide valuation total. */
export function applyAccountTotalShare<T extends { fiat: number | null; share: number }>(
  rows: T[],
  accountTotal: number | null,
): T[] {
  const denom = accountTotal != null && accountTotal > 0 ? accountTotal : 0;
  return rows.map((row) => ({
    ...row,
    share: denom > 0 && row.fiat != null ? row.fiat / denom : 0,
  }));
}

export function formatSharePct(share: number | null | undefined): string {
  if (share == null || !Number.isFinite(share) || share <= 0) return '—';
  return `${(share * 100).toFixed(1)}%`;
}

/** Holdings below one cent, including true zero and unpriced rows, count as dust. */
export const DUST_FIAT_USD = 0.01;

export function isDustHolding(fiat: number | null | undefined): boolean {
  return fiat == null || !Number.isFinite(fiat) || fiat < DUST_FIAT_USD;
}

export function splitDustHoldings<T extends { fiat: number | null }>(rows: T[]): { visible: T[]; dust: T[] } {
  const visible: T[] = [];
  const dust: T[] = [];
  for (const row of rows) {
    if (isDustHolding(row.fiat)) dust.push(row);
    else visible.push(row);
  }
  return { visible, dust };
}
