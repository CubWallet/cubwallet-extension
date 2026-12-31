import { describe, expect, it, vi } from 'vitest';
import {
  clearLpConfigCache, defaultCreateFeeTierId, fallbackLpConfig, fetchLpConfig, formatLpFeeBts, formatWithdrawalFeeInput, initialLpConfig,
  isHighWithdrawalFee, isLpError, mapLpHttpError, parseCreateWithdrawalFee, parseLpConfig, parseLpPrepare,
  prepareLpCreate, readCachedLpConfig, resolveCreateFeeTierId, submitLpCreate, writeCachedLpConfig,
  DEFAULT_CREATE_FEE_TIER_PERCENT, DEFAULT_WITHDRAWAL_FEE_MAX, FALLBACK_FEE_TIERS, LP_CHANGED_ZH, LP_CONFIG_CACHE_TTL_MS, LP_PREPARE_TIMEOUT_MS,
  LP_SUBMIT_MAYBE_ZH, LP_SUBMIT_TIMEOUT_MS, LP_UNAVAILABLE_ZH,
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
    summary: ['创建流动池', '创建份额资产 LPTOKEN.1（1.3.9001）', '注入 100 BTS 和 14 CNY'],
    user_transfer_fees: '260607',
    user_bts_deposit: '10000000',
    user_bts_total: '160630215',
  },
};

function feeItemsMinTotal(items: { amountBts: string }[]): bigint {
  return items.reduce((sum, item) => {
    const [i, f = ''] = item.amountBts.replace(/,/g, '').split('.');
    return sum + BigInt((i || '0') + (f + '00000').slice(0, 5));
  }, 0n);
}

describe('lp-api live fixtures', () => {
  it('reads create_price from the live config as BTS with precision 5', () => {
    const cfg = parseLpConfig(liveConfig);
    expect(cfg.feeTiers.map((t) => t.label)).toEqual(['0.1%', '0.3%', '1%']);
    expect(cfg.createFeeBts).toBe('1503.69608');
    expect(formatLpFeeBts(cfg.createFeeBts!)).toBe('1,503.69608');
    expect(cfg.withdrawalFeeSupported).toBe(true);
    expect(cfg.withdrawalFeeMax).toBe(DEFAULT_WITHDRAWAL_FEE_MAX);
    expect(cfg.withdrawalFeeTiers.map((t) => t.label)).toEqual(['0.1%', '0.3%', '0.5%', '1%']);
  });

  it('reads withdrawal_fee_max and disables the switch when the service sets the max to 0', () => {
    const withMax = parseLpConfig({ ...liveConfig, withdrawal_fee_max: 50 });
    expect(withMax.withdrawalFeeMax).toBe(50);
    expect(withMax.withdrawalFeeTiers.map((t) => t.withdrawalFeePercent)).toEqual([10, 30, 50]);
    const off = parseLpConfig({ ...liveConfig, withdrawal_fee_max: 0 });
    expect(off.withdrawalFeeSupported).toBe(false);
    expect(off.withdrawalFeeMax).toBe(0);
  });

  it('parses a free withdrawal fee into chain units and flags values above 1%', () => {
    expect(parseCreateWithdrawalFee('0.01')).toBe(1);
    expect(parseCreateWithdrawalFee('0.1')).toBe(10);
    expect(parseCreateWithdrawalFee('2.5')).toBe(250);
    expect(parseCreateWithdrawalFee('100')).toBe(10_000);
    expect(parseCreateWithdrawalFee('0')).toBeNull();
    expect(parseCreateWithdrawalFee('0.001')).toBeNull();
    expect(parseCreateWithdrawalFee('100.01')).toBeNull();
    expect(parseCreateWithdrawalFee('6', 500)).toBeNull();
    expect(formatWithdrawalFeeInput(250)).toBe('2.5');
    expect(isHighWithdrawalFee(100)).toBe(false);
    expect(isHighWithdrawalFee(101)).toBe(true);
  });

  it('defaults the create-pool fee tier to 1% and keeps a still-valid user choice', () => {
    expect(DEFAULT_CREATE_FEE_TIER_PERCENT).toBe(100);
    expect(FALLBACK_FEE_TIERS.map((t) => t.label)).toEqual(['0.1%', '0.3%', '1%']);
    expect(defaultCreateFeeTierId(FALLBACK_FEE_TIERS)).toBe('100');
    expect(defaultCreateFeeTierId(fallbackLpConfig().feeTiers)).toBe('100');
    expect(defaultCreateFeeTierId(parseLpConfig(liveConfig).feeTiers)).toBe('100');
    expect(defaultCreateFeeTierId([
      { id: '10', takerFeePercent: 10 },
      { id: 'custom', takerFeePercent: 100 },
    ])).toBe('custom');
    expect(defaultCreateFeeTierId([
      { id: 't20', takerFeePercent: 20 },
      { id: 't50', takerFeePercent: 50 },
    ])).toBe('t20');
    expect(defaultCreateFeeTierId([])).toBe('');
    expect(resolveCreateFeeTierId(FALLBACK_FEE_TIERS, '10')).toBe('10');
    expect(resolveCreateFeeTierId(FALLBACK_FEE_TIERS, '30')).toBe('30');
    expect(resolveCreateFeeTierId(FALLBACK_FEE_TIERS, '100')).toBe('100');
    expect(resolveCreateFeeTierId(FALLBACK_FEE_TIERS, '')).toBe('100');
    expect(resolveCreateFeeTierId(FALLBACK_FEE_TIERS, 'gone')).toBe('100');
    expect(resolveCreateFeeTierId([{ id: 't20', takerFeePercent: 20 }], 'gone')).toBe('t20');
  });

  it('falls back to the live fee tiers and expires a cached config', () => {
    expect(FALLBACK_FEE_TIERS.map((t) => t.label)).toEqual(['0.1%', '0.3%', '1%']);
    expect(fallbackLpConfig().feeTiers.map((t) => t.id)).toEqual(['10', '30', '100']);
    clearLpConfigCache();
    const store = new Map<string, string>();
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true });
    try {
      const cfg = parseLpConfig(liveConfig);
      writeCachedLpConfig(cfg, 1_000);
      expect(readCachedLpConfig(1_000)?.feeTiers.map((t) => t.label)).toEqual(['0.1%', '0.3%', '1%']);
      expect(readCachedLpConfig(1_000)?.createFeeBts).toBe('1503.69608');
      expect(readCachedLpConfig(1_000 + LP_CONFIG_CACHE_TTL_MS)).toBeNull();
      clearLpConfigCache();
      expect(initialLpConfig().createFeeBts).toBeNull();
    } finally {
      clearLpConfigCache();
      if (prev) Object.defineProperty(globalThis, 'localStorage', prev);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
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
    const withFee = parseLpPrepare({
      ...livePrepare,
      details: { ...livePrepare.details, withdrawal_fee: 250, withdrawal_fee_percent: 0 },
    });
    expect(withFee.summary.withdrawalFeeText).toBe('2.5%');
    expect(prepared.summary.createFeeBts).toBe('1503.69608');
    expect(prepared.summary.shareAmountText).toBe('100');
    expect(prepared.summary.shareLabel).toBe('LPTOKEN');
    expect(prepared.summary.transferFeeBts).toBe('2.60607');
    expect(prepared.summary.totalPayBts).toBe('1606.30215');
    expect(prepared.feeItems.map((item) => item.label)).toEqual([
      '创建份额资产', '提取手续费池', '创建流动池', '首笔注资', '转出份额', '移交发行人',
    ]);
    expect(prepared.feeItems.find((item) => item.label === '提取手续费池')?.amountBts).toBe('4.82609');
    expect(feeItemsMinTotal(prepared.feeItems)).toBe(BigInt(liveConfig.factory_fee_total));
    const blob = JSON.stringify({ rows: prepared.detailRows, summary: prepared.summary, items: prepared.feeItems });
    expect(blob).not.toMatch(/LPTOKEN\.\d|claim_amount|share_precision|account_name|1\.2\.|1\.3\.|1\.19\./);
    expect(prepared.summary.lockedSharesText).toBe('');
    expect(prepared.detailRows.map((row) => row.label)).toEqual([
      '建池账户', '注入资产 A', '注入资产 B', '初始价格', '费率档位', '撤资费', '建池费', '转账手续费', '需准备 BTS 合计', '将获得',
    ]);
    expect(prepared.detailRows.some((row) => /创建份额资产 LPTOKEN/.test(row.value))).toBe(false);
  });

  it('prefers user_bts_total over older total field names', () => {
    const prepared = parseLpPrepare({
      ...livePrepare,
      details: {
        ...livePrepare.details,
        user_bts_total: '160630215',
        user_total_bts: '150630215',
      },
    });
    expect(prepared.summary.totalPayBts).toBe('1606.30215');
  });

  it('falls back to the previous total estimate when user_bts_total is missing', () => {
    const { user_bts_total: _omit, ...details } = livePrepare.details;
    const prepared = parseLpPrepare({ ...livePrepare, details });
    expect(prepared.summary.totalPayBts).toBe('1506.30215');
  });

  it('keeps user_bts_total when the deposited BTS is zero', () => {
    const prepared = parseLpPrepare({
      ...livePrepare,
      details: {
        ...livePrepare.details,
        asset_a: { id: '1.3.121', symbol: 'USD', precision: 4, amount: '10000' },
        asset_b: { id: '1.3.113', symbol: 'CNY', precision: 4, amount: '140000' },
        user_bts_deposit: '0',
        user_bts_total: '150630215',
      },
    });
    expect(prepared.summary.totalPayBts).toBe('1506.30215');
    expect(prepared.detailRows.find((row) => row.label === '需准备 BTS 合计')?.value).toBe('1,506.30215 BTS');
  });

  it('does not add a service fee line when the service fee is zero', () => {
    const prepared = parseLpPrepare(livePrepare);
    expect(prepared.feeItems.map((item) => item.label)).not.toContain('服务费');
  });

  it('shows received shares, permanently locked shares, and the lock-transfer fee from the new prepare fields', () => {
    const factoryFees = { ...liveConfig.factory_fees, share_lock_transfer: '86869' };
    const prepared = parseLpPrepare({
      ...livePrepare,
      transaction: {
        ...livePrepare.transaction,
        operations: Array.from({ length: 10 }, (_, i) => ['transfer', { fee: { amount: 0, asset_id: '1.3.0' }, n: i }]),
      },
      details: {
        ...livePrepare.details,
        factory_fees: factoryFees,
        factory_fee_total: '150456477',
        create_price: '150456477',
        share_amount_total: '10001000',
        locked_shares: '1000',
        share_amount: '10000000',
        share_precision: 5,
      },
    });
    expect(prepared.transaction.operations).toHaveLength(10);
    expect(prepared.summary.shareAmountText).toBe('100');
    expect(prepared.summary.lockedSharesText).toBe('0.01');
    expect(prepared.feeItems.map((item) => item.label)).toEqual([
      '创建份额资产', '提取手续费池', '创建流动池', '首笔注资', '转出份额', '锁定最小流动性', '移交发行人',
    ]);
    expect(prepared.feeItems.find((item) => item.label === '锁定最小流动性')?.amountBts).toBe('0.86869');
    expect(prepared.detailRows.map((row) => row.label)).toContain('永久锁定');
    expect(prepared.detailRows.find((row) => row.label === '将获得')?.value).toBe('100 LPTOKEN');
    expect(prepared.detailRows.find((row) => row.label === '永久锁定')?.value).toBe('0.01 LPTOKEN');
    const blob = JSON.stringify({ rows: prepared.detailRows, summary: prepared.summary, items: prepared.feeItems });
    expect(blob).not.toMatch(/LPTOKEN\.\d|1\.2\.|1\.3\.|1\.19\./);
  });

  it('derives received shares from the total minus the lock when share_amount is missing', () => {
    const { share_amount: _omit, ...details } = livePrepare.details;
    const prepared = parseLpPrepare({
      ...livePrepare,
      details: { ...details, share_amount_total: '10001000', locked_shares: '1000', share_precision: 5 },
    });
    expect(prepared.summary.shareAmountText).toBe('100');
    expect(prepared.summary.lockedSharesText).toBe('0.01');
  });

  it('reads the created pool id from the submit response without requiring it', async () => {
    const { parseLpSubmitResult } = await import('../apps/trade/src/lib/lp-api');
    expect(parseLpSubmitResult({ txid: 'ab'.repeat(20), pool: '1.19.88' })).toEqual({ txid: 'ab'.repeat(20), pool: '1.19.88' });
    expect(parseLpSubmitResult({ txid: 'ab'.repeat(20), pool: { id: '1.19.88', share_asset: '1.3.9001' } }).pool).toBe('1.19.88');
    expect(parseLpSubmitResult({ txid: 'ab'.repeat(20), pool: '1.3.9001' }).pool).toBe('1.3.9001');
    expect(parseLpSubmitResult({ txid: 'ab'.repeat(20) }).pool).toBeNull();
  });

  it('adds a service fee line when the service fee is not zero and keeps factory fees equal to factory_fee_total', () => {
    const prepared = parseLpPrepare({
      ...livePrepare,
      details: { ...livePrepare.details, service_fee: '100000' },
    });
    expect(prepared.feeItems.map((item) => item.label)).toContain('服务费');
    expect(prepared.feeItems.find((item) => item.label === '服务费')?.amountBts).toBe('1');
    const factoryItems = prepared.feeItems.filter((item) => item.label !== '服务费');
    expect(feeItemsMinTotal(factoryItems)).toBe(BigInt(liveConfig.factory_fee_total));
  });
});

describe('lp-api error mapping', () => {
  it('maps the signer service code table, including known 5xx codes', () => {
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '请求字段不合法', code: 'invalid_request' }).message).toBe('建池请求无效，请检查后重试');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '不是 JSON', code: 'invalid_json' }).message).toBe('建池请求格式无效');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '金额无效', code: 'invalid_amount' }).message).toBe('注入金额无效或超出上限');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: 'too small', code: 'amount_too_small' }).message).toBe('注入数量太少，请增加数量');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '资产无效', code: 'invalid_asset' }).message).toBe('资产参数无效');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '资产不存在', code: 'asset_not_found' }).message).toBe('资产不存在');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '账户不存在', code: 'account_not_found' }).message).toBe('用户账户不存在');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '档位无效', code: 'invalid_fee_tier' }).message).toBe('费率档位无效');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '撤资费无效', code: 'invalid_withdrawal_fee' }).message).toBe('撤资费无效');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '未授权', code: 'asset_not_authorized' }).message).toBe('该资产未授权用于建池');
    expect(mapLpHttpError('/api/lp/prepare', 400, { error: '余额不够', code: 'insufficient_balance' }).message).toMatch(/建池费、注入金额和转账手续费/);
    expect(mapLpHttpError('/api/lp/submit', 400, { error: '交易无效', code: 'invalid_tx' }).message).toBe('交易结构不符合建池流程');
    expect(mapLpHttpError('/api/lp/submit', 400, { error: '被改动', code: 'tx_tampered' }).message).toBe('交易内容被改动，请重新生成交易');
    expect(mapLpHttpError('/api/lp/submit', 400, { error: '签名无效', code: 'invalid_signature' }).message).toBe('用户签名无效或不满足权限');
    expect(mapLpHttpError('/api/lp/submit', 400, { error: '过期', code: 'tx_expired' }).kind).toBe('expired');
    expect(mapLpHttpError('/api/lp/submit', 400, { error: '建池费不一致', code: 'create_price_mismatch' }).kind).toBe('reprepare');
    expect(mapLpHttpError('/api/lp/submit', 400, { error: '缺少交易', code: 'missing_transaction' }).message).toBe('提交时缺少交易');
    expect(mapLpHttpError('/api/lp/prepare', 409, { error: '该流动池已存在', code: 'verified_pool_exists' }).kind).toBe('exists');
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '份额编号已变化', code: 'share_symbol_changed' }).kind).toBe('changed');
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '对象编号已变化', code: 'object_id_changed' }).message).toBe(LP_CHANGED_ZH);
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '编号已变化' }).kind).toBe('changed');
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '该交易已经提交过', code: 'duplicate_submit' }).message).toBe('这笔交易已经提交，请稍后在我的仓位查看');
    expect(mapLpHttpError('/api/lp/submit', 409, { error: '冲突', code: 'conflict' }).message).toBe('建池请求发生冲突，请稍后重试');
    expect(mapLpHttpError('/api/lp/config', 404, { error: '接口不存在', code: 'not_found' }).message).toBe('建池接口不存在');
    expect(mapLpHttpError('/api/lp/prepare', 413, { error: '过大', code: 'payload_too_large' }).message).toBe('建池请求过大');
    expect(mapLpHttpError('/api/lp/prepare', 429, { error: '太快', code: 'rate_limited' }).message).toBe('请求过于频繁，请稍后再试');
    expect(mapLpHttpError('/api/lp/submit', 502, { error: '链上拒绝广播：missing authority', code: 'broadcast_rejected' }).message).toBe('链上拒绝广播：missing authority');
    expect(mapLpHttpError('/api/lp/submit', 503, { error: '广播结果不明确', code: 'broadcast_timeout' })).toMatchObject({ kind: 'submit_timeout', message: LP_SUBMIT_MAYBE_ZH });
    expect(mapLpHttpError('/api/lp/prepare', 503, { error: '当前建池费超过上限', code: 'create_price_exceeds_max' }).message).toBe('当前链上手续费偏高，暂停建池');
    expect(mapLpHttpError('/api/lp/config', 503, { error: 'down', code: 'service_unavailable' }).message).toBe(LP_UNAVAILABLE_ZH);
    expect(mapLpHttpError('/api/lp/prepare', 500, { error: '内部错误', code: 'internal_error' }).message).toBe('建池服务内部错误，请稍后重试');
  });

  it('shows the server Chinese error when a 4xx response has no code', async () => {
    await expect(prepareLpCreate({
      account: 'alice', asset_a: '1.3.0', asset_b: '1.3.113', amount_a: '1', amount_b: '1', fee_tier: '10',
    }, async () => ({ ok: false, status: 400, json: async () => ({ error: '注入数量太小' }) }))).rejects.toThrow('注入数量太小');
  });

  it('treats network failures, timeouts and 503 without a known code as unavailable', async () => {
    await expect(fetchLpConfig(async () => { throw new Error('Failed to fetch'); })).rejects.toThrow(LP_UNAVAILABLE_ZH);
    await expect(prepareLpCreate({
      account: 'alice', asset_a: '1.3.0', asset_b: '1.3.113', amount_a: '1', amount_b: '1', fee_tier: '10',
    }, async () => ({ ok: false, status: 503, json: async () => ({ error: '维护中' }) }))).rejects.toThrow(LP_UNAVAILABLE_ZH);
  });

  it('does not treat a coded 503 broadcast timeout as service unavailable', async () => {
    await expect(submitLpCreate({ transaction: livePrepare.transaction, signatures: ['aa'] }, async () => ({
      ok: false, status: 503, json: async () => ({ error: '广播结果不明确', code: 'broadcast_timeout' }),
    }))).rejects.toSatisfy((e: unknown) => isLpError(e) && e.kind === 'submit_timeout' && e.message === LP_SUBMIT_MAYBE_ZH);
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
