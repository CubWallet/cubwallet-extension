/**
 * Map chain objects into the rows the pool / ticket / samet-fund pickers show.
 */

export interface PoolChoice {
  id: string;
  assetA: string;
  assetB: string;
  shareAsset: string;
  symbolA: string;
  symbolB: string;
  shareSymbol: string;
  label: string;
  held: boolean;
}

export interface TicketChoice {
  id: string;
  account: string;
  targetType: number;
  currentType: number;
  amount: string;
  assetId: string;
  status?: string;
  nextAutoUpdateTime?: string;
  nextTypeDowngradeTime?: string;
}

const TICKET_TYPE_IDS: Record<string, number> = {
  liquid: 0,
  lock_180_days: 1,
  lock_360_days: 2,
  lock_720_days: 3,
  lock_forever: 4,
};

/** Chain APIs return ticket types as names such as `lock_forever`; older objects may use 0–4. */
export function ticketTypeId(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4) return value;
  const raw = String(value ?? '').trim();
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    if (n >= 0 && n <= 4) return n;
  }
  return TICKET_TYPE_IDS[raw] ?? Number.NaN;
}

export interface FundChoice {
  id: string;
  owner: string;
  assetId: string;
  balance: string;
  feeRate: number;
  symbol?: string;
  precision?: number;
}

type Sym = { symbol?: string };

export function mapPoolChoices(
  pools: { id?: string; asset_a?: string; asset_b?: string; share_asset?: string }[],
  assets: Record<string, Sym>,
  heldShareIds: Iterable<string>,
): PoolChoice[] {
  const held = new Set(heldShareIds);
  const out: PoolChoice[] = [];
  const seen = new Set<string>();
  for (const p of pools) {
    const id = String(p?.id ?? '');
    if (!/^1\.19\.\d+$/.test(id) || seen.has(id)) continue;
    const assetA = String(p.asset_a ?? '');
    const assetB = String(p.asset_b ?? '');
    const shareAsset = String(p.share_asset ?? '');
    if (!assetA || !assetB || !shareAsset) continue;
    seen.add(id);
    const symbolA = assets[assetA]?.symbol || assetA;
    const symbolB = assets[assetB]?.symbol || assetB;
    const shareSymbol = assets[shareAsset]?.symbol || shareAsset;
    out.push({
      id, assetA, assetB, shareAsset, symbolA, symbolB, shareSymbol,
      label: `${symbolA} / ${symbolB}`,
      held: held.has(shareAsset),
    });
  }
  out.sort((a, b) => Number(b.held) - Number(a.held) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  return out;
}

export function filterPoolChoices(rows: PoolChoice[], query: string): PoolChoice[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) =>
    r.id.toLowerCase().includes(q)
    || r.label.toLowerCase().includes(q)
    || r.symbolA.toLowerCase().includes(q)
    || r.symbolB.toLowerCase().includes(q)
    || r.shareSymbol.toLowerCase().includes(q)
    || r.shareAsset.toLowerCase().includes(q));
}

export function mapTickets(raw: any[]): TicketChoice[] {
  const out: TicketChoice[] = [];
  for (const o of raw ?? []) {
    const id = String(o?.id ?? '');
    if (!/^1\.18\.\d+$/.test(id)) continue;
    const amount = o.amount;
    const assetId = typeof amount === 'object' && amount ? String(amount.asset_id ?? '1.3.0') : '1.3.0';
    const sat = typeof amount === 'object' && amount ? String(amount.amount ?? '0') : String(amount ?? '0');
    out.push({
      id,
      account: String(o.account ?? ''),
      targetType: ticketTypeId(o.target_type ?? 0),
      currentType: ticketTypeId(o.current_type ?? o.target_type ?? 0),
      amount: sat,
      assetId,
      status: o.status != null ? String(o.status) : undefined,
      nextAutoUpdateTime: o.next_auto_update_time != null ? String(o.next_auto_update_time) : undefined,
      nextTypeDowngradeTime: o.next_type_downgrade_time != null ? String(o.next_type_downgrade_time) : undefined,
    });
  }
  return out;
}

export function mapSametFunds(raw: any[]): FundChoice[] {
  const out: FundChoice[] = [];
  for (const o of raw ?? []) {
    const id = String(o?.id ?? '');
    if (!/^1\.20\.\d+$/.test(id)) continue;
    const rate = Number(o.fee_rate ?? 0);
    out.push({
      id,
      owner: String(o.owner_account ?? ''),
      assetId: String(o.asset_type ?? ''),
      balance: String(o.balance ?? '0'),
      feeRate: Number.isFinite(rate) ? rate : 0,
    });
  }
  return out;
}
