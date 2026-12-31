import React, { createContext, useContext } from 'react';
import type { Language } from '../core/types';

const Ctx = createContext<{ lang: Language; t: (zh: string, en: string) => string }>({
  lang: 'zh',
  t: (zh) => zh,
});

export function I18nProvider({ lang, children }: { lang: Language; children: React.ReactNode }) {
  const t = (zh: string, en: string) => (lang === 'en' ? en : zh);
  return <Ctx.Provider value={{ lang, t }}>{children}</Ctx.Provider>;
}

export function useT() {
  return useContext(Ctx);
}
