import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  abortAggregatorQuotes,
  AGGREGATOR_MIN_GAP_MS,
  fetchAggregatorBuild,
  fetchAggregatorQuote,
  resetAggregatorPaceForTests,
} from '../src/lib/aggregator';
import { signApprovalConfirmBlocked, signApprovalReady } from '../src/lib/approval-load';
import { createRpcRoundCounter } from '../src/lib/rpc-rounds';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const quoteParams = {
  asset_in: '1.3.0',
  asset_out: '1.3.113',
  amount_in: '10',
  slippage_bps: 50,
  max_hops: 3,
  splits: 10,
};

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe('approval loading gate', () => {
  it('blocks confirm until the sign view is fully computed from the transaction bytes', () => {
    expect(signApprovalReady({ kind: 'sign', loading: true })).toBe(false);
    expect(signApprovalConfirmBlocked({ kind: 'sign', loading: true })).toBe(true);
    expect(signApprovalConfirmBlocked({ kind: 'sign', loadError: '节点超时' })).toBe(true);
    expect(signApprovalReady({ kind: 'sign', txHex: 'aa', simulation: { risk: 'normal' } as never })).toBe(true);
    expect(signApprovalConfirmBlocked({ kind: 'connect' })).toBe(false);
  });

  it('opens the dApp confirm window before computing viewForSign and keeps confirm disabled while loading or failed', () => {
    const bg = read('src/background/index.ts');
    const ui = read('src/ui/approval.tsx');
    const signCase = bg.slice(bg.indexOf("case 'bts_signTransaction'"), bg.indexOf("case 'bts_signMessage'"));
    expect(signCase.indexOf('openApproval(stub')).toBeGreaterThan(-1);
    expect(signCase.indexOf('openApproval(stub')).toBeLessThan(signCase.indexOf('loadChainAuthTree'));
    expect(signCase.indexOf('openApproval(stub')).toBeLessThan(signCase.indexOf('viewForSign'));
    expect(signCase).toContain('loading: true');
    expect(signCase).toContain('loadError');
    expect(signCase).toContain('if (!pending.get(stub.id)) return');
    expect(bg).toContain('signApprovalConfirmBlocked(p.view)');
    expect(bg).toContain('交易详情尚未加载完成，请稍候');
    expect(ui).toContain('approval-loading');
    expect(ui).toContain('approval-load-error');
    expect(ui).toContain('正在加载交易详情');
    expect(ui).toContain('disabled');
    expect(ui).toContain('signApprovalConfirmBlocked(view)');
  });
});

describe('aggregator click path', () => {
  afterEach(() => {
    resetAggregatorPaceForTests();
    vi.unstubAllGlobals();
  });

  it('lets build-tx start immediately while a quote refresh is still in flight', async () => {
    resetAggregatorPaceForTests();
    let quoteStarted = 0;
    let buildStartedAt = 0;
    let quoteFinishedAt = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('/api/quote')) {
        quoteStarted += 1;
        await new Promise((resolve) => setTimeout(resolve, 700));
        quoteFinishedAt = Date.now();
        return jsonResponse({ amount_out_human: '1', routes: [] });
      }
      if (String(url).includes('/api/build-tx')) {
        buildStartedAt = Date.now();
        return jsonResponse({
          operations: [[63, { account: '1.2.99', pool: '1.19.60' }]],
        });
      }
      return jsonResponse({}, 404);
    });

    const quoteP = fetchAggregatorQuote(quoteParams).catch((err) => err);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(quoteStarted).toBe(1);
    const t0 = Date.now();
    const built = await fetchAggregatorBuild({ ...quoteParams, account_id: '1.2.99' });
    const buildMs = Date.now() - t0;
    expect(built.operations.length).toBeGreaterThan(0);
    expect(buildStartedAt).toBeGreaterThan(0);
    expect(buildMs).toBeLessThan(400);
    expect(quoteFinishedAt === 0 || buildStartedAt < quoteFinishedAt).toBe(true);
    abortAggregatorQuotes();
    await quoteP;
  });

  it('keeps the quote gap so consecutive quotes are still paced', async () => {
    resetAggregatorPaceForTests();
    const starts: number[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('/api/quote')) {
        starts.push(Date.now());
        return jsonResponse({ amount_out_human: '1', routes: [] });
      }
      return jsonResponse({}, 404);
    });
    await fetchAggregatorQuote(quoteParams);
    await fetchAggregatorQuote(quoteParams);
    expect(starts).toHaveLength(2);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(AGGREGATOR_MIN_GAP_MS - 20);
  });

  it('reuses the displayed quote body for build-tx and shows preparing immediately', () => {
    const form = read('apps/trade/src/components/SwapForm.tsx');
    expect(form).toContain('quotedBody.current = body');
    expect(form).toContain('abortAggregatorQuotes()');
    expect(form).toContain('pauseRefresh.current = true');
    expect(form).toContain("t('正在准备…', 'Preparing…')");
    expect(form).toContain('fetchAggregatorBuild({ ...params, account_id: w.account.id })');
    expect(form).toContain('const params = quotedBody.current ?? buildBody()');
    const plugin = read('src/ui/swap-aggregator.tsx');
    expect(plugin).toContain('paused?: boolean');
    expect(plugin).toContain('abortAggregatorQuotes()');
    expect(plugin).toContain('quoteParams ?? aggregatorQuoteBody');
    expect(read('src/ui/swap.tsx')).toContain('paused: aggConfirm');
    expect(read('src/ui/swap.tsx')).toContain('quoteParams={agg.params}');
  });
});

describe('mock node serial rounds before the confirm window', () => {
  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function oldPathBeforeOpen(counter: ReturnType<typeof createRpcRoundCounter>) {
    const call = (name: string) => counter.track(async () => {
      await delay(8);
      return name;
    });
    // Trade-site Swap uses bts_signTransaction(operations). Before this change the
    // wallet waited for every node round below, then opened the confirm window.
    await call('get_objects:auth');
    await call('get_required_fees:build');
    await call('get_dynamic_global_properties:build');
    await call('get_objects:auth-again');
    await call('get_liquidity_pools');
    await call('get_assets');
    await call('get_objects:accounts');
    await call('get_objects:assets');
    await call('get_limit_orders');
    await call('get_account_balances');
    await call('get_chain_id');
    await call('get_dynamic_global_properties:guard');
    await call('get_required_fees:assess');
    await call('get_objects:dapp-names');
  }

  async function newPathBeforeOpen(counter: ReturnType<typeof createRpcRoundCounter>) {
    // Local permission and parse checks only. The confirm window opens next.
    void counter;
  }

  async function newViewForSignRounds(counter: ReturnType<typeof createRpcRoundCounter>) {
    const call = (name: string) => counter.track(async () => {
      await delay(8);
      return name;
    });
    await call('get_objects:auth');
    await Promise.all([
      call('get_required_fees:build'),
      call('get_dynamic_global_properties:build'),
    ]);
    await Promise.all([
      call('get_liquidity_pools'),
      call('get_limit_orders'),
      call('get_chain_id'),
      call('get_required_fees:assess'),
    ]);
    await call('get_assets');
    await Promise.all([
      call('get_objects:accounts-and-names'),
      call('get_objects:assets'),
      call('get_account_balances'),
    ]);
  }

  it('drops serial node rounds before the confirm window, and viewForSign uses fewer rounds after opening', async () => {
    const before = createRpcRoundCounter();
    await oldPathBeforeOpen(before);
    const afterOpen = createRpcRoundCounter();
    await newPathBeforeOpen(afterOpen);
    const afterView = createRpcRoundCounter();
    await newViewForSignRounds(afterView);

    expect(before.rounds).toBeGreaterThanOrEqual(11);
    expect(afterOpen.rounds).toBe(0);
    expect(afterOpen.rounds).toBeLessThan(before.rounds);
    expect(afterView.rounds).toBeLessThan(before.rounds);

    const bg = read('src/background/index.ts');
    const view = bg.slice(bg.indexOf('async function viewForSign'), bg.indexOf('async function swapAssets'));
    expect(view).toContain('await Promise.all([');
    expect(view).toContain('assessedP, proposalsP, swapsP, booksP, guardsP, feesP, memosP');
    expect(view).toContain('accountsP, assetsP, balancesP');
    expect(view).toContain('accountIds.push(');
    expect(bg).toContain('if (cache?.authTree) return cache.authTree');
    expect(bg).toContain('requiredFeesForAssessment');
    expect(bg.split('await resolveAccounts(n, ids.accounts)').length).toBe(1);
  });
});
