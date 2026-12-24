/**
 * Group account activity by on-chain transaction and by local calendar date.
 */
import { formatSignedAmount, type ActivityFlowDir, type ActivityKind, type ActivityRow } from './activity';

export interface ActivityTxGroup {
  key: string;
  blockNum: number;
  trxInBlock: number;
  rows: ActivityRow[];
  time: string;
  localTime: string;
  trxId?: string;
  kind: ActivityKind;
}

export interface ActivityDateGroup {
  dateKey: string;
  labelZh: string;
  labelEn: string;
  groups: ActivityTxGroup[];
}

export function activityTxKey(row: Pick<ActivityRow, 'blockNum' | 'trxInBlock' | 'id'>): string {
  if (Number.isInteger(row.blockNum) && row.blockNum > 0 && Number.isInteger(row.trxInBlock) && row.trxInBlock >= 0) {
    return `${row.blockNum}:${row.trxInBlock}`;
  }
  return `id:${row.id}`;
}

export function groupActivityByTx(rows: ActivityRow[]): ActivityTxGroup[] {
  const order: string[] = [];
  const map = new Map<string, ActivityRow[]>();
  for (const row of rows) {
    const key = activityTxKey(row);
    const list = map.get(key);
    if (list) list.push(row);
    else {
      map.set(key, [row]);
      order.push(key);
    }
  }
  return order.map((key) => {
    const items = (map.get(key) ?? []).slice().sort((a, b) => a.opInTrx - b.opInTrx || a.id.localeCompare(b.id));
    const head = items[0]!;
    const kinds = new Set(items.map((r) => r.kind));
    return {
      key,
      blockNum: head.blockNum,
      trxInBlock: head.trxInBlock,
      rows: items,
      time: head.time,
      localTime: head.localTime,
      trxId: items.find((r) => r.trxId)?.trxId,
      kind: kinds.size === 1 ? head.kind : 'other',
    };
  });
}

export function localDateKey(localTime: string, chainTime?: string, timeZone?: string): string {
  const fromLocal = /^(\d{4}-\d{2}-\d{2})/.exec(String(localTime ?? '').trim());
  if (fromLocal) return fromLocal[1]!;
  const raw = String(chainTime ?? '').trim();
  if (!raw) return '';
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
  if (!Number.isFinite(ms)) return '';
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function shiftDateKey(dateKey: string, days: number): string {
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + days * 86400_000).toISOString().slice(0, 10);
}

export function activityDateLabel(dateKey: string, todayKey: string, zh: boolean): { zh: string; en: string } {
  if (!dateKey) return { zh: '未知日期', en: 'Unknown date' };
  if (dateKey === todayKey) return { zh: '今天', en: 'Today' };
  if (dateKey === shiftDateKey(todayKey, -1)) return { zh: '昨天', en: 'Yesterday' };
  return { zh: dateKey, en: dateKey };
}

export function todayDateKey(now = new Date(), timeZone?: string): string {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function groupActivityByDate(
  groups: ActivityTxGroup[],
  opts?: { now?: Date; timeZone?: string },
): ActivityDateGroup[] {
  const today = todayDateKey(opts?.now ?? new Date(), opts?.timeZone);
  const order: string[] = [];
  const map = new Map<string, ActivityTxGroup[]>();
  for (const group of groups) {
    const key = localDateKey(group.localTime, group.time, opts?.timeZone) || 'unknown';
    const list = map.get(key);
    if (list) list.push(group);
    else {
      map.set(key, [group]);
      order.push(key);
    }
  }
  return order.map((dateKey) => {
    const labels = activityDateLabel(dateKey === 'unknown' ? '' : dateKey, today, true);
    return {
      dateKey,
      labelZh: labels.zh,
      labelEn: activityDateLabel(dateKey === 'unknown' ? '' : dateKey, today, false).en,
      groups: map.get(dateKey) ?? [],
    };
  });
}

export function summarizeActivityGroup(group: ActivityTxGroup, zh: boolean): { type: string; summary: string } {
  if (group.rows.length === 1) {
    const row = group.rows[0]!;
    return {
      type: zh ? row.typeLabelZh : row.typeLabelEn,
      summary: zh ? row.summaryZh : row.summaryEn,
    };
  }
  const fills = group.rows.filter((r) => r.opName === 'fill_order').length;
  if (fills === group.rows.length) {
    return {
      type: zh ? '限价单成交' : 'Limit order filled',
      summary: zh ? `限价单成交 · 共 ${fills} 笔成交` : `Limit order filled · ${fills} fills`,
    };
  }
  const head = group.rows[0]!;
  const type = zh ? head.typeLabelZh : head.typeLabelEn;
  return {
    type,
    summary: zh ? `${type} · 共 ${group.rows.length} 笔操作` : `${type} · ${group.rows.length} operations`,
  };
}

export interface ActivityTimelineView {
  type: string;
  summary: string;
  counterparty: string;
  amount: string;
  direction: ActivityFlowDir;
  iconKind: ActivityKind;
}

export function timelineActivityGroup(group: ActivityTxGroup, zh: boolean): ActivityTimelineView {
  const summary = summarizeActivityGroup(group, zh);
  const head = group.rows[0]!;
  const amountRow = group.rows.find((row) => row.amountText) ?? head;
  const direction = (amountRow.direction ?? 'none') as ActivityFlowDir;
  return {
    type: summary.type,
    summary: summary.summary,
    counterparty: amountRow.counterparty || '',
    amount: formatSignedAmount({
      direction,
      amountText: amountRow.amountText ?? '',
      amountSymbol: amountRow.amountSymbol ?? '',
    }),
    direction,
    iconKind: group.kind === 'all' ? head.kind : group.kind,
  };
}
