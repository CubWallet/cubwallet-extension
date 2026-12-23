/**
 * Read-only chain queries for credit, vesting, HTLC, object pickers and workers.
 * Methods some nodes lack are reported as unsupported instead of failing the screen.
 */
import type { ChainClient } from '../lib/chain';
import { mapPoolChoices, mapSametFunds, mapTickets, type FundChoice, type PoolChoice, type TicketChoice } from '../lib/pickers';
import { classifyVesting, vestingWithdrawable, type VestingKind } from '../lib/vesting';
import { markWorkerFunding, type WorkerPhase } from '../lib/workers';
import { parseChainTime, sumUnpaidOnOffer } from '../lib/credit';

export interface ApiNote { unsupported: boolean; error?: string }

async function firstOk<T>(c: ChainClient, method: string, paramSets: unknown[][]): Promise<{ value: T | null; note: ApiNote }> {
  let last = '';
  for (const params of paramSets) {
    try {
      return { value: await c.call<T>('database', method, params), note: { unsupported: false } };
    } catch (e) {
      last = (e as Error).message || String(e);
      if (/connection closed|not connected|timeout|无法连接/.test(last)) return { value: null, note: { unsupported: false, error: last } };
    }
  }
  const unsupported = /not found|unknown|no method|unhandled|no such|assert exception/i.test(last);
  return { value: null, note: { unsupported, error: last || '查询失败' } };
}

function asList(v: unknown): any[] {
  return Array.isArray(v) ? v : [];
}

function unwrapOffer(o: any): any {
  if (o && o.offer && typeof o.offer === 'object') return { ...o.offer, id: o.offer.id ?? o.id };
  return o;
}

export interface CreditOfferView {
  id: string;
  owner: string;
  ownerName?: string;
  assetId: string;
  symbol?: string;
  precision: number;
  balance: string;
  currentBalance: string;
  feeRate: number;
  maxDurationSeconds: number;
  minDealAmount: string;
  enabled: boolean;
  autoDisableTime: string;
  collateral: { assetId: string; symbol?: string; precision: number; baseAmount: string; quoteAmount: string; baseAsset: string }[];
  borrowers: { accountId: string; name?: string; max: string }[];
}

export interface CreditDealView {
  id: string;
  borrower: string;
  borrowerName?: string;
  offerId: string;
  offerOwner: string;
  offerOwnerName?: string;
  debtAsset: string;
  debtSymbol?: string;
  debtPrecision: number;
  debtAmount: string;
  collateralAsset: string;
  collateralSymbol?: string;
  collateralPrecision: number;
  collateralAmount: string;
  feeRate: number;
  latestRepayTime: string;
  autoRepay: number;
}

export interface CreditBook {
  offers: CreditOfferView[];
  deals: CreditDealView[];
  offersNote: ApiNote;
  dealsNote: ApiNote;
}

async function assetMeta(c: ChainClient, ids: string[]): Promise<Record<string, { symbol: string; precision: number }>> {
  const uniq = [...new Set(ids.filter((id) => /^1\.3\.\d+$/.test(id)))];
  const out: Record<string, { symbol: string; precision: number }> = {};
  if (!uniq.length) return out;
  const rows = await c.call<any[]>('database', 'get_assets', [uniq]).catch(() => []);
  for (const a of rows || []) if (a?.id) out[a.id] = { symbol: a.symbol, precision: Number(a.precision ?? 0) };
  return out;
}

async function namesOf(c: ChainClient, ids: string[]): Promise<Record<string, string>> {
  const uniq = [...new Set(ids.filter((id) => /^1\.2\.\d+$/.test(id)))];
  const out: Record<string, string> = {};
  if (!uniq.length) return out;
  const rows = await c.getObjects(uniq);
  for (const a of rows || []) if (a?.id && a?.name) out[a.id] = a.name;
  return out;
}

function mapOffer(o: any, assets: Record<string, { symbol: string; precision: number }>, names: Record<string, string>): CreditOfferView | null {
  const id = String(o?.id ?? '');
  if (!/^1\.21\.\d+$/.test(id)) return null;
  const assetId = String(o.asset_type ?? '');
  const pairs = Array.isArray(o.acceptable_collateral) ? o.acceptable_collateral : [];
  const collateral = pairs.map((p: any) => {
    const asset = String(Array.isArray(p) ? p[0] : '');
    const price = Array.isArray(p) ? p[1] : null;
    return {
      assetId: asset,
      symbol: assets[asset]?.symbol,
      precision: assets[asset]?.precision ?? 0,
      baseAmount: String(price?.base?.amount ?? '0'),
      quoteAmount: String(price?.quote?.amount ?? '0'),
      baseAsset: String(price?.base?.asset_id ?? assetId),
    };
  }).filter((x: { assetId: string }) => /^1\.3\.\d+$/.test(x.assetId));
  const borrowersRaw = Array.isArray(o.acceptable_borrowers) ? o.acceptable_borrowers : [];
  const borrowers = borrowersRaw.map((p: any) => {
    const accountId = String(Array.isArray(p) ? p[0] : '');
    return { accountId, name: names[accountId], max: String(Array.isArray(p) ? p[1] : '0') };
  }).filter((x: { accountId: string }) => /^1\.2\.\d+$/.test(x.accountId));
  return {
    id,
    owner: String(o.owner_account ?? ''),
    ownerName: names[String(o.owner_account ?? '')],
    assetId,
    symbol: assets[assetId]?.symbol,
    precision: assets[assetId]?.precision ?? 0,
    balance: String(o.total_balance ?? o.balance ?? '0'),
    currentBalance: String(o.current_balance ?? o.balance ?? '0'),
    feeRate: Number(o.fee_rate ?? 0),
    maxDurationSeconds: Number(o.max_duration_seconds ?? 0),
    minDealAmount: String(o.min_deal_amount ?? '0'),
    enabled: !!o.enabled,
    autoDisableTime: String(o.auto_disable_time ?? ''),
    collateral,
    borrowers,
  };
}

function mapDeal(o: any, assets: Record<string, { symbol: string; precision: number }>, names: Record<string, string>): CreditDealView | null {
  const id = String(o?.id ?? '');
  if (!/^1\.22\.\d+$/.test(id)) return null;
  const debtAsset = String(o.debt_asset ?? '');
  const collateralAsset = String(o.collateral_asset ?? '');
  return {
    id,
    borrower: String(o.borrower ?? ''),
    borrowerName: names[String(o.borrower ?? '')],
    offerId: String(o.offer_id ?? ''),
    offerOwner: String(o.offer_owner ?? ''),
    offerOwnerName: names[String(o.offer_owner ?? '')],
    debtAsset,
    debtSymbol: assets[debtAsset]?.symbol,
    debtPrecision: assets[debtAsset]?.precision ?? 0,
    debtAmount: String(o.debt_amount ?? '0'),
    collateralAsset,
    collateralSymbol: assets[collateralAsset]?.symbol,
    collateralPrecision: assets[collateralAsset]?.precision ?? 0,
    collateralAmount: String(o.collateral_amount ?? '0'),
    feeRate: Number(o.fee_rate ?? 0),
    latestRepayTime: String(o.latest_repay_time ?? ''),
    autoRepay: Number(o.auto_repay ?? 0),
  };
}

export async function loadCreditOffers(c: ChainClient, opts: { assetId?: string; ownerId?: string }): Promise<{ offers: CreditOfferView[]; note: ApiNote }> {
  const assetId = opts.assetId && /^1\.3\.\d+$/.test(opts.assetId) ? opts.assetId : '';
  const ownerId = opts.ownerId && /^1\.2\.\d+$/.test(opts.ownerId) ? opts.ownerId : '';
  let raw: { value: any[] | null; note: ApiNote };
  if (ownerId) {
    raw = await firstOk<any[]>(c, 'get_credit_offers_by_owner', [[ownerId, 100], [ownerId]]);
  } else if (assetId) {
    raw = await firstOk<any[]>(c, 'get_credit_offers_by_asset', [[assetId, 100], [assetId, 100, null]]);
  } else {
    return { offers: [], note: { unsupported: false } };
  }
  const list = asList(raw.value).map(unwrapOffer);
  const assetIds = list.flatMap((o) => [o.asset_type, ...(Array.isArray(o.acceptable_collateral) ? o.acceptable_collateral.map((p: any) => (Array.isArray(p) ? p[0] : '')) : [])]);
  const accountIds = list.flatMap((o) => [o.owner_account, ...(Array.isArray(o.acceptable_borrowers) ? o.acceptable_borrowers.map((p: any) => (Array.isArray(p) ? p[0] : '')) : [])]);
  const [assets, names] = await Promise.all([assetMeta(c, assetIds), namesOf(c, accountIds)]);
  return { offers: list.map((o) => mapOffer(o, assets, names)).filter((x): x is CreditOfferView => !!x), note: raw.note };
}

async function pageDeals(c: ChainClient, method: string, head: unknown[]): Promise<{ rows: any[] | null; note: ApiNote }> {
  const rows: any[] = [];
  let start: string | null = null;
  let note: ApiNote = { unsupported: false };
  for (let page = 0; page < 5; page++) {
    const params = start == null
      ? [[...head, 100], [...head, 100, null], head]
      : [[...head, 100, start]];
    const raw = await firstOk<any[]>(c, method, params);
    note = raw.note;
    if (raw.value == null) return { rows: page === 0 ? null : rows, note };
    const batch = asList(raw.value);
    const fresh = batch.filter((o) => o && !rows.some((x) => x?.id === o.id));
    rows.push(...fresh);
    if (batch.length < 100 || !fresh.length) return { rows, note: { unsupported: false } };
    const last = String(batch[batch.length - 1]?.id ?? '');
    const m = /^1\.22\.(\d+)$/.exec(last);
    if (!m) return { rows, note: { unsupported: false } };
    start = `1.22.${Number(m[1]) + 1}`;
  }
  return { rows, note: { unsupported: false } };
}

/** Unpaid principal for this borrower on this offer. Prefer deals-by-offer, then deals-by-borrower. */
export async function loadUnpaidOnOffer(c: ChainClient, offerId: string, accountId: string): Promise<{ unpaid: string; known: boolean; note: ApiNote }> {
  if (!/^1\.21\.\d+$/.test(offerId) || !/^1\.2\.\d+$/.test(accountId)) throw new Error('账户或报价 ID 无效');
  let page = await pageDeals(c, 'get_credit_deals_by_offer_id', [offerId]);
  if (page.rows == null) page = await pageDeals(c, 'get_credit_deals_by_borrower', [accountId]);
  if (page.rows == null) return { unpaid: '0', known: false, note: page.note };
  const unpaid = sumUnpaidOnOffer(page.rows.map((o) => {
    let debt = 0n;
    try { debt = BigInt(String(o.debt_amount ?? 0)); } catch { debt = 0n; }
    return { offerId: String(o.offer_id ?? ''), borrower: String(o.borrower ?? ''), debt };
  }), offerId, accountId);
  return { unpaid: unpaid.toString(), known: true, note: { unsupported: false } };
}

export async function loadCreditDeals(c: ChainClient, accountId: string, role: 'borrower' | 'lender'): Promise<{ deals: CreditDealView[]; note: ApiNote }> {
  const method = role === 'borrower' ? 'get_credit_deals_by_borrower' : 'get_credit_deals_by_offer_owner';
  const raw = await firstOk<any[]>(c, method, [[accountId, 100], [accountId]]);
  const list = asList(raw.value);
  const assetIds = list.flatMap((o) => [o.debt_asset, o.collateral_asset]);
  const accountIds = list.flatMap((o) => [o.borrower, o.offer_owner]);
  const [assets, names] = await Promise.all([assetMeta(c, assetIds), namesOf(c, accountIds)]);
  return { deals: list.map((o) => mapDeal(o, assets, names)).filter((x): x is CreditDealView => !!x), note: raw.note };
}

export interface VestingRowView {
  id: string;
  kind: VestingKind;
  assetId: string;
  symbol: string;
  precision: number;
  total: string;
  withdrawable: string;
  policy: unknown;
}

export interface VestingBook { rows: VestingRowView[]; cashbackSeconds: number; now: string; note: ApiNote; withdrawFee: string | null }

export async function loadVestingBalances(c: ChainClient, accountId: string): Promise<VestingBook> {
  const [raw, gp, dyn] = await Promise.all([
    firstOk<any[]>(c, 'get_vesting_balances', [[accountId]]),
    c.call<any>('database', 'get_global_properties', []).catch(() => null),
    c.getDynamicGlobalProperties().catch(() => null),
  ]);
  const cashbackSeconds = Number(gp?.parameters?.cashback_vesting_period_seconds ?? NaN);
  const now = String(dyn?.time ?? new Date().toISOString().slice(0, 19));
  const nowSec = parseChainTime(now);
  const ids = asList(raw.value).map((o) => String(o?.balance?.asset_id ?? '1.3.0'));
  const assets = await assetMeta(c, ids);
  const rows: VestingRowView[] = [];
  for (const o of asList(raw.value)) {
    const id = String(o?.id ?? '');
    if (!/^1\.13\.\d+$/.test(id)) continue;
    const assetId = String(o.balance?.asset_id ?? '1.3.0');
    const total = BigInt(String(o.balance?.amount ?? 0));
    const allowed = Number.isFinite(nowSec) ? vestingWithdrawable(o.policy, total, nowSec) : 0n;
    const meta = assets[assetId];
    rows.push({
      id,
      kind: classifyVesting(o.policy, Number.isFinite(cashbackSeconds) ? cashbackSeconds : undefined, o.balance_type),
      assetId,
      symbol: meta?.symbol || assetId,
      precision: meta?.precision ?? (assetId === '1.3.0' ? 5 : 0),
      total: total.toString(),
      withdrawable: allowed.toString(),
      policy: o.policy,
    });
  }
  let withdrawFee: string | null = null;
  const core = rows.find((r) => r.assetId === '1.3.0');
  if (core) {
    try {
      const { normalizeOperations } = await import('../lib/ops');
      const ops = normalizeOperations([['vesting_balance_withdraw', {
        fee: { amount: 0, asset_id: '1.3.0' }, vesting_balance: core.id, owner: accountId,
        amount: { amount: '1', asset_id: '1.3.0' },
      }]]);
      const fees = await c.getRequiredFees(ops, '1.3.0');
      const top = Array.isArray(fees[0]) ? fees[0][0] : fees[0];
      if (top?.amount != null) withdrawFee = String(top.amount);
    } catch { /* banner falls back to the precision threshold */ }
  }
  return { rows, cashbackSeconds: Number.isFinite(cashbackSeconds) ? cashbackSeconds : 0, now, note: raw.note, withdrawFee };
}

export interface HtlcRowView {
  id: string;
  from: string;
  to: string;
  fromName?: string;
  toName?: string;
  amount: string;
  assetId: string;
  symbol?: string;
  precision: number;
  hashVariant: number;
  hashHex: string;
  preimageSize: number;
  expiration: string;
  role: 'from' | 'to';
}

export async function loadHtlcs(c: ChainClient, accountId: string): Promise<{ rows: HtlcRowView[]; note: ApiNote }> {
  const [fromR, toR] = await Promise.all([
    firstOk<any[]>(c, 'get_htlc_by_from', [[accountId, '1.16.0', 50], [accountId, 50]]),
    firstOk<any[]>(c, 'get_htlc_by_to', [[accountId, '1.16.0', 50], [accountId, 50]]),
  ]);
  const note = fromR.note.unsupported && toR.note.unsupported
    ? { unsupported: true, error: fromR.note.error || toR.note.error }
    : { unsupported: false, error: fromR.note.error && toR.note.error ? fromR.note.error : undefined };
  const tagged = [
    ...asList(fromR.value).map((o) => ({ o, role: 'from' as const })),
    ...asList(toR.value).map((o) => ({ o, role: 'to' as const })),
  ];
  const assetIds: string[] = [];
  const accountIds: string[] = [];
  for (const { o } of tagged) {
    const t = o.transfer ?? o;
    assetIds.push(String(t.asset_id ?? t.amount?.asset_id ?? ''));
    accountIds.push(String(t.from ?? ''), String(t.to ?? ''));
  }
  const [assets, names] = await Promise.all([assetMeta(c, assetIds), namesOf(c, accountIds)]);
  const seen = new Set<string>();
  const rows: HtlcRowView[] = [];
  for (const { o, role } of tagged) {
    const id = String(o?.id ?? '');
    if (!/^1\.16\.\d+$/.test(id) || seen.has(id + role)) continue;
    seen.add(id + role);
    const t = o.transfer ?? o;
    const assetId = String(t.asset_id ?? t.amount?.asset_id ?? '');
    const amount = t.amount != null && typeof t.amount === 'object' ? String(t.amount.amount ?? '0') : String(t.amount ?? '0');
    const hash = Array.isArray(o.preimage_hash) ? o.preimage_hash : [0, ''];
    const from = String(t.from ?? '');
    const to = String(t.to ?? '');
    rows.push({
      id, from, to, fromName: names[from], toName: names[to], amount, assetId,
      symbol: assets[assetId]?.symbol, precision: assets[assetId]?.precision ?? 0,
      hashVariant: Number(hash[0] ?? 0), hashHex: String(hash[1] ?? ''),
      preimageSize: Number(o.preimage_size ?? 0), expiration: String(o.expiration ?? ''), role,
    });
  }
  return { rows, note };
}

export interface PoolChoicesView { choices: PoolChoice[]; note: ApiNote }

export async function loadPoolChoices(c: ChainClient, accountId: string, assetId?: string): Promise<PoolChoicesView> {
  const asset = assetId && /^1\.3\.\d+$/.test(assetId) ? assetId : '1.3.0';
  const bals = await c.getAccountBalances(accountId).catch(() => []);
  const held = (bals || []).filter((b) => {
    try { return BigInt(String(b.amount)) > 0n; } catch { return false; }
  }).map((b) => b.asset_id);
  const [listed, byShare] = await Promise.all([
    firstOk<any[]>(c, 'get_liquidity_pools_by_one_asset', [[asset, 100, null, false], [asset, 100]]),
    held.length
      ? firstOk<any[]>(c, 'get_liquidity_pools_by_share_asset', [[held, false], [held]])
      : Promise.resolve({ value: [] as any[], note: { unsupported: false } }),
  ]);
  const pools = [...asList(listed.value), ...asList(byShare.value).filter(Boolean)];
  const ids = pools.flatMap((p) => [p.asset_a, p.asset_b, p.share_asset]);
  const assets = await assetMeta(c, ids);
  const note = listed.note.unsupported ? listed.note : { unsupported: false, error: listed.note.error };
  return { choices: mapPoolChoices(pools, assets, held), note };
}

export async function loadAccountTickets(c: ChainClient, accountId: string): Promise<{ tickets: TicketChoice[]; note: ApiNote }> {
  const raw = await firstOk<any[]>(c, 'get_tickets_by_account', [[accountId]]);
  return { tickets: mapTickets(asList(raw.value)), note: raw.note };
}

export async function loadSametFunds(c: ChainClient, assetId?: string): Promise<{ funds: FundChoice[]; note: ApiNote }> {
  const sets: unknown[][] = assetId && /^1\.3\.\d+$/.test(assetId)
    ? [[assetId, 100], [assetId]]
    : [[null, 100], ['1.20.0', 100], [100]];
  const method = assetId && /^1\.3\.\d+$/.test(assetId) ? 'get_samet_funds_by_asset' : 'list_samet_funds';
  let raw = await firstOk<any[]>(c, method, sets);
  if (raw.value == null && method !== 'list_samet_funds') {
    raw = await firstOk<any[]>(c, 'list_samet_funds', [[null, 100], [100]]);
  }
  let funds = mapSametFunds(asList(raw.value));
  if (assetId && /^1\.3\.\d+$/.test(assetId)) funds = funds.filter((f) => f.assetId === assetId);
  const metas = await assetMeta(c, funds.map((f) => f.assetId));
  funds = funds.map((f) => ({ ...f, symbol: metas[f.assetId]?.symbol, precision: metas[f.assetId]?.precision }));
  return { funds, note: raw.note };
}

export interface WorkerRowView {
  id: string;
  name: string;
  url: string;
  accountId: string;
  accountName?: string;
  dailyPay: string;
  begin: string;
  end: string;
  votesFor: string;
  votesAgainst: string;
  voteFor: string;
  voteAgainst: string;
  netVotes: string;
  phase: WorkerPhase;
  funded: boolean;
}

export async function loadWorkers(c: ChainClient, nowSec: number): Promise<{ workers: WorkerRowView[]; budget: string; note: ApiNote }> {
  const [gp, listed, expired] = await Promise.all([
    c.call<any>('database', 'get_global_properties', []).catch(() => null),
    firstOk<any[]>(c, 'get_all_workers', [[false], []]),
    firstOk<any[]>(c, 'get_all_workers', [[true]]),
  ]);
  let raw = listed.value == null && expired.value == null
    ? listed
    : { value: [...asList(listed.value), ...asList(expired.value)], note: listed.note.unsupported && expired.note.unsupported ? listed.note : { unsupported: false, error: listed.note.error && expired.note.error ? listed.note.error : undefined } };
  if (raw.value == null) {
    const names = await firstOk<any[]>(c, 'lookup_worker_accounts', [['', 100], ['', 50]]);
    const ids = asList(names.value).map((row) => (Array.isArray(row) ? String(row[1] ?? row[0]) : '')).filter((id) => /^1\.14\.\d+$/.test(id));
    if (ids.length) {
      const objs = await c.getObjects(ids).catch(() => []);
      raw = { value: objs.filter(Boolean), note: names.note };
    } else raw = { value: [], note: names.note.unsupported || listed.note.unsupported ? { unsupported: true, error: listed.note.error || names.note.error } : { unsupported: false, error: listed.note.error } };
  }
  const budgetRaw = gp?.worker_budget ?? gp?.parameters?.worker_budget_per_day ?? 0;
  const budget = BigInt(String(budgetRaw));
  const uniq = new Map<string, any>();
  for (const o of asList(raw.value)) if (o?.id) uniq.set(String(o.id), o);
  const inputs = [...uniq.values()].map((o) => ({
    id: String(o.id ?? ''),
    dailyPay: BigInt(String(o.daily_pay ?? 0)),
    votesFor: BigInt(String(o.total_votes_for ?? 0)),
    votesAgainst: BigInt(String(o.total_votes_against ?? 0)),
    beginSec: parseChainTime(String(o.work_begin_date ?? '')),
    endSec: parseChainTime(String(o.work_end_date ?? '')),
    voteFor: String(o.vote_for ?? ''),
    voteAgainst: String(o.vote_against ?? ''),
    name: String(o.name ?? ''),
    url: String(o.url ?? ''),
    accountId: String(o.worker_account ?? ''),
    begin: String(o.work_begin_date ?? ''),
    end: String(o.work_end_date ?? ''),
  })).filter((o) => /^1\.14\.\d+$/.test(o.id) && Number.isFinite(o.beginSec) && Number.isFinite(o.endSec));
  const marked = markWorkerFunding(inputs, budget, nowSec);
  const names = await namesOf(c, marked.map((w) => w.accountId));
  const byId = new Map(inputs.map((o) => [o.id, o]));
  const workers: WorkerRowView[] = marked
    .map((w) => {
      const src = byId.get(w.id)!;
      return {
        id: w.id,
        name: src.name,
        url: src.url,
        accountId: src.accountId,
        accountName: names[src.accountId],
        dailyPay: w.dailyPay.toString(),
        begin: src.begin,
        end: src.end,
        votesFor: w.votesFor.toString(),
        votesAgainst: w.votesAgainst.toString(),
        voteFor: w.voteFor,
        voteAgainst: w.voteAgainst ?? '',
        netVotes: w.netVotes.toString(),
        phase: w.phase,
        funded: w.funded,
      };
    });
  return { workers, budget: budget.toString(), note: raw.note };
}
