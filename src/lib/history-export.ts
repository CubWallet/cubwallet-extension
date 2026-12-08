/**
 * History filters and CSV / JSON export. Pure: the UI passes rows it already loaded.
 * Decrypted memos are a field on the row, never written here.
 */
import { OPS_BY_ID, type Operation } from './ops';
import { historyIcon } from './history-icons';
import { formatAmount, plainAmount } from './amount';
import { historyTimeMs } from './pending';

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

function walkAssets(v: unknown, into: { amount: string; assetId: string; side?: string }[], skipFee: boolean): void {
  if (!v || typeof v !== 'object') return;
  if (Array.isArray(v)) {
    v.forEach((x) => walkAssets(x, into, skipFee));
    return;
  }
  const o = v as Record<string, unknown>;
  if (o.amount != null && typeof o.asset_id === 'string' && /^1\.3\.\d+$/.test(o.asset_id)) {
    into.push({ amount: String(o.amount), assetId: o.asset_id });
  }
  for (const [k, x] of Object.entries(o)) {
    if (skipFee && k === 'fee') continue;
    if ((k === 'amount' || k === 'asset_id') && (x == null || typeof x !== 'object')) continue;
    walkAssets(x, into, false);
  }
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
  const parts: { amount: string; assetId: string; side?: string }[] = [];
  if (name === 'fill_order') {
    const tag = (a: any, side: string) => {
      if (a?.amount == null || typeof a.asset_id !== 'string') return;
      parts.push({ amount: String(a.amount), assetId: a.asset_id, side });
    };
    tag(d.pays, 'pays');
    tag(d.receives, 'receives');
  }
  if (op) walkAssets(d, parts, true);
  const seen = new Set<string>();
  const amounts: string[] = [];
  const assetIds: string[] = [];
  const legs: HistoryLeg[] = [];
  for (const p of parts) {
    const key = `${p.amount}:${p.assetId}`;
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
  fee: string;
  fee_symbol: string;
  memo: string;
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
        fee: i === 0 ? (r.feeAmount ?? '') : '',
        fee_symbol: i === 0 ? (r.feeSymbol ?? '') : '',
        memo: r.memo ?? '',
      });
    });
  }
  return out;
}

const CSV_KEYS = ['time', 'txid', 'block_num', 'op_id', 'op_type', 'direction', 'counterparty', 'asset_symbol', 'amount', 'leg_index', 'side', 'fee', 'fee_symbol', 'memo'] as const;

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
