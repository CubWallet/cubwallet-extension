/**
 * Manage-page vesting display and withdraw helpers.
 * Withdrawable amounts always come from `vestingWithdrawable` / `loadVestingBalances`.
 */
import { biError, parseAmount, plainAmount } from '../../../../src/lib/amount';
import { parseChainTime } from '../../../../src/lib/credit';
import { parseVestingPolicy, type VestingKind } from '../../../../src/lib/vesting';
import type { VestingRowView } from '../../../../src/background/extra-data';
import { FEE } from './wallet';

export interface VestingCopy {
  zh: string;
  en: string;
}

export function visibleVestingRows(rows: VestingRowView[]): VestingRowView[] {
  return rows.filter((row) => {
    try { return BigInt(row.total) > 0n; } catch { return false; }
  });
}

export function vestingUnits(raw: string, precision: number): number {
  try {
    const value = Number(BigInt(raw || '0')) / 10 ** Math.max(0, precision);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

/** Tiny leftover vesting rows, including amounts that display as `<0.0001`. */
export function isDustVestingRow(row: Pick<VestingRowView, 'total' | 'precision'>): boolean {
  const units = vestingUnits(row.total, row.precision);
  return units > 0 && units < 0.01;
}

export function splitDustVestingRows<T extends Pick<VestingRowView, 'total' | 'precision'>>(
  rows: T[],
  showDust: boolean,
): { visible: T[]; dust: T[] } {
  if (showDust) return { visible: rows, dust: rows.filter(isDustVestingRow) };
  const visible: T[] = [];
  const dust: T[] = [];
  for (const row of rows) {
    if (isDustVestingRow(row)) dust.push(row);
    else visible.push(row);
  }
  return { visible, dust };
}

export interface VestingAssetGroup<T extends Pick<VestingRowView, 'id' | 'assetId' | 'symbol' | 'precision' | 'total' | 'withdrawable'>> {
  key: string;
  assetId: string;
  symbol: string;
  precision: number;
  rows: T[];
  total: string;
  withdrawable: string;
}

export function groupVestingByAsset<T extends Pick<VestingRowView, 'id' | 'assetId' | 'symbol' | 'precision' | 'total' | 'withdrawable'>>(
  rows: T[],
): VestingAssetGroup<T>[] {
  const order: string[] = [];
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.assetId || row.symbol;
    const list = map.get(key);
    if (list) list.push(row);
    else {
      map.set(key, [row]);
      order.push(key);
    }
  }
  return order.map((key) => {
    const items = map.get(key) ?? [];
    const head = items[0]!;
    let total = 0n;
    let withdrawable = 0n;
    for (const item of items) {
      try { total += BigInt(item.total || '0'); } catch { /* skip */ }
      try { withdrawable += BigInt(item.withdrawable || '0'); } catch { /* skip */ }
    }
    return {
      key,
      assetId: head.assetId,
      symbol: head.symbol,
      precision: head.precision,
      rows: items,
      total: total.toString(),
      withdrawable: withdrawable.toString(),
    };
  });
}

export function vestingBarVisible(ratio: number): boolean {
  return Number.isFinite(ratio) && ratio > 0 && ratio < 0.999;
}

export function vestingPolicyLabel(policy: unknown): VestingCopy {
  const parsed = parseVestingPolicy(policy);
  if (parsed.kind === 'linear') return { zh: '线性解锁（Linear）', en: 'Linear vesting' };
  if (parsed.kind === 'cdd') return { zh: '币天解锁（CCD）', en: 'Coin-days (CCD)' };
  if (parsed.kind === 'instant') return { zh: '立即可取（Instant）', en: 'Instant' };
  return { zh: '未知策略', en: 'Unknown policy' };
}

export function vestingKindLabel(kind: VestingKind): VestingCopy | null {
  if (kind === 'cashback') return { zh: '手续费返还', en: 'Cashback' };
  if (kind === 'worker') return { zh: '预算项目', en: 'Worker pay' };
  if (kind === 'witness') return { zh: '见证人报酬', en: 'Witness pay' };
  return null;
}

export function vestingTypeLine(kind: VestingKind, policy: unknown): VestingCopy {
  const policyLab = vestingPolicyLabel(policy);
  const kindLab = vestingKindLabel(kind);
  if (!kindLab) return policyLab;
  return { zh: `${kindLab.zh} · ${policyLab.zh}`, en: `${kindLab.en} · ${policyLab.en}` };
}

function ratioOf(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  if (part <= 0n) return 0;
  if (part >= total) return 1;
  return Number((part * 10000n) / total) / 10000;
}

function pctText(ratio: number): string {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

export function vestingNowSec(now: string | undefined): number {
  const parsed = parseChainTime(String(now ?? ''));
  return Number.isFinite(parsed) ? parsed : Math.floor(Date.now() / 1000);
}

export function vestingProgress(policy: unknown, total: bigint, withdrawable: bigint, nowSec: number): VestingCopy & { ratio: number } {
  const parsed = parseVestingPolicy(policy);
  const ratio = ratioOf(withdrawable, total);
  if (parsed.kind === 'instant') {
    return { ratio: total > 0n ? 1 : 0, zh: '已全部解锁，可立即提取', en: 'Fully unlocked and available now' };
  }
  if (parsed.kind === 'unknown') {
    return { ratio: 0, zh: '当前无法计算可提取数量', en: 'Withdrawable amount cannot be calculated' };
  }
  if (parsed.kind === 'linear') {
    if (!Number.isFinite(parsed.begin) || nowSec <= parsed.begin) {
      return { ratio: 0, zh: '尚未开始解锁', en: 'Vesting has not started' };
    }
    const elapsed = nowSec - parsed.begin;
    if (elapsed < parsed.cliff) {
      return { ratio: 0, zh: '仍在锁定期，暂不可提取', en: 'Still in the cliff period' };
    }
    if (parsed.duration > 0 && elapsed < parsed.duration) {
      const vestedRatio = Math.max(0, Math.min(1, elapsed / parsed.duration));
      return {
        ratio: vestedRatio,
        zh: `已解锁 ${pctText(vestedRatio)}，其余仍在线性释放`,
        en: `${pctText(vestedRatio)} unlocked; the rest is still vesting`,
      };
    }
    return { ratio: 1, zh: '已全部解锁', en: 'Fully unlocked' };
  }
  if (!Number.isFinite(parsed.startClaim) || nowSec <= parsed.startClaim) {
    return { ratio: 0, zh: '尚未到可领取时间', en: 'Claim time has not started' };
  }
  if (withdrawable <= 0n) {
    return { ratio: 0, zh: '币天仍在累积，当前不可提取', en: 'Coin-days are still accruing' };
  }
  if (withdrawable >= total) {
    return { ratio: 1, zh: '币天已满，可全部提取', en: 'Coin-days are full; the whole balance can be withdrawn' };
  }
  return {
    ratio,
    zh: `币天累积中，当前可提取 ${pctText(ratio)}`,
    en: `Coin-days are accruing; ${pctText(ratio)} can be withdrawn now`,
  };
}

export function maxVestingAmountText(withdrawable: string, precision: number): string {
  try { return plainAmount(withdrawable, precision); } catch { return '0'; }
}

export function vestingPercentAmountText(withdrawable: string, precision: number, percent: number): string {
  try {
    const raw = BigInt(withdrawable || '0');
    const pct = Math.max(0, Math.min(100, Math.round(percent)));
    const slice = pct >= 100 ? raw : (raw * BigInt(pct)) / 100n;
    return plainAmount(slice.toString(), precision);
  } catch {
    return '0';
  }
}

export function parseVestingWithdrawAmount(input: string, precision: number, withdrawable: bigint): bigint {
  const raw = parseAmount(input, precision);
  if (raw > withdrawable) throw biError('超过当前可提取数量', 'Above the amount withdrawable now');
  return raw;
}

export function vestingWithdrawBlockedReason(withdrawable: bigint, policy: unknown, total: bigint, nowSec: number): VestingCopy | null {
  if (withdrawable > 0n) return null;
  const progress = vestingProgress(policy, total, withdrawable, nowSec);
  return { zh: `当前可提取为 0：${progress.zh}`, en: `Nothing can be withdrawn now: ${progress.en}` };
}

export function buildVestingWithdrawOp(owner: string, vestingId: string, amount: string, assetId: string): ['vesting_balance_withdraw', Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(owner)) throw new Error('账户无效');
  if (!/^1\.13\.\d+$/.test(vestingId)) throw new Error('锁仓余额无效');
  if (!/^1\.3\.\d+$/.test(assetId)) throw new Error('资产无效');
  if (!/^\d+$/.test(amount) || amount === '0') throw new Error('金额必须大于 0');
  return ['vesting_balance_withdraw', {
    fee: FEE,
    vesting_balance: vestingId,
    owner,
    amount: { amount, asset_id: assetId },
  }];
}

export function vestingAmountIssue(input: string, precision: number, withdrawable: bigint): VestingCopy | null {
  if (!input.trim()) return { zh: '请填写提取数量。', en: 'Enter the amount to withdraw.' };
  try {
    parseVestingWithdrawAmount(input, precision, withdrawable);
    return null;
  } catch (e) {
    const err = e as { message?: string; en?: string };
    return { zh: err.message || '金额无效', en: err.en || 'Invalid amount' };
  }
}

export function vestingSubmitDisabled(opts: {
  canSign: boolean;
  busy: boolean;
  withdrawable: bigint;
  amount: string;
  precision: number;
}): boolean {
  if (!opts.canSign || opts.busy || opts.withdrawable <= 0n) return true;
  return vestingAmountIssue(opts.amount, opts.precision, opts.withdrawable) != null;
}
