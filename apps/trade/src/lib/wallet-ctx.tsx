import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { chain } from './chain';
import { chainInfo, connectedAccounts, requestAccounts, signActiveTransaction, signAndBroadcast, waitForProvider, type Account, type ActiveSignResult, type Operation, type Provider } from './wallet';
import { accountFromEventList, applyNetworkRead, isLiveAccountLoad, pickSilentAccount, signingBlocked } from './wallet-session';

export interface Balance { asset_id: string; amount: bigint }
export interface LimitOrder {
  id: string;
  expiration: string;
  seller: string;
  for_sale: string | number;
  sell_price: { base: { amount: string | number; asset_id: string }; quote: { amount: string | number; asset_id: string } };
  on_fill?: unknown;
}

interface WalletState {
  status: 'detecting' | 'none' | 'ready';
  provider: Provider | null;
  account: Account | null;
  wrongNetwork: string | null;
  networkUnknown: boolean;
  signBlocked: boolean;
  connecting: boolean;
  balances: Balance[];
  orders: LimitOrder[];
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  refresh: () => Promise<void>;
  recheckNetwork: () => Promise<void>;
  sign: (ops: Operation[]) => Promise<{ txid: string; broadcasted: boolean }>;
  signActive: (transaction: unknown) => Promise<ActiveSignResult>;
  balanceOf: (assetId: string) => bigint;
}
const Ctx = createContext<WalletState | null>(null);
export const useWallet = () => useContext(Ctx)!;
const LS = 'bts-trade-account';

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [provider, setProvider] = useState<Provider | null>(null);
  const [status, setStatus] = useState<WalletState['status']>('detecting');
  const [account, setAccount] = useState<Account | null>(null);
  const [wrongNetwork, setWrong] = useState<string | null>(null);
  const [networkUnknown, setNetworkUnknown] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [orders, setOrders] = useState<LimitOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const loadGen = useRef(0);
  const accountRef = useRef<Account | null>(null);
  const wrongRef = useRef<string | null>(null);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  accountRef.current = account;
  wrongRef.current = wrongNetwork;

  const clearRefreshTimers = useCallback(() => {
    for (const id of timersRef.current) clearTimeout(id);
    timersRef.current = [];
  }, []);

  const clearSession = useCallback(() => {
    loadGen.current += 1;
    clearRefreshTimers();
    accountRef.current = null;
    setAccount(null);
    setBalances([]);
    setOrders([]);
  }, [clearRefreshTimers]);

  const loadAccount = useCallback(async (acc: Account | null) => {
    const gen = ++loadGen.current;
    const snap = acc?.id ?? null;
    if (!acc) { setBalances([]); setOrders([]); return; }
    try {
      const r = await chain.db<[string, any][]>('get_full_accounts', [acc.id], false);
      if (!isLiveAccountLoad(gen, loadGen.current, snap, accountRef.current?.id ?? null)) return;
      const full = r?.[0]?.[1];
      if (!full) { setBalances([]); setOrders([]); return; }
      setBalances((full.balances ?? []).map((b: any) => ({ asset_id: b.asset_type, amount: BigInt(b.balance) })).filter((b: Balance) => b.amount > 0n));
      setOrders(full.limit_orders ?? []);
    } catch (e) {
      if (!isLiveAccountLoad(gen, loadGen.current, snap, accountRef.current?.id ?? null)) return;
      setBalances([]);
      setOrders([]);
      throw e;
    }
  }, []);

  const checkNetwork = useCallback(async (p: Provider) => {
    try {
      const info = await chainInfo(p);
      const next = applyNetworkRead(wrongRef.current, { ok: true, mainnet: info.mainnet, network: info.network });
      setWrong(next.wrongNetwork);
      setNetworkUnknown(next.networkUnknown);
      return info;
    } catch {
      const next = applyNetworkRead(wrongRef.current, { ok: false });
      setWrong(next.wrongNetwork);
      setNetworkUnknown(next.networkUnknown);
      return null;
    }
  }, []);

  const applyAccounts = useCallback((list: unknown) => {
    const acc = accountFromEventList(list);
    if (!acc) { clearSession(); return; }
    setAccount(acc);
    try { localStorage.setItem(LS, acc.id); } catch { /* ignore */ }
  }, [clearSession]);

  useEffect(() => {
    let alive = true;
    let bound: Provider | null = null;
    const onAccounts = (d: unknown) => { if (alive) applyAccounts(d); };
    const onLock = () => { if (alive) clearSession(); };
    const onUnlock = () => {
      const p = bound;
      if (!p) return;
      void connectedAccounts(p).then((a) => { if (alive) applyAccounts(a); }).catch(() => {});
    };
    const onChain = () => {
      const p = bound;
      if (!p) return;
      void checkNetwork(p);
      void connectedAccounts(p).then((a) => { if (alive) applyAccounts(a); }).catch(() => { if (alive) clearSession(); });
    };
    void (async () => {
      const p = await waitForProvider();
      if (!alive) return;
      bound = p;
      setProvider(p);
      setStatus(p ? 'ready' : 'none');
      if (!p) return;
      await checkNetwork(p);
      // silent reconnect: only if this page previously connected; always follow bts_accounts[0]
      const accs = await connectedAccounts(p).catch(() => [] as Account[]);
      const saved = localStorage.getItem(LS);
      const pick = saved ? pickSilentAccount(accs) : null;
      if (pick && alive) {
        setAccount(pick);
        try { localStorage.setItem(LS, pick.id); } catch { /* ignore */ }
      }
      p.on('accountsChanged', onAccounts);
      p.on('lock', onLock);
      p.on('unlock', onUnlock);
      p.on('chainChanged', onChain);
    })();
    return () => {
      alive = false;
      clearRefreshTimers();
      if (bound) {
        bound.removeListener('accountsChanged', onAccounts);
        bound.removeListener('lock', onLock);
        bound.removeListener('unlock', onUnlock);
        bound.removeListener('chainChanged', onChain);
      }
    };
  }, [checkNetwork, applyAccounts, clearSession, clearRefreshTimers]);

  useEffect(() => {
    clearRefreshTimers();
    setBalances([]);
    setOrders([]);
    void loadAccount(account).catch((e) => setError((e as Error).message));
    if (!account) return;
    const t = setInterval(() => void loadAccount(account).catch(() => {}), 20000);
    return () => { clearInterval(t); clearRefreshTimers(); };
  }, [account, loadAccount, clearRefreshTimers]);

  const connect = useCallback(async () => {
    if (!provider) return;
    setConnecting(true); setError(null);
    try {
      const info = await checkNetwork(provider);
      if (!info) throw new Error('无法确认钱包网络，请重新检测');
      const accs = await requestAccounts(provider);
      if (!accs?.length) throw new Error('no account');
      const current = pickSilentAccount(accs) ?? accs[0]!;
      setAccount(current);
      localStorage.setItem(LS, current.id);
      if (!info.mainnet) setWrong(info.network);
    } catch (e) {
      setError((e as Error).message);
    } finally { setConnecting(false); }
  }, [provider, checkNetwork]);

  const disconnect = useCallback(() => { localStorage.removeItem(LS); clearSession(); }, [clearSession]);
  const refresh = useCallback(() => loadAccount(account), [account, loadAccount]);
  const recheckNetwork = useCallback(async () => {
    if (!provider) return;
    await checkNetwork(provider);
  }, [provider, checkNetwork]);
  const blocked = signingBlocked(wrongNetwork, networkUnknown);
  const sign = useCallback(async (ops: Operation[]) => {
    if (!provider) throw new Error('wallet not found');
    if (networkUnknown) throw new Error('wallet network unknown; re-detect');
    if (wrongNetwork) throw new Error(`wallet is on ${wrongNetwork}; switch to mainnet`);
    const r = await signAndBroadcast(provider, ops);
    const snapId = accountRef.current?.id ?? null;
    const later = () => {
      const cur = accountRef.current;
      if (cur && snapId && cur.id === snapId) void loadAccount(cur);
    };
    timersRef.current.push(setTimeout(later, 3500), setTimeout(later, 9000));
    return r;
  }, [provider, wrongNetwork, networkUnknown, loadAccount]);
  const signActive = useCallback(async (transaction: unknown) => {
    if (!provider) throw new Error('wallet not found');
    if (networkUnknown) throw new Error('wallet network unknown; re-detect');
    if (wrongNetwork) throw new Error(`wallet is on ${wrongNetwork}; switch to mainnet`);
    return signActiveTransaction(provider, transaction, accountRef.current ? [accountRef.current.id] : undefined);
  }, [provider, wrongNetwork, networkUnknown]);
  const balanceOf = useCallback((id: string) => balances.find((b) => b.asset_id === id)?.amount ?? 0n, [balances]);

  return <Ctx.Provider value={{ status, provider, account, wrongNetwork, networkUnknown, signBlocked: blocked, connecting, balances, orders, error, connect, disconnect, refresh, recheckNetwork, sign, signActive, balanceOf }}>{children}</Ctx.Provider>;
}
