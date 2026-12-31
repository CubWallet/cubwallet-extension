import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { href, parseRoute } from '../apps/trade/src/lib/router';
import {
  feeQuery, parseFeeQuery, poolHref, poolListWithdrawalQuery, poolMatchesRoute, poolRefMatches, poolTitle, poolWithdrawalFeeTag,
  redeemableAmounts, sharePercent, sortPoolsForRoute, textHidesInternalIds, type PoolView,
} from '../apps/trade/src/lib/pool-display';
import { parseIncomingTransaction } from '../src/lib/incoming-tx';
import { describeTransaction } from '../src/lib/describe';
import { quoteWithdraw } from '../src/lib/swap';
import {
  fetchLpConfig, formatLpFeeBts, parseLpConfig, parseLpPrepare, parseLpSubmit, prepareLpCreate, submitLpCreate, LP_API_ORIGIN,
} from '../apps/trade/src/lib/lp-api';
import { signActiveTransaction } from '../apps/trade/src/lib/wallet';
import { DEFAULT_WITHDRAWAL_FEE_TEXT } from '../src/lib/pool-create';
import type { PoolObject } from '../src/lib/swap';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const pool: PoolObject = {
  id: '1.19.57',
  asset_a: '1.3.0',
  asset_b: '1.3.113',
  balance_a: '10000000',
  balance_b: '200000',
  share_asset: '1.3.9000',
  taker_fee_percent: 20,
  withdrawal_fee_percent: 0,
  virtual_value: '0',
};
const bts = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const cny = { id: '1.3.113', symbol: 'CNY', precision: 4 };

describe('trade pool routes and labels', () => {
  it('adds pool routes without putting object ids in the path', () => {
    expect(parseRoute('#/pools')).toEqual({ page: 'pools', tab: 'all' });
    expect(parseRoute('#/pools/positions')).toEqual({ page: 'pools', tab: 'positions' });
    expect(parseRoute('#/pools/create')).toEqual({ page: 'pools', tab: 'create' });
    expect(parseRoute('#/pools/create?fee=0.1')).toEqual({ page: 'pools', tab: 'create' });
    expect(parseRoute('#/pools/create?fee=1')).toEqual({ page: 'pools', tab: 'create' });
    expect(parseRoute('#/pool/bts/cny?fee=0.2')).toEqual({ page: 'pool', left: 'BTS', right: 'CNY', fee: '0.2', index: 1 });
    expect(parseRoute('#/pool/bts/cny?fee=0.2&wd=0.5&n=2')).toEqual({ page: 'pool', left: 'BTS', right: 'CNY', fee: '0.2', wd: '0.5', index: 2 });
    expect(href({ page: 'pools' })).toBe('#/pools');
    expect(href({ page: 'pools', tab: 'create' })).toBe('#/pools/create');
    expect(href({ page: 'pool', left: 'BTS', right: 'CNY', fee: '0.2', wd: '0.5', index: 2 })).toBe('#/pool/BTS/CNY?fee=0.2&wd=0.5&n=2');
    expect(poolHref(bts, cny, 20)).toBe('#/pool/BTS/CNY?fee=0.2');
    expect(poolHref(bts, cny, 20, 1, 50)).toBe('#/pool/BTS/CNY?fee=0.2&wd=0.5');
    expect(poolHref(bts, cny, 20, 2, 0)).toBe('#/pool/BTS/CNY?fee=0.2&wd=0&n=2');
    expect(poolListWithdrawalQuery(0)).toBeUndefined();
    expect(poolListWithdrawalQuery(50)).toBe(50);
    expect(poolHref(bts, cny, 20)).not.toMatch(/1\.(2|3|19)\./);
    expect(poolHref(bts, cny, 20, 1, 50)).not.toMatch(/1\.(2|3|19)\./);
  });

  it('labels a pool as the two assets and the taker fee', () => {
    expect(poolTitle(bts, cny, 20)).toBe('BTS / CNY · 0.2%');
    expect(poolTitle(cny, bts, 20)).toBe('BTS / CNY · 0.2%');
    expect(textHidesInternalIds(poolTitle(bts, cny, 20))).toBe(true);
    expect(feeQuery(20)).toBe('0.2');
    expect(parseFeeQuery('0.2')).toBe(20);
    expect(parseFeeQuery('0.2%')).toBe(20);
  });

  it('shows share quantity, percent and redeemable assets', () => {
    expect(sharePercent(25n, 100n)).toBe('25%');
    const redeem = redeemableAmounts(pool, 50n, 100n);
    expect(redeem.a).toBeGreaterThan(0n);
    expect(redeem.b).toBeGreaterThan(0n);
    const line = `${poolTitle(bts, cny, 20)} 50 · ${sharePercent(50n, 100n)}`;
    expect(textHidesInternalIds(line)).toBe(true);
    expect(line).not.toMatch(/LPTOKEN|CUBLP|share_asset/i);
  });

  it('labels a non-zero withdrawal fee and leaves a zero fee unlabeled', () => {
    expect(poolWithdrawalFeeTag(0, 'zh')).toBeNull();
    expect(poolWithdrawalFeeTag(50, 'zh')).toBe('撤资费 0.5%');
    expect(poolWithdrawalFeeTag(250, 'en')).toBe('Withdrawal fee 2.5%');
  });

  it('sorts verified pools first, then by size, and filters by withdrawal fee', () => {
    const view = (id: string, verified: boolean, balance: string, withdrawal: number, share = '1.3.9000'): PoolView => ({
      pool: { ...pool, id, share_asset: share, balance_a: balance, balance_b: '1', withdrawal_fee_percent: withdrawal },
      assetA: bts,
      assetB: cny,
      sharePrecision: 5,
      shareSupply: 100n,
      maxSupply: 1000n,
      verify: { verified, factoryShare: verified, risks: [], assetRisks: [] },
    });
    const unverifiedBig = view('1.19.1', false, '90000000', 0);
    const verifiedSmall = view('1.19.2', true, '1000', 0, '1.3.9002');
    const verifiedWd = view('1.19.3', true, '80000000', 50, '1.3.9003');
    const ordered = sortPoolsForRoute([unverifiedBig, verifiedWd, verifiedSmall]);
    expect(ordered.map((row) => row.pool.id)).toEqual(['1.19.3', '1.19.2', '1.19.1']);
    const wdMatches = [unverifiedBig, verifiedSmall, verifiedWd].filter((row) => poolMatchesRoute(row, 'BTS', 'CNY', 20, 50));
    expect(wdMatches.map((row) => row.pool.id)).toEqual(['1.19.3']);
    expect(poolRefMatches(verifiedSmall, '1.19.2')).toBe(true);
    expect(poolRefMatches(verifiedSmall, '1.3.9002')).toBe(true);
    expect(poolRefMatches(verifiedSmall, '1.19.9')).toBe(false);
  });

  it('quotes the deducted withdrawal fee and the amount actually received', () => {
    const feePool: PoolObject = { ...pool, withdrawal_fee_percent: 50 };
    const q = quoteWithdraw(feePool, 50n, 100n);
    expect(q.feeA).toBeGreaterThan(0n);
    expect(q.receiveA + q.feeA).toBe(5_000_000n);
    const full = quoteWithdraw(feePool, 100n, 100n);
    expect(full.feeA).toBe(0n);
    expect(full.receiveA).toBe(10_000_000n);
  });
});

describe('trade pool create client', () => {
  it('parses fee tiers, prices and the live create-fee estimate from config', () => {
    const cfg = parseLpConfig({
      fee_tiers: [{ id: 't20', taker_fee_percent: 20 }, '0.5'],
      prices: { BTS: 0.01, CNY: 0.14 },
      create_fee_bts: '1503.7',
    });
    expect(cfg.feeTiers.map((t) => t.label)).toEqual(['0.2%', '0.5%']);
    expect(cfg.prices.BTS).toBe(0.01);
    expect(cfg.createFeeBts).toBe('1503.7');
    expect(formatLpFeeBts(cfg.createFeeBts!)).toBe('1,503.7');
    expect(cfg.withdrawalFeeMax).toBe(10_000);
    expect(cfg.withdrawalFeeSupported).toBe(true);
  });

  it('does not invent a create fee when config omits one', () => {
    const cfg = parseLpConfig({
      fee_tiers: [{ id: 't20', taker_fee_percent: 20 }],
      prices: { BTS: 0.01 },
    });
    expect(cfg.createFeeBts).toBeNull();
  });

  it('shows the service error for a 4xx config response and unavailable for 503', async () => {
    await expect(fetchLpConfig(async () => ({ ok: false, status: 404, json: async () => ({ error: '接口不存在' }) }))).rejects.toThrow('接口不存在');
    await expect(fetchLpConfig(async () => ({ ok: false, status: 503, json: async () => ({ error: '维护中' }) }))).rejects.toThrow('建池服务暂不可用');
  });

  it('posts prepare and submit bodies and keeps the unsigned transaction', async () => {
    const seen: { url: string; body?: string }[] = [];
    const fetchImpl = async (url: string, init?: { body?: string }) => {
      seen.push({ url, body: init?.body });
      if (url.endsWith('/api/lp/prepare')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            transaction: { ref_block_num: 1, ref_block_prefix: 2, expiration: '2026-12-30T00:00:00', operations: [['transfer', { fee: { amount: 1, asset_id: '1.3.0' } }]], extensions: [], signatures: [] },
            details: {
              fee: '1503.7',
              items: [
                { label: '创建份额资产', amount_bts: '12.5' },
                { label: '创建流动池', amount_bts: '1491.2' },
              ],
              pair: 'BTS / CNY',
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ txid: 'ab'.repeat(20) }) };
    };
    const prepared = await prepareLpCreate({
      account: 'alice', asset_a: 'BTS', asset_b: 'CNY', amount_a: '100000', amount_b: '2000', fee_tier: 't20', withdrawal_fee: 0,
    }, fetchImpl);
    expect(prepared.transaction.operations).toHaveLength(1);
    expect(prepared.feeBts).toBe('1503.7');
    expect(prepared.feeItems).toEqual([
      { label: '创建份额资产', amountBts: '12.5' },
      { label: '创建流动池', amountBts: '1491.2' },
    ]);
    expect(prepared.detailRows.some((row) => row.label === 'pair')).toBe(false);
    expect(prepared.detailRows.some((row) => /LPTOKEN\.\d|1\.(2|3|19)\./.test(row.label + row.value))).toBe(false);
    expect(JSON.parse(seen[0]!.body!)).toEqual({
      account: 'alice', asset_a: 'BTS', asset_b: 'CNY', amount_a: '100000', amount_b: '2000', fee_tier: 't20', withdrawal_fee: 0,
    });
    expect(seen[0]!.url).toBe(`${LP_API_ORIGIN}/api/lp/prepare`);
    const submitted = await submitLpCreate({ transaction: prepared.transaction, signatures: ['cd'.repeat(65)] }, fetchImpl);
    expect(submitted.txid).toBe('ab'.repeat(20));
    expect(submitted.pool).toBeNull();
    expect(JSON.parse(seen[1]!.body!)).toMatchObject({ signatures: ['cd'.repeat(65)] });
    expect(parseLpPrepare({ transaction: prepared.transaction, details: {} }).feeBts).toBeNull();
    expect(parseLpSubmit({ transaction_id: 'ef'.repeat(20) })).toBe('ef'.repeat(20));
  });

  it('asks the wallet to sign with active authority and not broadcast', async () => {
    const calls: unknown[] = [];
    const provider = {
      request: async (args: unknown) => {
        calls.push(args);
        return { txid: '11'.repeat(32), broadcasted: false, signed_transaction: { signatures: ['aa'] } };
      },
    };
    const tx = { operations: [] };
    await signActiveTransaction(provider as never, tx, ['1.2.9']);
    expect(calls[0]).toEqual({ method: 'bts_signActiveTransaction', params: { transaction: tx, signers: ['1.2.9'] } });
  });

  it('accepts a 10-operation factory create transaction and describes the lock transfer', () => {
    const fee = { amount: '1', asset_id: '1.3.0' };
    const operations = [
      ['transfer', { fee, from: '1.2.9', to: '1.2.8', amount: { amount: '1000', asset_id: '1.3.0' }, extensions: [] }],
      ['asset_create', { fee, issuer: '1.2.8', symbol: 'POOLSHARE', precision: 5, common_options: { max_supply: '1000000', market_fee_percent: 0, max_market_fee: '0', issuer_permissions: 0, flags: 0, core_exchange_rate: { base: { amount: '1', asset_id: '1.3.0' }, quote: { amount: '1', asset_id: '1.3.0' } }, whitelist_authorities: [], blacklist_authorities: [], whitelist_markets: [], blacklist_markets: [], description: '' }, is_prediction_market: false, extensions: [] }],
      ['asset_claim_pool', { fee, issuer: '1.2.8', asset_id: '1.3.9001', amount_to_claim: { amount: '1', asset_id: '1.3.0' }, extensions: [] }],
      ['liquidity_pool_create', { fee, account: '1.2.8', asset_a: '1.3.0', asset_b: '1.3.113', share_asset: '1.3.9001', taker_fee_percent: 20, withdrawal_fee_percent: 0, extensions: [] }],
      ['liquidity_pool_deposit', { fee, account: '1.2.8', pool: '1.19.88', amount_a: { amount: '100000', asset_id: '1.3.0' }, amount_b: { amount: '2000', asset_id: '1.3.113' }, extensions: [] }],
      ['transfer', { fee, from: '1.2.9', to: '1.2.8', amount: { amount: '100000', asset_id: '1.3.0' }, extensions: [] }],
      ['transfer', { fee, from: '1.2.9', to: '1.2.8', amount: { amount: '2000', asset_id: '1.3.113' }, extensions: [] }],
      ['transfer', { fee, from: '1.2.8', to: '1.2.9', amount: { amount: '10000000', asset_id: '1.3.9001' }, extensions: [] }],
      ['transfer', { fee, from: '1.2.8', to: '1.2.3', amount: { amount: '1000', asset_id: '1.3.9001' }, extensions: [] }],
      ['asset_update_issuer', { fee, issuer: '1.2.8', asset_to_update: '1.3.9001', new_issuer: '1.2.3', extensions: [] }],
    ];
    const parsed = parseIncomingTransaction({
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00', operations, extensions: [], signatures: [],
    });
    expect(parsed.tx.operations).toHaveLength(10);
    expect(parsed.tx.operations[8]![0]).toBe(0);
    const desc = describeTransaction(parsed.tx, {
      accounts: { '1.2.8': 'factory', '1.2.9': 'alice' },
      assets: { '1.3.0': { symbol: 'BTS', precision: 5 }, '1.3.113': { symbol: 'CNY', precision: 4 }, '1.3.9001': { symbol: 'POOLSHARE', precision: 5 } },
      myAccounts: ['1.2.9'],
    });
    expect(desc.opCount).toBe(10);
    expect(desc.ops[8]!.summary).toContain('空账户（销毁）');
  });
});

describe('trade pool UI and wallet method', () => {
  it('defaults the withdrawal fee to 0 and keeps create unavailable copy', () => {
    expect(DEFAULT_WITHDRAWAL_FEE_TEXT).toBe('0');
    const createPage = read('apps/trade/src/pages/PoolCreate.tsx');
    expect(createPage).toContain('建池费约 ${estimate} BTS，按链上实际手续费收取');
    expect(createPage).toContain('建池费');
    expect(createPage).toContain('需准备 BTS 合计');
    expect(createPage).toContain("t('LPTOKEN', 'LPTOKEN')");
    expect(createPage).not.toContain('details.summary');
    expect(createPage).not.toContain('合计支付');
    expect(createPage).toContain('正在生成交易');
    expect(createPage).toContain('formatLpFeeBts');
    expect(createPage).toContain('account: w.account.name');
    expect(createPage).toContain('pool-create-withdrawal-switch');
    expect(createPage).toContain('pool-create-withdrawal-input');
    expect(createPage).toContain('withdrawal_fee: withdrawalFee < 0 ? 0 : withdrawalFee');
    expect(createPage).toContain('建池后永远不能修改');
    expect(createPage).toContain('pool-create-withdrawal-high');
    expect(createPage).toContain('useState(false)');
    expect(createPage).toContain('高级设置');
    expect(createPage).toContain('pool-create-advanced');
    expect(createPage).toContain('advancedOpen');
    expect(createPage).toContain('正在加载…');
    expect(createPage).toContain('pool-create-fee-loading');
    expect(createPage).toContain('initialLpConfig');
    expect(createPage).not.toContain('正在读取建池档位');
    expect(createPage).not.toContain('if (!cfg) return');
    expect(read('apps/trade/src/pages/Pools.tsx')).toContain('pool-list-skeleton');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('pool-detail-skeleton');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('poolDetailPhase');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('pool-detail-retry');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('找不到这个流动池。');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).not.toContain('if (!m.ready && !view && !created)');
    expect(read('apps/trade/src/pages/Pools.tsx')).toContain('poolPositionsPhase');
    expect(read('apps/trade/src/pages/Pools.tsx')).toContain('pool-positions-retry');
    expect(read('apps/trade/src/lib/pool-chain.ts')).toContain('peekHydratedPools');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('本池撤资费');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('实际到手');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).not.toContain('撤资费不为 0');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).not.toContain('deposit-withdrawal');
    expect(read('apps/trade/src/pages/Pools.tsx')).toContain('poolWithdrawalFeeTag');
    expect(createPage).toContain('signed.broadcasted');
    expect(createPage).toContain('lpUnavailableMessage');
    expect(createPage).not.toMatch(/1,?500/);
    expect(createPage).not.toMatch(/1,?000 BTS/);
    expect(createPage).not.toContain('LP_CREATE_FEE_BTS');
    expect(read('apps/trade/src/lib/lp-api.ts')).toContain('建池服务暂不可用');
    expect(read('apps/trade/src/lib/lp-api.ts')).not.toContain('LP_CREATE_FEE_BTS');
    expect(read('apps/trade/index.html')).toContain('https://p2p.bitface.date');
    expect(createPage).toContain('pool-create-unavailable');
    expect(createPage).toContain('lpUnavailableMessage');
    expect(createPage).toContain('data-testid="pool-create"');
    expect(createPage).toContain('boxTestid="pool-create-box-a"');
    expect(createPage).toContain('data-testid="pool-create-tier"');
  });

  it('renders the create form before config returns and keeps the withdrawal fee off by default', () => {
    const createPage = read('apps/trade/src/pages/PoolCreate.tsx');
    expect(createPage).toContain('useState<LpConfig>(boot)');
    expect(createPage).toContain('const [cfgReady, setCfgReady] = useState(false)');
    expect(createPage).toContain('const [advancedOpen, setAdvancedOpen] = useState(false)');
    expect(createPage).toContain('const [withdrawalOn, setWithdrawalOn] = useState(false)');
    expect(createPage).toContain('boxTestid="pool-create-box-a"');
    expect(createPage).toContain('data-testid="pool-create-tier"');
    expect(createPage).toContain("t('正在加载…', 'Loading…')");
    expect(createPage.indexOf('boxTestid="pool-create-box-a"')).toBeLessThan(createPage.indexOf('pool-create-advanced'));
    expect(read('apps/trade/src/lib/lp-api.ts')).toContain("label: '0.1%'");
    expect(read('apps/trade/src/lib/lp-api.ts')).toContain('FALLBACK_FEE_TIERS');
  });

  it('defaults the create-pool fee tier to 1% and does not preselect from the create link', () => {
    const createPage = read('apps/trade/src/pages/PoolCreate.tsx');
    const lpApi = read('apps/trade/src/lib/lp-api.ts');
    const poolsPage = read('apps/trade/src/pages/Pools.tsx');
    expect(lpApi).toContain('DEFAULT_CREATE_FEE_TIER_PERCENT = 100');
    expect(createPage).toContain('defaultCreateFeeTierId(boot.feeTiers)');
    expect(createPage).toContain('resolveCreateFeeTierId(c.feeTiers, cur)');
    expect(createPage).not.toContain('feeTiers[0]');
    expect(createPage).toContain('cfg.feeTiers.map((x) => (');
    expect(createPage).not.toContain('URLSearchParams');
    expect(createPage).not.toContain('parseFeeQuery');
    expect(poolsPage).toContain('href="#/pools/create"');
    expect(poolsPage).not.toContain('#/pools/create?');
    expect(read('apps/trade/src/lib/router.ts')).toContain("if (r.tab === 'create') return '#/pools/create'");
  });

  it('does not render share symbols or object ids in pool pages', () => {
    for (const file of ['apps/trade/src/pages/Pools.tsx', 'apps/trade/src/pages/PoolDetail.tsx', 'apps/trade/src/pages/PoolCreate.tsx']) {
      const src = read(file);
      expect(src).not.toMatch(/LPTOKEN\.\d|CUBLP/);
      expect(src).not.toMatch(/share\.symbol/);
      expect(src).not.toMatch(/1\.19\./);
      expect(src).not.toMatch(/data-testid="pool-title">\{[^}]*id/);
    }
    expect(read('apps/trade/src/components/Header.tsx')).toContain("t('流动池', 'Pools')");
    expect(read('apps/trade/src/pages/Pools.tsx')).toContain('setRows((cur) => (cur.length ? [] : cur))');
    expect(read('apps/trade/src/pages/Pools.tsx')).toContain('显示未核实池子');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('我已知晓该未核实池子的风险');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('该流动池已存在');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('去注资');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('已有未核实的同类池子，建议创建已核实版本');
    expect(read('apps/trade/src/styles.css')).toContain('white-space: nowrap');
    expect(read('apps/trade/src/styles.css')).toContain('.pool-wd-tag');
    expect(read('apps/trade/src/styles.css')).toContain('.pool-withdraw-high');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('永久锁定');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('为防止流动池被撤空，少量份额会永久锁定在空账户');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('rememberCreatedPool(submitted.pool)');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('poolHref(assetA, assetB, selectedTier.takerFeePercent, 1, wd)');
    expect(read('apps/trade/src/pages/PoolDetail.tsx')).toContain('readCreatedPoolRef');
    expect(read('apps/trade/src/lib/lp-api.ts')).toContain("share_lock_transfer");
    expect(read('apps/trade/src/lib/lp-api.ts')).toContain('锁定最小流动性');
    expect(read('apps/trade/src/lib/lp-api.ts')).toContain('amount_too_small');
  });

  it('reuses the Swap amount box and shows wallet balances on create', () => {
    const createPage = read('apps/trade/src/pages/PoolCreate.tsx');
    const swapForm = read('apps/trade/src/components/SwapForm.tsx');
    expect(createPage).toContain('amount-box swap-box');
    expect(createPage).toContain('className="ab-asset"');
    expect(createPage).toContain('className="ab-main"');
    expect(createPage).toContain('className="ab-foot"');
    expect(createPage).toContain('<Icon name="down" size={14} />');
    expect(createPage).toContain('已验证(白名单)');
    expect(createPage).toContain("t('余额', 'Balance')");
    expect(createPage).toContain("t('最大', 'Max')");
    expect(createPage).toContain('formatAmount(balance, asset.precision)');
    expect(createPage).toContain('plainAmount(balance, asset.precision)');
    expect(createPage).toContain('w.account ? w.balanceOf(assetA.id) : null');
    expect(createPage).toContain('w.account ? w.balanceOf(assetB.id) : null');
    expect(createPage).toContain('amount_a: rawA.toString()');
    expect(createPage).toContain('amount_b: rawB.toString()');
    expect(createPage).not.toContain('pool-pair-pick');
    expect(createPage).not.toContain('pool-amount-box');
    expect(swapForm).toContain('amount-box swap-box');
    expect(swapForm).toContain("t('余额', 'Balance')");
    expect(swapForm).toContain("t('最大', 'Max')");
    expect(read('apps/trade/src/styles.css')).not.toContain('.pool-pair-pick');
  });

  it('maps a prepare duplicate error to the same exists message', async () => {
    const { prepareLpCreate } = await import('../apps/trade/src/lib/lp-api');
    await expect(prepareLpCreate({
      account: 'alice', asset_a: 'BTS', asset_b: 'CNY', amount_a: '1', amount_b: '1', fee_tier: 't20',
    }, async () => ({ ok: false, status: 409, json: async () => ({ error: 'pool already exists' }) }))).rejects.toThrow('该流动池已存在');
  });

  it('adds an active-only sign method that never broadcasts', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain("case 'bts_signActiveTransaction'");
    expect(bg).toContain('此请求只允许使用活跃权限签名');
    expect(bg).toContain('activeOnly');
    const signCase = bg.slice(bg.indexOf("case 'bts_signActiveTransaction'"), bg.indexOf("case 'bts_signMessage'"));
    expect(signCase).toContain("broadcast = method === 'bts_signAndBroadcast'");
    expect(read('src/ui/approval.tsx')).toContain('只用活跃权限签名，不会广播');
    expect(read('src/ui/approval.tsx')).toContain('本钱包签名');
    expect(read('src/ui/approval.tsx')).toContain('其他账户签名');
    expect(read('src/content/inpage.ts')).toContain('bts_signActiveTransaction');
    expect(read('docs/zh/api.md')).toContain('bts_signActiveTransaction');
    expect(read('docs/zh/api.md')).toContain('若只有其他账户需要 owner 权限，钱包不拒绝');
    expect(read('docs/zh/errors.md')).toContain('此请求只允许使用活跃权限签名');
    expect(read('src/lib/error-en.ts')).toContain('This request may only be signed with the active authority');
    expect(bg).toContain('activeOnlyOwnerBlocked');
    expect(bg).toContain('allowForeignOwner: activeOnly');
    expect(bg).not.toContain('if (activeOnly && req.owner.length)');
  });
});
