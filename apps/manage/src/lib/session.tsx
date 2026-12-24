import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { NETWORKS, type NetworkId } from '../../../../src/lib/networks';
import { chain } from './chain';
import { lookupAccount, type AccountRef } from './data';
import { manageHash, readRoute, writeRoute, type ManageRoute, type Section } from './router';
import { chainInfo, connectedAccounts, getProvider, requestAccounts, signAndBroadcast, waitForProvider, type Account, type NamedOp, type Provider } from './wallet';
import type { Operation as ChainOp } from '../../../../src/lib/ops';
import { EMPTY_PROPOSE, shouldWrapOpsAsProposal, wrapAsProposal, type ProposeDraft } from './propose';
import { loadProposalParams } from './proposal-data';
import { persistCurrency, readStoredCurrency, resetTickerCache, type Fiat } from './valuation';
import { LIVE_REFRESH_MS, isDocumentHidden, shouldAutoRefresh } from './live-refresh';
import type { NodeProbe } from './chain';
import { builtinNodes, httpsPageBlocksPlainWs, HTTPS_PLAIN_WS_HINT, readPinnedNode } from './node-pref';

interface Session {
  route: ManageRoute;
  network: NetworkId;
  viewed: AccountRef | null;
  lookupError: string | null;
  provider: Provider | null;
  walletStatus: 'detecting' | 'none' | 'ready';
  connected: Account | null;
  connecting: boolean;
  canSign: boolean;
  signHint: string | null;
  walletNetwork: NetworkId | null;
  node: string;
  nodeLatencyMs: number | null;
  pinnedNode: string | null;
  chainReady: boolean;
  chainError: string | null;
  txNote: string | null;
  txPending: boolean;
  txError: string | null;
  go: (section: Section, extra?: Partial<ManageRoute>) => void;
  setAccountQuery: (q: string) => Promise<void>;
  setNetwork: (n: NetworkId) => void;
  probeNodes: () => Promise<NodeProbe[]>;
  switchNode: (url: string | null) => Promise<void>;
  connect: () => Promise<void>;
  sign: (ops: Array<ChainOp | NamedOp | readonly [number, Record<string, unknown>]>) => Promise<string>;
  refreshKey: number;
  bump: (opts?: { fresh?: boolean }) => void;
  lastUpdated: number | null;
  autoRefresh: boolean;
  setAutoRefresh: (on: boolean) => void;
  propose: ProposeDraft;
  setPropose: (patch: Partial<ProposeDraft>) => void;
  currency: Fiat;
  setCurrency: (c: Fiat) => void;
}

const Ctx = createContext<Session | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<ManageRoute>(() => readRoute());
  const [network, setNetworkState] = useState<NetworkId>(() => readRoute().network ?? 'mainnet');
  const [viewed, setViewed] = useState<AccountRef | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [walletStatus, setWalletStatus] = useState<Session['walletStatus']>('detecting');
  const [connected, setConnected] = useState<Account | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletNetwork, setWalletNetwork] = useState<NetworkId | null>(null);
  const [node, setNode] = useState('');
  const [nodeLatencyMs, setNodeLatencyMs] = useState<number | null>(null);
  const [pinnedNode, setPinnedNode] = useState<string | null>(() => readPinnedNode(readRoute().network ?? 'mainnet'));
  const [chainReady, setChainReady] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);
  const [txNote, setTxNote] = useState<string | null>(null);
  const [txPending, setTxPending] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [autoRefresh, setAutoRefreshState] = useState(true);
  const bump = useCallback((opts?: { fresh?: boolean }) => {
    if (opts?.fresh) {
      chain.invalidateVolatile();
      resetTickerCache();
    } else {
      chain.invalidateDynamic();
    }
    setRefreshKey((k) => k + 1);
    setLastUpdated(Date.now());
  }, []);
  const setAutoRefresh = useCallback((on: boolean) => setAutoRefreshState(on), []);
  const [propose, setProposeState] = useState<ProposeDraft>(EMPTY_PROPOSE);
  const setPropose = useCallback((patch: Partial<ProposeDraft>) => setProposeState((cur) => ({ ...cur, ...patch })), []);
  const [currency, setCurrencyState] = useState<Fiat>(() => readStoredCurrency());
  const setCurrency = useCallback((c: Fiat) => {
    const next = c === 'CNY' ? 'CNY' : 'USD';
    setCurrencyState(next);
    persistCurrency(next);
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    if (!location.hash) writeRoute({ section: 'overview', account: route.account, network }, true);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('popstate', onHash); };
  }, []);

  useEffect(() => {
    const raw = location.hash.replace(/^#\/?/, '');
    const [pathPart, hashQuery] = raw.split('?');
    const section = (pathPart ?? '').split('/').filter(Boolean)[0] ?? '';
    const hq = new URLSearchParams(hashQuery ?? '');
    const legacy = hq.get('mode') || hq.get('tab') || '';
    if (section === 'governance' && legacy === 'vesting') {
      writeRoute({ section: 'vesting', account: route.account, network: route.network ?? network }, true);
    }
  }, [route.section, route.mode, route.account, route.network, network]);

  useEffect(() => {
    if (route.network && route.network !== network) setNetworkState(route.network);
  }, [route.network, network]);

  useEffect(() => {
    chain.onStatus = (s) => { setNode(s.node); setNodeLatencyMs(s.latencyMs); setChainReady(s.connected); };
    chain.setNetwork(network);
    setPinnedNode(readPinnedNode(network));
    setChainError(null);
    void (async () => {
      const p = getProvider();
      let mixedHint: string | null = null;
      const pinned = readPinnedNode(network);
      if (pinned && httpsPageBlocksPlainWs(pinned)) mixedHint = HTTPS_PLAIN_WS_HINT;
      if (p) {
        const info = await chainInfo(p).catch(() => null);
        if (info) {
          if (info.node && httpsPageBlocksPlainWs(info.node) && !pinned) mixedHint = HTTPS_PLAIN_WS_HINT;
          await chain.syncWalletNode(info.node ?? null, info.network);
        }
      }
      await chain.db('get_dynamic_global_properties').then(() => { setChainReady(true); setChainError(mixedHint); }, (e) => setChainError((e as Error).message || mixedHint));
    })();
  }, [network]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const p = await waitForProvider();
      if (!alive) return;
      setProvider(p);
      setWalletStatus(p ? 'ready' : 'none');
      if (!p) return;
      const info = await chainInfo(p).catch(() => null);
      if (info && alive) {
        setWalletNetwork(info.network);
        if (info.node && httpsPageBlocksPlainWs(info.node) && !readPinnedNode(info.network)) {
          setChainError(HTTPS_PLAIN_WS_HINT);
        }
        await chain.syncWalletNode(info.node ?? null, info.network);
      }
      const accs = await connectedAccounts(p).catch(() => [] as Account[]);
      if (alive && accs[0]) setConnected(accs[0]);
      p.on('chainChanged', () => void chainInfo(p).then((i) => {
        setWalletNetwork(i.network);
        if (i.node && httpsPageBlocksPlainWs(i.node) && !readPinnedNode(i.network)) setChainError(HTTPS_PLAIN_WS_HINT);
        return chain.syncWalletNode(i.node ?? null, i.network);
      }).catch(() => {}));
      p.on('accountsChanged', (d) => {
        const list = Array.isArray(d) ? d as Account[] : [];
        setConnected(list[0] ?? null);
      });
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const q = route.account || connected?.name || connected?.id || '';
    if (!q) { setViewed(null); setLookupError(null); return; }
    let alive = true;
    void lookupAccount(q).then((a) => {
      if (!alive) return;
      setViewed(a);
      setLookupError(a ? null : '找不到该账户');
    }, (e) => { if (alive) { setLookupError((e as Error).message); } });
    return () => { alive = false; };
  }, [route.account, connected?.id, network]);

  useEffect(() => {
    setProposeState((cur) => (cur.on ? { ...cur, on: false } : cur));
  }, [viewed?.id]);

  useEffect(() => {
    if (route.section === 'proposals') {
      setProposeState((cur) => (cur.on ? { ...cur, on: false } : cur));
    }
  }, [route.section]);

  const go = useCallback((section: Section, extra?: Partial<ManageRoute>) => {
    const account = extra?.account ?? viewed?.name ?? viewed?.id ?? route.account;
    writeRoute({ section, account, network, asset: extra?.asset, pool: extra?.pool, mode: extra?.mode });
  }, [viewed, route.account, network]);

  const setAccountQuery = useCallback(async (q: string) => {
    const a = await lookupAccount(q);
    if (!a) { setLookupError('找不到该账户'); return; }
    setViewed(a);
    setLookupError(null);
    writeRoute({ ...route, account: a.name, network });
  }, [route, network]);

  const setNetwork = useCallback((n: NetworkId) => {
    setNetworkState(n);
    setPinnedNode(readPinnedNode(n));
    writeRoute({ ...route, account: viewed?.name ?? route.account, network: n }, true);
  }, [route, viewed]);

  const probeNodes = useCallback(() => chain.probeNodes([...new Set([...(pinnedNode ? [pinnedNode] : []), ...builtinNodes(network)])]), [network, pinnedNode]);
  const switchNode = useCallback(async (url: string | null) => {
    setChainError(null);
    try {
      await chain.usePinnedNode(url);
      setPinnedNode(url);
      bump({ fresh: true });
    } catch (e) {
      setChainError((e as Error).message);
    }
  }, [bump]);

  const connect = useCallback(async () => {
    if (!provider) return;
    setConnecting(true);
    try {
      const accs = await requestAccounts(provider);
      setConnected(accs[0] ?? null);
      const info = await chainInfo(provider);
      setWalletNetwork(info.network);
      if (info.node && httpsPageBlocksPlainWs(info.node) && !readPinnedNode(info.network)) {
        setChainError(HTTPS_PLAIN_WS_HINT);
      }
      await chain.syncWalletNode(info.node ?? null, info.network);
      const keepNetwork = route.network ?? network;
      if (accs[0] && !route.account) writeRoute({ ...route, account: accs[0].name, network: keepNetwork }, true);
    } catch (e) {
      setChainError((e as Error).message);
    } finally { setConnecting(false); }
  }, [provider, route, network]);

  const networkMismatch = !!(walletNetwork && walletNetwork !== network);
  const canSign = !!(provider && connected && viewed && connected.id === viewed.id && !networkMismatch);
  const signHint = !provider ? '未检测到小熊钱包，当前只能只读查看。'
    : !connected ? '请先连接钱包。'
    : !viewed ? '请先选择账户。'
    : connected.id !== viewed.id ? '正在查看其他账户，当前为只读。'
    : networkMismatch ? '钱包当前网络与本页不一致，请先在钱包中切换网络。'
    : null;

  const sign = useCallback(async (ops: Array<ChainOp | NamedOp | readonly [number, Record<string, unknown>]>) => {
    if (!provider) throw new Error('未检测到小熊钱包。请安装扩展后刷新本页。页面不会要求你粘贴私钥。');
    if (!connected) throw new Error('请先连接钱包。');
    if (!viewed || connected.id !== viewed.id) throw new Error('当前查看的账户与已连接账户不一致，只能只读查看。');
    if (walletNetwork && walletNetwork !== network) throw new Error('钱包当前网络与本页不一致，请先在钱包中切换网络。');
    setTxNote(null);
    setTxError(null);
    setTxPending(true);
    try {
      let toSend: Array<ChainOp | NamedOp | readonly [number, Record<string, unknown>]> = ops;
      if (propose.on && shouldWrapOpsAsProposal(ops)) {
        const params = await loadProposalParams();
        const payerRaw = (propose.payer || viewed.id).trim();
        const payer = /^1\.2\.\d+$/.test(payerRaw) ? payerRaw : (await lookupAccount(payerRaw))?.id;
        if (!payer) throw new Error('找不到提案手续费支付账户');
        toSend = [wrapAsProposal({
          operations: ops, feePayingAccount: payer, days: propose.days, review: propose.review,
          maxLifetime: params.maxLifetime, headTime: params.headTime,
        })];
      }
      const before = await chain.db<Record<string, unknown>>('get_dynamic_global_properties').catch(() => null);
      const startHead = Number(before?.head_block_number ?? 0);
      const r = await signAndBroadcast(provider, toSend);
      setTxNote(r.txid);
      const deadline = Date.now() + 24000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const now = await chain.db<Record<string, unknown>>('get_dynamic_global_properties').catch(() => null);
        if (Number(now?.head_block_number ?? 0) > startHead) break;
      }
      bump({ fresh: true });
      setProposeState((cur) => (cur.on ? { ...cur, on: false } : cur));
      return r.txid;
    } catch (e) {
      setTxError((e as Error).message || String(e));
      throw e;
    } finally {
      setTxPending(false);
    }
  }, [provider, connected, viewed, walletNetwork, network, propose, bump]);

  useEffect(() => {
    if (chainReady && lastUpdated == null) setLastUpdated(Date.now());
  }, [chainReady, lastUpdated]);

  useEffect(() => {
    const tick = () => {
      if (!shouldAutoRefresh({ enabled: autoRefresh, hidden: isDocumentHidden() })) return;
      bump();
    };
    const id = window.setInterval(tick, LIVE_REFRESH_MS);
    const onVis = () => {
      if (!shouldAutoRefresh({ enabled: autoRefresh, hidden: isDocumentHidden() })) return;
      bump();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [autoRefresh, bump]);

  const value = useMemo<Session>(() => ({
    route, network, viewed, lookupError, provider, walletStatus, connected, connecting, canSign, signHint, walletNetwork,
    node, nodeLatencyMs, pinnedNode, chainReady, chainError, txNote, txPending, txError, go, setAccountQuery, setNetwork, probeNodes, switchNode, connect, sign,
    refreshKey, bump, lastUpdated, autoRefresh, setAutoRefresh, propose, setPropose, currency, setCurrency,
  }), [route, network, viewed, lookupError, provider, walletStatus, connected, connecting, canSign, signHint, walletNetwork, node, nodeLatencyMs, pinnedNode, chainReady, chainError, txNote, txPending, txError, go, setAccountQuery, setNetwork, probeNodes, switchNode, connect, sign, refreshKey, bump, lastUpdated, autoRefresh, setAutoRefresh, propose, setPropose, currency, setCurrency]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function networkLabel(network: NetworkId, zh: boolean) {
  if (zh) return network === 'testnet' ? '测试网' : '主网';
  return network === 'testnet' ? 'Testnet' : 'Mainnet';
}

export { NETWORKS, manageHash };
