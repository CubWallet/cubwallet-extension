/**
 * Wrap already-built wallet operations in proposal_create.
 * The fee-paying account signs the proposal; the inner operations run only after approval.
 * Virtual operations are rejected. Nesting cannot exceed MAX_PROPOSAL_DEPTH.
 */
import { MAX_PROPOSAL_DEPTH, normalizeOperations, OPS_BY_ID, OPS_BY_NAME, type Operation } from './ops';
import { proposalNesting } from './defi-ops';
import { describeOperation, type OpView } from './describe';

const FEE = { amount: 0, asset_id: '1.3.0' };

/** Chain time plus `seconds`, as the `YYYY-MM-DDTHH:mm:ss` string the serializer expects. */
export function expirationFromHead(headTime: string, seconds: number): string {
  if (!Number.isInteger(seconds) || seconds <= 0) throw new Error('有效期必须大于 0 秒');
  const raw = String(headTime ?? '');
  const base = Date.parse(/Z$/.test(raw) ? raw : raw + 'Z');
  const ms = Number.isFinite(base) ? base : Date.now();
  return new Date(ms + seconds * 1000).toISOString().slice(0, 19);
}

export function buildProposalCreate(opts: {
  feePayingAccount: string;
  expirationTime: string;
  reviewPeriodSeconds?: number | null;
  operations: unknown[];
}): Operation {
  if (!/^1\.2\.\d+$/.test(opts.feePayingAccount)) throw new Error('手续费支付账户无效');
  if (!opts.expirationTime) throw new Error('提案须指定过期时间');
  const review = opts.reviewPeriodSeconds;
  if (review != null && (!Number.isInteger(review) || review < 0)) throw new Error('审核期必须是非负整数(秒)');
  // depth 1: these operations sit inside the proposal we are about to create.
  const inner = normalizeOperations(opts.operations, 1);
  const proposalId = OPS_BY_NAME.get('proposal_create')!.id;
  if (inner.some((op) => op[0] === proposalId)) throw new Error('钱包内提案不能再嵌套提案');
  const data: Record<string, unknown> = {
    fee: FEE,
    fee_paying_account: opts.feePayingAccount,
    expiration_time: opts.expirationTime,
    proposed_ops: inner.map((op) => ({ op })),
    extensions: [],
  };
  if (review != null) data.review_period_seconds = review;
  const built: Operation = [OPS_BY_NAME.get('proposal_create')!.id, data];
  if (proposalNesting(built) > MAX_PROPOSAL_DEPTH) throw new Error('提案嵌套过深');
  return built;
}

export interface WalletProposalView {
  feePayer: string;
  expiration: string;
  reviewSeconds: number | null;
  nested: OpView[];
}

/** When the wallet wrapped a form in proposal_create, describe that wrapper. Otherwise null. */
export function walletProposalView(ops: unknown[] | null | undefined, lang: 'zh' | 'en' = 'zh'): WalletProposalView | null {
  if (!ops?.length) return null;
  let norm: Operation[];
  try { norm = normalizeOperations(ops); } catch { return null; }
  if (norm.length !== 1 || OPS_BY_ID.get(norm[0]![0])?.name !== 'proposal_create') return null;
  const data = norm[0]![1] as { fee_paying_account?: string; expiration_time?: string; review_period_seconds?: number; proposed_ops?: { op: Operation }[] };
  let view: OpView;
  try {
    view = describeOperation(norm[0]!, 0, { accounts: {}, assets: {}, myAccounts: [], lang });
  } catch { return null; }
  return {
    feePayer: String(data.fee_paying_account ?? ''),
    expiration: String(data.expiration_time ?? ''),
    reviewSeconds: data.review_period_seconds == null ? null : Number(data.review_period_seconds),
    nested: view.nested ?? [],
  };
}
