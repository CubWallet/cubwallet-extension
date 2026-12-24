export type ThemePref = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_KEY = 'bts-manage-theme';

export function parseThemePref(raw: unknown): ThemePref {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

export function readThemePref(storage: Pick<Storage, 'getItem'> | null = safeStorage()): ThemePref {
  try {
    return parseThemePref(storage?.getItem(THEME_KEY));
  } catch {
    return 'system';
  }
}

export function persistThemePref(pref: ThemePref, storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
  try { storage?.setItem(THEME_KEY, pref); } catch { /* ignore quota / private mode */ }
}

export function resolveTheme(pref: ThemePref, prefersDark: boolean): ResolvedTheme {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  return prefersDark ? 'dark' : 'light';
}

export function prefersDarkScheme(media: { matches: boolean } | null | undefined = defaultMedia()): boolean {
  return !!media?.matches;
}

export function applyThemePref(
  pref: ThemePref,
  root: { dataset: DOMStringMap; style: CSSStyleDeclaration } | null = typeof document === 'undefined' ? null : document.documentElement,
  prefersDark = prefersDarkScheme(),
): ResolvedTheme {
  const resolved = resolveTheme(pref, prefersDark);
  if (root) {
    root.dataset.theme = pref;
    root.dataset.resolvedTheme = resolved;
    root.style.colorScheme = resolved;
  }
  return resolved;
}

function defaultMedia(): { matches: boolean } | null {
  try {
    return typeof window === 'undefined' ? null : window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
  } catch {
    return null;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
