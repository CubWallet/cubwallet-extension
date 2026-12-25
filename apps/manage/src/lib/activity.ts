/**
 * Account activity helpers: classify history operations, summarize them,
 * format local time, and export the loaded rows as UTF-8 BOM CSV.
 */
import { OPS_BY_ID } from '../../../../src/lib/ops';
import { fetchNodeHistory, type HistoryItem, type NodeCall } from '../../../../src/lib/history';
import { formatDisplayAmount } from './display';
import { chain } from './chain';
import { accountsById, assetsById, type AccountRef, type AssetRef } from './data';

export const ACTIVITY_PAGE = 40;

/** Pagination and refresh must stay on one account and one network. */
export function activityPageScope(accountId: string, network: string): string {
  return `${accountId}:${network}`;
}

export type ActivityKind = 'all' | 'transfer' | 'trade' | 'pool' | 'credit' | 'proposal' | 'governance' | 'other';

export const ACTIVITY_FILTERS: Array<{ id: ActivityKind; zh: string; en: string }> = [
  { id: 'all', zh: '全部', en: 'All' },
  { id: 'transfer', zh: '转账', en: 'Transfers' },
  { id: 'trade', zh: '成交', en: 'Trades' },
  { id: 'pool', zh: '流动池', en: 'Pools' },
  { id: 'credit', zh: '借贷', en: 'Credit' },
  { id: 'proposal', zh: '提案', en: 'Proposals' },
  { id: 'governance', zh: '治理', en: 'Governance' },
  { id: 'other', zh: '其他', en: 'Other' },
];

const TRADE = new Set(['fill_order', 'limit_order_create', 'limit_order_cancel', 'limit_order_update']);
const POOL = new Set(['liquidity_pool_create', 'liquidity_pool_delete', 'liquidity_pool_deposit', 'liquidity_pool_withdraw', 'liquidity_pool_exchange', 'liquidity_pool_update']);
const CREDIT = new Set(['credit_offer_create', 'credit_offer_delete', 'credit_offer_update', 'credit_offer_accept', 'credit_deal_repay', 'credit_deal_expired', 'credit_deal_update', 'call_order_update']);
const PROPOSAL = new Set(['proposal_create', 'proposal_update', 'proposal_delete']);
const GOVERNANCE = new Set([
  'account_update', 'ticket_create', 'ticket_update',
  'witness_create', 'witness_update',
  'committee_member_create', 'committee_member_update', 'committee_member_update_global_parameters',
  'worker_create',
]);

export function opNameOf(op: [number, Record<string, unknown>] | [string, Record<string, unknown>]): string {
  if (typeof op[0] === 'string') return op[0];
  return OPS_BY_ID.get(op[0])?.name ?? `op_${op[0]}`;
}

export function classifyActivity(op: [number, Record<string, unknown>] | string): ActivityKind {
  const name = typeof op === 'string' ? op : opNameOf(op);
  if (name === 'transfer') return 'transfer';
  if (TRADE.has(name) || name.startsWith('limit_order_')) return 'trade';
  if (POOL.has(name) || name.startsWith('liquidity_pool_')) return 'pool';
  if (CREDIT.has(name) || name.startsWith('credit_')) return 'credit';
  if (PROPOSAL.has(name) || name.startsWith('proposal_')) return 'proposal';
  if (GOVERNANCE.has(name) || name.startsWith('ticket_') || name.startsWith('witness_') || name.startsWith('committee_') || name.startsWith('worker_')) return 'governance';
  return 'other';
}

export function filterActivity<T extends { kind: ActivityKind }>(rows: T[], kind: ActivityKind): T[] {
  if (kind === 'all') return rows;
  return rows.filter((row) => row.kind === kind);
}

export function mergeActivityRefresh<T extends { id: string; trxId?: string }>(loaded: T[], latest: T[]): T[] {
  const prev = new Map(loaded.map((row) => [row.id, row]));
  const incoming = latest.map((row) => {
    const old = prev.get(row.id);
    return !row.trxId && old?.trxId ? { ...row, trxId: old.trxId } : row;
  });
  const seen = new Set(loaded.map((row) => row.id));
  const kept = loaded.map((row) => {
    const next = incoming.find((item) => item.id === row.id);
    return next?.trxId && !row.trxId ? { ...row, trxId: next.trxId } : row;
  });
  return [...incoming.filter((row) => !seen.has(row.id)), ...kept];
}

export function formatLocalTime(chainTime: string | undefined, timeZone?: string): string {
  const raw = String(chainTime ?? '').trim();
  if (!raw) return '—';
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
  if (!Number.isFinite(ms)) return raw;
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(ms)).replace(' ', ' ');
}

export interface MemoHint {
  present: boolean;
  encrypted: boolean;
  text: string;
}

/** Inspect a transfer memo without touching keys. Encrypted payloads stay marked as encrypted. */
export function memoHint(memo: unknown): MemoHint {
  if (!memo || typeof memo !== 'object') return { present: false, encrypted: false, text: '' };
  const row = memo as { message?: unknown; from?: unknown; to?: unknown; nonce?: unknown };
  const message = row.message;
  if (typeof message === 'string' && message && !/^[0-9a-fA-F]+$/.test(message)) {
    return { present: true, encrypted: false, text: message };
  }
  if (typeof message === 'string' && /^[0-9a-fA-F]+$/.test(message) && message.length >= 2) {
    try {
      const bytes = hexToBytes(message);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text && /^[\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]+$/.test(text) && !looksEncrypted(bytes)) {
        return { present: true, encrypted: false, text };
      }
    } catch { /* treat as encrypted */ }
    return { present: true, encrypted: true, text: '' };
  }
  if (row.from || row.to || row.nonce) return { present: true, encrypted: true, text: '' };
  return { present: false, encrypted: false, text: '' };
}

function looksEncrypted(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  let odd = 0;
  for (const b of bytes) if (b < 9 || (b > 13 && b < 32)) odd += 1;
  return odd > bytes.length / 4;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 ? `0${hex}` : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export interface ActivityLookups {
  accounts: Record<string, AccountRef>;
  assets: Record<string, AssetRef>;
}

function assetText(amount: unknown, lookups: ActivityLookups): string {
  const row = amount as { amount?: unknown; asset_id?: unknown } | undefined;
  const id = String(row?.asset_id ?? '');
  const meta = lookups.assets[id];
  const raw = String(row?.amount ?? '0');
  if (!meta) return `${raw} ${id || ''}`.trim();
  try { return `${formatDisplayAmount(raw, meta.precision)} ${meta.symbol}`; } catch { return `${raw} ${meta.symbol}`; }
}

export type ActivityFlowDir = 'in' | 'out' | 'swap' | 'none';

export interface ActivityFlow {
  direction: ActivityFlowDir;
  amountText: string;
  amountSymbol: string;
  counterparty: string;
}

function amountParts(amount: unknown, lookups: ActivityLookups): { text: string; symbol: string } | null {
  const row = amount as { amount?: unknown; asset_id?: unknown } | undefined;
  const id = String(row?.asset_id ?? '');
  const meta = lookups.assets[id];
  const raw = String(row?.amount ?? '');
  if (!raw) return null;
  if (!meta) return { text: raw, symbol: id };
  try { return { text: formatDisplayAmount(raw, meta.precision), symbol: meta.symbol }; } catch { return { text: raw, symbol: meta.symbol }; }
}

/** Wallet-style signed amount and counterparty for one history operation. */
export function activityFlow(
  op: [number, Record<string, unknown>] | [string, Record<string, unknown>],
  lookups: ActivityLookups,
  accountId?: string,
): ActivityFlow {
  const name = opNameOf(op);
  const d = op[1] ?? {};
  const viewed = String(accountId ?? '');
  if (name === 'transfer') {
    const amt = amountParts(d.amount, lookups);
    const from = String(d.from ?? '');
    const to = String(d.to ?? '');
    const incoming = !!viewed && to === viewed && from !== viewed;
    const outgoing = !!viewed && from === viewed && to !== viewed;
    return {
      direction: incoming ? 'in' : outgoing ? 'out' : 'none',
      amountText: amt?.text ?? '',
      amountSymbol: amt?.symbol ?? '',
      counterparty: incoming ? accountText(from, lookups) : accountText(to, lookups),
    };
  }
  if (name === 'fill_order' || name === 'liquidity_pool_exchange') {
    const received = amountParts(d.receives ?? d.min_to_receive, lookups);
    const paid = amountParts(d.pays ?? d.amount_to_sell, lookups);
    return {
      direction: received ? 'in' : paid ? 'out' : 'swap',
      amountText: received?.text ?? paid?.text ?? '',
      amountSymbol: received?.symbol ?? paid?.symbol ?? '',
      counterparty: paid && received ? `${paid.text} ${paid.symbol}` : accountText(d.account_id ?? d.account, lookups),
    };
  }
  if (name === 'limit_order_create') {
    const sold = amountParts(d.amount_to_sell, lookups);
    return {
      direction: sold ? 'out' : 'none',
      amountText: sold?.text ?? '',
      amountSymbol: sold?.symbol ?? '',
      counterparty: '',
    };
  }
  if (name === 'limit_order_cancel' || name === 'limit_order_update') {
    return { direction: 'none', amountText: '', amountSymbol: '', counterparty: '' };
  }
  if (name.startsWith('liquidity_pool_')) {
    const a = amountParts(d.amount_a, lookups);
    const b = amountParts(d.amount_b, lookups);
    const share = amountParts(d.share_amount, lookups);
    const primary = a ?? b ?? share;
    return {
      direction: name.includes('withdraw') ? 'in' : name.includes('deposit') ? 'out' : 'none',
      amountText: primary?.text ?? '',
      amountSymbol: primary?.symbol ?? '',
      counterparty: b && a ? `${b.text} ${b.symbol}` : '',
    };
  }
  if (name === 'call_order_update') {
    const debt = amountParts(d.delta_debt, lookups);
    const col = amountParts(d.delta_collateral, lookups);
    const primary = debt ?? col;
    let direction: ActivityFlowDir = 'none';
    try {
      const raw = BigInt(String((d.delta_debt as { amount?: unknown } | undefined)?.amount ?? 0));
      if (raw > 0n) direction = 'in';
      else if (raw < 0n) direction = 'out';
    } catch { /* keep none */ }
    return {
      direction,
      amountText: primary?.text?.replace(/^-/, '') ?? '',
      amountSymbol: primary?.symbol ?? '',
      counterparty: col ? `${col.text} ${col.symbol}` : '',
    };
  }
  return { direction: 'none', amountText: '', amountSymbol: '', counterparty: '' };
}

export function formatSignedAmount(flow: Pick<ActivityFlow, 'direction' | 'amountText' | 'amountSymbol'>): string {
  if (!flow.amountText) return '';
  const unit = flow.amountSymbol ? ` ${flow.amountSymbol}` : '';
  if (flow.direction === 'in') return `+${flow.amountText}${unit}`;
  if (flow.direction === 'out') return `−${flow.amountText}${unit}`;
  return `${flow.amountText}${unit}`;
}

function accountText(id: unknown, lookups: ActivityLookups): string {
  const key = String(id ?? '');
  return lookups.accounts[key]?.name || key;
}

export function summarizeActivity(op: [number, Record<string, unknown>], lookups: ActivityLookups, zh: boolean): string {
  const name = opNameOf(op);
  const d = op[1] ?? {};
  if (name === 'transfer') {
    const memo = memoHint(d.memo);
    const memoText = memo.present ? (memo.encrypted ? (zh ? ' · 含加密备注' : ' · encrypted memo') : ` · ${zh ? '备注' : 'memo'}: ${memo.text}`) : '';
    return `${accountText(d.from, lookups)} → ${accountText(d.to, lookups)} ${assetText(d.amount, lookups)}${memoText}`;
  }
  if (name === 'fill_order') {
    return `${accountText(d.account_id, lookups)} ${zh ? '支付' : 'pays'} ${assetText(d.pays, lookups)} ${zh ? '收到' : 'receives'} ${assetText(d.receives, lookups)}`;
  }
  if (name === 'limit_order_create') {
    return `${accountText(d.seller, lookups)} ${zh ? '卖出' : 'sells'} ${assetText(d.amount_to_sell, lookups)} ${zh ? '换取' : 'for'} ${assetText(d.min_to_receive, lookups)}`;
  }
  if (name === 'limit_order_cancel') return `${zh ? '撤销挂单' : 'Cancel order'} ${String(d.order ?? '')}`;
  if (name === 'limit_order_update') return `${zh ? '修改挂单' : 'Update order'} ${String(d.order ?? '')}`;
  if (name.startsWith('liquidity_pool_')) {
    return `${accountText(d.account, lookups)} ${String(d.pool ?? '')} ${d.amount_a ? assetText(d.amount_a, lookups) : ''} ${d.amount_b ? assetText(d.amount_b, lookups) : ''} ${d.share_amount ? assetText(d.share_amount, lookups) : ''} ${d.amount_to_sell ? assetText(d.amount_to_sell, lookups) : ''}`.replace(/\s+/g, ' ').trim();
  }
  if (name === 'samet_fund_borrow') {
    return `${accountText(d.borrower, lookups)} ${zh ? '借入' : 'borrows'} ${assetText(d.borrow_amount, lookups)} · ${zh ? '资金池' : 'fund'} ${String(d.fund_id ?? '')}`.trim();
  }
  if (name === 'samet_fund_repay') {
    const fee = d.fund_fee ? ` · ${zh ? '手续费' : 'fee'} ${assetText(d.fund_fee, lookups)}` : '';
    return `${accountText(d.account, lookups)} ${zh ? '归还' : 'repays'} ${assetText(d.repay_amount, lookups)}${fee} · ${zh ? '资金池' : 'fund'} ${String(d.fund_id ?? '')}`.trim();
  }
  if (name.startsWith('samet_fund_')) {
    return `${accountText(d.owner_account ?? d.account, lookups)} ${zh ? activityOpLabel(name, true) : activityOpLabel(name, false)} ${String(d.fund_id ?? '')}`.trim();
  }
  if (name.startsWith('credit_') || name === 'call_order_update') {
    return `${name} ${String(d.deal_id ?? d.offer_id ?? d.funding_account ?? '')}`.trim();
  }
  if (name.startsWith('proposal_')) return `${name} ${String(d.proposal ?? d.fee_paying_account ?? '')}`.trim();
  const label = OPS_BY_ID.get(op[0])?.label ?? name;
  return activityOpLabel(name, zh, label);
}

export function activityLabel(kind: ActivityKind, zh: boolean): string {
  const row = ACTIVITY_FILTERS.find((f) => f.id === kind) ?? ACTIVITY_FILTERS[ACTIVITY_FILTERS.length - 1]!;
  return zh ? row.zh : row.en;
}

const ACTIVITY_OP_LABELS: Record<string, [string, string]> = {
  fill_order: ['限价单成交', 'Limit order filled'],
  asset_settle_cancel: ['取消强制清算', 'Force settlement cancelled'],
  fba_distribute: ['FBA 分配', 'FBA distribution'],
  execute_bid: ['竞价成交', 'Bid filled'],
  htlc_redeemed: ['HTLC 已兑付', 'HTLC redeemed'],
  htlc_refund: ['HTLC 已退款', 'HTLC refunded'],
  credit_deal_expired: ['借贷到期', 'Credit deal expired'],
  samet_fund_borrow: ['闪电贷借款', 'Flash-loan borrow'],
  samet_fund_repay: ['闪电贷还款', 'Flash-loan repay'],
};

export function activityOpLabel(name: string, zh: boolean, fallbackZh?: string): string {
  const mapped = ACTIVITY_OP_LABELS[name];
  if (mapped) return zh ? mapped[0] : mapped[1];
  if (zh) return (fallbackZh ?? name).replace(/\(虚拟操作\)/g, '').trim() || name;
  return name;
}

export function opTypeLabel(op: [number, Record<string, unknown>], zh: boolean): string {
  const def = OPS_BY_ID.get(op[0]);
  if (!def) return `op ${op[0]}`;
  return activityOpLabel(def.name, zh, def.label);
}

export function explorerBlockUrl(network: 'mainnet' | 'testnet', blockNum: number): string | null {
  if (!Number.isInteger(blockNum) || blockNum <= 0) return null;
  if (network === 'testnet') return `https://bitsharescan.github.io/?network=testnet#/block/${blockNum}`;
  return `https://bitsharescan.github.io/#/block/${blockNum}`;
}

export function explorerTxUrl(network: 'mainnet' | 'testnet', trxId: string | undefined): string | null {
  if (!trxId) return null;
  if (network === 'testnet') return `https://bitsharescan.github.io/?network=testnet#/tx/${trxId}`;
  return `https://bitsharescan.github.io/#/tx/${trxId}`;
}

export interface ActivityRow {
  id: string;
  blockNum: number;
  trxInBlock: number;
  opInTrx: number;
  time: string;
  localTime: string;
  kind: ActivityKind;
  opName: string;
  typeLabelZh: string;
  typeLabelEn: string;
  summaryZh: string;
  summaryEn: string;
  memo: MemoHint;
  trxId?: string;
  direction?: ActivityFlowDir;
  amountText?: string;
  amountSymbol?: string;
  counterparty?: string;
}

export function toActivityRow(item: HistoryItem, lookups: ActivityLookups, timeZone?: string, accountId?: string): ActivityRow {
  const op = item.op as [number, Record<string, unknown>];
  const kind = classifyActivity(op);
  const flow = activityFlow(op, lookups, accountId);
  return {
    id: item.id,
    blockNum: item.block_num,
    trxInBlock: Number(item.trx_in_block ?? 0),
    opInTrx: Number(item.op_in_trx ?? 0),
    time: item.time ?? '',
    localTime: formatLocalTime(item.time, timeZone),
    kind,
    opName: opNameOf(op),
    typeLabelZh: opTypeLabel(op, true),
    typeLabelEn: opTypeLabel(op, false),
    summaryZh: summarizeActivity(op, lookups, true),
    summaryEn: summarizeActivity(op, lookups, false),
    memo: opNameOf(op) === 'transfer' ? memoHint(op[1]?.memo) : { present: false, encrypted: false, text: '' },
    trxId: item.trx_id,
    direction: flow.direction,
    amountText: flow.amountText,
    amountSymbol: flow.amountSymbol,
    counterparty: flow.counterparty,
  };
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** UTF-8 BOM CSV of the currently loaded and filtered rows. */
export function activityCsv(rows: ActivityRow[], zh: boolean): string {
  const header = zh
    ? ['时间', '操作类型', '摘要', '区块', '记录ID', '交易ID', '备注']
    : ['Time', 'Type', 'Summary', 'Block', 'Record', 'Txid', 'Memo'];
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows) {
    const memo = !row.memo.present ? '' : row.memo.encrypted ? (zh ? '含加密备注' : 'encrypted memo') : row.memo.text;
    lines.push([
      row.localTime,
      zh ? row.typeLabelZh : row.typeLabelEn,
      zh ? row.summaryZh : row.summaryEn,
      String(row.blockNum),
      row.id,
      row.trxId ?? '',
      memo,
    ].map((v) => csvCell(String(v))).join(','));
  }
  return `\uFEFF${lines.join('\n')}\n`;
}

export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const nodeCall: NodeCall = (api, method, params) => chain.call(api, method, params);

export async function loadActivityPage(accountId: string, before: number | null): Promise<{ rows: ActivityRow[]; next: number | null }> {
  const page = await fetchNodeHistory(nodeCall, { accountId, limit: ACTIVITY_PAGE, before }, { timestamps: true });
  const accountIds = new Set<string>();
  const assetIds = new Set<string>();
  for (const item of page.items) {
    collectLookupIds(item.op?.[1], accountIds, assetIds);
  }
  const [accounts, assets] = await Promise.all([
    accountsById([...accountIds]),
    assetsById([...assetIds]),
  ]);
  const lookups = { accounts, assets };
  return { rows: page.items.map((item) => toActivityRow(item, lookups, undefined, accountId)), next: page.next };
}

function collectLookupIds(value: unknown, accounts: Set<string>, assets: Set<string>) {
  if (typeof value === 'string') {
    if (/^1\.2\.\d+$/.test(value)) accounts.add(value);
    if (/^1\.3\.\d+$/.test(value)) assets.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectLookupIds(item, accounts, assets);
    return;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) collectLookupIds(item, accounts, assets);
  }
}
