import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { applyThemePref, persistThemePref, readThemePref, type ResolvedTheme, type ThemePref } from './theme';

const Ctx = createContext<{ pref: ThemePref; resolved: ResolvedTheme; setPref: (p: ThemePref) => void }>({
  pref: 'system',
  resolved: 'light',
  setPref: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(() => readThemePref());
  const [resolved, setResolved] = useState<ResolvedTheme>(() => applyThemePref(readThemePref()));

  const setPref = useCallback((next: ThemePref) => {
    persistThemePref(next);
    setPrefState(next);
    setResolved(applyThemePref(next));
  }, []);

  useEffect(() => {
    setResolved(applyThemePref(pref));
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => setResolved(applyThemePref(pref));
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, [pref]);

  const value = useMemo(() => ({ pref, resolved, setPref }), [pref, resolved, setPref]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
