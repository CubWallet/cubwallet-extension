import React, { createContext, useContext, useEffect, useState } from 'react';
import { displayAccountName, requestAccountNames, subscribeAccountNames } from './account-names';

const TickCtx = createContext(0);

export function AccountNamesProvider({ children }: { children: React.ReactNode }) {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeAccountNames(() => setTick((value) => value + 1)), []);
  return <TickCtx.Provider value={tick}>{children}</TickCtx.Provider>;
}

export function useAccountNameTick(): number {
  return useContext(TickCtx);
}

/** 后台解析这些账户号。页面先显示已有名字或原始账户号，不阻塞渲染。 */
export function useResolveAccountNames(ids: readonly (string | null | undefined)[]): number {
  const tick = useAccountNameTick();
  const key = ids.filter((id): id is string => typeof id === 'string' && id.length > 0).join(',');
  useEffect(() => {
    requestAccountNames(key ? key.split(',') : []);
  }, [key]);
  return tick;
}

export function useAccountName(id: string | null | undefined): string {
  useResolveAccountNames(id ? [id] : []);
  return displayAccountName(id);
}
