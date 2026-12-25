import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('swap quote auto refresh', () => {
  it('refreshes wallet swap quotes every 1s on the form and skips overlapping requests', () => {
    const src = read('src/ui/swap.tsx');
    expect(src).toContain("setInterval(() => { if (step !== 'confirm') void refreshRoutes(true); }, 1000)");
    expect(src).not.toContain('setInterval(() => { void refreshRoutes(); }, 20000)');
    expect(src).toContain('if (quoteBusy.current) { if (!fromPoll) quoteAgain.current = true; return Promise.resolve(); }');
  });

  it('freezes the confirmation quote and submits the frozen path and minimum', () => {
    const src = read('src/ui/swap.tsx');
    expect(src).toContain('freezeSwapQuote');
    expect(src).toContain('frozenSwapSubmit');
    expect(src).toContain('swap-quote-changed');
    expect(src).toContain('报价已变化，请返回刷新');
    expect(src).toContain("step === 'confirm' && frozen ? frozen.route : liveChosen");
  });

  it('refreshes trade-site swap pool quotes every 1s without overlapping requests', () => {
    const panel = read('apps/trade/src/components/TradePanel.tsx');
    const poll = read('apps/trade/src/lib/data.tsx');
    expect(panel).toContain("usePoll(() => (poolIds.length ? chain.db<PoolObject[]>('get_objects', poolIds) : Promise.resolve([] as PoolObject[])), [poolIds.join(',')], 1000, true)");
    expect(panel).not.toContain(', 10000)');
    expect(poll).toContain('if (skipIfBusy && busy) return;');
    expect(read('apps/trade/src/pages/Token.tsx')).toContain("usePoll(() => (pair ? chain.db('get_order_book', qid, tid, 25) : Promise.resolve(null)), [tid, qid], 10000)");
  });
});
