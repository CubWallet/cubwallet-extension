import { useEffect, useMemo } from 'react';
import { useMarket } from './data';
import { useWallet } from './wallet-ctx';

export interface Holding { id: string; symbol: string; precision: number; precisionKnown: boolean; amount: bigint; units: number; priceBts: number | null; usd: number | null; change24h: number | null; whitelisted: boolean }

export function usePortfolio() {
  const m = useMarket();
  const w = useWallet();
  const ids = [...w.balances.map((b) => b.asset_id), ...w.orders.flatMap((o) => [o.sell_price.base.asset_id, o.sell_price.quote.asset_id])].join(',');
  useEffect(() => { if (ids) void m.loadAssets([...new Set(ids.split(','))]); /* eslint-disable-next-line */ }, [ids]);
  return useMemo(() => {
    const holdings: Holding[] = w.balances.map((b) => {
      const a = m.assets.get(b.asset_id);
      const tok = m.tokens.find((x) => x.id === b.asset_id);
      const precisionKnown = a != null || tok != null;
      const precision = a?.precision ?? tok?.precision ?? 0;
      const units = precisionKnown ? Number(b.amount) / 10 ** precision : 0;
      const priceBts = b.asset_id === '1.3.0' ? 1 : tok?.priceBts ?? m.liquidity.get(b.asset_id)?.price_bts ?? null;
      const usd = priceBts != null && m.btsUsd ? units * priceBts * m.btsUsd : null;
      return { id: b.asset_id, symbol: a?.symbol ?? tok?.symbol ?? b.asset_id, precision, precisionKnown, amount: b.amount, units, priceBts, usd, change24h: tok?.change24h ?? null, whitelisted: !!tok };
    }).sort((x, y) => (y.usd ?? -1) - (x.usd ?? -1));
    const total = holdings.reduce((s, h) => s + (h.usd ?? 0), 0);
    // order value locked in open orders
    let inOrders = 0;
    for (const o of w.orders) {
      const id = o.sell_price.base.asset_id;
      const a = m.assets.get(id);
      const tok = m.tokens.find((x) => x.id === id);
      const p = id === '1.3.0' ? 1 : tok?.priceBts ?? m.liquidity.get(id)?.price_bts ?? null;
      if (a && p != null && m.btsUsd) inOrders += (Number(o.for_sale) / 10 ** a.precision) * p * m.btsUsd;
    }
    const change = total > 0 ? holdings.reduce((s, h) => s + (h.usd ?? 0) * ((h.change24h ?? 0) / 100) / (1 + (h.change24h ?? 0) / 100), 0) : 0;
    return { holdings, total, inOrders, change24hUsd: change };
  }, [w.balances, w.orders, m.assets, m.tokens, m.liquidity, m.btsUsd]);
}
