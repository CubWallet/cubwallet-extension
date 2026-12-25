/** Content-script request for display language. Background must not expose vault / meta / permissions. */
export const CONTENT_SETTINGS_TYPE = 'bts-wallet:content-settings';

export interface ContentSettingsView {
  language: 'zh' | 'en';
  theme: 'light' | 'dark' | 'system';
}

export function contentSettingsView(prefs: { language?: string; theme?: string } | undefined): ContentSettingsView {
  return {
    language: prefs?.language === 'en' ? 'en' : 'zh',
    theme: prefs?.theme === 'dark' || prefs?.theme === 'light' || prefs?.theme === 'system' ? prefs.theme : 'system',
  };
}
