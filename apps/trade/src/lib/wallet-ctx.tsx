import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { chain } from './chain';
import { chainInfo, connectedAccounts, requestAccounts, signAndBroadcast, waitForProvider, type Account, type Operation, type Provider } from './wallet';

export interface Balance { asset_id: string; amount: bigint }
export interface LimitOrder { id: string; expiration: string; seller: string; for_sale: string | number; sell_price: { base: { amount: string | number; asset_id: string }; quote: { amount: string | number; asset_id: string } } }

interface WalletState {
  status: 'detecting' | 'none' | 'ready';
  provider: Provider | null;
  account: Account | null;
  wrongNetwork: string | null;
  connecting: boolean;
  balances: Balance[];
  orders: LimitOrder[];
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  refresh: () => Promise<void>;
  sign: (ops: Operation[]) => Promise<{ txid: string; broadcasted: boolean }>;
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
  const [connecting, setConnecting] = useState(false);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [orders, setOrders] = useState<LimitOrder[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadAccount = useCallback(async (acc: Account | null) => {
    if (!acc) { setBalances([]); setOrders([]); return; }
    const r = await chain.db<[string, any][]>('get_full_accounts', [acc.id], false);
    const full = r?.[0]?.[1];
    if (!full) return;
    setBalances((full.balances ?? []).map((b: any) => ({ asset_id: b.asset_type, amount: BigInt(b.balance) })).filter((b: Balance) => b.amount > 0n));
    setOrders(full.limit_orders ?? []);
  }, []);

  const checkNetwork = useCallback(async (p: Provider) => {
    const info = await chainInfo(p).catch(() => null);
    setWrong(info && !info.mainnet ? info.network : null);
    return info;
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const p = await waitForProvider();
      if (!alive) return;
      setProvider(p);
      setStatus(p ? 'ready' : 'none');
      if (!p) return;
      await checkNetwork(p);
      // silent reconnect: only if this site is already permitted and the wallet is unlocked
      const accs = await connectedAccounts(p).catch(() => [] as Account[]);
      const saved = localStorage.getItem(LS);
      const pick = accs.find((a) => a.id === saved) ?? (saved ? accs[0] : undefined);
      if (pick && alive) setAccount(pick);
      p.on('chainChanged', () => void checkNetwork(p));
      p.on('unlock', () => void connectedAccounts(p).then((a) => { const s = localStorage.getItem(LS); const x = a.find((y) => y.id === s); if (x) setAccount(x); }).catch(() => {}));
    })();
    return () => { alive = false; };
  }, [checkNetwork]);

  useEffect(() => {
    void loadAccount(account).catch((e) => setError((e as Error).message));
    if (!account) return;
    const t = setInterval(() => void loadAccount(account).catch(() => {}), 20000);
    return () => clearInterval(t);
  }, [account, loadAccount]);

  const connect = useCallback(async () => {
    if (!provider) return;
    setConnecting(true); setError(null);
    try {
      const info = await checkNetwork(provider);
      const accs = await requestAccounts(provider);
      if (!accs?.length) throw new Error('no account');
      setAccount(accs[0]!);
      localStorage.setItem(LS, accs[0]!.id);
      if (info && !info.mainnet) setWrong(info.network);
    } catch (e) {
      setError((e as Error).message);
    } finally { setConnecting(false); }
  }, [provider, checkNetwork]);

  const disconnect = useCallback(() => { localStorage.removeItem(LS); setAccount(null); }, []);
  const refresh = useCallback(() => loadAccount(account), [account, loadAccount]);
  const sign = useCallback(async (ops: Operation[]) => {
    if (!provider) throw new Error('wallet not found');
    if (wrongNetwork) throw new Error(`wallet is on ${wrongNetwork}; switch to mainnet`);
    const r = await signAndBroadcast(provider, ops);
    setTimeout(() => void loadAccount(account), 3500);
    setTimeout(() => void loadAccount(account), 9000);
    return r;
  }, [provider, wrongNetwork, account, loadAccount]);
  const balanceOf = useCallback((id: string) => balances.find((b) => b.asset_id === id)?.amount ?? 0n, [balances]);

  return <Ctx.Provider value={{ status, provider, account, wrongNetwork, connecting, balances, orders, error, connect, disconnect, refresh, sign, balanceOf }}>{children}</Ctx.Provider>;
}
