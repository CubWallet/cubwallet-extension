import React, { createContext, useContext, useState } from 'react';

export type Lang = 'zh' | 'en';
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'zh', setLang: () => {} });

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, set] = useState<Lang>(() => (localStorage.getItem('bts-manage-lang') === 'en' ? 'en' : 'zh'));
  const setLang = (l: Lang) => {
    localStorage.setItem('bts-manage-lang', l);
    document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
    set(l);
  };
  return <Ctx.Provider value={{ lang, setLang }}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);
export function useT() {
  const { lang } = useContext(Ctx);
  return (zh: string, en: string) => (lang === 'zh' ? zh : en);
}
