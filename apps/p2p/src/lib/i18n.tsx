import React, { createContext, useContext, useState } from 'react';
export type Lang = 'zh' | 'en';
const Ctx = createContext<{ lang: Lang; setLang: (lang: Lang) => void }>({ lang: 'zh', setLang: () => {} });
export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, set] = useState<Lang>(() => (localStorage.getItem('bts-p2p-lang') === 'en' ? 'en' : 'zh'));
  const setLang = (next: Lang) => { localStorage.setItem('bts-p2p-lang', next); document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en'; set(next); };
  return <Ctx.Provider value={{ lang, setLang }}>{children}</Ctx.Provider>;
}
export const useLang = () => useContext(Ctx);
export function useT() {
  const { lang } = useContext(Ctx);
  return (zh: string, en: string) => (lang === 'zh' ? zh : en);
}
