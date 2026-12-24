/**
 * Committee global-parameter proposal. op 31 follows chainParametersT in src/lib/ops.ts
 * and is always wrapped as proposal_create for the committee account 1.2.0 to approve.
 */
import { wrapAsProposal } from './propose';
import { FEE, type NamedOp } from './wallet';

export const COMMITTEE_ACCOUNT = '1.2.0';

const PARAM_KEYS = [
  'current_fees', 'block_interval', 'maintenance_interval', 'maintenance_skip_slots',
  'committee_proposal_review_period', 'maximum_transaction_size', 'maximum_block_size',
  'maximum_time_until_expiration', 'maximum_proposal_lifetime', 'maximum_asset_whitelist_authorities',
  'maximum_asset_feed_publishers', 'maximum_witness_count', 'maximum_committee_count',
  'maximum_authority_membership', 'reserve_percent_of_fee', 'network_percent_of_fee',
  'lifetime_referrer_percent_of_fee', 'cashback_vesting_period_seconds', 'cashback_vesting_threshold',
  'count_non_member_votes', 'allow_non_member_whitelists', 'witness_pay_per_block',
  'worker_budget_per_day', 'max_predicate_opcode', 'fee_liquidation_threshold',
  'accounts_per_fee_scale', 'account_fee_scale_bitshifts', 'max_authority_depth',
  'extensions',
] as const;

export function sanitizeChainParameters(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('全局链参数必须是对象');
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of PARAM_KEYS) {
    if (src[key] !== undefined) out[key] = src[key];
  }
  if (!out.current_fees) throw new Error('缺少 current_fees');
  if (out.extensions == null) out.extensions = {};
  return out;
}

export function buildCommitteeGlobalParameters(parameters: unknown): [string, Record<string, unknown>] {
  return ['committee_member_update_global_parameters', {
    fee: FEE,
    new_parameters: sanitizeChainParameters(parameters),
  }];
}

export function buildCommitteeParamsProposal(input: {
  parameters: unknown;
  feePayingAccount: string;
  days: string;
  review: string;
  maxLifetime: number;
  headTime: string;
}): NamedOp {
  const inner = buildCommitteeGlobalParameters(input.parameters);
  return wrapAsProposal({
    operations: [inner],
    feePayingAccount: input.feePayingAccount,
    days: input.days,
    review: input.review,
    maxLifetime: input.maxLifetime,
    headTime: input.headTime,
  });
}

export function prettyParameters(raw: unknown): string {
  return JSON.stringify(sanitizeChainParameters(raw), null, 2);
}
