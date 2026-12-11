import { describe, expect, it } from 'vitest';

const fsSpecifier = 'node:fs';
const pathSpecifier = 'node:path';
const urlSpecifier = 'node:url';

const fs = (await import(/* @vite-ignore */ fsSpecifier)) as {
  existsSync: (path: string) => boolean;
  readFileSync: (path: string, encoding: string) => string;
};
const path = (await import(/* @vite-ignore */ pathSpecifier)) as {
  dirname: (p: string) => string;
  resolve: (...paths: string[]) => string;
};
const { fileURLToPath } = (await import(/* @vite-ignore */ urlSpecifier)) as {
  fileURLToPath: (url: string) => string;
};

const stylesDir = path.dirname(fileURLToPath(import.meta.url));

function readStyle(file: string): string | null {
  const fullPath = path.resolve(stylesDir, file);
  return fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : null;
}

const NEW_STYLESHEETS = [
  'tokens.css',
  'base.css',
  'shell.css',
  'components.css',
  'views.css',
  'overlays.css',
] as const;

describe('Portly Studio CSS tokens and modular stylesheet architecture', () => {
  it('provides all six modular stylesheet files', () => {
    for (const file of NEW_STYLESHEETS) {
      const content = readStyle(file);
      expect(content, `Missing stylesheet ${file}`).not.toBeNull();
      expect(content!.trim().length, `Empty stylesheet ${file}`).toBeGreaterThan(0);
    }
  });

  it('defines dark (:root and [data-theme="dark"]), light, and oled palettes in tokens.css', () => {
    const tokens = readStyle('tokens.css') ?? '';

    expect(tokens).toContain(':root');
    expect(tokens).toContain('[data-theme="dark"]');
    expect(tokens).toContain('[data-theme="light"]');
    expect(tokens).toContain('[data-theme="oled"]');

    const requiredTokens = [
      '--bg',
      '--surface-rail',
      '--surface-1',
      '--surface-2',
      '--surface-3',
      '--border',
      '--border-strong',
      '--text',
      '--text-secondary',
      '--muted',
      '--accent',
      '--accent-soft',
      '--on-accent',
      '--success',
      '--warning',
      '--danger',
      '--surface-code',
    ];
    for (const token of requiredTokens) {
      expect(tokens, `Missing token ${token}`).toContain(`${token}:`);
    }
  });

  it('derives Light-mode --accent from --user-accent via color-mix for guaranteed contrast', () => {
    const tokens = readStyle('tokens.css') ?? '';
    expect(tokens).toContain('color-mix(in srgb, var(--user-accent, #4355DB) 72%, #0F172A)');
  });

  it('keeps vendored @font-face Inter and JetBrains Mono from /fonts/ with zero external CDNs', () => {
    const tokens = readStyle('tokens.css') ?? '';
    expect(tokens).toContain("url('/fonts/inter-latin.woff2')");
    expect(tokens).toContain("url('/fonts/jetbrains-mono-latin.woff2')");

    for (const file of NEW_STYLESHEETS) {
      const css = readStyle(file) ?? '';
      expect(css).not.toMatch(/https?:\/\//i);
    }
  });

  it('defines @keyframes spin, theme-aware scrollbars, :focus-visible ring, and .mono-num in base.css', () => {
    const base = readStyle('base.css') ?? '';

    expect(base).toMatch(/@keyframes\s+spin\b/);
    expect(base).toContain('::-webkit-scrollbar');
    expect(base).toContain('scrollbar-color');
    expect(base).toContain(':focus-visible');
    expect(base).toMatch(/\.mono-num\b[\s\S]*font-variant-numeric:\s*tabular-nums/);
    expect(base).toContain('prefers-reduced-motion: reduce');
  });

  it('contains zero legacy .c0* selectors and zero !important declarations across all new CSS files', () => {
    for (const file of NEW_STYLESHEETS) {
      const css = readStyle(file) ?? '';
      expect(css, `${file} must not contain legacy .c0* selectors`).not.toMatch(/\.c0\d+/);
      expect(css, `${file} must not contain !important`).not.toMatch(/!important/i);
    }
  });
});
