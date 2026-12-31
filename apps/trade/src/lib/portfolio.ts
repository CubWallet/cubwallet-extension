import { useEffect, useMemo, useState } from 'react';
import { useMarket } from './data';
import { useWallet } from './wallet-ctx';
import { loadPoolsByObjectIds } from './pool-chain';
import type { PoolView } from './pool-display';
import {
  buildLpHolding, isLpShareAsset, missingLpHolding, pendingLpHolding, poolIdOfShareAsset,
  portfolioPriceBts, uniquePoolIds, valueLpUnderlying, type LpHolding,
} from './portfolio-lp';

export interface Holding {
  id: string;
  symbol: string;
  displayName: string;
  precision: number;
  precisionKnown: boolean;
  amount: bigint;
  units: number;
  priceBts: number | null;
  usd: number | null;
  change24h: number | null;
  whitelisted: boolean;
  kind: 'asset' | 'lp';
  lp?: LpHolding;
}

export function usePortfolio() {
  const m = useMarket();
  const w = useWallet();
  const ids = [...w.balances.map((b) => b.asset_id), ...w.orders.flatMap((o) => [o.sell_price.base.asset_id, o.sell_price.quote.asset_id])].join(',');
  useEffect(() => { if (ids) void m.loadAssets([...new Set(ids.split(','))]); /* eslint-disable-next-line */ }, [ids]);

  const poolIds = uniquePoolIds(w.balances.map((b) => poolIdOfShareAsset(m.assets.get(b.asset_id))));
  const poolKey = poolIds.join(',');
  const [poolState, setPoolState] = useState<{ key: string; views: Map<string, PoolView>; failed: boolean }>({ key: '', views: new Map(), failed: false });

  useEffect(() => {
    if (!poolKey) {
      setPoolState((cur) => (cur.key || cur.views.size || cur.failed ? { key: '', views: new Map(), failed: false } : cur));
      return;
    }
    let alive = true;
    const key = poolKey;
    void loadPoolsByObjectIds(key.split(',')).then(async (views) => {
      if (!alive) return;
      const under = views.flatMap((v) => [v.assetA.id, v.assetB.id]);
      if (under.length) await m.loadAssets(under);
      if (!alive) return;
      setPoolState({ key, views: new Map(views.map((v) => [v.pool.id, v])), failed: false });
    }, () => {
      if (alive) setPoolState({ key, views: new Map(), failed: true });
    });
    return () => { alive = false; };
    // loadAssets is stable; listing m would retrigger on every market tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolKey]);

  return useMemo(() => {
    const viewsReady = !poolKey || poolState.key === poolKey;
    const priceOf = (id: string) => portfolioPriceBts(id, m.tokens, m.liquidity);
    const holdings: Holding[] = w.balances.map((b) => {
      const a = m.assets.get(b.asset_id);
      const tok = m.tokens.find((x) => x.id === b.asset_id);
      const precisionKnown = a != null || tok != null;
      const precision = a?.precision ?? tok?.precision ?? 0;
      const units = precisionKnown ? Number(b.amount) / 10 ** precision : 0;
      const lpShare = isLpShareAsset(a);
      if (lpShare) {
        const poolId = poolIdOfShareAsset(a)!;
        const view = viewsReady ? poolState.views.get(poolId) : undefined;
        let lp: LpHolding;
        if (!viewsReady) lp = pendingLpHolding(precision, b.amount);
        else if (view) lp = buildLpHolding(view, b.amount, m.pools);
        else lp = missingLpHolding(precision, b.amount);
        const usd = lp.status === 'ready' && !lp.empty
          ? valueLpUnderlying(lp.underlying, priceOf, m.btsUsd)
          : null;
        return {
          id: b.asset_id,
          symbol: lp.titleZh,
          displayName: lp.titleZh,
          precision,
          precisionKnown,
          amount: b.amount,
          units,
          priceBts: null,
          usd,
          change24h: null,
          whitelisted: false,
          kind: 'lp' as const,
          lp,
        };
      }
      const priceBts = priceOf(b.asset_id);
      const usd = priceBts != null && m.btsUsd ? units * priceBts * m.btsUsd : null;
      const symbol = a?.symbol ?? tok?.symbol ?? b.asset_id;
      return { id: b.asset_id, symbol, displayName: symbol, precision, precisionKnown, amount: b.amount, units, priceBts, usd, change24h: tok?.change24h ?? null, whitelisted: !!tok, kind: 'asset' as const };
    }).sort((x, y) => (y.usd ?? -1) - (x.usd ?? -1));
    const total = holdings.reduce((s, h) => s + (h.usd ?? 0), 0);
    let inOrders = 0;
    for (const o of w.orders) {
      const id = o.sell_price.base.asset_id;
      const a = m.assets.get(id);
      const tok = m.tokens.find((x) => x.id === id);
      const p = id === '1.3.0' ? 1 : tok?.priceBts ?? m.liquidity.get(id)?.price_bts ?? null;
      if (a && p != null && m.btsUsd) inOrders += (Number(o.for_sale) / 10 ** a.precision) * p * m.btsUsd;
    }
    const change = total > 0 ? holdings.reduce((s, h) => s + (h.usd ?? 0) * ((h.change24h ?? 0) / 100) / (1 + (h.change24h ?? 0) / 100), 0) : 0;
    const assets = holdings.filter((h) => h.kind === 'asset');
    const lpHoldings = holdings.filter((h) => h.kind === 'lp');
    const lpLoading = lpHoldings.some((h) => h.lp?.status === 'loading') || (!!poolKey && !viewsReady);
    return { holdings, assets, lpHoldings, lpLoading, total, inOrders, change24hUsd: change };
  }, [w.balances, w.orders, m.assets, m.tokens, m.liquidity, m.btsUsd, m.pools, poolKey, poolState]);
}
