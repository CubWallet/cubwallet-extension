import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatMoney } from '../apps/manage/src/lib/valuation';
import { applyAccountTotalShare, applyTicketShare, formatSharePct } from '../apps/manage/src/lib/holdings';
import {
  classifyCollateralRisk, collateralRiskLabel, formatInitialRatio, formatRatioPercent,
} from '../apps/manage/src/lib/smartcoin-form';
import { formatDisplayPrice, formatQuotedPrice, priceUnitLabel } from '../apps/manage/src/lib/pool-add';
import { formatGroupedNumber, isGlobalReadonlyHint } from '../apps/manage/src/lib/display';
import { activityOpLabel, opTypeLabel, summarizeActivity, toActivityRow } from '../apps/manage/src/lib/activity';
import {
  isLoopbackNodeUrl, isLocalManagePage, nodesForAutoProbe, shouldSkipLocalNodeProbe, LOCAL_NODE_URL,
} from '../src/lib/networks';
import { autoProbeNodes } from '../apps/manage/src/lib/node-pref';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('manage DeFi batch 1 formatting', () => {
  it('shows sub-cent non-zero fiat as < $0.01 / < ¥0.01 and keeps true zero', () => {
    expect(formatMoney(0.009, 'USD')).toBe('<$0.01');
    expect(formatMoney(0.0001, 'CNY')).toBe('<¥0.01');
    expect(formatMoney(0, 'USD')).toBe('$0.00');
    expect(formatMoney(0, 'CNY')).toBe('¥0.00');
    expect(formatMoney(0.01, 'USD')).toBe('$0.01');
    expect(formatMoney(-0.004, 'USD')).toBe('-<$0.01');
  });

  it('uses the account-wide total for donut and holdings shares', () => {
    const aligned = applyTicketShare([
      { id: '1.3.0', symbol: 'DRAHMO', precision: 5, amount: '1', units: 1, fiat: 65, share: 0 },
      { id: '1.3.1', symbol: 'BTS', precision: 5, amount: '1', units: 1, fiat: 17.2, share: 0 },
    ], 0, '0', '锁仓票');
    expect(aligned.rows.find((r) => r.symbol === 'DRAHMO')?.share).toBeCloseTo(65 / 82.2);
    const account = applyAccountTotalShare(aligned.rows, 100);
    expect(account.find((r) => r.symbol === 'DRAHMO')?.share).toBeCloseTo(0.65);
    expect(formatSharePct(0.65)).toBe('65.0%');
    expect(formatSharePct(0)).toBe('—');
    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain('applyAccountTotalShare');
    expect(overview).toContain('overview-share-basis');
    expect(overview).toContain('overview-skeleton');
  });

  it('formats smartcoin ratios as percents and classifies Aave-style risk', () => {
    expect(formatRatioPercent(1002)).toBe('100.2%');
    expect(formatRatioPercent(32000)).toBe('3200.0%');
    expect(formatInitialRatio(1750)).toBe('175.0%');
    expect(classifyCollateralRisk({ crX1000: 3000, mcr: 1750 })).toBe('safe');
    expect(classifyCollateralRisk({ crX1000: 1800, mcr: 1750 })).toBe('warn');
    expect(classifyCollateralRisk({ crX1000: 1700, mcr: 1750 })).toBe('danger');
    expect(classifyCollateralRisk({ crX1000: 3000, mcr: 1750, feedPrice: 0.9, callPrice: 1 })).toBe('danger');
    expect(classifyCollateralRisk({ crX1000: 3000, mcr: 1750, feedPrice: 1.05, callPrice: 1 })).toBe('warn');
    expect(collateralRiskLabel('danger', true)).toBe('强平风险');
    const page = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(page).toContain('formatRatioPercent');
    expect(page).toContain('smartcoin-risk');
    expect(page).toContain('smartcoin-liq-warn');
  });

  it('labels market vs pool price and keeps compact significant digits', () => {
    expect(formatDisplayPrice('0.035783431126')).toBe('0.0357834');
    expect(formatQuotedPrice('0.035783431126', 'BTS', 'CNY')).toEqual({
      text: '1 BTS = 0.0357834 CNY',
      title: '1 BTS = 0.035783431126 CNY',
    });
    expect(priceUnitLabel('BTS', 'CNY')).toBe('CNY / BTS');
    const wizard = read('../apps/manage/src/pages/PoolAddWizard.tsx');
    expect(wizard).toContain('参考市价');
    expect(wizard).toContain('当前池价');
    expect(wizard).toContain('wizard-price-stack');
    expect(wizard).toContain('priceUnitLabel');
  });

  it('groups max supply with thousands separators', () => {
    expect(formatGroupedNumber('100000000000')).toBe('100,000,000,000');
    expect(formatGroupedNumber('1234.56')).toBe('1,234.56');
    expect(formatGroupedNumber('')).toBe('');
    const assets = read('../apps/manage/src/pages/Assets.tsx');
    expect(assets).toContain('formatGroupedNumber(supply)');
    expect(assets).toContain('asset-preview-supply');
  });
});

describe('manage activity labels and readonly chrome', () => {
  it('rewrites virtual operation labels into plain financial language', () => {
    expect(activityOpLabel('fill_order', true, '订单成交(虚拟操作)')).toBe('限价单成交');
    expect(activityOpLabel('credit_deal_expired', true, '借贷到期(虚拟操作)')).toBe('借贷到期');
    expect(opTypeLabel([4, {}], true)).toBe('限价单成交');
    expect(opTypeLabel([4, {}], false)).toBe('Limit order filled');
    const lookups = {
      accounts: { '1.2.9': { id: '1.2.9', name: 'alice' } },
      assets: { '1.3.0': { id: '1.3.0', symbol: 'BTS', precision: 5 } },
    };
    expect(summarizeActivity([67, {
      borrower: '1.2.9', fund_id: '1.21.0', borrow_amount: { amount: '100000', asset_id: '1.3.0' },
    }], lookups, true)).toContain('借入 1 BTS');
    expect(summarizeActivity([68, {
      account: '1.2.9', fund_id: '1.21.0',
      repay_amount: { amount: '100000', asset_id: '1.3.0' },
      fund_fee: { amount: '100', asset_id: '1.3.0' },
    }], lookups, true)).toContain('归还 1 BTS');
    const row = toActivityRow({
      id: '1.11.1', block_num: 1, trx_in_block: 0, op_in_trx: 0,
      op: [4, { account_id: '1.2.9', pays: { amount: '1', asset_id: '1.3.0' }, receives: { amount: '1', asset_id: '1.3.0' } }],
    }, lookups);
    expect(row.typeLabelZh).toBe('限价单成交');
    expect(row.typeLabelZh).not.toContain('虚拟操作');
  });

  it('keeps a single readonly banner and a detecting wallet button', () => {
    const app = read('../apps/manage/src/App.tsx');
    expect(app).toContain('检测钱包…');
    expect(app).toContain('readonly-banner');
    expect(app).not.toContain('未检测到小熊钱包');
    const propose = read('../apps/manage/src/components/propose.tsx');
    expect(propose).toContain("walletStatus === 'none'");
    expect(isGlobalReadonlyHint('未检测到小熊钱包，当前只能只读查看。')).toBe(true);
    expect(isGlobalReadonlyHint('余额不足')).toBe(false);
  });
});

describe('public site local node probe', () => {
  it('skips automatic loopback probes on public pages and keeps local development', () => {
    expect(LOCAL_NODE_URL).toBe('ws://127.0.0.1:8090');
    expect(isLoopbackNodeUrl('ws://127.0.0.1:8090')).toBe(true);
    expect(isLoopbackNodeUrl('wss://api.bitshares.dev')).toBe(false);
    expect(isLocalManagePage({ hostname: 'localhost', protocol: 'http:' })).toBe(true);
    expect(isLocalManagePage({ hostname: '127.0.0.1', protocol: 'http:' })).toBe(true);
    expect(isLocalManagePage({ hostname: 'cubwallet.github.io', protocol: 'https:' })).toBe(false);
    expect(isLocalManagePage({ protocol: 'chrome-extension:' })).toBe(true);
    expect(shouldSkipLocalNodeProbe({ hostname: 'cubwallet.github.io', protocol: 'https:' })).toBe(true);
    expect(nodesForAutoProbe(['wss://api.bitshares.dev', 'ws://127.0.0.1:8090'], { hostname: 'cubwallet.github.io', protocol: 'https:' }))
      .toEqual(['wss://api.bitshares.dev']);
    expect(nodesForAutoProbe(['wss://api.bitshares.dev', 'ws://127.0.0.1:8090'], { hostname: 'localhost', protocol: 'http:' }))
      .toContain('ws://127.0.0.1:8090');
    expect(autoProbeNodes('mainnet', { hostname: 'cubwallet.github.io', protocol: 'https:' })).not.toContain('ws://127.0.0.1:8090');
    expect(autoProbeNodes('mainnet', { hostname: '127.0.0.1', protocol: 'http:' })).toContain('ws://127.0.0.1:8090');
    const chain = read('../apps/manage/src/lib/chain.ts');
    expect(chain).toContain('autoProbeNodes');
  });
});
