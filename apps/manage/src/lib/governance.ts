/**
 * Manage-page governance helpers: filter, sort, pending vote drafts, worker
 * budget rows, and a voting-only account_update that keeps memo_key.
 */
import { formatAmount } from '../../../../src/lib/amount';
import type { VoteCandidate, WorkerVoteRow } from '../../../../src/lib/messages';
import { buildVotingOptions, isSelfVoting, PROXY_TO_SELF, type AccountOptions } from '../../../../src/lib/voting';
import { FEE } from './wallet';

export const GOV_PAGE_SIZE = 20;
export const LEGACY_VOTE_FLOOR = 2_000_000_000_000n; // 20,000,000 BTS in satoshis
export const LEGACY_AGE_MS = 60 * 24 * 3600 * 1000;

export type SortDir = 'asc' | 'desc';
export type CandidateSortKey = 'name' | 'votes' | 'status' | 'supported';
export type WorkerSortKey = 'id' | 'description' | 'votes' | 'period' | 'dailyPay';
export type WorkerPhaseFilter = 'proposed' | 'active';

export interface CandidateRow extends VoteCandidate {
  supported: boolean;
}

export interface WorkerBoardRow extends WorkerVoteRow {
  rest: string;
  fundedPercent: number;
  supported: boolean;
}

export function normalizeProxyName(value: string): string {
  return value.trim().toLowerCase();
}

export function savedProxyName(votingAccount: string, accountId: string, proxyName?: string): string {
  if (isSelfVoting(votingAccount, accountId)) return '';
  return (proxyName || votingAccount).trim();
}

export function sameVoteSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, i) => id === right[i]);
}

export function votingDraftDirty(input: {
  savedProxy: string;
  draftProxy: string;
  savedVotes: string[];
  draftVotes: string[];
}): boolean {
  return normalizeProxyName(input.savedProxy) !== normalizeProxyName(input.draftProxy)
    || !sameVoteSet(input.savedVotes, input.draftVotes);
}

export function toggleVoteId(votes: string[], voteId: string): string[] {
  if (!voteId) return votes;
  return votes.includes(voteId) ? votes.filter((id) => id !== voteId) : [...votes, voteId];
}

export function candidateSupported(votes: string[], voteId: string): boolean {
  return !!voteId && votes.includes(voteId);
}

export function filterCandidates(rows: VoteCandidate[], query: string): VoteCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((row) => `${row.name} ${row.accountId} ${row.voteId} ${row.id} ${row.url ?? ''}`.toLowerCase().includes(q));
}

function cmpBig(a: string, b: string): number {
  const left = BigInt(a || '0');
  const right = BigInt(b || '0');
  return left === right ? 0 : left > right ? 1 : -1;
}

export function sortCandidates(
  rows: VoteCandidate[],
  key: CandidateSortKey,
  dir: SortDir,
  votes: string[],
): VoteCandidate[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let n = 0;
    if (key === 'name') n = a.name.localeCompare(b.name);
    else if (key === 'votes') n = cmpBig(a.totalVotes, b.totalVotes);
    else if (key === 'status') n = Number(a.active) - Number(b.active);
    else n = Number(candidateSupported(votes, a.voteId)) - Number(candidateSupported(votes, b.voteId));
    if (n !== 0) return n * sign;
    return cmpBig(b.totalVotes, a.totalVotes) || a.name.localeCompare(b.name);
  });
}

export function defaultCandidateSort(): { key: CandidateSortKey; dir: SortDir } {
  return { key: 'votes', dir: 'desc' };
}

export function nextSort<T extends string>(current: { key: T; dir: SortDir }, key: T, defaultDir: SortDir = 'desc'): { key: T; dir: SortDir } {
  if (current.key !== key) return { key, dir: defaultDir };
  return { key, dir: current.dir === 'desc' ? 'asc' : 'desc' };
}

export function safeHttpUrl(raw?: string): string | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  const href = /^https?:\/\//i.test(text) ? text : (text.includes('.') ? `https://${text}` : '');
  if (!href) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function workerNetVotes(row: Pick<WorkerVoteRow, 'votesFor' | 'votesAgainst' | 'netVotes'>): bigint {
  if (row.netVotes != null && row.netVotes !== '') {
    try { return BigInt(row.netVotes); } catch { /* fall through */ }
  }
  return BigInt(row.votesFor || '0') - BigInt(row.votesAgainst || '0');
}

export function isLegacyWorker(row: WorkerVoteRow, nowMs: number, peers: WorkerVoteRow[]): boolean {
  if (row.phase === 'ended') return true;
  const votes = workerNetVotes(row);
  if (votes >= LEGACY_VOTE_FLOOR) return false;
  const begin = Date.parse(/Z$/.test(row.begin) ? row.begin : `${row.begin}Z`);
  const startedLongAgo = Number.isFinite(begin) && nowMs - begin >= LEGACY_AGE_MS;
  const similarNewer = peers.some((other) => {
    if (other.id === row.id || other.phase === 'ended') return false;
    const a = row.name.trim().toLowerCase();
    const b = other.name.trim().toLowerCase();
    if (!a || !b) return false;
    const newer = Number(other.id.split('.')[2] ?? 0) > Number(row.id.split('.')[2] ?? 0);
    return newer && (a === b || a.includes(b) || b.includes(a));
  });
  return startedLongAgo || similarNewer;
}

export function filterWorkers<T extends WorkerVoteRow>(
  rows: T[],
  query: string,
  phase: WorkerPhaseFilter,
  hideLegacy: boolean,
  nowMs = Date.now(),
): T[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (row.phase === 'ended') {
      if (hideLegacy) return false;
    } else if (hideLegacy && !(row.phase === 'active' && row.funded) && isLegacyWorker(row, nowMs, rows)) {
      return false;
    } else if (phase === 'proposed') {
      if (!(row.phase === 'upcoming' || (row.phase === 'active' && !row.funded))) return false;
    } else if (!(row.phase === 'active' && row.funded)) {
      return false;
    }
    if (!q) return true;
    return `${row.name} ${row.accountName ?? ''} ${row.accountId} ${row.id} ${row.url} ${row.voteFor}`.toLowerCase().includes(q);
  });
}

export function sortWorkers<T extends WorkerVoteRow>(rows: T[], key: WorkerSortKey, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let n = 0;
    if (key === 'id') n = Number(a.id.split('.')[2] ?? 0) - Number(b.id.split('.')[2] ?? 0);
    else if (key === 'description') n = (a.name || a.accountName || a.id).localeCompare(b.name || b.accountName || b.id);
    else if (key === 'votes') n = cmpBig(workerNetVotes(a).toString(), workerNetVotes(b).toString());
    else if (key === 'period') n = a.begin.localeCompare(b.begin) || a.end.localeCompare(b.end);
    else n = cmpBig(a.dailyPay, b.dailyPay);
    if (n !== 0) return n * sign;
    return cmpBig(workerNetVotes(b).toString(), workerNetVotes(a).toString()) || a.id.localeCompare(b.id);
  });
}

/** Remaining budget before each ongoing worker is paid, following chain payout order. */
export function allocateWorkerBudget(rows: WorkerVoteRow[], budget: string): WorkerBoardRow[] {
  let left = BigInt(budget || '0');
  const ongoing = rows
    .filter((row) => row.phase === 'active')
    .sort((a, b) => {
      const d = cmpBig(workerNetVotes(b).toString(), workerNetVotes(a).toString());
      return d || a.id.localeCompare(b.id);
    });
  const paid = new Map<string, { rest: bigint; fundedPercent: number; funded: boolean }>();
  for (const row of ongoing) {
    const daily = BigInt(row.dailyPay || '0');
    const rest = left > 0n ? left : 0n;
    let fundedPercent = 0;
    let funded = false;
    if (left > 0n && daily > 0n) {
      const pay = daily < left ? daily : left;
      fundedPercent = daily === 0n ? 0 : Number((pay * 1000000n) / daily) / 10000;
      funded = pay > 0n;
      left -= pay;
    }
    paid.set(row.id, { rest, fundedPercent, funded });
  }
  return rows.map((row) => {
    const hit = paid.get(row.id);
    return {
      ...row,
      rest: (hit?.rest ?? 0n).toString(),
      fundedPercent: hit?.fundedPercent ?? 0,
      funded: hit?.funded ?? false,
      supported: false,
    };
  });
}

export function workerVoteThreshold(rows: WorkerBoardRow[], budget: string): string | null {
  let left = BigInt(budget || '0');
  if (left <= 0n) return null;
  const ongoing = rows
    .filter((row) => row.phase === 'active')
    .sort((a, b) => cmpBig(workerNetVotes(b).toString(), workerNetVotes(a).toString()) || a.id.localeCompare(b.id));
  for (const row of ongoing) {
    const daily = BigInt(row.dailyPay || '0');
    if (left <= 0n || daily <= 0n) continue;
    left -= daily < left ? daily : left;
    if (left <= 0n) return workerNetVotes(row).toString();
  }
  return null;
}

export function formatBts(raw: string | bigint, digits = 5): string {
  return `${formatAmount(raw, digits)} BTS`;
}

export function resolveVotingAccount(proxyName: string, proxyId: string | null, selfId: string): string {
  if (!normalizeProxyName(proxyName)) return PROXY_TO_SELF;
  if (!proxyId || !/^1\.2\.\d+$/.test(proxyId)) throw new Error('找不到该代理账户');
  if (proxyId === selfId) return PROXY_TO_SELF;
  return proxyId;
}

/** Voting-only account_update: preserves memo_key / extensions and never touches authorities. */
export function buildVoteAccountUpdate(
  accountId: string,
  current: AccountOptions,
  votingAccount: string,
  votes: string[],
): [string, Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 无效');
  const opts = buildVotingOptions(current, { votingAccount, votes });
  return ['account_update', {
    fee: FEE,
    account: accountId,
    new_options: opts,
    extensions: [],
  }];
}

export function proxyNotice(hasSavedProxy: boolean, draftProxy: string, savedProxy: string): 'active' | 'pending' | null {
  const draft = normalizeProxyName(draftProxy);
  const saved = normalizeProxyName(savedProxy);
  if (draft && draft !== saved) return 'pending';
  if (hasSavedProxy && draft === saved) return 'active';
  if (draft) return 'pending';
  return null;
}
