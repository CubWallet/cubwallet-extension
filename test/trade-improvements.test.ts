// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LangProvider } from '../apps/trade/src/lib/i18n';
import { INSTALL_GUIDE, INSTALL_RELEASES_URL, InstallGuideDialog } from '../apps/trade/src/components/InstallGuide';
import { POOL_POLL_MS } from '../apps/trade/src/components/TradePanel';
import {
  MARKET_REFRESH_MS, marketRefreshDue, marketRefreshOnVisible, marketRefreshShouldRun,
} from '../apps/trade/src/lib/market-refresh';
import {
  CORE_ASSET, estimateOpFee, feeBalanceIssue, maxSellAfterFee, OP_LIMIT_ORDER_CREATE, OP_LIQUIDITY_POOL_EXCHANGE, opFeeParams,
} from '../apps/trade/src/lib/fees';
import { formatTradeError } from '../apps/trade/src/lib/errors';
import {
  findBestTradeRoute, quoteBtsRoute, slippageSplit, tradeSwapPoolIds, twoHopSellWithinHop1Min,
} from '../apps/trade/src/lib/swap-route';
import { minToReceive, quoteExchange, type PoolObject, type SwapAsset } from '../src/lib/swap';
import { swapOp } from '../apps/trade/src/lib/wallet';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const zh = (a: string, _b: string) => a;
const en = (_a: string, b: string) => b;

const BTS = '1.3.0';
const USD = '1.3.121';
const GOLD = '1.3.200';

function asset(id: string, symbol: string, options: Partial<SwapAsset['options']> = {}): SwapAsset {
  return { id, symbol, precision: 5, options: { flags: 0, market_fee_percent: 0, max_market_fee: 0, ...options } };
}
const ASSETS: Record<string, SwapAsset> = {
  [BTS]: asset(BTS, 'BTS'),
  [USD]: asset(USD, 'USD'),
  [GOLD]: asset(GOLD, 'GOLD'),
};

function pool(id: string, a: string, b: string, ba: bigint, bb: bigint, taker = 0): PoolObject {
  const [asset_a, asset_b, balance_a, balance_b] = Number(a.split('.')[2]) < Number(b.split('.')[2])
    ? [a, b, ba, bb] : [b, a, bb, ba];
  return {
    id, asset_a, asset_b, balance_a: balance_a.toString(), balance_b: balance_b.toString(),
    share_asset: '1.3.100000', taker_fee_percent: taker, withdrawal_fee_percent: 0,
    virtual_value: (balance_a * balance_b).toString(),
  };
}

describe('install guide copy', () => {
  it('documents desktop Chrome and Firefox steps in both languages', () => {
    expect(INSTALL_GUIDE.desktopOnly[0]).toMatch(/桌面版 Chrome 和 Firefox/);
    expect(INSTALL_GUIDE.desktopOnly[1]).toMatch(/desktop Chrome and Firefox/);
    expect(INSTALL_GUIDE.chromeSteps.map((s) => s[0]).join(' ')).toMatch(/cubwallet-chrome-\*\.zip/);
    expect(INSTALL_GUIDE.chromeSteps.map((s) => s[0]).join(' ')).toMatch(/chrome:\/\/extensions/);
    expect(INSTALL_GUIDE.chromeSteps.map((s) => s[0]).join(' ')).toMatch(/加载已解压的扩展程序/);
    expect(INSTALL_GUIDE.firefoxSteps.map((s) => s[0]).join(' ')).toMatch(/cubwallet-firefox-\*\.zip/);
    expect(INSTALL_GUIDE.firefoxSteps.map((s) => s[0]).join(' ')).toMatch(/about:debugging#\/runtime\/this-firefox/);
    expect(INSTALL_GUIDE.firefoxSteps.map((s) => s[0]).join(' ')).toMatch(/临时载入附加组件/);
    expect(INSTALL_RELEASES_URL).toBe('https://github.com/CubWallet/cubwallet-extension/releases/latest');
  });
});

describe('install guide dialog', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterEach(() => {
    act(() => { root?.unmount(); });
    host?.remove();
    root = null;
    host = null;
    document.body.innerHTML = '';
    localStorage.removeItem('bts-trade-lang');
  });
  function mount(onClose = () => {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root!.render(createElement(LangProvider, null, createElement(InstallGuideDialog, { onClose }))); });
    return host;
  }
  it('renders Chinese steps, releases link, and closes on Escape or the veil', () => {
    let closed = 0;
    mount(() => { closed += 1; });
    const dlg = document.querySelector('[data-testid="install-guide"]')!;
    expect(dlg.textContent).toContain('安装小熊钱包');
    expect(dlg.textContent).toContain('目前仅支持桌面版 Chrome 和 Firefox');
    expect(dlg.textContent).toContain('cubwallet-chrome-*.zip');
    expect(dlg.textContent).toContain('chrome://extensions');
    expect(dlg.textContent).toContain('加载已解压的扩展程序');
    expect(dlg.textContent).toContain('cubwallet-firefox-*.zip');
    expect(dlg.textContent).toContain('about:debugging#/runtime/this-firefox');
    expect(dlg.textContent).toContain('临时载入附加组件');
    const link = document.querySelector('[data-testid="install-open-releases"]') as HTMLAnchorElement;
    expect(link.href).toContain('/releases/latest');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(closed).toBe(1);
    act(() => { dlg.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(closed).toBe(2);
  });
  it('renders English copy when the trade language is English', () => {
    localStorage.setItem('bts-trade-lang', 'en');
    mount();
    const dlg = document.querySelector('[data-testid="install-guide"]')!;
    expect(dlg.textContent).toContain('Install CubWallet');
    expect(dlg.textContent).toContain('Currently only desktop Chrome and Firefox are supported.');
    expect(dlg.textContent).toContain('Load unpacked');
    expect(dlg.textContent).toContain('Load Temporary Add-on');
  });
  it('opens from the install button instead of jumping straight to GitHub', () => {
    const header = read('apps/trade/src/components/Header.tsx');
    expect(header).toContain('InstallGuideDialog');
    expect(header).toContain('data-testid="install-wallet"');
    expect(header).not.toContain('href={WALLET_URL}');
    expect(read('apps/trade/src/components/InstallGuide.tsx')).toContain('createPortal');
  });
  it('labels the disconnected wallet buttons as connect, including when the extension is missing', () => {
    const header = read('apps/trade/src/components/Header.tsx');
    expect(header).toContain("t('连接钱包', 'Connect wallet')");
    expect(header).toContain("t('连接', 'Connect')");
    expect(header).not.toContain("t('安装小熊钱包', 'Install CubWallet')");
    expect(header).not.toContain("t('安装', 'Install')");
    expect(header).toContain('setInstallOpen(true)');
    expect(read('apps/trade/src/components/InstallGuide.tsx')).toContain("['安装小熊钱包', 'Install CubWallet']");
  });
});

describe('pool poll interval and background market refresh', () => {
  it('polls swap pools every 3 seconds', () => {
    expect(POOL_POLL_MS).toBe(3000);
    const panel = read('apps/trade/src/components/TradePanel.tsx');
    expect(panel).toContain('POOL_POLL_MS');
    expect(panel).not.toMatch(/usePoll\([\s\S]*1000/);
  });
  it('pauses the 60s market snapshot while hidden and catches up when visible', () => {
    expect(MARKET_REFRESH_MS).toBe(60_000);
    expect(marketRefreshShouldRun(false, false)).toBe(true);
    expect(marketRefreshShouldRun(true, false)).toBe(false);
    expect(marketRefreshShouldRun(false, true)).toBe(false);
    expect(marketRefreshDue(0, 1_000)).toBe(true);
    expect(marketRefreshDue(1_000, 1_000 + 59_000)).toBe(false);
    expect(marketRefreshDue(1_000, 1_000 + 60_000)).toBe(true);
    expect(marketRefreshOnVisible(true, Date.now(), Date.now())).toBe(true);
    expect(marketRefreshOnVisible(false, 1_000, 1_000 + 10_000)).toBe(false);
    expect(marketRefreshOnVisible(false, 1_000, 1_000 + 60_000)).toBe(true);
    const data = read('apps/trade/src/lib/data.tsx');
    expect(data).toContain('MARKET_REFRESH_MS');
    expect(data).toContain('document.hidden');
    expect(data).toContain("document.addEventListener('visibilitychange', onVis)");
    expect(data).toContain("document.removeEventListener('visibilitychange', onVis)");
    expect(data).toContain('clearInterval(t)');
    expect(data).not.toContain('setInterval(() => void load(), 60_000)');
  });
});

describe('network fee estimate and BTS balance checks', () => {
  const gp = {
    parameters: {
      current_fees: {
        scale: 10000,
        parameters: [
          [0, { fee: 200000, price_per_kbyte: 100000 }],
          [1, { fee: 150000 }],
          [63, { fee: 80000 }],
        ],
      },
    },
  };
  it('reads scaled fees for limit orders and pool exchanges, including two hops', () => {
    expect(opFeeParams(gp, OP_LIMIT_ORDER_CREATE)?.fee).toBe(150000n);
    expect(opFeeParams(gp, OP_LIQUIDITY_POOL_EXCHANGE)?.fee).toBe(80000n);
    expect(estimateOpFee(opFeeParams(gp, OP_LIQUIDITY_POOL_EXCHANGE), 1)).toBe(80000n);
    expect(estimateOpFee(opFeeParams(gp, OP_LIQUIDITY_POOL_EXCHANGE), 2)).toBe(160000n);
    const scaled = { parameters: { current_fees: { scale: 20000, parameters: [[63, { fee: 80000 }]] } } };
    expect(opFeeParams(scaled, 63)?.fee).toBe(160000n);
  });
  it('requires sell amount plus fee when selling BTS, otherwise fee from the BTS balance', () => {
    expect(feeBalanceIssue({
      sellAssetId: CORE_ASSET, sellAmount: 1000n, sellBalance: 1100n, btsBalance: 1100n, fee: 200n,
    })).toBe('fee');
    expect(feeBalanceIssue({
      sellAssetId: CORE_ASSET, sellAmount: 1000n, sellBalance: 1200n, btsBalance: 1200n, fee: 200n,
    })).toBeNull();
    expect(feeBalanceIssue({
      sellAssetId: USD, sellAmount: 500n, sellBalance: 500n, btsBalance: 100n, fee: 200n,
    })).toBe('fee');
    expect(feeBalanceIssue({
      sellAssetId: USD, sellAmount: 600n, sellBalance: 500n, btsBalance: 10_000n, fee: 200n,
    })).toBe('sell');
    expect(feeBalanceIssue({
      sellAssetId: USD, sellAmount: 500n, sellBalance: 500n, btsBalance: 200n, fee: 200n,
    })).toBeNull();
    expect(maxSellAfterFee(CORE_ASSET, 1000n, 200n)).toBe(800n);
    expect(maxSellAfterFee(USD, 1000n, 200n)).toBe(1000n);
  });
  it('shows the estimated fee on the swap and limit panels', () => {
    const panel = read('apps/trade/src/components/TradePanel.tsx');
    expect(panel).toContain("t('预估网络手续费', 'Est. network fee')");
    expect(panel).toContain('data-testid="swap-fee"');
    expect(panel).toContain('data-testid="limit-fee"');
    expect(panel).toContain('feeBalanceIssue');
    expect(panel).not.toContain('市价单');
  });
});

describe('BTS two-hop swap routes', () => {
  const usdBts = pool('1.19.10', USD, BTS, 10_000_000_000n, 10_000_000_000n);
  const goldBts = pool('1.19.11', GOLD, BTS, 10_000_000_000n, 10_000_000_000n);
  const thinDirect = pool('1.19.12', USD, GOLD, 1_000_000n, 1_000n);
  const deepDirect = pool('1.19.13', USD, GOLD, 10_000_000_000n, 10_000_000_000n);

  it('collects direct pools and BTS hop pools when neither asset is BTS', () => {
    const ids = tradeSwapPoolIds([usdBts, goldBts, thinDirect], USD, GOLD);
    expect(ids.sort()).toEqual(['1.19.10', '1.19.11', '1.19.12']);
    expect(tradeSwapPoolIds([usdBts, goldBts], USD, BTS)).toEqual(['1.19.10']);
  });

  it('uses a BTS route when no direct pool exists', () => {
    const found = findBestTradeRoute([usdBts, goldBts], USD, GOLD, 1_000_000n, 50, ASSETS);
    expect(found.route?.kind).toBe('bts');
    expect(found.route?.hops).toHaveLength(2);
    expect(found.route?.hops[0]!.receiveAsset).toBe(BTS);
    expect(found.route?.hops[1]!.sellAsset).toBe(BTS);
    expect(twoHopSellWithinHop1Min(found.route!)).toBe(true);
    expect(found.route!.hops[1]!.amountToSell).toBe(found.route!.hops[0]!.minReceive);
    expect(found.route!.hops[1]!.amountToSell).toBeLessThanOrEqual(found.route!.hops[0]!.expected);
  });

  it('picks the path with the larger expected output when both exist', () => {
    const viaBts = findBestTradeRoute([usdBts, goldBts, thinDirect], USD, GOLD, 100_000_000n, 50, ASSETS);
    expect(viaBts.route?.kind).toBe('bts');
    const viaDirect = findBestTradeRoute([usdBts, goldBts, deepDirect], USD, GOLD, 1_000_000n, 50, ASSETS);
    expect(viaDirect.route?.kind).toBe('direct');
    expect(viaDirect.route?.expectedOut).toBeGreaterThan(0n);
  });

  it('skips market-restricted pools and hop pairs', () => {
    const gated = {
      ...ASSETS,
      [USD]: asset(USD, 'USD', { whitelist_markets: [GOLD] }),
    };
    const onlyHop = findBestTradeRoute([usdBts, goldBts], USD, GOLD, 1_000_000n, 50, gated);
    expect(onlyHop.route).toBeNull();
    expect(onlyHop.error).toMatch(/白名单/);
    const directOk = findBestTradeRoute([usdBts, goldBts, deepDirect], USD, GOLD, 1_000_000n, 50, gated);
    expect(directOk.route?.kind).toBe('direct');
  });

  it('builds two ops whose second sell amount cannot exceed hop-1 min_to_receive', () => {
    const route = quoteBtsRoute(usdBts, goldBts, USD, GOLD, 5_000_000n, 50, ASSETS);
    const { hop1Bps } = slippageSplit(50);
    const q1 = quoteExchange(usdBts, USD, 5_000_000n, ASSETS);
    const midMin = minToReceive(q1.receive, hop1Bps);
    expect(route.hops[0]!.minReceive).toBe(midMin);
    expect(route.hops[1]!.amountToSell).toBe(midMin);
    expect(route.hops[1]!.amountToSell <= route.hops[0]!.minReceive).toBe(true);
    const ops = route.hops.map((h) => swapOp('1.2.9', h.pool.id, { amount: h.amountToSell, asset_id: h.sellAsset }, { amount: h.minReceive, asset_id: h.receiveAsset }));
    expect(ops).toHaveLength(2);
    expect(ops[0]![0]).toBe('liquidity_pool_exchange');
    expect(ops[1]![0]).toBe('liquidity_pool_exchange');
    expect(BigInt(String((ops[1]![1] as { amount_to_sell: { amount: string } }).amount_to_sell.amount)))
      .toBeLessThanOrEqual(BigInt(String((ops[0]![1] as { min_to_receive: { amount: string } }).min_to_receive.amount)));
    const q2 = quoteExchange(goldBts, BTS, midMin, ASSETS);
    expect(route.expectedOut).toBe(q2.receive);
    expect(route.minOut).toBe(minToReceive(q2.receive, slippageSplit(50).remainingBps));
    expect(route.priceImpactBps).toBeGreaterThanOrEqual(0);
    expect(route.intermediateDust).toBe(q1.receive - midMin);
  });

  it('wires two-hop submit as one sign call with both operations', () => {
    const panel = read('apps/trade/src/components/TradePanel.tsx');
    expect(panel).toContain('findBestTradeRoute');
    expect(panel).toContain('routeOps');
    expect(panel).toContain('data-testid="swap-route"');
    expect(read('apps/trade/src/pages/Token.tsx')).toContain('tradeSwapPoolIds');
    expect(read('apps/trade/src/lib/wallet.ts')).toContain("params: { operations }");
    expect(read('src/background/index.ts')).toContain('normalizeOperations(params?.operations)');
  });
});

describe('trade error translations', () => {
  const cases: Array<[string, RegExp, RegExp]> = [
    ['用户拒绝了请求', /取消签名/, /cancelled the signature/],
    ['The user rejected the request', /取消签名/, /cancelled the signature/],
    ['denied', /取消签名/, /cancelled the signature/],
    ['钱包已锁定', /钱包已锁定/, /wallet is locked/i],
    ['wallet not found', /未检测到小熊钱包/, /not detected/],
    ['未授权:请先调用 bts_requestAccounts', /未连接/, /not connected/],
    ['Insufficient Balance', /余额不足/, /balance/i],
    ['insufficient_balance', /余额不足/, /balance/i],
    ['BTS 余额不足以支付手续费', /手续费/, /network fee/],
    ['Assert Exception: min_to_receive', /最少获得|最低获得/, /minimum received/],
    ['slippage', /最少获得|最低获得/, /minimum received/],
    ['amount_to_receive', /最少获得|最低获得/, /minimum received/],
    ['whitelist market', /限制/, /restricted/],
    ['unauthorized', /限制/, /restricted/],
    ['market_fee', /限制/, /restricted/],
    ['get_ticker: timeout', /超时/, /timed out/],
    ['WebSocket closed', /超时|网络/, /timed out|network/],
    ['交易已过期,已拒绝签名', /过期|超时/, /expired|timed out/],
  ];
  it('translates common failures in Chinese and English', () => {
    for (const [raw, zhRe, enRe] of cases) {
      expect(formatTradeError(new Error(raw), zh), raw).toMatch(zhRe);
      expect(formatTradeError(new Error(raw), en), raw).toMatch(enRe);
    }
  });
  it('falls back without showing the raw English error or a stack', () => {
    const err = new Error('weird node failure\n    at foo (bar.ts:1:1)');
    const zhText = formatTradeError(err, zh);
    const enText = formatTradeError(err, en);
    expect(zhText).toMatch(/操作失败/);
    expect(zhText).not.toContain('weird node failure');
    expect(zhText).not.toContain('bar.ts');
    expect(enText).toMatch(/try again/i);
    expect(enText).not.toContain('weird node failure');
    expect(formatTradeError('', zh)).toMatch(/操作失败/);
  });
  it('does not show aggregator wording or ask the user to install from an error', () => {
    expect(formatTradeError(new Error('聚合服务没有返回可签名的操作'), zh)).not.toMatch(/聚合|安装/);
    expect(formatTradeError(new Error('The aggregator did not return signable operations'), en)).not.toMatch(/aggregator|install/i);
    expect(formatTradeError(new Error('wallet not found'), zh)).not.toMatch(/安装/);
    expect(formatTradeError(new Error('CNY 不允许与 USD 交易(市场白名单)'), zh)).toMatch(/不能和/);
    expect(formatTradeError(new Error('CNY 不允许与 USD 交易(市场白名单)'), en)).toMatch(/cannot trade/i);
    expect(formatTradeError(new Error('第一跳卖出资产必须是支付资产'), zh)).not.toMatch(/第一跳/);
    expect(formatTradeError(new Error('The first hop must sell the asset you pay'), en)).not.toMatch(/hop/i);
  });
  it('keeps aggregator and install wording out of trade UI except the install guide', () => {
    const files = [
      'apps/trade/src/App.tsx',
      'apps/trade/src/components/Header.tsx',
      'apps/trade/src/components/SwapForm.tsx',
      'apps/trade/src/components/TradePanel.tsx',
      'apps/trade/src/components/TokenPicker.tsx',
      'apps/trade/src/pages/Discover.tsx',
      'apps/trade/src/pages/Swap.tsx',
      'apps/trade/src/pages/Token.tsx',
      'apps/trade/src/pages/Tokens.tsx',
      'apps/trade/src/pages/Portfolio.tsx',
      'apps/trade/src/pages/Perps.tsx',
    ];
    for (const file of files) {
      const src = read(file);
      expect(src, file).not.toMatch(/聚合/);
      expect(src, file).not.toMatch(/安装/);
    }
    expect(read('apps/trade/index.html')).not.toMatch(/聚合|安装/);
    expect(read('apps/trade/src/App.tsx')).toContain('数据仅供参考，交易有风险。');
  });
  it('is used at trade submit sites', () => {
    expect(read('apps/trade/src/components/TradePanel.tsx')).toContain('formatTradeError');
    expect(read('apps/trade/src/pages/Token.tsx')).toContain('formatTradeError');
    expect(read('apps/trade/src/pages/Portfolio.tsx')).toContain('formatTradeError');
    expect(read('apps/trade/src/components/TransferDialog.tsx')).toContain('formatTradeError');
    expect(read('apps/trade/src/components/CancelOrdersDialog.tsx')).toContain('formatTradeError');
    expect(read('apps/trade/src/components/EditOrder.tsx')).toContain('formatTradeError');
  });
});
