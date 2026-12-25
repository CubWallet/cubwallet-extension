import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { actionMessage, clearSession, loadSession, loginWithWallet, sessionMatches } from './auth';
import { connectStream, type StreamHandle } from './stream';
import type { ActionProof, AuthSession, StreamEvent } from './types';
import { useWallet } from './wallet-ctx';

interface SessionState {
  session: AuthSession | null;
  loggingIn: boolean;
  error: string | null;
  live: boolean;
  login: () => Promise<void>;
  logout: () => void;
  proof: (action: string, extra?: { orderId?: string; amount?: string; extra?: string }) => Promise<ActionProof>;
  subscribe: (fn: (event: StreamEvent) => void) => () => void;
}

const Ctx = createContext<SessionState | null>(null);
export const useSession = () => {
  const value = useContext(Ctx);
  if (!value) throw new Error('SessionProvider 缺失');
  return value;
};

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const wallet = useWallet();
  const [session, setSession] = useState<AuthSession | null>(() => loadSession());
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const listeners = useMemo(() => new Set<(event: StreamEvent) => void>(), []);

  useEffect(() => {
    if (!wallet.account) {
      setSession(null);
      return;
    }
    const saved = loadSession();
    if (sessionMatches(saved, wallet.account.id)) setSession(saved);
    else setSession(null);
  }, [wallet.account]);

  useEffect(() => {
    if (!session?.token) { setLive(false); return; }
    let handle: StreamHandle | null = connectStream(session.token, (event) => {
      for (const listener of listeners) listener(event);
    }, setLive);
    return () => { handle?.close(); handle = null; };
  }, [session?.token, listeners]);

  const login = useCallback(async () => {
    if (!wallet.provider || !wallet.account) throw new Error('请先连接钱包');
    setLoggingIn(true);
    setError(null);
    try {
      const next = await loginWithWallet(wallet.provider, wallet.account.id);
      setSession(next);
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setLoggingIn(false);
    }
  }, [wallet.provider, wallet.account]);

  const logout = useCallback(() => {
    clearSession();
    setSession(null);
  }, []);

  const proof = useCallback(async (action: string, extra: { orderId?: string; amount?: string; extra?: string } = {}) => {
    if (!wallet.account) throw new Error('请先连接钱包');
    const message = actionMessage({ action, account: wallet.account.id, ...extra });
    const signed = await wallet.signText(message);
    return { message, signature: signed.signature, pubkey: signed.pubkey, account: signed.account.id };
  }, [wallet]);

  const subscribe = useCallback((fn: (event: StreamEvent) => void) => {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, [listeners]);

  return <Ctx.Provider value={{ session, loggingIn, error, live, login, logout, proof, subscribe }}>{children}</Ctx.Provider>;
}
