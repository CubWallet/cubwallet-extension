import { chain } from './chain';
import { accountsById, assetsById, loadFull, type AccountRef, type AssetRef } from './data';
import { pendingSettleAmount, pendingSettleAssetId } from '../../../../src/lib/holder-ops';

export interface WithdrawPermView {
  id: string;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  assetId: string;
  symbol: string;
  precision: number;
  limit: string;
  claimed: string;
  periodSec: number;
  periodsUntilExpiration: number;
  periodStart: string;
  expiration: string;
}

export interface CustomAuthView {
  id: string;
  account: string;
  enabled: boolean;
  validFrom: string;
  validTo: string;
  operationType: number;
  auth: Record<string, unknown>;
}

export interface PendingSettleRow {
  id: string;
  amount: string;
  settlementDate: string;
  assetId: string;
}

function asRows(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x) => x && typeof x === 'object') as Record<string, unknown>[];
}

async function hydrateWithdraw(idsOrRows: unknown): Promise<WithdrawPermView[]> {
  const rows = asRows(idsOrRows);
  const ids = Array.isArray(idsOrRows) ? idsOrRows.map((x) => typeof x === 'string' ? x : String((x as { id?: string })?.id ?? '')).filter((id) => /^1\.12\.\d+$/.test(id)) : [];
  let objects = rows.filter((r) => r.id);
  if (!objects.length && ids.length) {
    const got = await chain.db<Array<Record<string, unknown> | null>>('get_objects', ids);
    objects = (got || []).filter((x): x is Record<string, unknown> => !!x?.id);
  }
  const accIds = objects.flatMap((o) => [String(o.withdraw_from_account ?? ''), String(o.authorized_account ?? '')]);
  const names = await accountsById(accIds).catch(() => ({} as Record<string, AccountRef>));
  const assetIds = objects.map((o) => String((o.withdrawal_limit as { asset_id?: string } | undefined)?.asset_id ?? ''));
  const assets = await assetsById(assetIds).catch(() => ({} as Record<string, AssetRef>));
  return objects.map((o) => {
    const limit = (o.withdrawal_limit ?? {}) as { amount?: string; asset_id?: string };
    const assetId = String(limit.asset_id ?? '');
    const asset = assets[assetId];
    const from = String(o.withdraw_from_account ?? '');
    const to = String(o.authorized_account ?? '');
    return {
      id: String(o.id),
      from, fromName: names[from]?.name ?? from,
      to, toName: names[to]?.name ?? to,
      assetId, symbol: asset?.symbol ?? assetId, precision: asset?.precision ?? 5,
      limit: String(limit.amount ?? 0),
      claimed: String(o.claimed_this_period ?? 0),
      periodSec: Number(o.withdrawal_period_sec ?? 0),
      periodsUntilExpiration: Number(o.periods_until_expiration ?? 0),
      periodStart: String(o.period_start_time ?? ''),
      expiration: String(o.expiration ?? ''),
    };
  });
}

export async function loadWithdrawPermissions(accountId: string): Promise<{ given: WithdrawPermView[]; received: WithdrawPermView[]; note?: string }> {
  try {
    const full = await loadFull(accountId);
    const given = await hydrateWithdraw(full.withdraws_from ?? full.withdraw_from ?? []);
    const received = await hydrateWithdraw(full.withdraws_to ?? full.withdraw_to ?? []);
    if (given.length || received.length) return { given, received };
  } catch { /* try dedicated APIs */ }
  try {
    const [from, to] = await Promise.all([
      chain.db<unknown>('get_withdraw_permissions_by_giver', accountId, '1.12.0', 100),
      chain.db<unknown>('get_withdraw_permissions_by_recipient', accountId, '1.12.0', 100),
    ]);
    return { given: await hydrateWithdraw(from), received: await hydrateWithdraw(to) };
  } catch (e) {
    return { given: [], received: [], note: (e as Error).message };
  }
}

export async function loadCustomAuthorities(accountId: string): Promise<{ rows: CustomAuthView[]; note?: string }> {
  const parse = (raw: unknown): CustomAuthView[] => asRows(raw).map((o) => ({
    id: String(o.id ?? ''),
    account: String(o.account ?? accountId),
    enabled: !!o.enabled,
    validFrom: String(o.valid_from ?? ''),
    validTo: String(o.valid_to ?? ''),
    operationType: Number(o.operation_type ?? 0),
    auth: (o.auth ?? {}) as Record<string, unknown>,
  })).filter((r) => /^1\.17\.\d+$/.test(r.id));
  try {
    const rows = parse(await chain.db('get_custom_authorities', accountId));
    if (rows.length) return { rows };
  } catch { /* optional API */ }
  try {
    const full = await loadFull(accountId);
    const rows = parse(full.custom_authorities ?? []);
    return { rows };
  } catch (e) {
    return { rows: [], note: (e as Error).message };
  }
}

export async function loadPendingSettles(accountId: string, assetId: string): Promise<PendingSettleRow[]> {
  const full = await loadFull(accountId);
  const out: PendingSettleRow[] = [];
  for (const row of asRows(full.settle_orders)) {
    if (pendingSettleAssetId(row as { balance?: unknown; settlement_asset_id?: unknown }) !== assetId) continue;
    out.push({
      id: String(row.id ?? ''),
      amount: pendingSettleAmount(row as { balance?: unknown }),
      settlementDate: String(row.settlement_date ?? ''),
      assetId,
    });
  }
  return out;
}
