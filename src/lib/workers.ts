/**
 * Worker (budget-item) votes use vote type 2. Funding follows the maintenance
 * pass: positive net votes, active now, highest net first, each taking
 * min(daily pay, budget still left). A worker is funded when that payment is > 0.
 */
import { voteKind } from './voting';

export type WorkerPhase = 'active' | 'upcoming' | 'ended';

export interface WorkerFundingInput {
  id: string;
  dailyPay: bigint;
  votesFor: bigint;
  votesAgainst: bigint;
  beginSec: number;
  endSec: number;
  voteFor: string;
  voteAgainst?: string;
}

export interface WorkerFunding extends WorkerFundingInput {
  netVotes: bigint;
  phase: WorkerPhase;
  funded: boolean;
}

export function workerPhase(beginSec: number, endSec: number, nowSec: number): WorkerPhase {
  if (nowSec < beginSec) return 'upcoming';
  if (nowSec >= endSec) return 'ended';
  return 'active';
}

export function markWorkerFunding<T extends WorkerFundingInput>(rows: T[], budget: bigint, nowSec: number): (T & WorkerFunding)[] {
  if (budget < 0n) throw new Error('预算无效');
  const tagged = rows.map((r) => ({
    ...r,
    netVotes: r.votesFor - r.votesAgainst,
    phase: workerPhase(r.beginSec, r.endSec, nowSec),
    funded: false,
  }));
  const order = tagged
    .filter((r) => r.phase === 'active' && r.netVotes > 0n)
    .sort((a, b) => (a.netVotes === b.netVotes ? a.id.localeCompare(b.id) : (a.netVotes > b.netVotes ? -1 : 1)));
  let left = budget;
  for (const r of order) {
    if (left <= 0n || r.dailyPay <= 0n) continue;
    const pay = r.dailyPay < left ? r.dailyPay : left;
    if (pay > 0n) {
      r.funded = true;
      left -= pay;
    }
  }
  return tagged;
}

export function isWorkerVote(voteId: string): boolean {
  try { return voteKind(voteId) === 'worker'; } catch { return false; }
}

/** Worker vote ids already on the account, including ones missing from the active list. */
export function existingWorkerVotes(votes: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of votes) {
    if (!isWorkerVote(v) || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/**
 * Replace worker votes with `selected` (vote_for ids) and keep every witness / committee vote.
 * Unknown ids throw. Duplicates are dropped.
 */
export function replaceWorkerVotes(votes: string[], selected: string[]): string[] {
  const next: string[] = [];
  const seen = new Set<string>();
  for (const v of votes) {
    voteKind(v);
    if (isWorkerVote(v) || seen.has(v)) continue;
    seen.add(v);
    next.push(v);
  }
  for (const v of selected) {
    if (voteKind(v) !== 'worker') throw new Error('预算项目选票必须是 2: 开头的 vote_id');
    if (seen.has(v)) continue;
    seen.add(v);
    next.push(v);
  }
  return next;
}
