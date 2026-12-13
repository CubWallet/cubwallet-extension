/**
 * History filters and CSV / JSON export. Pure: the UI passes rows it already loaded.
 * Decrypted memos are a field on the row, never written here.
 */
import { OPS_BY_ID, type Operation } from './ops';
import { historyIcon } from './history-icons';
import { formatAmount, plainAmount } from './amount';
import { historyTimeMs } from './pending';
import type { HistoryEntry } from './messages';

export interface HistoryGroup { id: string; zh: string; en: string; categories: string[] }

export const HISTORY_GROUPS: HistoryGroup[] = [
  { id: 'transfer', zh: '转账', en: 'Transfers', categories: ['transfer-in', 'transfer-out', 'transfer-self', 'transfer-override'] },
  { id: 'trade', zh: '交易', en: 'Trading', categories: ['swap', 'order', 'fill', 'cancel', 'pool'] },
  { id: 'collateral', zh: '抵押', en: 'Collateral', categories: ['collateral', 'settlement'] },
  { id: 'credit', zh: '借贷', en: 'Credit', categories: ['credit'] },
  { id: 'governance', zh: '治理', en: 'Governance', categories: ['governance', 'lock', 'vote'] },
  { id: 'vesting', zh: '锁仓余额', en: 'Vesting', categories: ['vesting'] },
  { id: 'htlc', zh: '哈希时间锁', en: 'HTLC', categories: ['htlc'] },
  { id: 'account', zh: '账户', en: 'Account', categories: ['account', 'authority', 'membership', 'proposal', 'permission', 'memo-key'] },
  { id: 'asset', zh: '资产', en: 'Assets', categories: ['asset', 'claim', 'flash-loan'] },
  { id: 'other', zh: '其他', en: 'Other', categories: ['other', 'blind'] },
];

export function historyGroupId(name: string, direction?: 'in' | 'out' | 'self', op?: [number, Record<string, unknown>]): string {
  const cat = historyIcon({ name, direction, op }).category;
  return HISTORY_GROUPS.find((g) => g.categories.includes(cat))?.id ?? 'other';
}

export interface HistoryLeg { assetId: string; symbol: string; amount: string; side?: string }

export interface HistoryFacts {
  amountsText: string;
  counterparty: string;
  feeText: string;
  /** Plain fee amount, no thousand separators. */
  feeAmount: string;
  feeSymbol: string;
  legs: HistoryLeg[];
  /**
   * Plain quote-per-1-base ratio for a fill (or other explicit price).
   * Not an amount row: prices are not transfers.
   */
  price: string;
  assetIds: string[];
  group: string;
}

type AssetMeta = { symbol: string; precision: number };

function amtText(a: any, assets: Record<string, AssetMeta>): string {
  if (!a || a.amount == null || !a.asset_id) return '';
  const meta = assets[String(a.asset_id)];
  if (!meta) return `${a.amount} ${a.asset_id}`;
  return `${formatAmount(a.amount, meta.precision)} ${meta.symbol}`;
}

interface RawMove { amount: string; assetId: string; side?: string }

/** An asset object that actually moves. Prices, fees, and raw integers are not this shape. */
function assetMove(v: any, side?: string): RawMove | null {
  if (!v || v.amount == null || typeof v.asset_id !== 'string' || !/^1\.3\.\d+$/.test(v.asset_id)) return null;
  let n: bigint;
  try { n = BigInt(String(v.amount)); } catch { return null; }
  if (n === 0n) return null;
  return { amount: String(v.amount), assetId: v.asset_id, side };
}

/** Integer amount stored beside an asset id (fee-pool funding, fund balance, FBA). */
function intMove(amount: unknown, assetId: unknown, side?: string): RawMove | null {
  if (amount == null || typeof amount === 'object') return null;
  if (typeof assetId !== 'string' || !/^1\.3\.\d+$/.test(assetId)) return null;
  let n: bigint;
  try { n = BigInt(String(amount)); } catch { return null; }
  if (n === 0n) return null;
  return { amount: String(amount), assetId, side };
}

/**
 * Asset quantities this operation actually moves.
 * Fees stay in the fee columns. Prices (fill_price, core exchange rate, settlement
 * price, collateral ratios) are not movements. Neither are caps such as a withdrawal
 * limit or an order's minimum receive.
 */
export function historyMovements(name: string, d: Record<string, any>): RawMove[] {
  const out: RawMove[] = [];
  const add = (m: RawMove | null) => { if (m) out.push(m); };
  switch (name) {
    case 'transfer':
    case 'override_transfer':
    case 'asset_settle':
    case 'asset_settle_cancel':
    case 'htlc_create':
    case 'vesting_balance_create':
    case 'vesting_balance_withdraw':
    case 'ticket_create':
      add(assetMove(d.amount));
      break;
    case 'htlc_redeemed':
      add(assetMove(d.amount));
      break;
    case 'htlc_refund':
      add(assetMove(d.htlc_amount));
      break;
    case 'limit_order_create':
    case 'liquidity_pool_exchange':
      add(assetMove(d.amount_to_sell, 'sell'));
      break;
    case 'limit_order_update':
      add(assetMove(d.delta_amount_to_sell, 'sell'));
      break;
    case 'fill_order':
      add(assetMove(d.pays, 'pays'));
      add(assetMove(d.receives, 'receives'));
      break;
    case 'call_order_update':
      add(assetMove(d.delta_collateral, 'collateral'));
      add(assetMove(d.delta_debt, 'debt'));
      break;
    case 'asset_issue':
      add(assetMove(d.asset_to_issue));
      break;
    case 'asset_reserve':
      add(assetMove(d.amount_to_reserve));
      break;
    case 'asset_fund_fee_pool':
    case 'fba_distribute':
      add(intMove(d.amount, '1.3.0'));
      break;
    case 'asset_claim_fees':
    case 'asset_claim_pool':
      add(assetMove(d.amount_to_claim));
      break;
    case 'balance_claim':
      add(assetMove(d.total_claimed));
      break;
    case 'withdraw_permission_claim':
      add(assetMove(d.amount_to_withdraw));
      break;
    case 'bid_collateral':
      add(assetMove(d.additional_collateral, 'collateral'));
      add(assetMove(d.debt_covered, 'debt'));
      break;
    case 'execute_bid':
      add(assetMove(d.debt, 'debt'));
      add(assetMove(d.collateral, 'collateral'));
      break;
    case 'transfer_to_blind':
    case 'transfer_from_blind':
      add(assetMove(d.amount));
      break;
    case 'ticket_update':
      add(assetMove(d.amount_for_new_target));
      break;
    case 'liquidity_pool_deposit':
      add(assetMove(d.amount_a, 'a'));
      add(assetMove(d.amount_b, 'b'));
      break;
    case 'liquidity_pool_withdraw':
      add(assetMove(d.share_amount, 'share'));
      break;
    case 'samet_fund_create':
    case 'credit_offer_create':
      add(intMove(d.balance, d.asset_type));
      break;
    case 'samet_fund_update':
    case 'credit_offer_update':
      add(assetMove(d.delta_amount));
      break;
    case 'samet_fund_borrow':
      add(assetMove(d.borrow_amount));
      break;
    case 'samet_fund_repay':
      add(assetMove(d.repay_amount, 'repay'));
      add(assetMove(d.fund_fee, 'fund_fee'));
      break;
    case 'credit_offer_accept':
      add(assetMove(d.borrow_amount, 'borrow'));
      add(assetMove(d.collateral, 'collateral'));
      break;
    case 'credit_deal_repay':
      add(assetMove(d.repay_amount, 'repay'));
      add(assetMove(d.credit_fee, 'credit_fee'));
      break;
    case 'credit_deal_expired':
      add(assetMove(d.unpaid_amount, 'unpaid'));
      add(assetMove(d.collateral, 'collateral'));
      break;
    default:
      break;
  }
  return out;
}

/** Quote units per 1 base unit, plain decimal, no thousands separators. */
export function priceRatio(price: any, assets: Record<string, AssetMeta>): string {
  const base = price?.base;
  const quote = price?.quote;
  if (!base || !quote || base.amount == null || quote.amount == null) return '';
  let baseAmt: bigint;
  let quoteAmt: bigint;
  try {
    baseAmt = BigInt(String(base.amount));
    quoteAmt = BigInt(String(quote.amount));
  } catch { return ''; }
  if (baseAmt <= 0n || quoteAmt <= 0n) return '';
  const basePrec = assets[String(base.asset_id)]?.precision ?? 0;
  const quotePrec = assets[String(quote.asset_id)]?.precision ?? 0;
  const scale = 8;
  const num = quoteAmt * (10n ** BigInt(basePrec)) * (10n ** BigInt(scale));
  const den = baseAmt * (10n ** BigInt(quotePrec));
  const v = num / den;
  const s = v.toString().padStart(scale + 1, '0');
  const int = s.slice(0, s.length - scale);
  const frac = s.slice(s.length - scale).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

export function historyFacts(
  op: Operation | undefined,
  resolved: { accounts: Record<string, string>; assets: Record<string, AssetMeta> },
  selfId: string,
  direction?: 'in' | 'out' | 'self',
): HistoryFacts {
  const def = op ? OPS_BY_ID.get(op[0]) : undefined;
  const name = def?.name ?? '';
  const d = (op?.[1] ?? {}) as Record<string, any>;
  const feeText = amtText(d.fee, resolved.assets);
  const feeMeta = d.fee?.asset_id ? resolved.assets[String(d.fee.asset_id)] : undefined;
  const feeAmount = d.fee?.amount != null ? plainAmount(d.fee.amount, feeMeta?.precision ?? 0) : '';
  const feeSymbol = feeMeta?.symbol || (d.fee?.asset_id ? String(d.fee.asset_id) : '');
  const parts = historyMovements(name, d);
  const price = name === 'fill_order' ? priceRatio(d.fill_price, resolved.assets)
    : name === 'limit_order_update' && d.new_price ? priceRatio(d.new_price, resolved.assets)
    : '';
  const seen = new Set<string>();
  const amounts: string[] = [];
  const assetIds: string[] = [];
  const legs: HistoryLeg[] = [];
  for (const p of parts) {
    const key = `${p.side ?? ''}:${p.amount}:${p.assetId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    assetIds.push(p.assetId);
    const meta = resolved.assets[p.assetId];
    amounts.push(meta ? `${formatAmount(p.amount, meta.precision)} ${meta.symbol}` : `${p.amount} ${p.assetId}`);
    legs.push({
      assetId: p.assetId,
      symbol: meta?.symbol || p.assetId,
      amount: plainAmount(p.amount, meta?.precision ?? 0),
      side: p.side,
    });
  }
  const names = new Set<string>();
  const consider = (id: unknown) => {
    const s = String(id ?? '');
    if (!/^1\.2\.\d+$/.test(s) || s === selfId) return;
    names.add(resolved.accounts[s] || s);
  };
  consider(d.to ?? d.issue_to_account ?? d.to_account);
  consider(d.from ?? d.from_account ?? d.issuer ?? d.seller);
  if (!names.size) {
    const walk = (v: unknown) => {
      if (typeof v === 'string') consider(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(d);
  }
  return {
    amountsText: amounts.join(' · '),
    counterparty: [...names].join(' · '),
    feeText,
    feeAmount,
    feeSymbol,
    legs,
    price,
    assetIds: [...new Set(assetIds)],
    group: historyGroupId(name, direction, op),
  };
}

export interface HistoryFilterInput {
  time?: string;
  name: string;
  label?: string;
  direction?: 'in' | 'out' | 'self';
  op?: [number, Record<string, unknown>];
  amountsText?: string;
  counterparty?: string;
  feeText?: string;
  memo?: string;
  assetIds?: string[];
  legs?: HistoryLeg[];
  feeAmount?: string;
  feeSymbol?: string;
  /** Plain quote-per-1-base ratio. Empty when the op has no explicit price. */
  price?: string;
  group?: string;
  id?: string;
  trx_id?: string;
  block_num?: number;
  brief?: string;
  summary?: string;
}

export interface HistoryFilter {
  group?: string;
  /** Matches an asset id or a symbol inside the amount text. */
  asset?: string;
  direction?: '' | 'in' | 'out';
  from?: string;
  to?: string;
}

function dayStart(isoDate: string): number | null {
  if (!isoDate) return null;
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function filterHistory<T extends HistoryFilterInput>(rows: T[], f: HistoryFilter): T[] {
  const asset = (f.asset ?? '').trim().toLowerCase();
  const from = f.from ? dayStart(f.from) : null;
  const to = f.to ? dayStart(f.to) : null;
  const toEnd = to == null ? null : to + 86400_000 - 1;
  return rows.filter((r) => {
    const group = r.group || historyGroupId(r.name, r.direction, r.op);
    if (f.group && group !== f.group) return false;
    if (f.direction === 'in' || f.direction === 'out') {
      if (r.direction !== f.direction) return false;
    }
    if (asset) {
      const ids = (r.assetIds ?? []).join(' ').toLowerCase();
      const blob = `${ids} ${r.amountsText ?? ''} ${r.brief ?? ''} ${r.summary ?? ''}`.toLowerCase();
      if (!blob.includes(asset)) return false;
    }
    if (from != null || toEnd != null) {
      const t = historyTimeMs(r.time);
      if (t == null) return false;
      if (from != null && t < from) return false;
      if (toEnd != null && t > toEnd) return false;
    }
    return true;
  });
}

export interface HistoryExportRecord {
  time: string;
  txid: string;
  block_num: string;
  op_id: string;
  op_type: string;
  direction: string;
  counterparty: string;
  asset_symbol: string;
  amount: string;
  /** 0 on the first asset leg. The fee is recorded only on that leg. */
  leg_index: string;
  /** Fill orders: pays (sell this asset) or receives (buy this asset). */
  side: string;
  /** Fill price as quote units per 1 base unit. Not an amount. */
  price: string;
  fee: string;
  fee_symbol: string;
  memo: string;
}

/** Detail-modal summary in the UI language. English prefers the English describe line. */
export function historySummary(it: { summary?: string; summaryEn?: string; briefEn?: string }, lang: 'zh' | 'en'): string {
  if (lang === 'en') return it.summaryEn || it.briefEn || it.summary || '';
  return it.summary || '';
}

/** Chain timestamps without a zone are UTC. */
export function historyIsoTime(t?: string): string {
  const raw = String(t ?? '').trim();
  if (!raw) return '';
  if (/Z$|[+-]\d\d:?\d\d$/.test(raw)) {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : raw;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw)) return `${raw}Z`;
  return raw;
}

export function historyExportRecords(rows: HistoryFilterInput[]): HistoryExportRecord[] {
  const out: HistoryExportRecord[] = [];
  for (const r of rows) {
    const legs = r.legs?.length ? r.legs : [{ assetId: '', symbol: '', amount: '' }];
    legs.forEach((leg, i) => {
      const fillSide = r.name === 'fill_order' ? (leg.side === 'pays' ? 'sell' : leg.side === 'receives' ? 'buy' : '') : '';
      out.push({
        time: historyIsoTime(r.time),
        txid: r.trx_id ?? '',
        block_num: r.block_num != null && r.block_num > 0 ? String(r.block_num) : '',
        op_id: r.id ?? '',
        op_type: r.name,
        direction: leg.side || r.direction || '',
        counterparty: r.counterparty ?? '',
        asset_symbol: leg.symbol,
        amount: leg.amount,
        leg_index: String(i),
        side: fillSide,
        price: r.price ?? '',
        fee: i === 0 ? (r.feeAmount ?? '') : '',
        fee_symbol: i === 0 ? (r.feeSymbol ?? '') : '',
        memo: r.memo ?? '',
      });
    });
  }
  return out;
}

const CSV_KEYS = ['time', 'txid', 'block_num', 'op_id', 'op_type', 'direction', 'counterparty', 'asset_symbol', 'amount', 'leg_index', 'side', 'price', 'fee', 'fee_symbol', 'memo'] as const;

/** RFC 4180. A field that contains a comma, quote or newline is quoted, and quotes are doubled. */
export function csvEscape(value: string): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Spreadsheet formula injection: cells that start with = + - @ tab or CR become text. */
export function csvGuard(value: string): string {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function historyToCsv(rows: HistoryFilterInput[]): string {
  const lines = [CSV_KEYS.join(',')];
  for (const r of historyExportRecords(rows)) {
    lines.push(CSV_KEYS.map((k) => csvEscape(csvGuard(r[k]))).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function historyToJson(rows: HistoryFilterInput[]): string {
  return JSON.stringify(historyExportRecords(rows), null, 2);
}

function historyLeg(op: HistoryEntry['op'], key: 'amount_to_sell' | 'min_to_receive'): { asset: string; amount: string } | null {
  const raw = op?.[1]?.[key];
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as { asset_id?: unknown; amount?: unknown };
  if (row.asset_id == null) return null;
  return { asset: String(row.asset_id), amount: String(row.amount ?? '') };
}

function sameHistoryTx(a: HistoryEntry, b: HistoryEntry): boolean {
  if (a.trx_id && b.trx_id) return a.trx_id === b.trx_id;
  if (a.trx_id || b.trx_id) return false;
  return a.block_num > 0 && a.block_num === b.block_num && a.trx_in_block != null && a.trx_in_block === b.trx_in_block;
}

/**
 * Collapse two consecutive liquidity_pool_exchange ops from the same transaction
 * into one row 「A → M → B」. `items` must be newest-first: the later hop comes first.
 * A pair split across pages stays as two rows.
 */
export function groupRoutedSwaps(items: HistoryEntry[], symbols: Record<string, { symbol?: string } | undefined>): HistoryEntry[] {
  const sym = (id: string) => symbols[id]?.symbol || id;
  const out: HistoryEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const newer = items[i]!;
    const older = items[i + 1];
    if (!older) { out.push(newer); break; }
    const merged = mergeSwapHops(older, newer, sym);
    if (merged) { out.push(merged); i++; }
    else out.push(newer);
  }
  return out;
}

function mergeSwapHops(hop1: HistoryEntry, hop2: HistoryEntry, sym: (id: string) => string): HistoryEntry | null {
  if (hop1.name !== 'liquidity_pool_exchange' || hop2.name !== 'liquidity_pool_exchange') return null;
  if (!sameHistoryTx(hop1, hop2)) return null;
  if (hop1.op_in_trx == null || hop2.op_in_trx == null || hop2.op_in_trx !== hop1.op_in_trx + 1) return null;
  const account1 = String(hop1.op?.[1]?.account ?? '');
  const account2 = String(hop2.op?.[1]?.account ?? '');
  if (!account1 || account1 !== account2) return null;
  const sell1 = historyLeg(hop1.op, 'amount_to_sell');
  const recv1 = historyLeg(hop1.op, 'min_to_receive');
  const sell2 = historyLeg(hop2.op, 'amount_to_sell');
  const recv2 = historyLeg(hop2.op, 'min_to_receive');
  if (!sell1 || !recv1 || !sell2 || !recv2) return null;
  if (recv1.asset !== sell2.asset) return null;
  const path = `${sym(sell1.asset)} → ${sym(recv1.asset)} → ${sym(recv2.asset)}`;
  const feeText = hop1.feeText && hop2.feeText && hop1.feeText !== hop2.feeText ? `${hop1.feeText} + ${hop2.feeText}` : (hop2.feeText || hop1.feeText);
  return {
    ...hop2,
    label: '两跳兑换',
    labelEn: 'Two-hop swap',
    brief: path,
    briefEn: path,
    summary: `兑换 ${path}`,
    summaryEn: `Swap ${path}`,
    assetIds: [...new Set([...(hop1.assetIds ?? []), ...(hop2.assetIds ?? []), sell1.asset, recv1.asset, recv2.asset])],
    amountsText: path,
    ...(feeText ? { feeText } : {}),
  };
}
