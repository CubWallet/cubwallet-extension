import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyFillAllShortcut, applyRepayShortcut, DEFAULT_RATIO_X1000, defaultFormState, fillAllCollateral,
  formatCallPriceText, formatFeedPriceText, formatInitialRatio, formatRatioMultiplier, isDefaultSmartSymbol,
  orderDefaultSmartcoins, pickInitialSmartAsset, positionDeltas, readInitialCollateralRatio, repayTargetDebt,
  sliderFromTcr, syncAfterCollateralChange, syncAfterDebtChange, syncAfterRatioChange, tabFromRouteMode,
  tcrExtensions, tcrFromSlider,
} from '../apps/manage/src/lib/smartcoin-form';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

const CNY = '1.3.113';
const BTS = '1.3.0';
const FEED = {
  base: { amount: '10000', asset_id: CNY },
  quote: { amount: '100000', asset_id: BTS },
};
// 1 BTS = 0.1 CNY after precision 4 / 5: 1.0000 CNY / 1.00000 BTS wait:
// debt 10000 / 10^4 = 1 CNY; col 100000 / 10^5 = 1 BTS; price = 1 CNY/BTS.

describe('manage smartcoin defaults and routing', () => {
  it('orders USD EUR CNY and ignores missing symbols', () => {
    expect(orderDefaultSmartcoins([
      { id: '1.3.113', symbol: 'CNY' },
      { id: '1.3.121', symbol: 'USD' },
      null,
      { id: '1.3.120', symbol: 'EUR' },
    ]).map((r) => r.symbol)).toEqual(['USD', 'EUR', 'CNY']);
    expect(isDefaultSmartSymbol('cny')).toBe(true);
    expect(isDefaultSmartSymbol('GOLD')).toBe(false);
  });

  it('picks the route asset, then an existing position, then CNY or USD', () => {
    const defaults = [
      { id: 'usd', symbol: 'USD' },
      { id: 'eur', symbol: 'EUR' },
      { id: 'cny', symbol: 'CNY' },
    ];
    expect(pickInitialSmartAsset({ routeAsset: '1.3.999', positionIds: ['cny'], defaults })).toBe('1.3.999');
    expect(pickInitialSmartAsset({ positionIds: ['gold', 'cny'], defaults })).toBe('cny');
    expect(pickInitialSmartAsset({ positionIds: ['gold'], defaults })).toBe('gold');
    expect(pickInitialSmartAsset({ positionIds: [], defaults })).toBe('cny');
    expect(pickInitialSmartAsset({ positionIds: [], defaults: [{ id: 'usd', symbol: 'USD' }] })).toBe('usd');
  });

  it('maps settle and bid route modes and opens bid after global settlement', () => {
    expect(tabFromRouteMode('settle', false)).toBe('settle');
    expect(tabFromRouteMode('bid', false)).toBe('bid');
    expect(tabFromRouteMode('repay', false)).toBe('borrow');
    expect(tabFromRouteMode('', true)).toBe('borrow');
    expect(tabFromRouteMode('bid', true)).toBe('bid');
  });
});

describe('manage smartcoin prices and ratios', () => {
  it('formats the feed as debt per collateral and hides the call price at zero size', () => {
    expect(formatFeedPriceText(FEED, CNY, 4, 5)).toBe('1');
    expect(formatFeedPriceText({
      base: { amount: '100000000', asset_id: '1.3.100' },
      quote: { amount: '100000000000', asset_id: BTS },
    }, '1.3.100', 8, 5)).toBe('0.000001');
    expect(formatCallPriceText(0n, 10000n, 1750, CNY, BTS, 4, 5)).toBe('--');
    expect(formatCallPriceText(100000n, 0n, 1750, CNY, BTS, 4, 5)).toBe('--');
    const call = formatCallPriceText(300000n, 10000n, 1750, CNY, BTS, 4, 5);
    expect(call).not.toBe('--');
    expect(Number(call)).toBeGreaterThan(0);
    expect(formatRatioMultiplier(3000)).toBe('300.0%');
    expect(formatInitialRatio(1750)).toBe('175.0%');
  });

  it('reads ICR from feed extensions and falls back to MCR', () => {
    expect(readInitialCollateralRatio({ current_feed: { extensions: [['initial_collateral_ratio', 1800]] } }, 1750)).toBe(1800);
    expect(readInitialCollateralRatio({ current_feed: { extensions: [[0, 1900]] } }, 1750)).toBe(1900);
    expect(readInitialCollateralRatio({ options: { extensions: { initial_collateral_ratio: 2000 } } }, 1750)).toBe(2000);
    expect(readInitialCollateralRatio({}, 1750)).toBe(1750);
  });
});

describe('manage smartcoin lock linkage', () => {
  const start = { collateral: 300000n, debt: 10000n, ratioX1000: 3000 };

  it('recomputes the ratio when debt is locked and collateral changes', () => {
    const next = syncAfterCollateralChange({ ...start, collateral: 600000n }, 'debt', FEED, CNY);
    expect(next.debt).toBe(10000n);
    expect(next.collateral).toBe(600000n);
    expect(next.ratioX1000).toBe(6000);
  });

  it('recomputes the debt when the ratio is locked and collateral changes', () => {
    const next = syncAfterCollateralChange({ ...start, collateral: 600000n }, 'ratio', FEED, CNY);
    expect(next.ratioX1000).toBe(3000);
    expect(next.collateral).toBe(600000n);
    expect(next.debt).toBe(20000n);
  });

  it('updates linked fields when the debt input or ratio slider changes', () => {
    const lockedRatio = syncAfterDebtChange({ ...start, debt: 20000n }, 'ratio', FEED, CNY);
    expect(lockedRatio.debt).toBe(20000n);
    expect(lockedRatio.collateral).toBe(600000n);
    const lockedDebt = syncAfterDebtChange({ ...start, debt: 20000n }, 'debt', FEED, CNY);
    expect(lockedDebt.collateral).toBe(300000n);
    expect(lockedDebt.ratioX1000).toBe(1500);
    const slid = syncAfterRatioChange({ ...start, ratioX1000: 2000 }, 'ratio', FEED, CNY);
    expect(slid.collateral).toBe(300000n);
    expect(slid.debt).toBe(15000n);
    const slidDebtLock = syncAfterRatioChange({ ...start, ratioX1000: 2000 }, 'debt', FEED, CNY);
    expect(slidDebtLock.debt).toBe(10000n);
    expect(slidDebtLock.collateral).toBe(200000n);
  });
});

describe('manage smartcoin shortcuts, deltas and TCR', () => {
  it('repays with the available balance and zeros the debt when fully covered', () => {
    expect(repayTargetDebt(10000n, 2500n)).toBe(7500n);
    expect(repayTargetDebt(10000n, 10000n)).toBe(0n);
    expect(repayTargetDebt(10000n, 20000n)).toBe(0n);
    const closed = applyRepayShortcut({ collateral: 300000n, debt: 10000n, ratioX1000: 3000 }, 10000n, 'ratio', FEED, CNY);
    expect(closed).toEqual({ collateral: 0n, debt: 0n, ratioX1000: 3000 });
    const partial = applyRepayShortcut({ collateral: 300000n, debt: 10000n, ratioX1000: 3000 }, 4000n, 'ratio', FEED, CNY);
    expect(partial.debt).toBe(6000n);
    expect(partial.collateral).toBe(180000n);
  });

  it('fills collateral with the current position plus available balance and follows the lock', () => {
    expect(fillAllCollateral(100000n, 50000n)).toBe(150000n);
    const lockedRatio = applyFillAllShortcut(
      { collateral: 300000n, debt: 10000n, ratioX1000: 3000 },
      300000n, 300000n, 'ratio', FEED, CNY,
    );
    expect(lockedRatio.collateral).toBe(600000n);
    expect(lockedRatio.debt).toBe(20000n);
    const lockedDebt = applyFillAllShortcut(
      { collateral: 300000n, debt: 10000n, ratioX1000: 3000 },
      300000n, 300000n, 'debt', FEED, CNY,
    );
    expect(lockedDebt.collateral).toBe(600000n);
    expect(lockedDebt.debt).toBe(10000n);
    expect(lockedDebt.ratioX1000).toBe(6000);
  });

  it('builds call_order_update deltas from target minus on-chain amounts', () => {
    expect(positionDeltas(400000n, 8000n, 300000n, 10000n)).toEqual({ deltaCollateral: 100000n, deltaDebt: -2000n });
    expect(positionDeltas(300000n, 10000n, 0n, 0n)).toEqual({ deltaCollateral: 300000n, deltaDebt: 10000n });
    expect(positionDeltas(0n, 0n, 300000n, 10000n)).toEqual({ deltaCollateral: -300000n, deltaDebt: -10000n });
  });

  it('maps the TCR slider, including the unset left edge, onto extensions', () => {
    expect(tcrFromSlider(0, 1750)).toBeNull();
    expect(tcrFromSlider(1000, 1750)).toBe(1750);
    expect(tcrFromSlider(2000, 1750)).toBe(2000);
    expect(sliderFromTcr(null)).toBe(0);
    expect(sliderFromTcr(2000)).toBe(2000);
    expect(tcrExtensions(2000, null)).toEqual({ target_collateral_ratio: 2000 });
    expect(tcrExtensions(null, null)).toEqual([]);
    expect(tcrExtensions(null, 2000)).toEqual({ target_collateral_ratio: 0 });
  });

  it('resets an empty form to ratio 3.00 and an open position to the live amounts', () => {
    expect(defaultFormState({ feed: FEED, debtAssetId: CNY, mcr: 1750 })).toMatchObject({
      collateral: 0n, debt: 0n, ratioX1000: DEFAULT_RATIO_X1000, tcr: null, lock: 'ratio',
    });
    const live = defaultFormState({
      position: { collateral: 300000n, debt: 10000n, target: 2000 },
      feed: FEED, debtAssetId: CNY, mcr: 1750,
    });
    expect(live.collateral).toBe(300000n);
    expect(live.debt).toBe(10000n);
    expect(live.ratioX1000).toBe(3000);
    expect(live.tcr).toBe(2000);
  });
});

describe('manage smartcoin page copy', () => {
  it('keeps the borrow card, default coins, settle and bid tabs, and propose-aware submit', () => {
    const page = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(page).toContain("t('智能币借贷', 'Smartcoin loan')");
    expect(page).toContain("t('强制清算', 'Force settle')");
    expect(page).toContain("t('竞拍抵押物', 'Bid collateral')");
    expect(page).toContain("t('请输入借款金额', 'Enter borrow amount')");
    expect(page).toContain("t('请输入抵押物数量', 'Enter collateral amount')");
    expect(page).toContain("t('自定义...', 'Custom...')");
    expect(page).toContain("t('调整债仓', 'Adjust position')");
    expect(page).toContain('useSubmitText');
    expect(page).toContain("s.route.mode === 'settle'");
    expect(page).toContain("s.route.mode === 'bid'");
    expect(page).toContain('call_order_update');
    expect(page).toContain('target_collateral_ratio');
    expect(page).toContain('lookupDefaultSmartcoins');
    expect(page).toContain("gloss(t, 'smartcoin')");
    expect(page).toContain("gloss(t, 'feed')");
    expect(page).toContain("gloss(t, 'icr')");
    expect(page).toContain("gloss(t, 'mcr')");
    expect(page).toContain("gloss(t, 'forceSettle')");
    expect(page).toContain('HelpTip');
    expect(read('../src/lib/glossary.ts')).toContain('当喂价下降到强平触发价时');
    expect(page).not.toContain("t('请先选择一条债仓，或搜索一种智能币。'");
    const nav = read('../apps/manage/src/lib/nav.ts');
    expect(nav).toContain("zh: '智能币'");
  });
});
