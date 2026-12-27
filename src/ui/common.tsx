import React, { useEffect, useRef, useState } from 'react';
import { shownError } from '../lib/amount';
import { useT } from './prefs';
export { send } from '../lib/messages';

export function useAsync() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(shownError(e, t));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return <div className="error" role="alert">{error}</div>;
}

export function Field(props: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint ? <span className="hint">{props.hint}</span> : null}
    </label>
  );
}

type PendingLite = { txid: string; status: 'pending' | 'completed' | 'failed' | string; error?: string };

/**
 * Calls `onSettled(txid)` whenever a wallet-broadcast transaction is included in a block (the service
 * worker flips its pending record to 'completed'). Used to refresh balances after swaps and orders.
 */
export function useTxSettled(onSettled: (txid: string) => void) {
  const cb = useRef(onSettled);
  cb.current = onSettled;
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
    const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local' || !changes.pendingTxs) return;
      const before = new Map(((changes.pendingTxs.oldValue ?? []) as PendingLite[]).map((x) => [x.txid, x.status]));
      for (const x of (changes.pendingTxs.newValue ?? []) as PendingLite[]) {
        if (x.status === 'completed' && before.get(x.txid) !== 'completed') cb.current(x.txid);
      }
    };
    chrome.storage.onChanged.addListener(fn);
    return () => chrome.storage.onChanged.removeListener(fn);
  }, []);
}

export interface TxRecord {
  status: string;
  error: string | null;
}

/** Status and recorded failure reason of one broadcast transaction. */
export function useTxRecord(txid: string | null): TxRecord {
  const [rec, setRec] = useState<TxRecord>({ status: 'pending', error: null });
  useEffect(() => {
    setRec({ status: 'pending', error: null });
    if (!txid || typeof chrome === 'undefined' || !chrome.storage?.local) return;
    const read = () => void chrome.storage.local.get('pendingTxs').then((r) => {
      const hit = ((r.pendingTxs ?? []) as PendingLite[]).find((x) => x.txid === txid);
      if (hit) setRec({ status: hit.status, error: hit.error ?? null });
    });
    read();
    const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => { if (area === 'local' && changes.pendingTxs) read(); };
    chrome.storage.onChanged.addListener(fn);
    return () => chrome.storage.onChanged.removeListener(fn);
  }, [txid]);
  return rec;
}

/** Status of one broadcast transaction ('pending' until included, then 'completed' or 'failed'). */
export function useTxStatus(txid: string | null): string {
  return useTxRecord(txid).status;
}
