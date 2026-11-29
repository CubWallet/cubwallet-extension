import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { send } from '../lib/messages';
import type { SettingsView } from '../lib/messages';
import { DEFAULT_EXPLORER, explorerLink, ExplorerKind } from '../lib/settings';
import type { NetworkId } from '../lib/networks';

export type Lang = 'zh' | 'en';
interface PrefsCtx {
  settings: SettingsView | null;
  lang: Lang;
  reload: () => Promise<SettingsView>;
  setPrefs: (p: Record<string, unknown>) => Promise<SettingsView>;
  apply: (s: SettingsView) => void;
}
const Ctx = createContext<PrefsCtx>({
  settings: null, lang: 'zh', reload: async () => { throw new Error('no prefs'); }, setPrefs: async () => { throw new Error('no prefs'); }, apply: () => {},
});

function applyTheme(theme: string) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

/** Loads preferences once per page and applies theme + language to the document. */
export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const apply = useCallback((s: SettingsView) => {
    setSettings(s);
    applyTheme(s.preferences.theme);
    document.documentElement.lang = s.preferences.language === 'en' ? 'en' : 'zh-CN';
  }, []);
  const reload = useCallback(async () => { const s = await send<SettingsView>({ type: 'getSettings' }); apply(s); return s; }, [apply]);
  const setPrefs = useCallback(async (prefs: Record<string, unknown>) => { const s = await send<SettingsView>({ type: 'updatePreferences', prefs }); apply(s); return s; }, [apply]);
  useEffect(() => {
    void reload().catch(() => {});
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const on = () => setSettings((s) => { if (s) applyTheme(s.preferences.theme); return s; });
    mq?.addEventListener?.('change', on);
    return () => mq?.removeEventListener?.('change', on);
  }, [reload]);
  const lang: Lang = settings?.preferences.language === 'en' ? 'en' : 'zh';
  return <Ctx.Provider value={{ settings, lang, reload, setPrefs, apply }}>{children}</Ctx.Provider>;
}

export function usePrefs() {
  return useContext(Ctx);
}
/** t('中文', 'English') — inline bilingual strings */
export function useT() {
  const { lang } = useContext(Ctx);
  return useCallback((zh: string, en: string) => (lang === 'en' ? en : zh), [lang]);
}

export function LanguageSelect({ testid = 'lang-select' }: { testid?: string }) {
  const { lang, setPrefs } = usePrefs();
  return (
    <select className="lang-select" data-testid={testid} aria-label="Language / 语言" value={lang} onChange={(e) => void setPrefs({ language: e.target.value })}>
      <option value="zh">简体中文</option>
      <option value="en">English</option>
    </select>
  );
}

/** explorer link builder for a network, from Settings > Advanced (default BitSharesScan) */
export function useExplorer(network: NetworkId) {
  const { settings } = useContext(Ctx);
  const base = settings ? settings.networks[network].explorer : DEFAULT_EXPLORER[network];
  return useCallback((kind: ExplorerKind, id: string | number) => explorerLink(base, kind, id), [base]);
}
