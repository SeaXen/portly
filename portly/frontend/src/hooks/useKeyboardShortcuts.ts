import { useEffect, useRef } from 'react';
import { resolveViewChord, ViewType } from '../utils/shortcuts';

const CHORD_NAV: Record<string, string> = {
  h: 'home',
  s: 'services',
  c: 'conflicts',
  a: 'activity',
};

export interface UseKeyboardShortcutsOptions {
  enabled?: boolean;
  onToggleCommandPalette?: () => void;
  onToggleShortcutsModal?: () => void;
  onToggleKioskMode?: () => void;
  onEscape?: () => void;
  onFocusSearch?: () => void;
  onChangeViewType?: (view: ViewType) => void;
  onNavigate?: (nav: string) => void;
}

export function useKeyboardShortcuts(options: UseKeyboardShortcutsOptions): void {
  const optsRef = useRef(options);
  optsRef.current = options;

  const { enabled = true } = options;

  useEffect(() => {
    if (!enabled) return;
    let gPressedAt = 0;

    const handleKeyDown = (e: KeyboardEvent) => {
      const opts = optsRef.current;
      const target = e.target as HTMLElement | null;
      const isInput = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );

      if (e.key === 'Escape') {
        gPressedAt = 0;
        opts.onEscape?.();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        gPressedAt = 0;
        opts.onToggleCommandPalette?.();
        return;
      }

      if (isInput) return;

      if (e.ctrlKey || e.metaKey || e.altKey) {
        gPressedAt = 0;
        return;
      }

      if (e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        gPressedAt = 0;
        opts.onToggleKioskMode?.();
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        gPressedAt = 0;
        opts.onToggleShortcutsModal?.();
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        gPressedAt = 0;
        if (opts.onFocusSearch) {
          opts.onFocusSearch();
        } else {
          const searchInput = document.querySelector<HTMLInputElement>('input[type="search"], input[type="text"]');
          if (searchInput) {
            searchInput.focus();
            searchInput.select();
          }
        }
        return;
      }

      const now = Date.now();
      const prevGPressedAt = gPressedAt;
      const chord = resolveViewChord(e.key, gPressedAt, now);
      gPressedAt = chord.gPressedAt;
      if (chord.view) {
        opts.onChangeViewType?.(chord.view);
        return;
      }

      if (opts.onNavigate && now - prevGPressedAt < 1000) {
        const navTarget = CHORD_NAV[e.key.toLowerCase()];
        if (navTarget) {
          gPressedAt = 0;
          opts.onNavigate(navTarget);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}
