/**
 * One representative sample per operation (0..77). Used by unit tests (bitsharesjs
 * vectors), the live node check (get_transaction_hex) and to generate the dApp
 * test page's JSON templates. `$ACCOUNT` is replaced with the signing account.
 */
import chainParams from './mainnet-chain-parameters.json';

export const PUB1 = 'BTS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV';
export const PUB2 = 'BTS8fjnhpyDZqrpQpmZQCHbNH7268o1xkAKLshBXcErzmvTwB9muZ';
export const PUB3 = 'BTS5u9NCsBULKkw77uDK7PyTVRJMFXYvaA2BtE1F82iz5T8SSYHzq';
const ACC = '$ACCOUNT';
const bts = (amount: string | number) => ({ amount: String(amount), asset_id: '1.3.0' });
const cny = (amount: string | number) => ({ amount: String(amount), asset_id: '1.3.113' });
const price = { base: bts(100000), quote: cny(1000) };
const auth1 = { weight_threshold: 1, account_auths: [], key_auths: [[PUB1, 1]], address_auths: [] };
const H20 = '0123456789abcdef0123456789abcdef01234567';
const H32 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const COMMIT = '02' + H32;
const assetOptions = {
  max_supply: '1000000000000000', market_fee_percent: 10, max_market_fee: '1000000000', issuer_permissions: 79, flags: 0,
  core_exchange_rate: { base: { amount: '1', asset_id: '1.3.0' }, quote: { amount: '1', asset_id: '1.3.1' } },
  whitelist_authorities: [], blacklist_authorities: [], whitelist_markets: [], blacklist_markets: [], description: 'test asset',
  extensions: { reward_percent: 100, taker_fee_percent: 20 },
};
const bitassetOptions = {
  feed_lifetime_sec: 86400, minimum_feeds: 1, force_settlement_delay_sec: 86400, force_settlement_offset_percent: 0,
  maximum_force_settlement_volume: 2000, short_backing_asset: '1.3.0', extensions: { margin_call_fee_ratio: 50 },
};

export const OP_SAMPLES: Record<string, Record<string, unknown>> = {
  transfer: { from: ACC, to: '1.2.17', amount: bts(100000), extensions: [] },
  limit_order_create: {
    seller: ACC, amount_to_sell: bts(100000), min_to_receive: cny(5), expiration: '2030-01-01T00:00:00', fill_or_kill: false,
    extensions: { on_fill: [[0, { fee_asset_id: '1.3.0', spread_percent: 100, size_percent: 10000, expiration_seconds: 86400, repeat: true, extensions: [] }]] },
  },
  limit_order_cancel: { fee_paying_account: ACC, order: '1.7.123456', extensions: [] },
  call_order_update: { funding_account: ACC, delta_collateral: bts(500000), delta_debt: cny(100), extensions: { target_collateral_ratio: 1750 } },
  fill_order: { order_id: '1.7.123456', account_id: ACC, pays: bts(100), receives: cny(1), fill_price: price, is_maker: true },
  account_create: {
    registrar: ACC, referrer: ACC, referrer_percent: 5000, name: 'test-account-1', owner: auth1, active: auth1,
    options: { memo_key: PUB1, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: [], extensions: [] },
    extensions: { owner_special_authority: [1, { asset: '1.3.0', num_top_holders: 3 }] },
  },
  account_update: {
    account: ACC, new_options: { memo_key: PUB2, voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: ['1:25', '0:91'], extensions: [] },
    extensions: {},
  },
  account_whitelist: { authorizing_account: ACC, account_to_list: '1.2.17', new_listing: 1, extensions: [] },
  account_upgrade: { account_to_upgrade: ACC, upgrade_to_lifetime_member: true, extensions: [] },
  account_transfer: { account_id: ACC, new_owner: '1.2.17', extensions: [] },
  asset_create: { issuer: ACC, symbol: 'TESTCOIN', precision: 5, common_options: assetOptions, bitasset_opts: bitassetOptions, is_prediction_market: false, extensions: [] },
  asset_update: { issuer: ACC, asset_to_update: '1.3.1000', new_options: assetOptions, extensions: { skip_core_exchange_rate: true } },
  asset_update_bitasset: { issuer: ACC, asset_to_update: '1.3.1000', new_options: bitassetOptions, extensions: [] },
  asset_update_feed_producers: { issuer: ACC, asset_to_update: '1.3.1000', new_feed_producers: ['1.2.17', '1.2.5'], extensions: [] },
  asset_issue: { issuer: ACC, asset_to_issue: { amount: '1000', asset_id: '1.3.1000' }, issue_to_account: '1.2.17', extensions: [] },
  asset_reserve: { payer: ACC, amount_to_reserve: { amount: '1000', asset_id: '1.3.1000' }, extensions: [] },
  asset_fund_fee_pool: { from_account: ACC, asset_id: '1.3.1000', amount: '100000', extensions: [] },
  asset_settle: { account: ACC, amount: cny(100), extensions: [] },
  asset_global_settle: { issuer: ACC, asset_to_settle: '1.3.1000', settle_price: { base: { amount: '1', asset_id: '1.3.1000' }, quote: bts(10) }, extensions: [] },
  asset_publish_feed: {
    publisher: ACC, asset_id: '1.3.113',
    feed: { settlement_price: { base: cny(1000), quote: bts(100000) }, maintenance_collateral_ratio: 1600, maximum_short_squeeze_ratio: 1100, core_exchange_rate: { base: cny(1000), quote: bts(105000) } },
    extensions: { initial_collateral_ratio: 1800 },
  },
  witness_create: { witness_account: ACC, url: 'https://example.com', block_signing_key: PUB1 },
  witness_update: { witness: '1.6.10', witness_account: ACC, new_url: 'https://example.org', new_signing_key: PUB2 },
  proposal_create: {
    fee_paying_account: ACC, expiration_time: '2030-01-01T00:00:00',
    proposed_ops: [
      { op: [0, { fee: bts(0), from: ACC, to: '1.2.17', amount: bts(12345), extensions: [] }] },
      { op: [6, { fee: bts(0), account: ACC, owner: auth1, extensions: {} }] },
    ],
    review_period_seconds: 3600, extensions: [],
  },
  proposal_update: {
    fee_paying_account: ACC, proposal: '1.10.100', active_approvals_to_add: [ACC], active_approvals_to_remove: [],
    owner_approvals_to_add: [], owner_approvals_to_remove: [], key_approvals_to_add: [], key_approvals_to_remove: [], extensions: [],
  },
  proposal_delete: { fee_paying_account: ACC, using_owner_authority: false, proposal: '1.10.100', extensions: [] },
  withdraw_permission_create: {
    withdraw_from_account: ACC, authorized_account: '1.2.17', withdrawal_limit: bts(100000), withdrawal_period_sec: 86400,
    periods_until_expiration: 30, period_start_time: '2030-01-01T00:00:00',
  },
  withdraw_permission_update: {
    withdraw_from_account: ACC, authorized_account: '1.2.17', permission_to_update: '1.12.5', withdrawal_limit: bts(200000),
    withdrawal_period_sec: 86400, period_start_time: '2030-01-01T00:00:00', periods_until_expiration: 10,
  },
  withdraw_permission_claim: { withdraw_permission: '1.12.5', withdraw_from_account: '1.2.17', withdraw_to_account: ACC, amount_to_withdraw: bts(1000) },
  withdraw_permission_delete: { withdraw_from_account: ACC, authorized_account: '1.2.17', withdrawal_permission: '1.12.5' },
  committee_member_create: { committee_member_account: ACC, url: 'https://example.com' },
  committee_member_update: { committee_member: '1.5.10', committee_member_account: ACC, new_url: 'https://example.org' },
  committee_member_update_global_parameters: { new_parameters: chainParams },
  vesting_balance_create: { creator: ACC, owner: ACC, amount: bts(100000), policy: [0, { begin_timestamp: '2030-01-01T00:00:00', vesting_cliff_seconds: 0, vesting_duration_seconds: 86400 }] },
  vesting_balance_withdraw: { vesting_balance: '1.13.42', owner: ACC, amount: bts(1) },
  worker_create: { owner: ACC, work_begin_date: '2030-01-01T00:00:00', work_end_date: '2030-12-31T00:00:00', daily_pay: '100000', name: 'test worker', url: 'https://example.com', initializer: [1, { pay_vesting_period_days: 7 }] },
  custom: { payer: ACC, required_auths: [], id: 1, data: '68656c6c6f' },
  assert: { fee_paying_account: ACC, predicates: [[0, { account_id: '1.2.17', name: 'test' }], [2, { id: H20 }]], required_auths: [], extensions: [] },
  balance_claim: { deposit_to_account: ACC, balance_to_claim: '1.15.10', balance_owner_key: PUB1, total_claimed: bts(100) },
  override_transfer: { issuer: ACC, from: '1.2.17', to: '1.2.18', amount: { amount: '10', asset_id: '1.3.1000' }, extensions: [] },
  transfer_to_blind: {
    amount: bts(100000), from: ACC, blinding_factor: H32,
    outputs: [{ commitment: COMMIT, range_proof: '', owner: auth1, stealth_memo: { one_time_key: PUB2, to: PUB3, encrypted_memo: 'abcd' } }],
  },
  blind_transfer: { inputs: [{ commitment: COMMIT, owner: auth1 }], outputs: [{ commitment: COMMIT, range_proof: '00', owner: auth1 }] },
  transfer_from_blind: { amount: bts(100000), to: ACC, blinding_factor: H32, inputs: [{ commitment: COMMIT, owner: auth1 }] },
  asset_settle_cancel: { settlement: '1.4.10', account: ACC, amount: cny(10) },
  asset_claim_fees: { issuer: ACC, amount_to_claim: { amount: '10', asset_id: '1.3.1000' }, extensions: { claim_from_asset_id: '1.3.1000' } },
  fba_distribute: { account_id: ACC, fba_id: '2.16.0', amount: '100' },
  bid_collateral: { bidder: ACC, additional_collateral: bts(100000), debt_covered: cny(10), extensions: [] },
  execute_bid: { bidder: ACC, debt: cny(10), collateral: bts(100000) },
  asset_claim_pool: { issuer: ACC, asset_id: '1.3.1000', amount_to_claim: bts(100), extensions: [] },
  asset_update_issuer: { issuer: ACC, asset_to_update: '1.3.1000', new_issuer: '1.2.17', extensions: [] },
  htlc_create: { from: ACC, to: '1.2.17', amount: bts(100000), preimage_hash: [2, H32], preimage_size: 32, claim_period_seconds: 86400, extensions: [] },
  htlc_redeem: { htlc_id: '1.16.10', redeemer: ACC, preimage: '736563726574', extensions: [] },
  htlc_redeemed: { htlc_id: '1.16.10', from: '1.2.17', to: ACC, redeemer: ACC, amount: bts(100), htlc_preimage_hash: [0, H20], htlc_preimage_size: 6, preimage: '736563726574' },
  htlc_extend: { htlc_id: '1.16.10', update_issuer: ACC, seconds_to_add: 3600, extensions: [] },
  htlc_refund: { htlc_id: '1.16.10', to: ACC, original_htlc_recipient: '1.2.17', htlc_amount: bts(100), htlc_preimage_hash: [1, H20], htlc_preimage_size: 6 },
  custom_authority_create: {
    account: ACC, enabled: true, valid_from: '2026-01-01T00:00:00', valid_to: '2030-01-01T00:00:00', operation_type: 0,
    auth: { weight_threshold: 1, account_auths: [['1.2.17', 1]], key_auths: [], address_auths: [] },
    restrictions: [
      { member_index: 2, restriction_type: 0, argument: [7, '1.2.18'], extensions: [] },
      { member_index: 3, restriction_type: 10, argument: [39, [{ member_index: 1, restriction_type: 6, argument: [27, ['1.3.0', '1.3.113']], extensions: [] }]], extensions: [] },
    ],
    extensions: [],
  },
  custom_authority_update: {
    account: ACC, authority_to_update: '1.17.5', new_enabled: false, new_valid_to: '2031-01-01T00:00:00', restrictions_to_remove: [1, 0],
    restrictions_to_add: [{ member_index: 3, restriction_type: 2, argument: [2, '100000'], extensions: [] }], extensions: [],
  },
  custom_authority_delete: { account: ACC, authority_to_delete: '1.17.5', extensions: [] },
  ticket_create: { account: ACC, target_type: 1, amount: bts(100000), extensions: [] },
  ticket_update: { ticket: '1.18.10', account: ACC, target_type: 2, amount_for_new_target: bts(50000), extensions: [] },
  liquidity_pool_create: { account: ACC, asset_a: '1.3.0', asset_b: '1.3.113', share_asset: '1.3.1000', taker_fee_percent: 30, withdrawal_fee_percent: 0, extensions: [] },
  liquidity_pool_delete: { account: ACC, pool: '1.19.3', extensions: [] },
  liquidity_pool_deposit: { account: ACC, pool: '1.19.3', amount_a: bts(100000), amount_b: cny(10), extensions: [] },
  liquidity_pool_withdraw: { account: ACC, pool: '1.19.3', share_amount: { amount: '100', asset_id: '1.3.1000' }, extensions: [] },
  liquidity_pool_exchange: { account: ACC, pool: '1.19.3', amount_to_sell: bts(100000), min_to_receive: cny(1), extensions: [] },
  samet_fund_create: { owner_account: ACC, asset_type: '1.3.0', balance: '100000', fee_rate: 100, extensions: [] },
  samet_fund_delete: { owner_account: ACC, fund_id: '1.20.1', extensions: [] },
  samet_fund_update: { owner_account: ACC, fund_id: '1.20.1', delta_amount: bts(100), new_fee_rate: 200, extensions: [] },
  samet_fund_borrow: { borrower: ACC, fund_id: '1.20.1', borrow_amount: bts(100), extensions: [] },
  samet_fund_repay: { account: ACC, fund_id: '1.20.1', repay_amount: bts(100), fund_fee: bts(1), extensions: [] },
  credit_offer_create: {
    owner_account: ACC, asset_type: '1.3.0', balance: '100000', fee_rate: 1000, max_duration_seconds: 86400, min_deal_amount: '1000',
    enabled: true, auto_disable_time: '2030-01-01T00:00:00',
    acceptable_collateral: [['1.3.113', { base: bts(100), quote: cny(1) }]], acceptable_borrowers: [['1.2.17', '1000']], extensions: [],
  },
  credit_offer_delete: { owner_account: ACC, offer_id: '1.21.1', extensions: [] },
  credit_offer_update: { owner_account: ACC, offer_id: '1.21.1', delta_amount: bts(100), fee_rate: 2000, enabled: false, extensions: [] },
  credit_offer_accept: {
    borrower: ACC, offer_id: '1.21.1', borrow_amount: bts(1000), collateral: cny(100), max_fee_rate: 1000, min_duration_seconds: 3600,
    extensions: { auto_repay: 1 },
  },
  credit_deal_repay: { account: ACC, deal_id: '1.22.1', repay_amount: bts(1000), credit_fee: bts(10), extensions: [] },
  credit_deal_expired: { deal_id: '1.22.1', offer_id: '1.21.1', offer_owner: '1.2.17', borrower: ACC, unpaid_amount: bts(1000), collateral: cny(100), fee_rate: 1000 },
  liquidity_pool_update: { account: ACC, pool: '1.19.3', taker_fee_percent: 50, extensions: [] },
  credit_deal_update: { account: ACC, deal_id: '1.22.1', auto_repay: 2, extensions: [] },
  limit_order_update: { seller: ACC, order: '1.7.123456', new_price: { base: bts(100000), quote: cny(6) }, delta_amount_to_sell: bts(-100), new_expiration: '2030-06-01T00:00:00', extensions: [] },
};

/** Deep-replace `$ACCOUNT` and add zero fees (recursively for proposals) for serialization tests. */
export function withAccount<V>(v: V, account: string): V {
  return JSON.parse(JSON.stringify(v).split('"$ACCOUNT"').join(JSON.stringify(account)));
}
export function sampleOp(name: string, account = '1.2.5', fee = { amount: '1234', asset_id: '1.3.0' }): [string, Record<string, unknown>] {
  const d = withAccount(OP_SAMPLES[name] as Record<string, unknown>, account);
  return [name, { fee, ...d }];
}
