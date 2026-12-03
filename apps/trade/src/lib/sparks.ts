import { useEffect, useState } from 'react';
import { chain } from './chain';
import { bucketToCandle, toChainTime, type Bucket } from './market';
import { deepestPool, poolSwaps } from './poolhist';
import type { PoolObject } from '../../../../src/lib/swap';

const cache = new Map<string, { at: number; v: number[] }>();
/** 24h hourly closes for token vs BTS (BTS vs HONEST.USD), cached for 5 minutes. */
export function useSparks(tokens: { id: string; precision: number }[], quoteFor: (id: string) => { id: string; precision: number } | null, pools: PoolObject[] = []) {
  const [, setN] = useState(0);
  const key = tokens.map((t) => t.id).join(',') + (pools.length ? '+p' : '');
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const t of tokens) {
        const c = cache.get(t.id);
        if (c && Date.now() - c.at < 300_000) continue;
        const q = quoteFor(t.id);
        if (!q) continue;
        try {
          const end = Date.now();
          const b = await chain.history<Bucket[]>('get_market_history', t.id, q.id, 3600, toChainTime(end - 86400_000), toChainTime(end));
          const prec = { [t.id]: t.precision, [q.id]: q.precision };
          let v = b.map((x) => bucketToCandle(x, t.id, prec)?.close).filter((x): x is number => x != null);
          if (v.length < 3) {
            const pool = deepestPool(pools, t.id, q.id);
            if (pool) { const sw = await poolSwaps(pool.id, end - 86400_000, t.id, q.id, prec, 1); if (sw.length > v.length) v = sw.map((s) => s.price); }
          }
          cache.set(t.id, { at: Date.now(), v });
          if (alive) setN((n) => n + 1);
        } catch { /* ignore */ }
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (id: string) => cache.get(id)?.v ?? [];
}
