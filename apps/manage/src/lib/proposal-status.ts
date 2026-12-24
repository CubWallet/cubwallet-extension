/**
 * Classify manage-page multi-sig proposals into list filters:
 * pending signature, signed and waiting, failed, or succeeded.
 */
import type { Operation } from '../../../../src/lib/ops';

export type ProposalListStatus = 'pending' | 'signed' | 'failed' | 'success';
export type ProposalListFilter = 'all' | ProposalListStatus;
export type ProposalFailReason = 'deleted' | 'expired' | 'execute_failed';

export const PROPOSAL_LIST_FILTERS: Array<{ id: ProposalListFilter; zh: string; en: string }> = [
  { id: 'all', zh: '全部', en: 'All' },
  { id: 'pending', zh: '待签名', en: 'Needs signature' },
  { id: 'signed', zh: '已签名（待执行）', en: 'Signed (awaiting execution)' },
  { id: 'failed', zh: '失败', en: 'Failed' },
  { id: 'success', zh: '成功', en: 'Success' },
];

export interface OpenProposalSignState {
  canApproveActive: boolean;
  canApproveOwner: boolean;
  approvedActive: boolean;
  approvedOwner: boolean;
}

/** True when the viewed account still has an unused active or owner approval. */
export function needsCurrentAccountSignature(p: OpenProposalSignState): boolean {
  return (p.canApproveActive && !p.approvedActive) || (p.canApproveOwner && !p.approvedOwner);
}

export function classifyOpenProposal(p: OpenProposalSignState): 'pending' | 'signed' {
  return needsCurrentAccountSignature(p) ? 'pending' : 'signed';
}

export function chainTimeMs(chainTime: string | undefined | null): number | null {
  const raw = String(chainTime ?? '').trim();
  if (!raw) return null;
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

/** Read a 1.10.x id from a proposal_create operation result. */
export function proposalIdFromResult(result: unknown): string | null {
  const parsed = parseMaybeJson(result);
  if (typeof parsed === 'string' && /^1\.10\.\d+$/.test(parsed)) return parsed;
  if (Array.isArray(parsed)) {
    if (parsed[0] === 1) return proposalIdFromResult(parsed[1]);
    for (const item of parsed) {
      const hit = proposalIdFromResult(item);
      if (hit) return hit;
    }
  }
  if (parsed && typeof parsed === 'object') {
    const row = parsed as { id?: unknown; data?: unknown };
    return proposalIdFromResult(row.id ?? row.data);
  }
  return null;
}

export function proposalIdFromOp(op: unknown): string | null {
  const parsed = parseMaybeJson(op);
  if (!Array.isArray(parsed) || parsed.length < 2) return null;
  const body = parsed[1] as { proposal?: unknown } | undefined;
  const id = String(body?.proposal ?? '').trim();
  return /^1\.10\.\d+$/.test(id) ? id : null;
}

export function parseHistoryOp(op: unknown): Operation | null {
  const parsed = parseMaybeJson(op);
  if (!Array.isArray(parsed) || parsed.length < 2) return null;
  const id = Number(parsed[0]);
  if (!Number.isInteger(id) || !parsed[1] || typeof parsed[1] !== 'object') return null;
  return [id, parsed[1] as Record<string, unknown>];
}

export function proposedOpsFromCreate(op: Operation | null): Operation[] {
  if (!op || op[0] !== 22) return [];
  const wrappers = (op[1].proposed_ops as Array<{ op?: unknown }> | undefined) ?? [];
  return wrappers.map((row) => parseHistoryOp(row?.op)).filter((row): row is Operation => !!row);
}

export function classifyClosedProposal(input: {
  deleted: boolean;
  expiration?: string | null;
  nowMs: number;
  executed?: boolean | null;
}): { status: 'failed' | 'success'; reason?: ProposalFailReason } {
  if (input.deleted) return { status: 'failed', reason: 'deleted' };
  if (input.executed === true) return { status: 'success' };
  const exp = chainTimeMs(input.expiration);
  if (input.executed === false) {
    if (exp != null && input.nowMs >= exp) return { status: 'failed', reason: 'expired' };
    return { status: 'failed', reason: 'execute_failed' };
  }
  if (exp != null && input.nowMs >= exp) return { status: 'failed', reason: 'expired' };
  return { status: 'success' };
}

export function innerOpsLookExecuted(inner: Operation[], siblingOps: Operation[]): boolean {
  if (!inner.length) return false;
  const pool = siblingOps.filter((op) => op[0] !== 22 && op[0] !== 23 && op[0] !== 24);
  return inner.every((want) => pool.some((got) => got[0] === want[0]));
}

export function filterProposalList<T extends { listStatus: ProposalListStatus }>(rows: T[], filter: ProposalListFilter): T[] {
  if (filter === 'all') return rows;
  return rows.filter((row) => row.listStatus === filter);
}

export function proposalStatusLabel(status: ProposalListStatus, zh: boolean): string {
  const row = PROPOSAL_LIST_FILTERS.find((f) => f.id === status);
  if (!row) return status;
  return zh ? row.zh : row.en;
}

export function proposalFailLabel(reason: ProposalFailReason | undefined, zh: boolean): string {
  if (reason === 'deleted') return zh ? '已删除' : 'Deleted';
  if (reason === 'expired') return zh ? '已过期' : 'Expired';
  if (reason === 'execute_failed') return zh ? '执行失败' : 'Execution failed';
  return zh ? '失败' : 'Failed';
}
