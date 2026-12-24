import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { nextToastId, type ToastItem, type ToastKind } from './toast';

type ToastInput = Omit<ToastItem, 'id'> & { id?: string };

const Ctx = createContext<{
  toasts: ToastItem[];
  push: (toast: ToastInput) => string;
  dismiss: (id: string) => void;
}>({ toasts: [], push: () => '', dismiss: () => {} });

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seqRef = React.useRef(1);

  const dismiss = useCallback((id: string) => {
    setToasts((cur) => cur.filter((row) => row.id !== id));
  }, []);

  const push = useCallback((toast: ToastInput) => {
    const id = toast.id ?? nextToastId(seqRef.current);
    seqRef.current += 1;
    const item: ToastItem = { ...toast, id };
    setToasts((cur) => [...cur.filter((row) => row.id !== id), item].slice(-4));
    if (!toast.sticky && toast.kind !== 'pending') {
      window.setTimeout(() => dismiss(id), toast.kind === 'bad' ? 7000 : 4200);
    }
    return id;
  }, [dismiss]);

  const value = useMemo(() => ({ toasts, push, dismiss }), [toasts, push, dismiss]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useToast = () => useContext(Ctx);

export function toastKindClass(kind: ToastKind): string {
  return `toast toast-${kind}`;
}
