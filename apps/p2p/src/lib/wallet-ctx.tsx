import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { rememberAccountName } from './account-names';
import {
  chainInfo, connectedAccounts, memoCrypt, requestAccounts, signAndBroadcast, signMessage, signTransaction, waitForProvider,
  type Account, type MemoCryptResult, type Operation, type Provider, type SignMessageResult, type SignResult, type SignedTx,
} from './wallet';

interface WalletState {
  status: 'detecting' | 'none' | 'ready';
  provider: Provider | null;
  account: Account | null;
  wrongNetwork: string | null;
  connecting: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  sign: (ops: Operation[]) => Promise<SignResult>;
  signOnly: (params: { operations?: Operation[]; transaction?: SignedTx; signers?: string[] }) => Promise<SignResult>;
  signText: (message: string) => Promise<SignMessageResult>;
  memo: (params: { action: 'encrypt' | 'decrypt' | 'sealChatKey' | 'openChatKey'; account?: string; peer: string; purpose: string; text?: string; nonce?: string; cipher?: string }) => Promise<MemoCryptResult>;
}
const Ctx = createContext<WalletState | null>(null);
export const useWallet = () => {
  const value = useContext(Ctx);
  if (!value) throw new Error('WalletProvider 缺失');
  return value;
};
const LS = 'bts-p2p-account';

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [provider, setProvider] = useState<Provider | null>(null);
  const [status, setStatus] = useState<WalletState['status']>('detecting');
  const [account, setAccount] = useState<Account | null>(null);
  const [wrongNetwork, setWrong] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkNetwork = useCallback(async (next: Provider) => {
    const info = await chainInfo(next).catch(() => null);
    setWrong(info && !info.mainnet ? info.network : null);
    return info;
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const next = await waitForProvider();
      if (!alive) return;
      setProvider(next);
      setStatus(next ? 'ready' : 'none');
      if (!next) return;
      await checkNetwork(next);
      const accounts = await connectedAccounts(next).catch(() => [] as Account[]);
      const saved = localStorage.getItem(LS);
      const pick = accounts.find((item) => item.id === saved) ?? (saved ? accounts[0] : undefined);
      if (pick && alive) {
        rememberAccountName(pick.id, pick.name);
        setAccount(pick);
      }
      next.on('chainChanged', () => void checkNetwork(next));
      next.on('accountsChanged', (data) => {
        const list = Array.isArray(data) ? data as Account[] : [];
        const id = localStorage.getItem(LS);
        const found = list.find((item) => item.id === id) ?? list[0];
        if (found) {
          rememberAccountName(found.id, found.name);
          setAccount(found);
        }
      });
    })();
    return () => { alive = false; };
  }, [checkNetwork]);

  const connect = useCallback(async () => {
    if (!provider) return;
    setConnecting(true);
    setError(null);
    try {
      await checkNetwork(provider);
      const accounts = await requestAccounts(provider);
      if (!accounts?.length) throw new Error('没有账户');
      rememberAccountName(accounts[0]!.id, accounts[0]!.name);
      setAccount(accounts[0]!);
      localStorage.setItem(LS, accounts[0]!.id);
    } catch (e) {
      setError((e as Error).message);
    } finally { setConnecting(false); }
  }, [provider, checkNetwork]);

  const disconnect = useCallback(() => { localStorage.removeItem(LS); setAccount(null); }, []);
  const guard = useCallback(() => {
    if (!provider) throw new Error('没有检测到小熊钱包');
    if (wrongNetwork) throw new Error(`钱包在 ${wrongNetwork}，请切换到主网`);
    return provider;
  }, [provider, wrongNetwork]);
  const sign = useCallback(async (ops: Operation[]) => signAndBroadcast(guard(), ops), [guard]);
  const signOnly = useCallback(async (params: { operations?: Operation[]; transaction?: SignedTx; signers?: string[] }) => signTransaction(guard(), params), [guard]);
  const signText = useCallback(async (message: string) => {
    if (!account) throw new Error('请先连接钱包');
    return signMessage(guard(), message, account.id);
  }, [guard, account]);
  const memo = useCallback(async (params: Parameters<WalletState['memo']>[0]) => {
    if (!provider) throw new Error('没有检测到小熊钱包');
    return memoCrypt(provider, params);
  }, [provider]);

  return <Ctx.Provider value={{ status, provider, account, wrongNetwork, connecting, error, connect, disconnect, sign, signOnly, signText, memo }}>{children}</Ctx.Provider>;
}
