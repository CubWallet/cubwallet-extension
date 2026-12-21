/**
 * 商家页发布广告时的默认值。
 * 仲裁人只从平台白名单里选。展示保证金优先用这个商家自己已有的广告、缴纳记录，
 * 或它参与多签的展示保证金账户。查不到就留空，不替用户编一个账户。
 */
import type { ChainOp } from './events';
import { isDisplayAuthority, type ChainAuthority } from './listing';
import { ACCOUNT_RE, BTS_ASSET, CATALOG, HISTORY_RE, decodeRecord, type AdRecord } from './protocol';
import { loadAccounts, nodeCall, type FetchLike } from './reader';

export interface ArbiterChoiceState {
  arbiter: string;
  backup: string;
}

export interface MerchantDeposit {
  account: string;
  ref: string;
}

export function reconcileArbiterChoice(whitelist: readonly string[], current: Partial<ArbiterChoiceState> = {}): ArbiterChoiceState {
  const list = whitelist.filter((id) => ACCOUNT_RE.test(id));
  const arbiter = current.arbiter && list.includes(current.arbiter) ? current.arbiter : (list[0] ?? '');
  const backup = current.backup && current.backup !== arbiter && list.includes(current.backup) ? current.backup : '';
  return { arbiter, backup };
}

export function depositFromAds(ads: readonly { account: string; ad: Pick<AdRecord, 'deposit_account' | 'deposit_ref' | 'ts'> }[], merchant: string): MerchantDeposit | null {
  const mine = ads.filter((row) => row.account === merchant && ACCOUNT_RE.test(row.ad.deposit_account));
  const latest = [...mine].sort((a, b) => a.ad.ts - b.ad.ts).at(-1);
  if (!latest) return null;
  return { account: latest.ad.deposit_account, ref: HISTORY_RE.test(latest.ad.deposit_ref) ? latest.ad.deposit_ref : '' };
}

export function depositFromOps(ops: readonly ChainOp[], merchant: string): string | null {
  let found: string | null = null;
  for (const op of ops) {
    if (op.op.type !== 'custom' || !op.op.data || typeof op.op.data !== 'object') continue;
    const data = op.op.data as { t?: unknown; merchant?: unknown; deposit_account?: unknown };
    if (data.merchant !== merchant || typeof data.deposit_account !== 'string' || !ACCOUNT_RE.test(data.deposit_account)) continue;
    if (data.t === 'deposit' || data.t === 'delist_all' || data.t === 'deposit_refund_request' || data.t === 'ad') found = data.deposit_account;
  }
  return found;
}

export function depositRefFromHistory(rows: readonly { id?: string; op?: unknown }[], deposit: string): string {
  const hits = rows.flatMap((row) => {
    if (!row.id || !HISTORY_RE.test(row.id) || !Array.isArray(row.op) || row.op[0] !== 0) return [];
    const body = row.op[1] as { to?: string; amount?: { asset_id?: string } } | undefined;
    if (body?.to !== deposit || body.amount?.asset_id !== BTS_ASSET) return [];
    return [row.id];
  });
  return hits.sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))[0] ?? '';
}

export async function lookupMerchantDeposit(input: {
  merchant: string;
  platform: string | null;
  ads?: readonly { account: string; ad: Pick<AdRecord, 'deposit_account' | 'deposit_ref' | 'ts'> }[];
  ops?: readonly ChainOp[];
  apiUrl: string;
  fetchFn?: FetchLike;
}): Promise<MerchantDeposit | null> {
  const fetchFn = input.fetchFn ?? fetch;
  const fromOpen = depositFromAds(input.ads ?? [], input.merchant);
  if (fromOpen?.account && fromOpen.ref) return fromOpen;

  const stored = await loadMerchantAdRecords(input.apiUrl, input.merchant, fetchFn).catch(() => []);
  const fromStored = depositFromAds(stored, input.merchant);
  if (fromStored?.account && fromStored.ref) return fromStored;

  const account = fromOpen?.account || fromStored?.account || depositFromOps(input.ops ?? [], input.merchant) || await findReferencedDeposit(input.apiUrl, input.merchant, input.platform, fetchFn);
  if (!account) return null;
  const ref = fromOpen?.ref || fromStored?.ref || await loadDepositRef(input.apiUrl, account, fetchFn).catch(() => '');
  return { account, ref };
}

async function loadMerchantAdRecords(apiUrl: string, merchant: string, fetchFn: FetchLike): Promise<{ account: string; ad: AdRecord }[]> {
  const out: { account: string; ad: AdRecord }[] = [];
  let start: string | null = null;
  for (let page = 0; page < 20; page++) {
    const rows = await nodeCall(apiUrl, 'custom_operations', 'get_storage_info', [merchant, CATALOG.ad, null, 100, start], fetchFn) as { id?: string; account?: string; key?: string; value?: unknown }[];
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      if (!row || row.id === start) continue;
      const decoded = decodeRecord(row.value);
      if (!decoded.ok || decoded.record.t !== 'ad') continue;
      out.push({ account: row.account ?? merchant, ad: decoded.record });
    }
    if (rows.length < 100) break;
    const last = rows[rows.length - 1]?.id;
    if (!last) break;
    start = nextStorageId(last);
  }
  return out;
}

async function findReferencedDeposit(apiUrl: string, merchant: string, platform: string | null, fetchFn: FetchLike): Promise<string | null> {
  if (!platform) return null;
  const refs = await nodeCall(apiUrl, 'database', 'get_account_references', [merchant], fetchFn);
  if (!Array.isArray(refs)) return null;
  const ids = refs.filter((id): id is string => typeof id === 'string' && ACCOUNT_RE.test(id) && id !== merchant);
  if (!ids.length) return null;
  const accounts = await loadAccounts(apiUrl, ids, fetchFn);
  for (const id of ids) {
    const account = accounts.get(id);
    if (!account) continue;
    if (isDisplayAuthority(account.owner as ChainAuthority, merchant, platform) && isDisplayAuthority(account.active as ChainAuthority, merchant, platform)) return id;
  }
  return null;
}

async function loadDepositRef(apiUrl: string, deposit: string, fetchFn: FetchLike): Promise<string> {
  const rows = await nodeCall(apiUrl, 'history', 'get_account_history_operations', [deposit, 0, '1.11.0', '1.11.0', 100], fetchFn);
  const list = Array.isArray(rows) ? rows as { id?: string; op?: unknown }[] : [];
  return depositRefFromHistory(list, deposit);
}

function nextStorageId(id: string): string {
  const parts = id.split('.');
  return `${parts[0]}.${parts[1]}.${BigInt(parts[2] ?? '0') + 1n}`;
}
