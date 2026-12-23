/**
 * Display metrics for the manage vesting-balance table.
 * Coin-day columns follow the chain CDD policy; other policies show no coin-days.
 */
import { parseVestingPolicy, vestingWithdrawable, VESTING_KIND_LABEL, type VestingKind } from '../../../../src/lib/vesting';

export type VestingSortKey = 'id' | 'type' | 'amount';
export type SortDir = 'asc' | 'desc';

export interface VestingBoardInput {
  id: string;
  kind: VestingKind;
  assetId: string;
  symbol: string;
  precision: number;
  total: string;
  withdrawable: string;
  policy: unknown;
}

export interface VestingBoardRow extends VestingBoardInput {
  policyKind: 'cdd' | 'linear' | 'instant' | 'unknown';
  typeLabel: { zh: string; en: string };
  coinDaysRequired: string | null;
  coinDaysEarned: string | null;
  daysLeft: number | null;
  unlocked: boolean;
}

const DAY = 86400;

function coinDays(coinSeconds: bigint, precision: number): string {
  const scale = 10n ** BigInt(Math.max(0, precision));
  const unitSeconds = BigInt(DAY) * scale;
  const whole = coinSeconds / unitSeconds;
  const frac = coinSeconds % unitSeconds;
  if (frac === 0n) return whole.toString();
  const hundredths = (frac * 100n) / unitSeconds;
  return `${whole}.${hundredths.toString().padStart(2, '0')}`.replace(/\.?0+$/, '');
}

function earnedCoinSeconds(policy: ReturnType<typeof parseVestingPolicy>, balance: bigint, nowSec: number): bigint {
  if (policy.kind !== 'cdd') return 0n;
  if (!Number.isFinite(policy.lastUpdate)) return policy.earned;
  const delta = BigInt(Math.max(0, nowSec - policy.lastUpdate));
  let earned = policy.earned + balance * delta;
  const cap = balance * BigInt(Math.max(policy.vestingSeconds, 0));
  if (cap > 0n && earned > cap) earned = cap;
  return earned < 0n ? 0n : earned;
}

export function vestingPolicyLabel(policy: unknown): { zh: string; en: string; kind: VestingBoardRow['policyKind'] } {
  const p = parseVestingPolicy(policy);
  if (p.kind === 'cdd') return { zh: '币天锁仓', en: 'Coin-day vesting', kind: 'cdd' };
  if (p.kind === 'linear') return { zh: '线性锁仓', en: 'Linear vesting', kind: 'linear' };
  if (p.kind === 'instant') return { zh: '即时锁仓', en: 'Instant vesting', kind: 'instant' };
  return { zh: '其他', en: 'Other', kind: 'unknown' };
}

export function vestingDaysLeft(policy: unknown, total: bigint, nowSec: number): { daysLeft: number | null; unlocked: boolean } {
  const p = parseVestingPolicy(policy);
  const allowed = vestingWithdrawable(policy, total, nowSec);
  if (p.kind === 'instant') return { daysLeft: 0, unlocked: true };
  if (p.kind === 'unknown') return { daysLeft: null, unlocked: allowed >= total && total > 0n };
  if (p.kind === 'linear') {
    if (!Number.isFinite(p.begin) || p.duration <= 0) return { daysLeft: 0, unlocked: allowed >= total };
    const end = p.begin + Math.max(p.duration, p.cliff);
    if (nowSec >= end || (total > 0n && allowed >= total)) return { daysLeft: 0, unlocked: true };
    return { daysLeft: Math.max(0, (end - nowSec) / DAY), unlocked: false };
  }
  if (total <= 0n) return { daysLeft: 0, unlocked: true };
  if (nowSec <= p.startClaim) {
    const wait = Number.isFinite(p.startClaim) ? Math.max(0, (p.startClaim - nowSec) / DAY) : 0;
    const vest = Math.max(p.vestingSeconds, 0) / DAY;
    return { daysLeft: wait + vest, unlocked: false };
  }
  const required = total * BigInt(Math.max(p.vestingSeconds, 1));
  const earned = earnedCoinSeconds(p, total, nowSec);
  if (earned >= required || allowed >= total) return { daysLeft: 0, unlocked: true };
  const missing = required - earned;
  return { daysLeft: Number(missing / total) / DAY, unlocked: false };
}

export function toVestingBoardRow(row: VestingBoardInput, nowSec: number): VestingBoardRow {
  const policy = parseVestingPolicy(row.policy);
  const label = vestingPolicyLabel(row.policy);
  const total = BigInt(row.total || '0');
  const left = vestingDaysLeft(row.policy, total, nowSec);
  const kind = VESTING_KIND_LABEL[row.kind];
  return {
    ...row,
    policyKind: label.kind,
    typeLabel: {
      zh: kind ? `${label.zh} · ${kind.zh}` : label.zh,
      en: kind ? `${label.en} · ${kind.en}` : label.en,
    },
    coinDaysRequired: policy.kind === 'cdd' ? coinDays(total * BigInt(Math.max(policy.vestingSeconds, 0)), row.precision) : null,
    coinDaysEarned: policy.kind === 'cdd' ? coinDays(earnedCoinSeconds(policy, total, nowSec), row.precision) : null,
    daysLeft: left.daysLeft,
    unlocked: left.unlocked,
  };
}

export function filterVestingRows(rows: VestingBoardRow[], query: string): VestingBoardRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((row) => `${row.id} ${row.symbol} ${row.assetId} ${row.kind} ${row.typeLabel.zh} ${row.typeLabel.en} ${row.policyKind}`.toLowerCase().includes(q));
}

export function sortVestingRows(rows: VestingBoardRow[], key: VestingSortKey, dir: SortDir): VestingBoardRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let n = 0;
    if (key === 'id') n = Number(a.id.split('.')[2] ?? 0) - Number(b.id.split('.')[2] ?? 0);
    else if (key === 'type') n = a.typeLabel.zh.localeCompare(b.typeLabel.zh);
    else n = BigInt(a.total) === BigInt(b.total) ? 0 : (BigInt(a.total) > BigInt(b.total) ? 1 : -1);
    if (n !== 0) return n * sign;
    return a.id.localeCompare(b.id);
  });
}

export function nextVestingSort(current: { key: VestingSortKey; dir: SortDir }, key: VestingSortKey): { key: VestingSortKey; dir: SortDir } {
  if (current.key !== key) return { key, dir: key === 'amount' ? 'desc' : 'asc' };
  return { key, dir: current.dir === 'desc' ? 'asc' : 'desc' };
}
