import { buildProposalCreate, expirationFromHead } from '../../../../src/lib/proposal-wrap';
import { namedOp, type NamedOp } from './wallet';
import type { Operation as ChainOp } from '../../../../src/lib/ops';

export interface ProposeDraft {
  on: boolean;
  payer: string;
  days: string;
  review: string;
}

export const EMPTY_PROPOSE: ProposeDraft = { on: false, payer: '', days: '7', review: '' };

export function wrapAsProposal(input: {
  operations: Array<ChainOp | NamedOp | readonly [number, Record<string, unknown>]>;
  feePayingAccount: string;
  days: string;
  review: string;
  maxLifetime: number;
  headTime: string;
}): NamedOp {
  const named = input.operations.map(namedOp);
  if (named.some(([name]) => name === 'proposal_create')) throw new Error('已经是提案的操作不能再包装成提案');
  const d = Number(input.days);
  if (!Number.isFinite(d) || d <= 0) throw new Error('有效期必须大于 0 天');
  const life = Math.round(d * 86400);
  if (life > input.maxLifetime) throw new Error(`有效期最长 ${Math.floor(input.maxLifetime / 86400)} 天`);
  const rv = input.review.trim() === '' ? null : Number(input.review);
  if (rv != null && (!Number.isInteger(rv) || rv < 0)) throw new Error('审核期必须是非负整数（秒）');
  if (rv != null && rv >= life) throw new Error('审核期必须短于有效期');
  const built = buildProposalCreate({
    feePayingAccount: input.feePayingAccount,
    expirationTime: expirationFromHead(input.headTime, life),
    reviewPeriodSeconds: rv,
    operations: named,
  });
  return namedOp(built);
}
