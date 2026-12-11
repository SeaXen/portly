import { useEffect, useState } from 'react';
import { DEFAULT_THEME, THEMES, isThemeId, loadThemeCss, type ThemeId } from './themes';

function resolveSystemTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveThemeSetting(setting: string): ThemeId {
  const s = (setting || '').trim().toLowerCase();
  if (s === 'system') return resolveSystemTheme();
  return isThemeId(s) ? s : DEFAULT_THEME;
}

/** Loads theme CSS on demand, applies data-theme / color-scheme / theme-color / accent. */
export function useTheme(setting: string, accent?: string): { resolved: ThemeId; ready: boolean } {
  const [resolved, setResolved] = useState<ThemeId>(() => resolveThemeSetting(setting));
  const [ready, setReady] = useState<boolean>(() => {
    const init = resolveThemeSetting(setting);
    return init === 'light' || init === 'dark' || init === 'oled';
  });

  useEffect(() => {
    let cancelled = false;
    const media =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const apply = async () => {
      const target = resolveThemeSetting(setting);
      await loadThemeCss(target);
      if (cancelled) return;

      const def = THEMES.find((t) => t.id === target) ?? THEMES[1];
      const root = document.documentElement;
      root.setAttribute('data-theme', target);
      root.style.colorScheme = def.scheme;

      if (accent && /^#[0-9a-fA-F]{6}$/.test(accent)) {
        root.style.setProperty('--user-accent', accent);
      } else {
        root.style.removeProperty('--user-accent');
      }
      root.style.removeProperty('--accent');
      root.style.removeProperty('--app-accent');

      const meta = document.querySelector('meta[name="theme-color"]:not([media])')
        ?? document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', def.swatch[0]);

      setResolved(target);
      setReady(true);
    };

    void apply();

    const onMediaChange = () => {
      if ((setting || '').trim().toLowerCase() === 'system') {
        void apply();
      }
    };
    media?.addEventListener?.('change', onMediaChange);
    return () => {
      cancelled = true;
      media?.removeEventListener?.('change', onMediaChange);
    };
  }, [setting, accent]);

  return { resolved, ready };
}
