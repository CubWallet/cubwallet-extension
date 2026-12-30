import { describe, expect, it, vi } from 'vitest';
import {
  fetchLpConfig, formatLpFeeBts, isLpError, mapLpHttpError, parseLpConfig, parseLpPrepare,
  prepareLpCreate, submitLpCreate,
  LP_CHANGED_ZH, LP_PREPARE_TIMEOUT_MS, LP_SUBMIT_MAYBE_ZH, LP_SUBMIT_TIMEOUT_MS, LP_UNAVAILABLE_ZH,
} from '../apps/trade/src/lib/lp-api';

const liveConfig = {
  available: true,
  reason: null,
  dry_run: false,
  factory_account: '1.2.1865592',
  factory_name: 'lptoken-factory',
  parent_symbol: 'LPTOKEN',
  create_price: '150369608',
  factory_fee_total: '150369608',
  factory_fees: {
    asset_create: '96529188',
    asset_claim_pool: '482609',
    liquidity_pool_create: '5000000',
    liquidity_pool_deposit: '10000',
    share_transfer: '86869',
    asset_update_issuer: '48260942',
  },
  service_fee: '0',
  create_price_max: null,
  fee_tiers: [
    { id: '10', takerFeePercent: 10, label: '0.1%' },
    { id: '30', takerFeePercent: 30, label: '0.3%' },
    { id: '100', takerFeePercent: 100, label: '1%' },
  ],
};

const livePrepare = {
  transaction: {
    ref_block_num: 1,
    ref_block_prefix: 2,
    expiration: '2026-12-30T00:00:00',
    operations: [['asset_create', { fee: { amount: 0, asset_id: '1.3.0' } }]],
    extensions: [],
    signatures: [],
  },
  digest: 'ab'.repeat(32),
  txid: 'cd'.repeat(20),
  details: {
    account: '1.2.9',
    account_name: 'alice',
    factory_account: '1.2.1865592',
    factory_name: 'lptoken-factory',
    asset_a: { id: '1.3.0', symbol: 'BTS', precision: 5, amount: '10000000' },
    asset_b: { id: '1.3.113', symbol: 'CNY', precision: 4, amount: '140000' },
    create_price: '150369608',
    factory_fee_total: '150369608',
    service_fee: '0',
    factory_fees: liveConfig.factory_fees,
    claim_amount: '48264594',
    fee_tier: { id: '10', takerFeePercent: 10, label: '0.1%' },
    share_symbol: 'LPTOKEN.1',
    share_asset_id: '1.3.9001',
    pool_id: '1.19.88',
    share_amount: '10000000',
    share_precision: 5,
    withdrawal_fee_percent: 0,
    summary: ['创建流动池', '注入 100 BTS 和 14 CNY'],
  },
};

describe('lp-api live fixtures', () => {
  it('reads create_price from the live config as BTS with precision 5', () => {
    const cfg = parseLpConfig(liveConfig);
    expect(cfg.feeTiers.map((t) => t.label)).toEqual(['0.1%', '0.3%', '1%']);
    expect(cfg.createFeeBts).toBe('1503.69608');
    expect(formatLpFeeBts(cfg.createFeeBts!)).toBe('1,503.69608');
  });

  it('builds a Chinese summary from the live prepare payload and hides internal fields', () => {
    const prepared = parseLpPrepare(livePrepare);
    expect(prepared.feeBts).toBe('1503.69608');
    expect(prepared.summary.accountName).toBe('alice');
    expect(prepared.summary.amountAText).toBe('100 BTS');
    expect(prepared.summary.amountBText).toBe('14 CNY');
    expect(prepared.summary.initialPriceText).toBe('1 BTS = 0.14 CNY');
    expect(prepared.summary.feeTierLabel).toBe('0.1%');
    expect(prepared.summary.withdrawalFeeText).toBe('0');
    expect(prepared.summary.createFeeBts).toBe('1503.69608');
    expect(prepared.summary.shareAmountText).toBe('100');
    expect(prepared.summary.shareLabel).toBe('流动池份额');
    expect(prepared.feeItems.map((item) => item.label)).toEqual([
      '创建份额资产', '创建流动池', '首笔注资', '转出份额', '移交发行人',
    ]);
    expect(prepared.feeItems.some((item) => /claim|领取/.test(item.label))).toBe(false);
    const blob = JSON.stringify({ rows: prepared.detailRows, summary: prepared.summary, items: prepared.feeItems });
    expect(blob).not.toMatch(/LPTOKEN|claim_amount|share_precision|account_name|1\.2\.|1\.3\.|1\.19\./);
    expect(prepared.detailRows.map((row) => row.label)).toEqual([
      '建池账户', '注入资产 A', '注入资产 B', '初始价格', '费率档位', '撤资费', '建池费', '转账手续费', '合计支付', '将获得',
    ]);
  });

  it('uses user_transfer_fees and user_total_bts when the service sends them', () => {
    const prepared = parseLpPrepare({
      ...livePrepare,
      details: {
        ...livePrepare.details,
        user_transfer_fees: '260607',
        user_total_bts: '150630215',
      },
    });
    expect(prepared.summary.transferFeeBts).toBe('2.60607');
    expect(prepared.summary.totalPayBts).toBe('1506.30215');
  });

  it('omits a duplicated asset_claim_pool line from the fee breakdown', () => {
    const prepared = parseLpPrepare({
      ...livePrepare,
      details: {
        ...livePrepare.details,
        factory_fees: { ...liveConfig.factory_fees, asset_claim_pool: liveConfig.factory_fees.liquidity_pool_deposit },
      },
    });
    expect(prepared.feeItems.map((item) => item.label)).not.toContain('asset_claim_pool');
    expect(prepared.feeItems).toHaveLength(5);
  });
});

describe('lp-api error mapping', () => {
  it('maps stable codes to Chinese messages', () => {
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '余额不够', code: 'insufficient_balance' }).message).toBe('余额不足，无法完成建池');
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '份额编号已变化', code: 'share_symbol_changed' }).kind).toBe('changed');
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '对象编号已变化', code: 'object_id_changed' }).message).toBe(LP_CHANGED_ZH);
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '编号已变化' }).kind).toBe('changed');
    expect(mapLpHttpError('/api/lp/submit', 400, { error: '过期', code: 'tx_expired' }).kind).toBe('expired');
    expect(mapLpHttpError('/api/lp/prepare', 409, { error: '该流动池已存在', code: 'verified_pool_exists' }).kind).toBe('exists');
    expect(mapLpHttpError('/api/lp/prepare', 403, { error: '未授权', code: 'asset_not_authorized' }).message).toBe('该资产未授权用于建池');
    expect(mapLpHttpError('/api/lp/prepare', 429, { error: '太快', code: 'rate_limited' }).message).toBe('请求过于频繁，请稍后再试');
    expect(mapLpHttpError('/api/lp/config', 503, { error: 'down', code: 'service_unavailable' }).message).toBe(LP_UNAVAILABLE_ZH);
  });

  it('shows the server Chinese error when a 4xx response has no code', async () => {
    await expect(prepareLpCreate({
      account: 'alice', asset_a: '1.3.0', asset_b: '1.3.113', amount_a: '1', amount_b: '1', fee_tier: '10',
    }, async () => ({ ok: false, status: 400, json: async () => ({ error: '注入数量太小' }) }))).rejects.toThrow('注入数量太小');
  });

  it('treats network failures, timeouts and 503 as unavailable', async () => {
    await expect(fetchLpConfig(async () => { throw new Error('Failed to fetch'); })).rejects.toThrow(LP_UNAVAILABLE_ZH);
    await expect(prepareLpCreate({
      account: 'alice', asset_a: '1.3.0', asset_b: '1.3.113', amount_a: '1', amount_b: '1', fee_tier: '10',
    }, async () => ({ ok: false, status: 503, json: async () => ({ error: '维护中' }) }))).rejects.toThrow(LP_UNAVAILABLE_ZH);
  });

  it('does not treat a submit timeout as a hard failure', async () => {
    await expect(submitLpCreate({ transaction: livePrepare.transaction, signatures: ['aa'] }, async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    })).rejects.toSatisfy((e: unknown) => isLpError(e) && e.kind === 'submit_timeout' && e.message === LP_SUBMIT_MAYBE_ZH);
  });

  it('uses 30s for prepare and 60s for submit', () => {
    expect(LP_PREPARE_TIMEOUT_MS).toBe(30_000);
    expect(LP_SUBMIT_TIMEOUT_MS).toBe(60_000);
  });

  it('aborts a hanging prepare as unavailable', async () => {
    vi.useFakeTimers();
    try {
      const pending = prepareLpCreate({
        account: 'alice', asset_a: '1.3.0', asset_b: '1.3.113', amount_a: '1', amount_b: '1', fee_tier: '10',
      }, (_url, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }));
      const assertion = expect(pending).rejects.toThrow(LP_UNAVAILABLE_ZH);
      await vi.advanceTimersByTimeAsync(LP_PREPARE_TIMEOUT_MS);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
