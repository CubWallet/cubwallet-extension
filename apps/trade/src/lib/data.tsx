import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import whitelist from '../../../../assets/whitelist.json';
import { chain, readCustomTradeNode, tradeNodeList, writeCustomTradeNode } from './chain';
import { poolLiquidity, type PoolLite } from '../../../../src/lib/asset-rank';
import type { PoolObject, SwapAsset } from '../../../../src/lib/swap';
import { fetchBtsUsdPrice } from '../../../../src/lib/bts-usd';
import { deepestPool, poolSwaps } from './poolhist';
import { nextPollFailCount, pollBecameStale, pollResultIsCurrent, pollShouldRun } from './poll-stale';
import { MARKET_REFRESH_MS, marketRefreshOnVisible, marketRefreshShouldRun } from './market-refresh';

export interface ChainAsset extends Omit<SwapAsset, 'options'> {
  issuer: string;
  dynamic_asset_data_id?: string;
  bitasset_data_id?: string;
  /** Set when this asset is a liquidity-pool share. */
  for_liquidity_pool?: string;
  options: SwapAsset['options'] & { description?: string };
}
export interface WlEntry { network: string; id: string; symbol: string; name: string; issuer?: string; logo: string; logo_placeholder?: boolean; website?: string; tags?: string[]; rank: number; tvl_bts?: number; volume_7d_bts?: number }
export interface Token extends WlEntry {
  precision: number;
  priceBts: number | null; priceUsd: number | null;
  change24h: number | null; volume24hBts: number;
  tvlBts: number; pools: number;
}

export const WHITELIST: WlEntry[] = (whitelist as { assets: WlEntry[] }).assets.filter((a) => a.network === 'mainnet').sort((a, b) => a.rank - b.rank);
export const logoUrl = (e: { logo?: string } | undefined) => (e?.logo ? `${import.meta.env.BASE_URL}${e.logo}` : '');
export const wlById = new Map(WHITELIST.map((e) => [e.id, e]));
export const wlBySymbol = new Map(WHITELIST.map((e) => [e.symbol, e]));
interface MarketState {
  ready: boolean; error: string | null; updatedAt: number;
  tokens: Token[]; btsUsd: number | null;
  assets: Map<string, ChainAsset>; pools: PoolObject[];
  liquidity: Map<string, { price_bts: number | null; tvl_bts: number; volume_24h_bts: number; pools: number }>;
  node: string; connected: boolean;
  customNode: string;
  loadAssets: (idsOrSymbols: string[]) => Promise<ChainAsset[]>;
  refresh: () => void;
  setCustomNode: (url: string) => void;
}
const Ctx = createContext<MarketState | null>(null);
export const useMarket = () => useContext(Ctx)!;

const tickerNum = (t: any, k: string) => { const v = Number(t?.[k]); return Number.isFinite(v) ? v : 0; };

export function MarketProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<Omit<MarketState, 'loadAssets' | 'refresh' | 'setCustomNode'>>({
    ready: false, error: null, updatedAt: 0, tokens: [], btsUsd: null, assets: new Map(), pools: [], liquidity: new Map(), node: '', connected: false, customNode: readCustomTradeNode(),
  });
  const assetsRef = useRef(new Map<string, ChainAsset>());
  const loadGen = useRef(0);
  useEffect(() => { chain.onStatus = (s) => setState((x) => ({ ...x, node: s.node, connected: s.connected })); }, []);

  const loadAssets = useCallback(async (keys: string[]): Promise<ChainAsset[]> => {
    const cache = assetsRef.current;
    const isId = (k: string) => /^1\.3\.\d+$/.test(k);
    const missing = [...new Set(keys)].filter((k) => !(isId(k) ? cache.has(k) : [...cache.values()].some((a) => a.symbol === k)));
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      const ids = chunk.filter(isId), syms = chunk.filter((k) => !isId(k));
      const res: (ChainAsset | null)[] = [
        ...(ids.length ? await chain.db<(ChainAsset | null)[]>('get_assets', ids, false).catch(() => chain.db<(ChainAsset | null)[]>('get_assets', ids)) : []),
        ...(syms.length ? await chain.db<(ChainAsset | null)[]>('lookup_asset_symbols', syms) : []),
      ];
      if (assetsRef.current !== cache) return loadAssets(keys);
      for (const a of res) if (a) cache.set(a.id, a);
    }
    if (assetsRef.current !== cache) return loadAssets(keys);
    if (missing.length) setState((x) => ({ ...x, assets: new Map(cache) }));
    return keys.map((k) => (isId(k) ? cache.get(k) : [...cache.values()].find((a) => a.symbol === k))).filter(Boolean) as ChainAsset[];
  }, []);

  const load = useCallback(async () => {
    const gen = ++loadGen.current;
    try {
      // all liquidity pools (paged)
      const pools: PoolObject[] = [];
      let start = '1.19.0';
      for (let i = 0; i < 20; i++) {
        const page = await chain.db<PoolObject[]>('list_liquidity_pools', 101, start, true);
        if (gen !== loadGen.current) return;
        const fresh = page.filter((p) => !pools.some((x) => x.id === p.id));
        pools.push(...fresh);
        if (page.length < 101 || !fresh.length) break;
        start = page[page.length - 1]!.id;
      }
      const ids = new Set<string>(['1.3.0', ...WHITELIST.map((w) => w.id)]);
      for (const p of pools) { ids.add(p.asset_a); ids.add(p.asset_b); }
      await loadAssets([...ids]);
      if (gen !== loadGen.current) return;
      const assets = assetsRef.current;
      const liqFull = poolLiquidity(pools as unknown as PoolLite[], (id) => assets.get(id)?.precision);
      const liquidity = liqFull;
      const [btsUsd, usdTicker] = await Promise.all([
        fetchBtsUsdPrice((method, ...params) => chain.db(method, ...params)).catch(() => null),
        chain.db('get_ticker', 'USD', 'BTS').catch(() => null),
      ]);
      if (gen !== loadGen.current) return;
      // BTS 24h change and volume come from the bitUSD market.
      const tickers = await Promise.all(WHITELIST.map((w) => (w.id === '1.3.0' ? Promise.resolve(usdTicker) : chain.db('get_ticker', 'BTS', w.id).catch(() => null))));
      if (gen !== loadGen.current) return;
      const tokens: Token[] = WHITELIST.map((w, i) => {
        const a = assets.get(w.id);
        const t = tickers[i];
        const liq = liquidity.get(w.id);
        let priceBts: number | null = w.id === '1.3.0' ? 1 : tickerNum(t, 'latest') || null;
        // illiquid order book: fall back to the deepest-pool price
        if (w.id !== '1.3.0' && liq?.price_bts && (!priceBts || Math.abs(priceBts / liq.price_bts - 1) > 0.5)) priceBts = liq.price_bts;
        const volume24hBts = (w.id === '1.3.0' ? tickerNum(t, 'quote_volume') : tickerNum(t, 'base_volume')) + (liq?.volume_24h_bts ?? 0);
        return {
          ...w, precision: a?.precision ?? 5, priceBts, priceUsd: priceBts != null && btsUsd ? priceBts * btsUsd : null,
          change24h: t ? tickerNum(t, 'percent_change') : null, volume24hBts, tvlBts: liq?.tvl_bts ?? w.tvl_bts ?? 0, pools: liq?.pools ?? 0,
        };
      });
      setState((x) => ({ ...x, ready: true, error: null, updatedAt: Date.now(), tokens, btsUsd, assets: new Map(assets), pools, liquidity }));
      // tokens whose order book had no trades: 24h change from their deepest BTS pool's swaps
      const need = tokens.filter((tk, i) => tk.id !== '1.3.0' && !(tickerNum(tickers[i], 'base_volume') > 0) && (liquidity.get(tk.id)?.volume_24h_bts ?? 0) > 0);
      const changes = await Promise.all(need.map(async (tk) => {
        const pool = deepestPool(pools, tk.id, '1.3.0');
        if (!pool) return null;
        const sw = await poolSwaps(pool.id, Date.now() - 2 * 86400_000, tk.id, '1.3.0', { [tk.id]: tk.precision, '1.3.0': 5 }, 2).catch(() => []);
        const cut = Date.now() - 86400_000;
        const ref = [...sw].reverse().find((s) => s.t <= cut) ?? sw.find((s) => s.t > cut);
        const last = sw[sw.length - 1];
        return ref && last && ref !== last ? (last.price / ref.price - 1) * 100 : null;
      }));
      if (gen !== loadGen.current) return;
      if (need.length) setState((x) => ({ ...x, tokens: x.tokens.map((tk) => { const k = need.findIndex((n) => n.id === tk.id); return k >= 0 && changes[k] != null ? { ...tk, change24h: changes[k]! } : tk; }) }));
    } catch (e) {
      if (gen !== loadGen.current) return;
      setState((x) => ({ ...x, error: (e as Error).message }));
    }
  }, [loadAssets]);

  useEffect(() => {
    let alive = true;
    let busy = false;
    let pending = false;
    let lastAt = 0;
    const hidden = () => typeof document !== 'undefined' && document.hidden;
    const run = () => {
      if (!alive) return;
      if (hidden()) { pending = true; return; }
      if (busy) { pending = true; return; }
      if (!marketRefreshShouldRun(busy, hidden())) return;
      busy = true;
      pending = false;
      void load().finally(() => {
        if (!alive) return;
        busy = false;
        lastAt = Date.now();
        if (pending && !hidden()) { pending = false; run(); }
      });
    };
    const onVis = () => {
      if (hidden()) return;
      if (marketRefreshOnVisible(pending, lastAt, Date.now())) run();
    };
    run();
    const t = setInterval(() => run(), MARKET_REFRESH_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      busy = false;
      clearInterval(t);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);
  const setCustomNode = useCallback((url: string) => {
    const next = writeCustomTradeNode(url);
    chain.setNodes(tradeNodeList(next));
    assetsRef.current = new Map();
    loadGen.current += 1;
    setState((x) => ({
      ...x, customNode: next, ready: false, error: null, connected: false, node: '',
      tokens: [], pools: [], assets: new Map(), liquidity: new Map(), btsUsd: null, updatedAt: 0,
    }));
    void load();
  }, [load]);
  const value = useMemo(() => ({ ...state, loadAssets, refresh: () => void load(), setCustomNode }), [state, loadAssets, load, setCustomNode]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Simple polling hook. Consecutive failures mark previously loaded data as stale. */
export function usePoll<T>(fn: () => Promise<T>, deps: unknown[], ms = 15000, _skipIfBusy = false): { data: T | null; error: string | null; stale: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [n, setN] = useState(0);
  const key = useRef('');
  const fails = useRef(0);
  const dataRef = useRef<T | null>(null);
  dataRef.current = data;
  useEffect(() => {
    let alive = true;
    let busy = false;
    let gen = 0;
    const k = JSON.stringify(deps);
    if (k !== key.current) { key.current = k; setData(null); setStale(false); fails.current = 0; dataRef.current = null; }
    const hidden = () => typeof document !== 'undefined' && document.hidden;
    let refreshWhenFree = false;
    const run = (fromVisible = false) => {
      if (hidden()) return;
      if (busy) { if (fromVisible) refreshWhenFree = true; return; }
      if (!pollShouldRun(busy, hidden())) return;
      busy = true;
      refreshWhenFree = false;
      const my = ++gen;
      return Promise.resolve().then(() => fn()).then((d) => {
        if (!pollResultIsCurrent(alive, my, gen)) return;
        fails.current = nextPollFailCount(fails.current, true);
        dataRef.current = d;
        setData(d); setError(null); setStale(false);
      }, (e) => {
        if (!pollResultIsCurrent(alive, my, gen)) return;
        fails.current = nextPollFailCount(fails.current, false);
        setError((e as Error).message);
        setStale(pollBecameStale(fails.current, dataRef.current != null));
      }).finally(() => {
        if (my !== gen) return;
        busy = false;
        if (refreshWhenFree && alive && !hidden()) { refreshWhenFree = false; run(); }
      });
    };
    const onVis = () => { if (!hidden()) run(true); };
    run();
    const t = ms > 0 ? setInterval(run, ms) : null;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      gen += 1;
      busy = false;
      if (t) clearInterval(t);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, stale, reload: () => setN((x) => x + 1) };
}
