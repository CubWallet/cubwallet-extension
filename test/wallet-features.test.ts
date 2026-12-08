import { describe, expect, it } from 'vitest';
import { amountFromPrice } from '../src/lib/amount';
import { buildLimitOrderUpdate, deltaAmountToSell, humanPrice, priceToChain } from '../src/lib/order-update';
import { assertWalletDefiOps, proposalNesting, PROPOSABLE_OPS } from '../src/lib/defi-ops';
import { buildProposalCreate, expirationFromHead, formatProposalExpiration, proposalReferencedIds, walletProposalView } from '../src/lib/proposal-wrap';
import { MAX_PROPOSAL_DEPTH, normalizeOperations, OPS_BY_NAME, serializeTransaction, deserializeTransaction, type Operation } from '../src/lib/ops';
import {
  assertPermissionsRemovedOnly, buildAssetClaimFees, buildAssetClaimPool, buildAssetCreate, buildAssetFundFeePool,
  buildAssetIssue, buildAssetPublishFeed, buildAssetReserve, buildAssetUpdate, buildAssetUpdateFeedProducers,
  buildAssetUpdateIssuer, defaultCoreRate, validatePrecision, validateSymbol, validateMaxSupply, wholeToSat,
} from '../src/lib/asset-ops';
import { proposalNeedsApproval, walletCanStillApprove, type AuthoritySnap, type ProposalNeedInput } from '../src/lib/proposal-need';
import { badgeForAlerts, capNotices, normalizeAlertMemory, planAlerts } from '../src/lib/alerts';
import { callOrderAlertLevel } from '../src/lib/smartcoin';
import { knownAssetPrecision } from '../src/lib/order-update';
import { mergeAccountSlices } from '../src/lib/alerts';
import { simulateOperations } from '../src/lib/simulate';
import { validatePermissions, assetUpdateDiff, assetErrorText, AssetInputError } from '../src/lib/asset-ops';

const acct = '1.2.100';
const FEE = { amount: 0, asset_id: '1.3.0' };
const op = (name: string, data: Record<string, unknown>): Operation => [OPS_BY_NAME.get(name)!.id, data];
const auth = (accounts: [string, number][], keys: [string, number][] = [], threshold = 1): AuthoritySnap => ({
  weight_threshold: threshold, account_auths: accounts, key_auths: keys,
});

function roundTrip(operation: Operation) {
  const tx = { ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations: [operation], extensions: [] };
  const back = deserializeTransaction(serializeTransaction(tx));
  expect(back.operations[0]![0]).toBe(operation[0]);
  return back.operations[0]![1] as Record<string, any>;
}

describe('limit_order_update price and delta', () => {
  it('encodes price as sell/receive satoshis and matches amountFromPrice', () => {
    const price = priceToChain('6.5', '1.3.0', 5, '1.3.113', 4);
    const base = BigInt(price.base.amount);
    const quote = BigInt(price.quote.amount);
    expect(amountFromPrice(base, 5, 4, '6.5')).toBe(quote);
    expect(price.base.asset_id).toBe('1.3.0');
    expect(price.quote.asset_id).toBe('1.3.113');
    expect(humanPrice(base, quote, 5, 4)).toBe('6.5');
  });

  it('delta can be negative and is omitted when the amount is unchanged', () => {
    expect(deltaAmountToSell(1000n, 900n, '1.3.0')).toEqual({ amount: '-100', asset_id: '1.3.0' });
    expect(deltaAmountToSell(1000n, 1500n, '1.3.0')!.amount).toBe('500');
    expect(deltaAmountToSell(1000n, 1000n, '1.3.0')).toBeNull();
    expect(() => deltaAmountToSell(1000n, 0n, '1.3.0')).toThrow(/大于 0/);
  });

  it('builds an update that changes price and reduces the amount, and serializes the negative delta', () => {
    const [name, data] = buildLimitOrderUpdate({
      seller: acct, orderId: '1.7.9', sellAssetId: '1.3.0', receiveAssetId: '1.3.113',
      sellPrecision: 5, receivePrecision: 4, forSale: 100000n, priceBase: 100000n, priceQuote: 65000n,
      nextForSale: 80000n, nextPrice: '7',
    });
    expect(name).toBe('limit_order_update');
    expect((data.delta_amount_to_sell as { amount: string }).amount).toBe('-20000');
    expect((data.new_price as { quote: { asset_id: string } }).quote.asset_id).toBe('1.3.113');
    const back = roundTrip(normalizeOperations([[name, data]])[0]!);
    expect(back.delta_amount_to_sell.amount).toBe('-20000');
  });

  it('omits price and delta when nothing numeric changed', () => {
    expect(() => buildLimitOrderUpdate({
      seller: acct, orderId: '1.7.9', sellAssetId: '1.3.0', receiveAssetId: '1.3.113',
      sellPrecision: 5, receivePrecision: 4, forSale: 100000n, priceBase: 20n, priceQuote: 13n,
      nextForSale: 100000n, nextPrice: '6.5',
    })).toThrow(/没有变化/);
  });
});

describe('proposal wrapping', () => {
  const transfer = op('transfer', { fee: FEE, from: '1.2.200', to: '1.2.300', amount: { amount: '100', asset_id: '1.3.0' }, extensions: [] });

  it('wraps a friendly op with fee payer, expiration and review period', () => {
    const exp = expirationFromHead('2030-01-01T00:00:00', 3 * 86400);
    expect(exp).toBe('2030-01-04T00:00:00');
    const built = buildProposalCreate({ feePayingAccount: acct, expirationTime: exp, reviewPeriodSeconds: 3600, operations: [transfer] });
    expect(() => assertWalletDefiOps([built], acct)).not.toThrow();
    const data = built[1] as { review_period_seconds: number; proposed_ops: { op: Operation }[] };
    expect(data.review_period_seconds).toBe(3600);
    expect(data.proposed_ops).toHaveLength(1);
    expect(proposalNesting(built)).toBe(1);
  });

  it('allows voting account_update and asset ops, rejects virtual ops and nested proposals', () => {
    const vote = op('account_update', {
      fee: FEE, account: '1.2.200',
      new_options: { memo_key: 'BTS111', voting_account: '1.2.5', num_witness: 0, num_committee: 0, votes: [], extensions: [] },
      extensions: [],
    });
    const wrappedVote = buildProposalCreate({ feePayingAccount: acct, expirationTime: '2030-01-02T00:00:00', operations: [vote] });
    expect(() => assertWalletDefiOps([wrappedVote], acct)).not.toThrow();
    const order = op('limit_order_update', {
      fee: FEE, seller: '1.2.200', order: '1.7.4',
      delta_amount_to_sell: { amount: '-5', asset_id: '1.3.0' }, extensions: [],
    });
    expect(() => assertWalletDefiOps([buildProposalCreate({ feePayingAccount: acct, expirationTime: '2030-01-02T00:00:00', operations: [order] })], acct)).not.toThrow();
    expect(() => buildProposalCreate({
      feePayingAccount: acct, expirationTime: '2030-01-02T00:00:00',
      operations: [op('fill_order', { order_id: '1.7.1' })],
    })).toThrow(/虚拟/);
    expect(() => buildProposalCreate({
      feePayingAccount: acct, expirationTime: '2030-01-02T00:00:00',
      operations: [op('proposal_create', { fee_paying_account: acct, expiration_time: '2030-01-03T00:00:00', proposed_ops: [{ op: transfer }], extensions: [] })],
    })).toThrow(/嵌套/);
    expect(MAX_PROPOSAL_DEPTH).toBe(3);
    expect(PROPOSABLE_OPS).toContain('asset_issue');
    expect(PROPOSABLE_OPS).not.toContain('fill_order');
    const nest = (inner: Operation): Operation => op('proposal_create', {
      fee_paying_account: acct, expiration_time: '2030-01-01T00:00:00', extensions: [], proposed_ops: [{ op: inner }],
    });
    const deep = nest(nest(nest(nest(transfer))));
    expect(proposalNesting(deep)).toBeGreaterThan(MAX_PROPOSAL_DEPTH);
    expect(() => normalizeOperations([deep])).toThrow(/嵌套过深/);
  });
});

describe('asset operation builders', () => {
  const rate = defaultCoreRate(4, '1.3.1');
  const options = {
    maxSupply: 1_000_000_0000n, marketFeePercent: 100, maxMarketFee: 1000n,
    issuerPermissions: 0x01, flags: 0, coreExchangeRate: rate, description: 'demo',
  };

  it('validates symbol, precision and max supply', () => {
    expect(validateSymbol('ab.1')).toBe('AB.1');
    expect(() => validateSymbol('1ABC')).toThrow(/符号/);
    expect(() => validateSymbol('A..B')).toThrow(/点/);
    expect(validatePrecision(5)).toBe(5);
    expect(() => validatePrecision(13)).toThrow(/精度/);
    expect(() => validateMaxSupply(0n)).toThrow(/大于 0/);
    expect(() => validateMaxSupply(10n ** 15n + 1n)).toThrow(/上限/);
    expect(wholeToSat('1.5', 4)).toBe(15000n);
  });

  it('builds create / update / issue / burn / pool / feed ops and rejects permission adds', () => {
    const created = buildAssetCreate({ issuer: acct, symbol: 'cub', precision: 4, options });
    expect(created[0]).toBe(OPS_BY_NAME.get('asset_create')!.id);
    expect((created[1] as any).symbol).toBe('CUB');
    expect((created[1] as any).common_options.core_exchange_rate.base.asset_id).toBe('1.3.1');
    expect(() => assertPermissionsRemovedOnly(0x01, 0x01 | 0x02)).toThrow(/只能取消/);
    const updated = buildAssetUpdate({
      issuer: acct, assetId: '1.3.50', previousPermissions: 0x01 | 0x02, mpa: false,
      options: { ...options, issuerPermissions: 0x01, flags: 0, coreExchangeRate: defaultCoreRate(4, '1.3.50') },
    });
    expect(() => assertWalletDefiOps([updated], acct)).not.toThrow();
    expect(() => buildAssetUpdate({
      issuer: acct, assetId: '1.3.50', previousPermissions: 0x01, mpa: false,
      options: { ...options, issuerPermissions: 0x03, coreExchangeRate: defaultCoreRate(4, '1.3.50') },
    })).toThrow(/只能取消/);
    const issue = buildAssetIssue(acct, '1.3.50', 1000n, '1.2.9', 4);
    const burn = buildAssetReserve(acct, '1.3.50', 10n);
    const fund = buildAssetFundFeePool(acct, '1.3.50', 500000n);
    const claimFees = buildAssetClaimFees(acct, '1.3.50', 10n);
    const claimPool = buildAssetClaimPool(acct, '1.3.50', 100n);
    const producers = buildAssetUpdateFeedProducers(acct, '1.3.50', [acct, '1.2.9']);
    const feed = buildAssetPublishFeed({
      publisher: acct, assetId: '1.3.50',
      settlement: { base: { amount: '10000', asset_id: '1.3.50' }, quote: { amount: '100000', asset_id: '1.3.0' } },
      coreExchange: { base: { amount: '10000', asset_id: '1.3.50' }, quote: { amount: '100000', asset_id: '1.3.0' } },
      maintenanceCollateralRatio: 1750, maximumShortSqueezeRatio: 1500,
    });
    const move = buildAssetUpdateIssuer(acct, '1.3.50', '1.2.9');
    for (const built of [issue, burn, fund, claimFees, claimPool, producers, feed, move]) {
      expect(() => assertWalletDefiOps([built], acct)).not.toThrow();
    }
    expect(() => buildAssetUpdateIssuer(acct, '1.3.50', acct)).toThrow(/不能是当前/);
    expect(() => buildAssetCreate({ issuer: acct, symbol: 'MPA', precision: 4, options: { ...options, issuerPermissions: 0x10 }, bitasset: null })).toThrow(/智能资产/);
    const back = roundTrip(burn);
    expect(back.amount_to_reserve.amount).toBe('10');
  });
});

describe('proposal needs approval', () => {
  const base = (over: Partial<ProposalNeedInput> = {}): ProposalNeedInput => ({
    inReview: false,
    requiredActive: ['1.2.200'],
    requiredOwner: [],
    availableActive: [],
    availableOwner: [],
    availableKeys: [],
    authorities: { '1.2.200': { active: auth([[acct, 1]], [], 1), owner: auth([]) } },
    ...over,
  });

  it('detects a direct required account, a multisig account_auth, and a key', () => {
    expect(proposalNeedsApproval(base({ requiredActive: [acct], authorities: {} }), [{ id: acct, activePubs: [] }])).toBe(true);
    expect(walletCanStillApprove(base(), { id: acct, activePubs: [] })).toBe('member');
    expect(proposalNeedsApproval(base(), [{ id: acct, activePubs: [] }])).toBe(true);
    const byKey = base({
      requiredActive: ['1.2.200'],
      authorities: { '1.2.200': { active: auth([], [['BTSKEY', 1]], 1) } },
    });
    expect(walletCanStillApprove(byKey, { id: acct, activePubs: ['BTSKEY'] })).toBe('key');
  });

  it('ignores review period, already given approvals, and watch-only accounts', () => {
    expect(proposalNeedsApproval(base({ inReview: true }), [{ id: acct, activePubs: [] }])).toBe(false);
    expect(proposalNeedsApproval(base({ availableActive: [acct] }), [{ id: acct, activePubs: [] }])).toBe(false);
    expect(proposalNeedsApproval(base({ requiredActive: [acct], authorities: {} }), [{ id: acct, watchOnly: true, activePubs: [] }])).toBe(false);
    const owner = base({ requiredActive: [], requiredOwner: [acct], authorities: {} });
    expect(walletCanStillApprove(owner, { id: acct, activePubs: [], hasOwnerKey: false })).toBeNull();
    expect(walletCanStillApprove(owner, { id: acct, activePubs: [], hasOwnerKey: true })).toBe('owner');
  });
});

describe('call-order levels and alert dedupe', () => {
  it('warns at MCR and at MCR+0.3 by default', () => {
    const mcr = 1750;
    expect(callOrderAlertLevel(1700n, mcr, 300)).toBe('danger');
    expect(callOrderAlertLevel(1750n, mcr, 300)).toBe('danger');
    expect(callOrderAlertLevel(1751n, mcr, 300)).toBe('near');
    expect(callOrderAlertLevel(2050n, mcr, 300)).toBe('near');
    expect(callOrderAlertLevel(2051n, mcr, 300)).toBe('ok');
    expect(callOrderAlertLevel(null, mcr, 300)).toBe('nofeed');
  });

  it('notifies a proposal id once and a debt position only when its level changes', () => {
    const first = planAlerts({
      proposalAlerts: true, callOrderAlerts: true,
      proposals: [{ id: '1.10.7', accountName: 'alice' }],
      positions: [{ id: '1.8.3', network: 'mainnet', symbol: 'CNY', level: 'ok', crText: '300%', callPriceText: '1', accountName: 'alice' }],
      memory: { seenProposalIds: [], callLevels: {} },
    });
    expect(first.proposalNotices.map((n) => n.id)).toEqual(['1.10.7']);
    expect(first.callNotices).toHaveLength(0);
    expect(badgeForAlerts(first.proposalCount, first.dangerCount, first.nearCount).text).toBe('1');

    const again = planAlerts({
      proposalAlerts: true, callOrderAlerts: true,
      proposals: [{ id: '1.10.7', accountName: 'alice' }, { id: '1.10.8', accountName: 'alice' }],
      positions: [{ id: '1.8.3', network: 'mainnet', symbol: 'CNY', level: 'danger', crText: '160%', callPriceText: '1 CNY ≈ 0.2 BTS', accountName: 'alice' }],
      memory: first.memory,
    });
    expect(again.proposalNotices.map((n) => n.id)).toEqual(['1.10.8']);
    expect(again.callNotices).toHaveLength(1);
    expect(again.callNotices[0]!.level).toBe('danger');
    expect(badgeForAlerts(again.proposalCount, again.dangerCount, again.nearCount)).toEqual({ text: '3', color: '#c0392b' });

    const held = planAlerts({
      proposalAlerts: true, callOrderAlerts: true,
      proposals: [{ id: '1.10.8', accountName: 'alice' }],
      positions: [{ id: '1.8.3', network: 'mainnet', symbol: 'CNY', level: 'danger', crText: '160%', callPriceText: '1', accountName: 'alice' }],
      memory: again.memory,
    });
    expect(held.proposalNotices).toHaveLength(0);
    expect(held.callNotices).toHaveLength(0);

    const quiet = planAlerts({
      proposalAlerts: false, callOrderAlerts: false,
      proposals: [{ id: '1.10.9', accountName: 'alice' }],
      positions: [{ id: '1.8.3', network: 'mainnet', symbol: 'CNY', level: 'near', crText: '190%', callPriceText: '1', accountName: 'alice' }],
      memory: held.memory,
    });
    expect(quiet.proposalNotices).toHaveLength(0);
    expect(quiet.callNotices).toHaveLength(0);
    expect(badgeForAlerts(quiet.proposalCount, quiet.dangerCount, quiet.nearCount).text).toBe('');
    expect(capNotices([1, 2, 3, 4, 5], 4)).toEqual({ shown: [1, 2, 3, 4], extra: 1 });
    expect(normalizeAlertMemory({ seenProposalIds: ['nope', '1.10.1'], callLevels: { 'mainnet:1.8.1': 'near', bad: 'ok' } }).seenProposalIds).toEqual(['1.10.1']);
    const quietFeed = planAlerts({
      proposalAlerts: true, callOrderAlerts: true,
      proposals: [],
      positions: [{ id: '1.8.9', network: 'mainnet', symbol: 'USD', level: 'nofeed', crText: '—', callPriceText: '—', accountName: 'alice' }],
      memory: { seenProposalIds: [], callLevels: {} },
    });
    expect(quietFeed.callNotices).toHaveLength(0);
    expect(quietFeed.dangerCount).toBe(0);
    expect(badgeForAlerts(quietFeed.proposalCount, quietFeed.dangerCount, quietFeed.nearCount).text).toBe('');
  });

  it('keeps the previous slice when a later scan fails for that account', () => {
    const prev = [{
      accountId: '1.2.1', accountName: 'alice',
      proposals: [{ id: '1.10.3', accountId: '1.2.1', accountName: 'alice' }],
      positions: [{ id: '1.8.2', level: 'near' as const }],
    }];
    const merged = mergeAccountSlices(prev, [{
      accountId: '1.2.1', accountName: 'alice', proposalsOk: false, positionsOk: true,
      proposals: [], positions: [],
    }]);
    expect(merged[0]!.proposals.map((p) => p.id)).toEqual(['1.10.3']);
    expect(merged[0]!.positions).toEqual([]);
    const keptPos = mergeAccountSlices(prev, [{
      accountId: '1.2.1', accountName: 'alice', proposalsOk: true, positionsOk: false,
      proposals: [], positions: [],
    }]);
    expect(keptPos[0]!.positions.map((p) => p.id)).toEqual(['1.8.2']);
    expect(keptPos[0]!.proposals).toEqual([]);
  });
});

describe('proposal confirm preview', () => {
  it('charges only the proposal fee now and labels inner effects as later', () => {
    const inner = op('transfer', { fee: { amount: '0', asset_id: '1.3.0' }, from: acct, to: '1.2.9', amount: { amount: '100000', asset_id: '1.3.0' }, extensions: [] });
    const s = simulateOperations([
      op('proposal_create', { fee: { amount: '578', asset_id: '1.3.0' }, fee_paying_account: acct, expiration_time: '2030-01-02T00:00:00', proposed_ops: [{ op: inner }], extensions: [] }),
    ], { accountId: acct, accountName: 'alice', myAccountIds: [acct], accountNames: {}, assets: { '1.3.0': { symbol: 'BTS', precision: 5 } } });
    expect(s.summaryZh).toContain('手续费');
    expect(s.summaryZh).toContain('提案执行后');
    expect(s.deltas).toHaveLength(0);
    expect(s.fees[0]!.amount).toBe(578n);
    expect(s.laterDeltas?.some((d) => d.amount < 0n)).toBe(true);
    const view = walletProposalView([['proposal_create', {
      fee_paying_account: acct, expiration_time: '2030-01-04T00:00:00', review_period_seconds: 3600,
      proposed_ops: [{ op: inner }], extensions: [],
    }]]);
    expect(view?.feePayer).toBe(acct);
    expect(view?.reviewSeconds).toBe(3600);
    expect(view?.nested[0]?.name).toBe('transfer');
  });

  it('collects nested account and asset ids and describes them with names and precision', () => {
    const seller = '1.2.1801649';
    const inner = op('limit_order_update', {
      fee: FEE, seller, order: '1.7.576754190',
      delta_amount_to_sell: { amount: '-2268931', asset_id: '1.3.113' },
      extensions: [],
    });
    const wrapped = buildProposalCreate({ feePayingAccount: acct, expirationTime: '2030-06-01T00:00:00', operations: [inner] });
    const ids = proposalReferencedIds([wrapped]);
    expect(ids.accounts).toEqual(expect.arrayContaining([acct, seller]));
    expect(ids.assets).toEqual(expect.arrayContaining(['1.3.0', '1.3.113']));
    const bare = walletProposalView([wrapped], 'zh');
    expect(bare?.nested[0]?.summary).toContain('未能解析');
    const named = walletProposalView([wrapped], 'zh', {
      accounts: { [acct]: 'payer', [seller]: 'alice' },
      assets: { '1.3.0': { symbol: 'BTS', precision: 5 }, '1.3.113': { symbol: 'CNY', precision: 4 } },
      myAccounts: [acct],
    });
    expect(named?.nested[0]?.summary).toContain('alice');
    expect(named?.nested[0]?.summary).toContain('CNY');
    expect(named?.nested[0]?.summary).not.toContain('未能解析');
    expect(named?.nested[0]?.summary).not.toContain('原始单位');
    expect(named?.feePayerName).toBe('payer');
    const when = formatProposalExpiration('2026-12-15T08:43:27', 'Asia/Shanghai');
    expect(when.utc).toBe('2026-12-15 08:43:27 UTC');
    expect(when.local).toMatch(/^2026-12-15 16:43 \(GMT/);
    expect(when.local).not.toContain('2026-12-15T08:43:27');
    const enView = walletProposalView([wrapped], 'en', {
      accounts: { [acct]: 'payer', [seller]: 'alice' },
      assets: { '1.3.0': { symbol: 'BTS', precision: 5 }, '1.3.113': { symbol: 'CNY', precision: 4 } },
      myAccounts: [acct],
    });
    expect(enView?.nested[0]?.label).not.toMatch(/[\u4e00-\u9fff]/);
    expect(enView?.nested[0]?.summary).not.toMatch(/[\u4e00-\u9fff]/);
    expect(enView?.nested[0]?.summary).toMatch(/alice/);
  });
});

describe('asset update flags and symbols', () => {
  it('follows the chain: flags must be a subset of the new permissions, even if unchanged', () => {
    expect(() => validatePermissions(0x01, 0x01, false)).not.toThrow();
    expect(() => validatePermissions(0, 0x01, false, 0x01)).toThrow(/保持原样/);
    try { validatePermissions(0, 0x03, false); } catch (e) {
      expect(e).toBeInstanceOf(AssetInputError);
      expect(assetErrorText(e, 'en')).toMatch(/subset of permissions/);
      expect(assetErrorText(e, 'zh')).toMatch(/子集/);
    }
    expect(validateSymbol('ab.c1')).toBe('AB.C1');
    expect(() => validateSymbol('AB')).toThrow(/3/);
    expect(() => validateSymbol('AB.CD.E')).toThrow(/点|3–16|at most one/);
    expect(() => validateSymbol('ABC.')).toThrow();
    expect(knownAssetPrecision(0)).toBe(true);
    expect(knownAssetPrecision(null)).toBe(false);
    expect(knownAssetPrecision(undefined)).toBe(false);
    const diff = assetUpdateDiff({
      symbol: 'HUSD', assetId: '1.3.121', precision: 4,
      previousDescription: 'old', previousMaxSupply: 10n, previousMarketFeeRaw: 0, previousFlags: 1, previousPermissions: 1,
      next: { maxSupply: 10n, marketFeePercent: 0, maxMarketFee: 10n, issuerPermissions: 1, flags: 0, description: 'new', coreExchangeRate: { base: { amount: '1', asset_id: '1.3.121' }, quote: { amount: '1', asset_id: '1.3.0' } } },
    });
    expect(diff.some((l) => l.zh.includes('描述'))).toBe(true);
    expect(diff.some((l) => l.en.includes('Turn flags off'))).toBe(true);
  });
});
