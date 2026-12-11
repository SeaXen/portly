import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { THEMES, DEFAULT_THEME, isThemeId } from './themes';
import { useTheme } from './useTheme';

const Harness: React.FC<{ setting: string; accent?: string }> = ({ setting, accent = '#7C93FF' }) => {
  const { resolved, ready } = useTheme(setting, accent);
  return <div data-testid="out">{`${resolved}:${ready}`}</div>;
};

describe('Theme registry and useTheme (Task 3.1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.removeAttribute('data-theme');
  });

  it('defines 10 unique themes matching the spec ids', () => {
    expect(THEMES).toHaveLength(10);
    const ids = THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(10);
    expect(ids).toEqual([
      'light',
      'dark',
      'oled',
      'midnight',
      'nord',
      'dracula',
      'solarized',
      'rose',
      'forest',
      'sunset',
    ]);
    expect(DEFAULT_THEME).toBe('dark');
    expect(isThemeId('neon')).toBe(false);
    expect(isThemeId('nord')).toBe(true);
  });

  it('falls back to default dark for unknown theme names', async () => {
    render(<Harness setting="neon" />);
    await waitFor(() => {
      expect(screen.getByTestId('out').textContent).toBe('dark:true');
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('resolves system theme via prefers-color-scheme', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('dark') ? false : true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    render(<Harness setting="system" />);
    await waitFor(() => {
      expect(screen.getByTestId('out').textContent).toBe('light:true');
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    vi.unstubAllGlobals();
  });
});
