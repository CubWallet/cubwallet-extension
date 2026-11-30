/**
 * History icon mapping: every operation gets an icon (name in the Icon set of src/ui/kit.tsx), a
 * category and a tint. Pure so it can be unit tested; the UI renders a 16px icon in a round tinted badge.
 */
export type HistoryTint = 'green' | 'blue' | 'gray' | 'teal' | 'amber' | 'purple' | 'indigo' | 'red' | 'slate' | 'gold' | 'cyan' | 'orange' | 'pink';
export interface HistoryIcon { icon: string; category: string; tint: HistoryTint }

const PROXY_TO_SELF = '1.2.5';

const BY_NAME: Record<string, HistoryIcon> = {
  liquidity_pool_exchange: { icon: 'swap', category: 'swap', tint: 'blue' },
  limit_order_create: { icon: 'order', category: 'order', tint: 'teal' },
  limit_order_update: { icon: 'edit', category: 'order', tint: 'teal' },
  fill_order: { icon: 'filled', category: 'fill', tint: 'teal' },
  limit_order_cancel: { icon: 'cancel', category: 'cancel', tint: 'gray' },
  call_order_update: { icon: 'coins', category: 'collateral', tint: 'amber' },
  bid_collateral: { icon: 'gavel', category: 'collateral', tint: 'amber' },
  execute_bid: { icon: 'gavel', category: 'settlement', tint: 'amber' },
  asset_settle: { icon: 'scale', category: 'settlement', tint: 'amber' },
  asset_settle_cancel: { icon: 'scale', category: 'settlement', tint: 'amber' },
  asset_global_settle: { icon: 'scale', category: 'settlement', tint: 'red' },
  ticket_create: { icon: 'lock', category: 'lock', tint: 'purple' },
  ticket_update: { icon: 'lock', category: 'lock', tint: 'purple' },
  proposal_create: { icon: 'doc-plus', category: 'proposal', tint: 'slate' },
  proposal_update: { icon: 'doc-sign', category: 'proposal', tint: 'slate' },
  proposal_delete: { icon: 'doc-x', category: 'proposal', tint: 'slate' },
  account_upgrade: { icon: 'star', category: 'membership', tint: 'gold' },
  account_create: { icon: 'user-plus', category: 'account', tint: 'green' },
  account_whitelist: { icon: 'list', category: 'account', tint: 'slate' },
  account_transfer: { icon: 'shield-key', category: 'authority', tint: 'red' },
  liquidity_pool_deposit: { icon: 'pool-in', category: 'pool', tint: 'cyan' },
  liquidity_pool_withdraw: { icon: 'pool-out', category: 'pool', tint: 'cyan' },
  liquidity_pool_create: { icon: 'pool', category: 'pool', tint: 'cyan' },
  liquidity_pool_update: { icon: 'pool', category: 'pool', tint: 'cyan' },
  liquidity_pool_delete: { icon: 'pool', category: 'pool', tint: 'cyan' },
  samet_fund_borrow: { icon: 'bolt', category: 'flash-loan', tint: 'orange' },
  samet_fund_repay: { icon: 'bolt', category: 'flash-loan', tint: 'orange' },
  samet_fund_create: { icon: 'bolt', category: 'flash-loan', tint: 'orange' },
  samet_fund_update: { icon: 'bolt', category: 'flash-loan', tint: 'orange' },
  samet_fund_delete: { icon: 'bolt', category: 'flash-loan', tint: 'orange' },
  credit_offer_create: { icon: 'handshake', category: 'credit', tint: 'orange' },
  credit_offer_update: { icon: 'handshake', category: 'credit', tint: 'orange' },
  credit_offer_delete: { icon: 'handshake', category: 'credit', tint: 'orange' },
  credit_offer_accept: { icon: 'handshake', category: 'credit', tint: 'orange' },
  credit_deal_repay: { icon: 'handshake', category: 'credit', tint: 'orange' },
  credit_deal_update: { icon: 'handshake', category: 'credit', tint: 'orange' },
  credit_deal_expired: { icon: 'handshake', category: 'credit', tint: 'gray' },
  balance_claim: { icon: 'gift', category: 'claim', tint: 'green' },
  asset_claim_fees: { icon: 'gift', category: 'asset', tint: 'pink' },
  asset_claim_pool: { icon: 'gift', category: 'asset', tint: 'pink' },
  asset_issue: { icon: 'coin-plus', category: 'asset', tint: 'pink' },
  asset_reserve: { icon: 'flame', category: 'asset', tint: 'pink' },
  asset_create: { icon: 'coin', category: 'asset', tint: 'pink' },
  asset_update: { icon: 'coin', category: 'asset', tint: 'pink' },
  asset_update_bitasset: { icon: 'coin', category: 'asset', tint: 'pink' },
  asset_update_issuer: { icon: 'coin', category: 'asset', tint: 'pink' },
  asset_update_feed_producers: { icon: 'feed', category: 'asset', tint: 'pink' },
  asset_publish_feed: { icon: 'feed', category: 'asset', tint: 'pink' },
  asset_fund_fee_pool: { icon: 'coin', category: 'asset', tint: 'pink' },
  witness_create: { icon: 'badge', category: 'governance', tint: 'indigo' },
  witness_update: { icon: 'badge', category: 'governance', tint: 'indigo' },
  committee_member_create: { icon: 'badge', category: 'governance', tint: 'indigo' },
  committee_member_update: { icon: 'badge', category: 'governance', tint: 'indigo' },
  committee_member_update_global_parameters: { icon: 'badge', category: 'governance', tint: 'indigo' },
  worker_create: { icon: 'briefcase', category: 'governance', tint: 'indigo' },
  vesting_balance_create: { icon: 'hourglass', category: 'vesting', tint: 'purple' },
  vesting_balance_withdraw: { icon: 'hourglass', category: 'vesting', tint: 'purple' },
  htlc_create: { icon: 'hourglass', category: 'htlc', tint: 'slate' },
  htlc_redeem: { icon: 'hourglass', category: 'htlc', tint: 'slate' },
  htlc_redeemed: { icon: 'hourglass', category: 'htlc', tint: 'slate' },
  htlc_extend: { icon: 'hourglass', category: 'htlc', tint: 'slate' },
  htlc_refund: { icon: 'hourglass', category: 'htlc', tint: 'slate' },
  withdraw_permission_create: { icon: 'key', category: 'permission', tint: 'slate' },
  withdraw_permission_update: { icon: 'key', category: 'permission', tint: 'slate' },
  withdraw_permission_claim: { icon: 'key', category: 'permission', tint: 'slate' },
  withdraw_permission_delete: { icon: 'key', category: 'permission', tint: 'slate' },
  custom_authority_create: { icon: 'shield', category: 'authority', tint: 'red' },
  custom_authority_update: { icon: 'shield', category: 'authority', tint: 'red' },
  custom_authority_delete: { icon: 'shield', category: 'authority', tint: 'red' },
  override_transfer: { icon: 'send', category: 'transfer-override', tint: 'red' },
  transfer_to_blind: { icon: 'eye-off', category: 'blind', tint: 'slate' },
  blind_transfer: { icon: 'eye-off', category: 'blind', tint: 'slate' },
  transfer_from_blind: { icon: 'eye-off', category: 'blind', tint: 'slate' },
};

export const GENERIC_ICON: HistoryIcon = { icon: 'history', category: 'other', tint: 'gray' };

export function historyIcon(e: { name: string; direction?: 'in' | 'out' | 'self'; op?: [number, Record<string, unknown>] }): HistoryIcon {
  if (e.name === 'transfer') {
    if (e.direction === 'in') return { icon: 'receive', category: 'transfer-in', tint: 'green' };
    if (e.direction === 'self') return { icon: 'loop', category: 'transfer-self', tint: 'gray' };
    return { icon: 'send', category: 'transfer-out', tint: 'blue' };
  }
  if (e.name === 'account_update') {
    const d = (e.op?.[1] ?? {}) as Record<string, any>;
    if (d.owner || d.active || d.extensions?.owner_special_authority || d.extensions?.active_special_authority) {
      return { icon: 'shield-key', category: 'authority', tint: 'red' };
    }
    const o = d.new_options as Record<string, any> | undefined;
    // Without the previous options we can't diff; votes or a voting proxy mean a voting change,
    // otherwise (no votes, proxy-to-self) the usual reason is a memo-key change.
    if (o && ((Array.isArray(o.votes) && o.votes.length > 0) || (o.voting_account && o.voting_account !== PROXY_TO_SELF))) {
      return { icon: 'ballot', category: 'vote', tint: 'indigo' };
    }
    if (o) return { icon: 'key', category: 'memo-key', tint: 'indigo' };
    return { icon: 'user', category: 'account', tint: 'slate' };
  }
  return BY_NAME[e.name] ?? GENERIC_ICON;
}

/** Every op name with a dedicated mapping (for docs and tests). */
export const MAPPED_OPS = ['transfer', 'account_update', ...Object.keys(BY_NAME)];
