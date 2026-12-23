/** Full witness / committee ballots for the manage governance page. */
import { loadVotingInfo } from '../../../../src/background/defi-data';
import type { VoteCandidate, VotingInfo, WorkerVoteRow } from '../../../../src/lib/messages';
import { manageChain } from './chain-client';
import { allocateWorkerBudget, workerVoteThreshold, type WorkerBoardRow } from './governance';

export interface GovernanceBoard extends VotingInfo {
  workers: WorkerBoardRow[];
  dailyBudget: string;
  voteThreshold: string | null;
}

async function getObjects(ids: string[]): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const rows = await manageChain.getObjects(chunk).catch(() => []);
    out.push(...(rows || []));
  }
  return out;
}

async function scanObjects(prefix: '1.6.' | '1.5.', hintMax: number): Promise<any[]> {
  const found: any[] = [];
  let empty = 0;
  for (let start = 0; start <= Math.max(hintMax + 40, 80) && start < 2500; start += 50) {
    const ids = Array.from({ length: 50 }, (_, i) => `${prefix}${start + i}`);
    const rows = await getObjects(ids);
    const live = rows.filter((o) => o?.id && o.vote_id);
    found.push(...live);
    if (live.length === 0) empty += 1;
    else empty = 0;
    if (empty >= 2 && start > hintMax) break;
  }
  return found;
}

async function namesOf(ids: string[]): Promise<Record<string, string>> {
  const uniq = [...new Set(ids.filter((id) => /^1\.2\.\d+$/.test(id)))];
  const rows = await getObjects(uniq);
  const out: Record<string, string> = {};
  for (const row of rows) if (row?.id && row?.name) out[row.id] = row.name;
  return out;
}

function maxObjectIndex(ids: string[]): number {
  return ids.reduce((m, id) => Math.max(m, Number(id.split('.')[2] ?? 0)), 0);
}

export async function loadGovernanceBoard(accountId: string): Promise<GovernanceBoard> {
  const [base, gp] = await Promise.all([
    loadVotingInfo(manageChain, accountId),
    manageChain.call<any>('database', 'get_global_properties', []),
  ]);
  const activeW: string[] = gp?.active_witnesses ?? [];
  const activeC: string[] = gp?.active_committee_members ?? [];
  const [witnessRaw, committeeRaw] = await Promise.all([
    scanObjects('1.6.', Math.max(maxObjectIndex(activeW), 196)),
    scanObjects('1.5.', Math.max(maxObjectIndex(activeC), 64)),
  ]);
  const names = await namesOf([
    ...witnessRaw.map((o) => String(o.witness_account ?? '')),
    ...committeeRaw.map((o) => String(o.committee_member_account ?? '')),
  ]);
  const toCand = (o: any, kind: 'w' | 'c'): VoteCandidate => {
    const account = kind === 'w' ? String(o.witness_account ?? '') : String(o.committee_member_account ?? '');
    const activeIds = kind === 'w' ? activeW : activeC;
    return {
      id: String(o.id),
      accountId: account,
      name: names[account] ?? account,
      voteId: String(o.vote_id),
      totalVotes: String(o.total_votes ?? 0),
      url: o.url || undefined,
      active: activeIds.includes(o.id),
    };
  };
  const witnesses = witnessRaw.map((o) => toCand(o, 'w'));
  const committee = committeeRaw.map((o) => toCand(o, 'c'));
  const dailyBudget = String(gp?.parameters?.worker_budget_per_day ?? base.workerBudget ?? '0');
  const allocated = allocateWorkerBudget(base.workers as WorkerVoteRow[], dailyBudget);
  return {
    ...base,
    witnesses: witnesses.length ? witnesses : base.witnesses,
    committee: committee.length ? committee : base.committee,
    workers: allocated,
    dailyBudget,
    workerBudget: dailyBudget,
    voteThreshold: workerVoteThreshold(allocated, dailyBudget),
  };
}
